import { resolveIssuer } from './issuer.js';
import { randomInt } from 'node:crypto';
import { parseExternalCredentialBytes } from '../exchange.js';
import type { StatusEntry } from '../types.js';
import {
  credentialId, digest, evidenceRef, field, requireGrant, scopeOf,
  type Download, type IssuedPassport, type IssueOptions, type PassportIssuer, type PassportProfile, type IssuanceRef, type PassportScope, type PassportStore,
} from './model.js';
import { entryFor, LIST_SIZE, signList } from './status.js';

export async function issueOnce(
  config: PassportIssuer, profile: PassportProfile, ref: IssuanceRef, claims: object, options: IssueOptions,
  keyId: string, mappingLosses: readonly string[], sign: (id: string, entry: StatusEntry) => Promise<Download>,
): Promise<IssuedPassport> {
  const scope = scopeOf(config);
  const { passportId, revision } = ref;
  const extra = evidenceRef(profile, ref);
  const id = credentialId(scope, profile, ref);
  const { validFrom, validUntil } = options;
  const inputDigest = digest(JSON.stringify([scope.nativeIssuer, scope.statusListUrl, claims, validUntil]));
  field(revision, 'revision');
  if (!keyId.startsWith(scope.issuer + '#')) throw new Error('Signing key must belong to the issuer');
  await requireGrant(config, { ...scope, operation: 'issue', profile, ...extra, passportId, revision, keyId });
  return config.store.transaction(scope, async tx => {
    const existing = await tx.get(id);
    if (existing) {
      const { inputDigest: previous, nativeIssuer, ...download } = existing;
      if (previous !== inputDigest || nativeIssuer !== scope.nativeIssuer || download.sha256 !== digest(download.bytes)) {
        throw new Error('Conflicting passport revision or damaged original');
      }
      return download;
    }
    const used = new Set((await tx.entries()).map(e => e.index));
    if (used.size >= LIST_SIZE) throw new Error('Status list full');
    let index = randomInt(LIST_SIZE);
    while (used.has(index)) index = (index + 1) % LIST_SIZE;
    const entry = entryFor(scope.statusListUrl, String(index));
    const original = await sign(id, entry);
    const record: IssuedPassport = {
      ...original, profile, ...extra, keyId, passportId, revision, mappingLosses, statusListUrl: scope.statusListUrl, statusListIndex: String(index),
    };
    await tx.insert({ ...record, nativeIssuer: scope.nativeIssuer, inputDigest });
    // The first publication and every revocation are atomic with the corresponding write.
    // All unused bits are clear, so later issues can share the current list.
    const list = await tx.getList();
    if (!list || Date.parse(validFrom) >= Date.parse(parseExternalCredentialBytes(list.bytes).credential.validUntil as string)) {
      await signList(config, tx, validFrom);
    }
    return record;
  });
}

type Archive = PassportScope & { store: PassportStore };

/** Exact downloads without exposing internal grant or storage metadata. */
export function readPassport(config: Archive, profile: PassportProfile, ref: IssuanceRef): Promise<IssuedPassport | undefined> {
  const scope = scopeOf(config);
  return config.store.transaction(scope, async tx => {
    const record = await tx.get(credentialId(scope, profile, ref));
    if (!record || record.nativeIssuer !== scope.nativeIssuer) return;
    const { nativeIssuer, inputDigest, ...download } = record;
    if (digest(download.bytes) !== download.sha256) throw new Error('Damaged passport original');
    return download;
  });
}

export function readStatusList(config: Archive): Promise<Download | undefined> {
  return config.store.transaction(scopeOf(config), tx => tx.getList());
}

export async function publishStatusList(config: PassportIssuer, at: string): Promise<Download> {
  config = await resolveIssuer(config);
  return config.store.transaction(scopeOf(config), tx => signList(config, tx, at));
}

export async function revokePassport(config: PassportIssuer, target: Pick<IssuedPassport, 'passportId' | 'revision' | 'evidenceId' | 'profile' | 'credentialId'>, at: string): Promise<Download> {
  const scope = scopeOf(config);
  config = await resolveIssuer(config);
  const { passportId, revision, profile } = target;
  const id = credentialId(scope, profile, target);
  if (id !== target.credentialId) throw new Error('Mismatched revocation target');
  return config.store.transaction(scope, async tx => {
    const record = await tx.get(id);
    if (!record || record.nativeIssuer !== scope.nativeIssuer) throw new Error('Unknown passport credential');
    await requireGrant(config, { ...scope, operation: 'revoke', ...evidenceRef(profile, record), keyId: record.keyId, passportId, revision, profile });
    await tx.revoke(id);
    return signList(config, tx, at);
  });
}
