import { gzipSync } from 'node:zlib';
import jsigs from 'jsonld-signatures';
import { DataIntegrityProof } from '@digitalbazaar/data-integrity';
import { cryptosuite } from '@digitalbazaar/ecdsa-rdfc-2019-cryptosuite';
import {
  EXTERNAL_CREDENTIAL_LIMIT_BYTES, EXTERNAL_MEDIA_TYPE, EXTERNAL_REPRESENTATIONS, VC_V2_CONTEXT, parseExternalCredentialBytes,
  verifyBitstringStatus, verifyExternalCredential,
} from '../exchange.js';
import type { Check, Credential, JsonObject, StatusEntry } from '../types.js';
import {
  STATUS_MAX_AGE_MS, digest, fail, good, object, requireGrant, scopeOf,
  type Download, type PassportIssuer, type PassportPolicy, type PassportReader, type PassportSigner, type PassportTransaction,
} from './model.js';

export const LIST_SIZE = 131072;

export function entryFor(url: string, index: string): StatusEntry {
  return { id: url + '#' + index, type: 'BitstringStatusListEntry', statusPurpose: 'revocation', statusListIndex: index, statusListCredential: url };
}

export async function signDocument(policy: PassportPolicy, signer: PassportSigner<'P-256'>, document: JsonObject): Promise<Download> {
  if (signer.algorithm !== 'P-256' || !signer.id.startsWith(policy.issuer + '#')) throw new Error('Expected an issuer P-256 signer');
  const suite = new DataIntegrityProof({ signer, cryptosuite, date: document.validFrom });
  const signed = await jsigs.sign(structuredClone(document), {
    suite, purpose: new jsigs.purposes.AssertionProofPurpose(), documentLoader: policy.documentLoader,
  });
  const bytes = new TextEncoder().encode(JSON.stringify(signed));
  const { checks } = await inspectDocument(policy, bytes, document.validFrom as string);
  for (const check of [checks.schema, checks.contexts, checks.issuerBinding, checks.proof, checks.temporal]) {
    if (check.outcome !== 'verified') throw new Error('Refusing signed credential: ' + check.issues[0]?.message);
  }
  return { bytes, mediaType: EXTERNAL_MEDIA_TYPE, sha256: digest(bytes), credentialId: document.id as string, issuer: policy.issuer };
}

export function inspectDocument(policy: PassportPolicy, bytes: Uint8Array, evaluationTime: string, expectedSubject?: string) {
  return verifyExternalCredential({
    bytes, representation: EXTERNAL_REPRESENTATIONS[0],
    policy: {
      documentLoader: policy.documentLoader, evaluationTime, expectedSubject,
      issuerPolicy: { allowedMethods: [policy.issuer.startsWith('did:webvh:') ? 'did:webvh' : 'did:web'] },
      authorityPolicy: { id: 'configured-issuer', required: true, trustedIssuers: [policy.issuer] },
    },
  });
}

/** Both representations use the same signed list and the existing bounded bitstring reader. */
export async function checkStatus(reader: PassportReader, issuer: unknown, entry: unknown): Promise<Check> {
  const { statusListUrl: url, statusKeyId, evaluationTime } = reader;
  const status = object(entry);
  if (entry == null) return fail('status_entry_missing', 'This profile requires revocation status');
  if (issuer !== reader.issuer || status.statusListCredential !== url || status.statusPurpose !== 'revocation' ||
      typeof status.statusListIndex !== 'string' || Number(status.statusListIndex) >= LIST_SIZE ||
      status.id !== url + '#' + status.statusListIndex || Object.keys(status).length !== 5) {
    return fail('status_entry_invalid', 'Status must use the configured issuer and list');
  }
  let bytes: Uint8Array;
  const result = await verifyBitstringStatus({ issuer, credentialStatus: status }, {
    evaluationTime,
    statusPolicy: {
      id: 'passport-revocation@1', maxAgeMs: reader.maxAgeMs ?? STATUS_MAX_AGE_MS,
      async resolve() {
        const original = await reader.readStatusList(url);
        if (!original || original.length > EXTERNAL_CREDENTIAL_LIMIT_BYTES) throw new Error('List unavailable');
        bytes = Uint8Array.from(original);
        return parseExternalCredentialBytes(bytes).credential as Credential;
      },
    },
  }, async list => {
    const subject = object(list.credentialSubject);
    if (object(list.proof).verificationMethod !== statusKeyId || subject.id !== url + '#list' ||
        subject.statusSize !== undefined || list.credentialStatus !== undefined) {
      return fail('status_proof', 'Unexpected list signer, subject or bit size');
    }
    if (typeof list.validFrom !== 'string' || typeof list.validUntil !== 'string' ||
        Date.parse(list.validUntil) - Date.parse(list.validFrom) > STATUS_MAX_AGE_MS) {
      return fail('status_interval', 'Expected a signed status lifetime of at most 24 hours');
    }
    const { checks } = await inspectDocument(reader, bytes, evaluationTime);
    return [checks.schema, checks.contexts, checks.issuerBinding, checks.proof, checks.authority]
      .find(check => check.outcome !== 'verified') ?? good(statusKeyId);
  });
  if (['expired', 'not_yet_valid'].includes(result.issues[0]?.code)) return fail('status_stale', 'List outside its signed validity interval', 'indeterminate');
  return result;
}

export async function signList(config: PassportIssuer, tx: PassportTransaction, at: string): Promise<Download> {
  const scope = scopeOf(config);
  const { issuer, statusListUrl: id, statusKeyId } = scope;
  if (config.statusSigner.id !== statusKeyId) throw new Error('Wrong status signer');
  await requireGrant(config, { ...scope, operation: 'publish', keyId: statusKeyId });
  const previous = await tx.getList();
  if (previous && Date.parse(at) < Date.parse(parseExternalCredentialBytes(previous.bytes).credential.validFrom as string)) {
    throw new Error('Cannot backdate a status list');
  }
  const bits = Buffer.alloc(LIST_SIZE / 8);
  for (const { index, revoked } of await tx.entries()) {
    if (!Number.isSafeInteger(index) || index < 0 || index >= LIST_SIZE) throw new Error('Invalid persisted status index');
    if (revoked) bits[index >> 3] |= 1 << (7 - index % 8);
  }
  const list = await signDocument(config, config.statusSigner, {
    '@context': [VC_V2_CONTEXT], type: ['VerifiableCredential', 'BitstringStatusListCredential'], id, issuer,
    validFrom: at, validUntil: new Date(Date.parse(at) + STATUS_MAX_AGE_MS).toISOString(),
    credentialSubject: {
      id: id + '#list', type: 'BitstringStatusList', statusPurpose: 'revocation',
      encodedList: 'u' + gzipSync(bits).toString('base64url'),
    },
  });
  await tx.putList(list);
  return list;
}
