/** Server-side opt-in issuance. The intake verifier and the EPCIS readers remain independent. */
import { isDeepStrictEqual } from 'node:util';
import { EXTERNAL_PASSPORT_CONTEXT_URL, VC_V2_CONTEXT, parseExternalCredentialBytes } from './exchange.js';
import {
  PASSPORT_PROFILE, checkGrant, credentialId, fail, good, history, object, pending, publicFields, scopeOf, statusValue,
  type IssueOptions, type PassportIssuer, type PassportReader, type PassportSigner, type PublicPassport,
} from './passport/model.js';
import { issueOnce } from './passport/issuance.js';
import { checkStatus, inspectDocument, signDocument } from './passport/status.js';

export { PASSPORT_PROFILE, STATUS_MAX_AGE_MS } from './passport/model.js';
export type {
  AuthorityRequest, AuthorityGrant, ListScope, PassportScope, PassportRef, IssuanceRef, PublicPassport, PassportProfile,
  PassportPolicy, PassportReader, PassportIssuer, PassportStore, PassportTransaction, PassportSigner,
  IssueOptions, StoredPassport, IssuedPassport, Download,
} from './passport/model.js';
export { SqlitePassportStore } from './passport-sqlite.js';
export { publishStatusList, readPassport, readStatusList, revokePassport } from './passport/issuance.js';

export async function issuePassport(config: PassportIssuer, input: PublicPassport, options: IssueOptions & { signer: PassportSigner<'P-256'> }) {
  if (config.requireHistory || !config.issuer.startsWith('did:web:')) throw new Error('The Data Integrity passport requires did:web');
  const passport = publicFields(input);
  const { passportId, revision, productName } = passport;
  const { signer, validFrom, validUntil } = options;
  const subject = { id: passportId, revision, productName, network: config.network };
  return issueOnce(config, PASSPORT_PROFILE, passport, subject, options, signer.id, ['native-signatures', 'native-history'],
    (id, credentialStatus) => signDocument(config, signer, {
      '@context': [VC_V2_CONTEXT, EXTERNAL_PASSPORT_CONTEXT_URL], type: ['VerifiableCredential', 'ProductPassportCredential'],
      id, issuer: config.issuer, validFrom, ...(validUntil === undefined ? {} : { validUntil }),
      credentialStatus, credentialSubject: subject,
    }));
}

const allowedFields = new Set(['@context', 'type', 'id', 'issuer', 'validFrom', 'validUntil', 'credentialSubject', 'credentialStatus', 'proof']);

export async function verifyPassport(reader: PassportReader, original: Uint8Array) {
  if (reader.requireHistory || !reader.issuer.startsWith('did:web:')) throw new Error('The Data Integrity passport requires did:web');
  const scope = scopeOf(reader);
  const bytes = Uint8Array.from(original);
  const { passportId, revision } = reader.expected;
  const report = await inspectDocument(reader, bytes, reader.evaluationTime, passportId);
  const credential = report.checks.parse.outcome === 'verified' ? parseExternalCredentialBytes(bytes).credential : {};
  const subject = object(credential.credentialSubject);
  const keyId = object(credential.proof).verificationMethod;
  const issuerAuthority = report.issuer === scope.issuer && subject.network === scope.network
    ? await checkGrant(reader, PASSPORT_PROFILE, keyId, subject, subject.revision, report.checks.issuerBinding)
    : fail('issuer_unauthorised', 'Unexpected issuer, network or assertion key');
  let mapping = fail('profile_mismatch', 'Unexpected passport profile or credential identifier');
  if (typeof subject.id === 'string' && typeof subject.revision === 'string' && typeof subject.productName === 'string') {
    try {
      const ref = publicFields({ passportId: subject.id, revision: subject.revision, productName: subject.productName });
      if (report.credentialId === credentialId(scope, PASSPORT_PROFILE, ref) &&
          isDeepStrictEqual(credential.type, ['VerifiableCredential', 'ProductPassportCredential']) &&
          isDeepStrictEqual(credential['@context'], [VC_V2_CONTEXT, EXTERNAL_PASSPORT_CONTEXT_URL]) &&
          Object.keys(credential).every(name => allowedFields.has(name)) && typeof keyId === 'string' &&
          Object.keys(subject).length === 4 && subject.network === scope.network) mapping = good(PASSPORT_PROFILE);
    } catch { /* Invalid serial or revision, keep the mapping failure. */ }
  }
  const revisionBinding = subject.revision === revision ? good(revision) : fail('revision_mismatch', 'Unexpected passport revision');
  const status = report.checks.proof.outcome === 'verified'
    ? await checkStatus(reader, credential.issuer, credential.credentialStatus) : pending();
  const availability = status.issues[0]?.code === 'status_unavailable' ? status : report.checks.availability;
  const checks = { ...report.checks, mapping, revisionBinding, status, authority: issuerAuthority, availability };
  return {
    ...report, checks, issues: Object.values(checks).flatMap(c => c.issues),
    status: statusValue(status), nativeHistory: history(reader),
  };
}

export type PassportInspection = Awaited<ReturnType<typeof verifyPassport>>;
