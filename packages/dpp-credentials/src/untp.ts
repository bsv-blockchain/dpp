/** Opt-in, serialised product passport mapping for the proposed UNTP 0.8.0 representation. */
import { resolveIssuer } from './passport/issuer.js';
import { isDeepStrictEqual } from 'node:util';
import type { Check, Credential, JsonObject } from './types.js';
import { verifyTemporal } from './temporal.js';
import { software, type IssuingSoftware } from './passport/untp-claims.js';
import { inspectUntpDocument } from './passport/untp-documents.js';
import { issueOnce } from './passport/issuance.js';
import { checkStatus } from './passport/status.js';
import { parseJws, signJws, verifyJws } from './passport/jose.js';
import {
  UNTP_PROFILE, checkGrant, credentialId, digest, fail, field, good, history, object, pending, publicFields, scopeOf, statusValue,
  type IssueOptions, type PassportIssuer, type PassportReader, type PassportSigner, type PublicPassport,
} from './passport/model.js';
import {
  CONTEXTS, LOSSES, NETWORK, REVISION, mapProduct, validateUntp, type ProductionFacts, type UntpArtefacts,
} from './passport/untp-profile.js';

export { UNTP_PROFILE } from './passport/model.js';
export { UNTP_CONTEXT, type ProductionFacts, type UntpArtefacts } from './passport/untp-profile.js';
export const UNTP_MEDIA_TYPE = 'application/vc+jwt';
export interface UntpOptions extends IssueOptions {
  signer: PassportSigner<'ES256K'>;
  artefacts: UntpArtefacts;
  production: ProductionFacts;
  issuingSoftware?: IssuingSoftware;
}
const types = ['DigitalProductPassport', 'VerifiableCredential'];

export async function exportUntp(config: PassportIssuer, input: PublicPassport, options: UntpOptions) {
  config = await resolveIssuer(config);
  const passport = publicFields(input);
  const { signer, production, validFrom, validUntil, artefacts } = options;
  const credentialSubject = mapProduct(passport, production, config.network);
  const issuer = { type: ['Party'], id: config.issuer, name: field(production.issuerName, 'issuer name') };
  const metadata = software(options.issuingSoftware, config.registeredSoftware);
  return issueOnce(config, UNTP_PROFILE, passport, { issuer, credentialSubject, ...metadata }, options, signer.id, LOSSES, async (id, credentialStatus) => {
    const value = {
      '@context': CONTEXTS, type: types, id, issuer, validFrom, ...(validUntil === undefined ? {} : { validUntil }),
      name: passport.productName, credentialStatus, credentialSubject, ...metadata,
    };
    const { checks } = await inspectUntpDocument(Buffer.from(JSON.stringify(value)), artefacts);
    const required = [checks.parse, checks.type, checks.contexts, checks.schema, checks.semantics, checks.jsonld];
    if (artefacts.vcSchema) required.push(checks.vcSchema);
    for (const check of [...required, verifyTemporal(value as unknown as Credential, validFrom)]) {
      if (check.outcome !== 'verified') throw new Error(check.issues[0].message);
    }
    const bytes = await signJws(config, signer, value);
    return { bytes, mediaType: UNTP_MEDIA_TYPE, sha256: digest(bytes), credentialId: id, issuer: config.issuer };
  });
}

interface Projection { passport: PublicPassport; production: ProductionFacts }
function project(value: JsonObject): Projection | undefined {
  const product = object(value.credentialSubject);
  const issuer = object(value.issuer);
  const category = object(Array.isArray(product.productCategory) ? product.productCategory[0] : undefined);
  const facility = object(product.producedAtFacility);
  try {
    const passport = publicFields({
      passportId: field(product.id, 'id'), revision: field(product[REVISION], 'revision'), productName: field(product.name, 'name'),
    });
    const production: ProductionFacts = {
      ...(product.modelNumber !== undefined && { modelNumber: field(product.modelNumber, 'model number') }),
      ...(product.dimensions !== undefined && { dimensions: product.dimensions as ProductionFacts['dimensions'] }),
      ...(product.performanceClaim !== undefined && { performanceClaim: product.performanceClaim as ProductionFacts['performanceClaim'] }),
      issuerName: field(issuer.name, 'issuer name'),
      countryCode: field(object(product.countryOfProduction).countryCode, 'country code'),
      facility: { id: field(facility.id, 'facility id'), name: field(facility.name, 'facility name') },
      category: {
        code: field(category.code, 'code'), name: field(category.name, 'category'),
        schemeId: field(object(category.idScheme).id, 'scheme id'), schemeName: field(object(category.idScheme).name, 'scheme name'),
      },
    };
    if (!isDeepStrictEqual(product, mapProduct(passport, production, field(product[NETWORK], 'network'))) ||
        !isDeepStrictEqual(value.type, types) || !isDeepStrictEqual(issuer.type, ['Party']) || Object.keys(issuer).length !== 3 ||
        Object.keys(value).some(key => !['@context', 'type', 'id', 'issuer', 'name', 'validFrom', 'validUntil', 'credentialStatus', 'credentialSubject', 'issuingSoftware'].includes(key)) ||
        (value.issuingSoftware !== undefined && !isDeepStrictEqual(value.issuingSoftware, software(value.issuingSoftware as IssuingSoftware).issuingSoftware)) ||
        value.name !== passport.productName) return;
    return { passport, production };
  } catch { return; }
}

export interface UntpInspection {
  bytes: Uint8Array;
  mediaType: typeof UNTP_MEDIA_TYPE;
  profile: typeof UNTP_PROFILE;
  sha256: string;
  credentialId?: string;
  issuer?: string;
  passportId?: string;
  revision?: string;
  decoded?: JsonObject;
  mappingLosses: readonly string[];
  checks: Record<'parse' | 'proof' | 'issuerBinding' | 'authority' | 'subjectBinding' | 'revisionBinding' |
    'mapping' | 'temporal' | 'status' | 'contexts' | 'schema', Check>;
  status: ReturnType<typeof statusValue>;
  nativeHistory: ReturnType<typeof history>;
  /** Only available after every required check passed. Never an instruction to update the native record. */
  projection?: Projection;
}

export async function importUntp(reader: PassportReader, original: Uint8Array, artefacts: UntpArtefacts): Promise<UntpInspection> {
  const scope = scopeOf(reader);
  const bytes = Uint8Array.from(original);
  const base = {
    bytes, mediaType: UNTP_MEDIA_TYPE as typeof UNTP_MEDIA_TYPE, profile: UNTP_PROFILE as typeof UNTP_PROFILE,
    sha256: digest(bytes), mappingLosses: LOSSES, nativeHistory: history(reader),
  };
  let jws: ReturnType<typeof parseJws>;
  try { jws = parseJws(bytes); }
  catch (error) {
    return { ...base, status: 'unknown', checks: {
      parse: fail('parse', String(error)), proof: pending(), issuerBinding: pending(), authority: pending(),
      subjectBinding: pending(), revisionBinding: pending(), temporal: pending(), status: pending(),
      mapping: pending(), contexts: pending(), schema: pending(),
    } };
  }
  const { header, credential } = jws;
  const { passportId, revision } = reader.expected;
  const subject = object(credential.credentialSubject);
  const issuer = object(credential.issuer).id;
  const keyId = header.kid;
  let proof = pending(), issuerBinding = pending();
  try {
    reader = await resolveIssuer(reader);
    ({ proof, issuerBinding } = await verifyJws(reader, jws));
  } catch { issuerBinding = fail('issuer_unavailable', 'Issuer history unavailable', 'indeterminate'); }
  const projection = project(credential);
  const checks = {
    parse: good(base.sha256), proof, issuerBinding, ...validateUntp(credential, artefacts),
    authority: subject[NETWORK] === scope.network && issuer === scope.issuer
      ? await checkGrant(reader, UNTP_PROFILE, keyId, subject, subject[REVISION], issuerBinding)
      : fail('issuer_unauthorised', 'Unexpected issuer, network or assertion key'),
    subjectBinding: subject.id === passportId ? good(passportId) : fail('subject_mismatch', 'Unexpected serial Digital Link'),
    revisionBinding: subject[REVISION] === revision ? good(revision) : fail('revision_mismatch', 'Unexpected passport revision'),
    mapping: projection && credential.id === credentialId(scope, UNTP_PROFILE, projection.passport)
      ? good(UNTP_PROFILE) : fail('mapping_mismatch', 'Expected the serial passport mapping and credential id'),
    temporal: typeof credential.validFrom === 'string' && (credential.validUntil === undefined || typeof credential.validUntil === 'string')
      ? verifyTemporal(credential as Credential, reader.evaluationTime) : fail('invalid_time', 'Invalid passport validity interval'),
    status: proof.outcome === 'verified' ? await checkStatus(reader, issuer, credential.credentialStatus) : pending(),
  };
  return {
    ...base, decoded: credential, checks, status: statusValue(checks.status),
    ...(typeof credential.id === 'string' ? { credentialId: credential.id } : {}),
    ...(typeof issuer === 'string' ? { issuer } : {}),
    ...(typeof subject.id === 'string' ? { passportId: subject.id } : {}),
    ...(typeof subject[REVISION] === 'string' ? { revision: subject[REVISION] } : {}),
    ...(Object.values(checks).every(c => c.outcome === 'verified') ? { projection } : {}),
  };
}

export { inspectUntpDocument, DPP, DTE, DCC, type UntpDocument, type UntpType, type UntpVersion } from './passport/untp-documents.js';
export { verifyUntpCredential, type UntpVerification, type UntpReader, type UntpAuthorityRequest } from './passport/untp-reader.js';
export type * from './passport/untp-claims.js';
export { DCC_PROFILE, DTE_PROFILE } from './passport/model.js';
export { UNTP_RELATIONS, resolveUntpLinks, type PublishedUntpLink, type UntpResolution } from './passport/untp-resolution.js';
export { exportTraceabilityEvent, exportConformityCredential, verifyClaimEvidence, type ConformityOptions, type EventOptions } from './passport/untp-evidence.js';
