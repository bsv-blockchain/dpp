import type { HistoryPolicy } from './issuer.js';
import type { IssuingSoftware } from './untp-claims.js';
import { createHash } from 'node:crypto';
import { buildGs1DigitalLink, parseGs1DigitalLink } from '@bsv/dpp-profiles';
import type { Check, DocumentLoader, JsonObject } from '../types.js';

export const PASSPORT_PROFILE = 'dpp-passport-di@1';
export const UNTP_PROFILE = 'untp-0.8.0-jose@1';
export const DTE_PROFILE = 'untp-dte-0.8.0-jose@1';
export const DCC_PROFILE = 'untp-dcc-0.8.0-jose@1';
export const STATUS_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export type PassportProfile = typeof PASSPORT_PROFILE | typeof UNTP_PROFILE | typeof DTE_PROFILE | typeof DCC_PROFILE;
export interface PassportRef { passportId: string; revision: string }
export interface IssuanceRef extends PassportRef { evidenceId?: string }
export interface PublicPassport extends PassportRef { productName: string }
export interface ListScope {
  issuer: string;
  network: 'testnet' | 'mainnet';
  statusListUrl: string;
}
export interface PassportScope extends ListScope {
  /** The native issuer established by the application, never read from a credential. */
  nativeIssuer: string;
  statusKeyId: string;
}
export type AuthorityRequest = PassportScope & (
  | { operation: 'publish'; keyId: string }
  | (IssuanceRef & { operation: 'issue' | 'verify' | 'revoke'; profile: PassportProfile; keyId: string })
);
export type AuthorityGrant = AuthorityRequest & { evidenceRef: string };
export interface PassportPolicy extends PassportScope, HistoryPolicy {
  documentLoader: DocumentLoader;
  /** Resolve an independent grant, checking the authenticated principal for writes. */
  authorise(request: AuthorityRequest): Promise<AuthorityGrant | undefined>;
}
export interface PassportReader extends PassportPolicy {
  evaluationTime: string;
  expected: PassportRef;
  /** Only the configured list URL is ever passed here. Supply the original download. */
  readStatusList(url: string): Promise<Uint8Array | undefined>;
  maxAgeMs?: number;
  nativeHistory?: { currentRevision: string; retired: boolean };
}
export interface PassportSigner<A extends 'P-256' | 'ES256K'> {
  id: string;
  algorithm: A;
  /** SHA-256 with ECDSA over data, returning 64 bytes in IEEE P1363 format. */
  sign(input: { data: Uint8Array }): Promise<Uint8Array>;
}
export interface PassportIssuer extends PassportPolicy {
  store: PassportStore;
  statusSigner: PassportSigner<'P-256'>;
  /** Operator-approved UNTP build. Applied to every UNTP issuance for this issuer. */
  registeredSoftware?: IssuingSoftware;
}
export interface IssueOptions { validFrom: string; validUntil?: string }
export interface Download {
  bytes: Uint8Array;
  mediaType: 'application/vc+ld+json' | 'application/vc+jwt';
  sha256: string;
  credentialId: string;
  issuer: string;
}
export interface IssuedPassport extends Download, IssuanceRef {
  profile: PassportProfile;
  keyId: string;
  statusListUrl: string;
  statusListIndex: string;
  mappingLosses: readonly string[];
}
export interface StoredPassport extends IssuedPassport {
  inputDigest: string;
  nativeIssuer: string;
}
export interface PassportTransaction {
  get(credentialId: string): Promise<StoredPassport | undefined>;
  entries(): Promise<{ index: number; revoked: boolean }[]>;
  insert(record: StoredPassport): Promise<void>;
  revoke(credentialId: string): Promise<void>;
  getList(): Promise<Download | undefined>;
  putList(list: Download): Promise<void>;
}
/** Serialise all writers for a list across processes. Commit all changes together or roll back on rejection. */
export interface PassportStore {
  transaction<T>(scope: ListScope, work: (tx: PassportTransaction) => Promise<T>): Promise<T>;
}

export const digest = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
export const good = (...evidence: string[]): Check => ({ outcome: 'verified', issues: [], evidence });
export const fail = (code: string, message: string, outcome: Check['outcome'] = 'invalid'): Check =>
  ({ outcome, issues: [{ code, message, path: '' }] });
export const pending = (): Check => fail('not_evaluated', 'Required evidence is unavailable', 'indeterminate');
export function object(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
}
export function field(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 1024 || /[\u0000-\u001f]/.test(value)) throw new Error('Invalid public ' + name);
  return value;
}
export function serialOf(passportId: string): string {
  const { host, gtin, serial, lot } = parseGs1DigitalLink(field(passportId, 'passportId'));
  if (!serial || lot || buildGs1DigitalLink(host, gtin, serial) !== passportId) throw new Error('Expected an exact HTTPS serial Digital Link without a lot');
  return serial;
}
export function publicFields(input: PublicPassport): PublicPassport {
  serialOf(input.passportId);
  return { passportId: input.passportId, revision: field(input.revision, 'revision'), productName: field(input.productName, 'productName') };
}
export function scopeOf(p: PassportScope): PassportScope {
  const { network, nativeIssuer, issuer, statusListUrl, statusKeyId } = p;
  const url = new URL(statusListUrl);
  if (!['testnet', 'mainnet'].includes(network) || !/^did:web(?:vh)?:[^\s#/?]+$/.test(issuer) ||
      (!statusKeyId.startsWith(issuer + '#') || statusKeyId.length <= issuer.length + 1) || !nativeIssuer?.trim() || url.protocol !== 'https:' ||
      url.username || url.password || /[?#]/.test(statusListUrl) || url.href !== statusListUrl) throw new Error('Invalid issuer or status scope');
  return { network, nativeIssuer, issuer, statusListUrl, statusKeyId };
}
export function evidenceRef(profile: PassportProfile, ref: IssuanceRef) {
  if (profile === DTE_PROFILE || profile === DCC_PROFILE) return { evidenceId: field(ref.evidenceId, 'evidence id') };
  if (profile !== PASSPORT_PROFILE && profile !== UNTP_PROFILE) throw new Error('Unknown passport profile');
  return {};
}
export function credentialId(scope: ListScope, profile: PassportProfile, ref: IssuanceRef): string {
  const key = [scope.network, scope.issuer, profile, ref.passportId, ref.revision];
  const { evidenceId } = evidenceRef(profile, ref);
  if (evidenceId) key.push(evidenceId);
  return 'urn:bsv:dpp:passport:' + digest(JSON.stringify(key));
}

export async function authority(policy: PassportPolicy, request: AuthorityRequest): Promise<Check> {
  try {
    const grant = await policy.authorise({ ...request });
    if (grant && typeof grant.evidenceRef === 'string' && grant.evidenceRef.trim() &&
        Object.entries(request).every(([k, v]) => Object.hasOwn(grant, k) && grant[k as keyof AuthorityGrant] === v)) return good(grant.evidenceRef);
    return fail('issuer_unauthorised', 'No matching grant for this operation, network, issuer and key');
  } catch {
    return fail('authority_unavailable', 'Issuer evidence unavailable', 'indeterminate');
  }
}
export async function requireGrant(policy: PassportPolicy, request: AuthorityRequest): Promise<void> {
  const check = await authority(policy, request);
  if (check.outcome !== 'verified') throw new Error(check.issues[0].message);
}

export function history(reader: PassportReader) {
  return reader.nativeHistory == null ? { superseded: undefined, retired: undefined }
    : { superseded: reader.nativeHistory.currentRevision !== reader.expected.revision, retired: reader.nativeHistory.retired };
}

export function checkGrant(reader: PassportReader, profile: PassportProfile, keyId: unknown, subject: JsonObject, revision: unknown, binding: Check) {
  const scope = scopeOf(reader);
  if (binding.outcome !== 'verified' || typeof keyId !== 'string' || !keyId.startsWith(scope.issuer + '#')) {
    return binding.outcome === 'indeterminate' ? pending() : fail('issuer_unauthorised', 'Unexpected issuer or assertion key');
  }
  const { passportId, revision: expectedRevision } = reader.expected;
  if (subject.id !== passportId || revision !== expectedRevision) return pending();
  return authority(reader, { ...scope, operation: 'verify', keyId, profile, passportId, revision: expectedRevision });
}

export function statusValue(status: Check): 'active' | 'revoked' | 'unknown' {
  return status.outcome === 'verified' ? 'active' : status.issues[0]?.code === 'revoked' ? 'revoked' : 'unknown';
}
