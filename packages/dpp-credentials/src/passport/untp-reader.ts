/** Verification of third-party UNTP credentials. This module cannot issue a native grant or a passport projection. */
import { resolveIssuer, type HistoryPolicy } from './issuer.js';
import { coseSign1 } from './cose.js';
import { isDeepStrictEqual } from 'node:util';
import { EXTERNAL_CREDENTIAL_LIMIT_BYTES, parseExternalCredentialBytes, verifyBitstringStatus, verifyExternalCredential, VC_V2_CONTEXT } from '../exchange.js';
import { verifyTemporal } from '../temporal.js';
import type { Check, Credential, DocumentLoader, JsonObject } from '../types.js';
import { parseJws, verifySignature } from './jose.js';
import { software, type IssuingSoftware } from './untp-claims.js';
import { digest, fail, good, object, pending, STATUS_MAX_AGE_MS } from './model.js';
import { DPP, DCC, inspectUntpDocument, type UntpArtefacts, type UntpDocument, type UntpType, type UntpVersion } from './untp-documents.js';

export interface UntpAuthorityRequest {
  issuer: string;
  keyId: string;
  credentialId: string;
  kind: UntpType;
  version: UntpVersion;
  subjectIds: string[];
  sha256: string;
}
export interface UntpReader extends HistoryPolicy {
  issuer: string;
  expected: { kind: UntpType; version: UntpVersion; subjectIds: string[]; productId?: string; issuingSoftware?: IssuingSoftware };
  evaluationTime: string;
  documentLoader: DocumentLoader;
  authorise(request: UntpAuthorityRequest): Promise<{ sha256: string; evidenceRef: string } | undefined>;
  /** One configured source per accepted URL. Never follow links supplied by a credential. */
  statusLists: readonly { url: string; keyId: string; read(): Promise<Uint8Array | undefined> }[];
  maxAgeMs?: number;
}
export type UntpVerification = UntpDocument & {
  bytes: Uint8Array;
  sha256: string;
  mediaType: 'application/vc+jwt' | 'application/vc+cose';
  status: 'active' | 'suspended' | 'revoked' | 'unknown';
  checks: UntpDocument['checks'] & Record<'proof' | 'issuerBinding' | 'authority' | 'subjectBinding' | 'temporal' | 'status', Check>
    & { softwareBinding?: Check };
  /** Acceptance as external evidence under this reader's policy only. */
  accepted: boolean;
};

const isCose = (bytes: Uint8Array) => bytes[0] >= 0xc0 && bytes[0] <= 0xdb;
const envelope = (bytes: Uint8Array) => isCose(bytes) ? coseSign1(bytes) : parseJws(bytes);

async function statusCheck(reader: UntpReader, entry: JsonObject, source: UntpReader['statusLists'][number]): Promise<Check> {
  const { issuer, evaluationTime } = reader;
  let proof = pending();
  return verifyBitstringStatus({ issuer, credentialStatus: entry }, { evaluationTime, statusPolicy: {
    id: 'untp-external@1', maxAgeMs: reader.maxAgeMs ?? STATUS_MAX_AGE_MS,
    async resolve() {
      const original = await source.read();
      if (!original || original.length > EXTERNAL_CREDENTIAL_LIMIT_BYTES) throw new Error('List unavailable');
      const bytes = Uint8Array.from(original);
      let list: JsonObject;
      if (Buffer.from(bytes).toString('utf8', 0, 64).trimStart().startsWith('{')) {
        list = parseExternalCredentialBytes(bytes).credential;
        const { checks } = await verifyExternalCredential({
          bytes, representation: 'vc-di-ecdsa-rdfc-2019@1', policy: {
            evaluationTime, documentLoader: reader.documentLoader, issuerPolicy: { allowedMethods: [issuer.split(':').slice(0, 2).join(':')] },
            authorityPolicy: { id: 'status-signer', required: true, trustedIssuers: [issuer] },
          },
        });
        if (object(list.proof).verificationMethod === source.keyId) {
          proof = [checks.proof, checks.issuerBinding, checks.contexts, checks.schema, checks.authority]
            .find(c => c.outcome !== 'verified') ?? good(source.keyId);
        }
      } else {
        const secured = envelope(bytes);
        list = secured.credential;
        const verified = await verifySignature(reader, secured, true);
        if (secured.header.kid === source.keyId && verified.issuerBinding.outcome === 'verified') proof = verified.proof;
      }
      const listIssuer = typeof list.issuer === 'string' ? list.issuer : object(list.issuer).id;
      if (listIssuer !== issuer || list.credentialStatus !== undefined ||
          !isDeepStrictEqual(list['@context'], [VC_V2_CONTEXT]) || !Array.isArray(list.type) || !list.type.includes('VerifiableCredential') ||
          object(list.credentialSubject).statusSize !== undefined || typeof list.validFrom !== 'string' ||
          (list.validUntil !== undefined && typeof list.validUntil !== 'string')) throw new Error('Invalid status list');
      return { ...list, issuer } as Credential;
    },
  } }, async () => proof);
}
async function statuses(reader: UntpReader, status: unknown): Promise<Check> {
  const entries = Array.isArray(status) ? status.map(object) : [object(status)];
  const purposes = new Set(entries.map(e => e.statusPurpose));
  if (!purposes.has('revocation') || purposes.size !== entries.length || entries.length > 2) {
    return fail('status_entry_missing', 'Expected revocation and at most one suspension entry');
  }
  const results: Check[] = [];
  for (const entry of entries) {
    const source = reader.statusLists.find(s => s.url === entry.statusListCredential);
    if (!source || !source.url.startsWith('https://') || !source.keyId.startsWith(reader.issuer + '#') ||
        (entry.statusSize !== undefined && entry.statusSize !== 1)) {
      results.push(fail('status_untrusted', 'No matching one-bit status source', 'indeterminate'));
    } else results.push(await statusCheck(reader, entry, source));
  }
  return results.find(c => c.issues[0]?.code === 'revoked') ?? results.find(c => c.issues[0]?.code === 'suspended') ??
    results.find(c => c.outcome !== 'verified') ?? good(...results.flatMap(c => c.evidence ?? []));
}

function includesProduct(doc: UntpDocument, productId: string) {
  if (!productId) return false;
  const subject = doc.decoded?.credentialSubject;
  if (doc.kind === DPP) return object(subject).id === productId;
  if (doc.kind === DCC) {
    const assessments = object(subject).conformityAssessment;
    return Array.isArray(assessments) && assessments.some(a => {
      const assessed = object(a).assessedProduct;
      return Array.isArray(assessed) && assessed.some(p => object(object(p).product).id === productId);
    });
  }
  return Array.isArray(subject) && subject.length > 0 && subject.every(e => {
    const event = object(e);
    return [event.epcList, event.childEPCs, event.inputEPCList, event.outputEPCList]
      .some(list => Array.isArray(list) && list.includes(productId)) || event.parentID === productId;
  });
}

export async function verifyUntpCredential(reader: UntpReader, source: Uint8Array, artefacts: UntpArtefacts): Promise<UntpVerification> {
  const bytes = Uint8Array.from(source);
  const sha256 = digest(bytes);
  const mediaType = isCose(bytes) ? 'application/vc+cose' as const : 'application/vc+jwt' as const;
  const base = { bytes, sha256, mediaType };
  const expectedBuild = reader.expected.issuingSoftware;
  const security = { proof: pending(), issuerBinding: pending(), authority: pending(), subjectBinding: pending(), temporal: pending(), status: pending(),
    ...(expectedBuild !== undefined && { softwareBinding: pending() }) };
  let secured: ReturnType<typeof parseJws>;
  try { secured = envelope(bytes); }
  catch (error) {
    return { ...base, subjectIds: [], accepted: false, status: 'unknown', checks: {
      ...security, parse: fail('parse', String(error)), type: pending(), contexts: pending(), vcSchema: pending(),
      schema: pending(), jsonld: pending(), semantics: pending(),
    } };
  }
  const doc = await inspectUntpDocument(secured.payload, artefacts);
  const { kind, version, subjectIds } = doc;
  const value = secured.credential;
  const checks = { ...doc.checks, ...security };
  if (expectedBuild !== undefined) {
    try {
      const build = software(expectedBuild).issuingSoftware;
      checks.softwareBinding = build && isDeepStrictEqual(build, value.issuingSoftware)
        ? good(build.vendor.id, build.id) : fail('software_mismatch', 'Missing or unexpected issuing software');
    } catch { checks.softwareBinding = fail('software_invalid', 'Invalid software policy'); }
  }
  checks.temporal = typeof value.validFrom === 'string' && (value.validUntil === undefined || typeof value.validUntil === 'string')
    ? verifyTemporal(value as Credential, reader.evaluationTime) : fail('invalid_time', 'Invalid validity interval');
  checks.subjectBinding = kind === reader.expected.kind && version === reader.expected.version && subjectIds.length > 0 &&
    isDeepStrictEqual(subjectIds, reader.expected.subjectIds) && (reader.expected.productId === undefined || includesProduct(doc, reader.expected.productId))
    ? good(...subjectIds) : fail('subject_mismatch', 'Unexpected credential type, version, subject or product');
  let policy: UntpReader | undefined;
  try {
    policy = await resolveIssuer(reader);
    Object.assign(checks, await verifySignature(policy, secured, true));
  } catch {
    checks.issuerBinding = fail('issuer_unavailable', 'Issuer identity or verified history unavailable', 'indeterminate');
  }
  if (policy && checks.proof.outcome === 'verified' && checks.issuerBinding.outcome === 'verified') {
    checks.status = await statuses(policy, value.credentialStatus);
    if (kind && version && checks.subjectBinding.outcome === 'verified' && typeof value.id === 'string') {
      try {
        const grant = await reader.authorise({
          kind, version, issuer: reader.issuer, keyId: secured.header.kid as string, credentialId: value.id, sha256, subjectIds: [...subjectIds],
        });
        checks.authority = grant?.sha256 === sha256 && typeof grant.evidenceRef === 'string' && grant.evidenceRef.trim()
          ? good(grant.evidenceRef) : fail('issuer_unauthorised', 'No matching external evidence grant');
      } catch { checks.authority = fail('authority_unavailable', 'External evidence unavailable', 'indeterminate'); }
    }
  }
  const code = checks.status.issues[0]?.code;
  const status = checks.status.outcome === 'verified' ? 'active' : code === 'revoked' || code === 'suspended' ? code : 'unknown';
  return { ...doc, ...base, checks, status, accepted: Object.values(checks).every(c => c.outcome === 'verified') };
}
