import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createExternalDocumentLoader, verifyExternalCredential } from '../src/exchange.js';
import { issuePassport, readPassport, readStatusList, publishStatusList, revokePassport, verifyPassport, type PassportIssuer, type PassportReader } from '../src/passport.js';
import { SqlitePassportStore } from '../src/passport-sqlite.js';
import { fixture, ISSUER, NOW, PASSPORT_ID, sign as signFixture, STATUS_LIST } from './exchange-fixture.js';

const ref = { passportId: PASSPORT_ID, revision: 'r1' };
const passport = { ...ref, productName: 'Demonstration module', owner: 'private', lot: 'private', restricted: 'private', registrationId: 'private' };
let dir: string, store: SqlitePassportStore, config: PassportIssuer, reader: PassportReader;
const path = () => join(dir, 'issuer.sqlite');
const options = () => ({ signer: config.statusSigner, validFrom: NOW, validUntil: '2027-01-01T00:00:00Z' });
const current = () => store.transaction(config, tx => tx.getList());

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'passport-'));
  store = new SqlitePassportStore(new DatabaseSync(path()));
  const f = await fixture();
  const signer = f.keys.issuer.signer();
  config = {
    network: 'testnet', issuer: ISSUER, nativeIssuer: 'native-issuer', statusListUrl: STATUS_LIST, statusKeyId: signer.id,
    statusSigner: signer, store, documentLoader: createExternalDocumentLoader(f.documents),
    authorise: async query => ({ ...query, evidenceRef: 'test-grant' }),
  };
  reader = { ...config, expected: ref, evaluationTime: NOW, readStatusList: async () => (await current())?.bytes };
});
afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });

it('serialises concurrent writers across connections, preserves exact originals and keeps one status slot', async () => {
  const second = new SqlitePassportStore(new DatabaseSync(path()));
  const sign = vi.spyOn(config.statusSigner, 'sign');
  try {
    const results = await Promise.all([store, second, store, second].map(db => issuePassport({ ...config, store: db }, passport, options())));
    expect(sign).toHaveBeenCalledTimes(2);
    for (const result of results) expect(result).toEqual(results[0]);
    const first = results[0];
    expect(Buffer.from(first.bytes).toString()).not.toContain('private');
    const list = await current();
    const external = await verifyExternalCredential({ bytes: first.bytes, representation: 'vc-di-ecdsa-rdfc-2019@1', policy: {
      documentLoader: config.documentLoader, evaluationTime: NOW, expectedSubject: PASSPORT_ID,
      authorityPolicy: { id: 'fixture', required: true, trustedIssuers: [ISSUER] },
      statusPolicy: { id: 'fixture', maxAgeMs: 1000, resolve: async () => JSON.parse(Buffer.from(list!.bytes).toString()) },
    } });
    expect(Object.values(external.checks).map(c => c.outcome)).toEqual(Array(10).fill('verified'));
    await expect(issuePassport(config, { ...passport, productName: 'changed' }, options())).rejects.toThrow('Conflicting');
    const next = await issuePassport(config, { ...passport, revision: 'r2' }, options());
    expect(next.statusListIndex).not.toEqual(first.statusListIndex);
    const history = { currentRevision: 'r2', retired: true };
    const before = await verifyPassport({ ...reader, nativeHistory: history }, first.bytes);
    expect(before).toMatchObject({ status: 'active', nativeHistory: { superseded: true, retired: true } });
    await revokePassport(config, first, NOW);
    store.close();
    config.store = store = new SqlitePassportStore(new DatabaseSync(path()));
    const retry = await issuePassport(config, passport, { ...options(), validFrom: '2026-09-07T00:00:00Z' });
    expect(retry).toEqual(first);
    expect(await verifyPassport(reader, first.bytes)).toMatchObject({
      status: 'revoked', checks: { proof: { outcome: 'verified' }, authority: { outcome: 'verified' } },
    });
    expect((await verifyPassport({ ...reader, expected: next }, next.bytes)).status).toBe('active');
    expect(await store.transaction(config, tx => tx.entries())).toHaveLength(2);
  } finally { second.close(); }
});

it('fails closed on denied and cross-network authority and rolls back an unsigned revocation', async () => {
  const wrong: PassportIssuer['authorise'] = async query => ({ ...query, network: 'mainnet', evidenceRef: 'other-network' });
  await expect(issuePassport({ ...config, authorise: wrong }, passport, options())).rejects.toThrow('grant');
  const first = await issuePassport(config, passport, options());
  expect((await verifyPassport({ ...reader, authorise: wrong }, first.bytes)).checks.authority.outcome).toBe('invalid');
  for (const operation of ['revoke', 'publish']) {
    const denied = { ...config, authorise: async (q: Parameters<PassportIssuer['authorise']>[0]) => q.operation === operation ? undefined : config.authorise(q) };
    await expect(revokePassport(denied, first, NOW)).rejects.toThrow('grant');
  }
  await expect(revokePassport(config, { ...first, revision: 'r2' }, NOW)).rejects.toThrow('Mismatched');
  await expect(revokePassport({ ...config, statusSigner: { ...config.statusSigner, sign: async () => new Uint8Array(64) } }, first, NOW)).rejects.toThrow();
  await publishStatusList(config, NOW);
  expect((await verifyPassport(reader, first.bytes)).status).toBe('active');
  await expect(publishStatusList({ ...config, network: 'mainnet' }, NOW)).rejects.toThrow('scope conflict');
});

it('checks signed facts, time and status independently, including stale, altered and unavailable lists', async () => {
  const first = await issuePassport(config, passport, options());
  const changed = Buffer.from(Buffer.from(first.bytes).toString().replace('Demonstration', 'Altered'));
  expect((await verifyPassport(reader, changed)).checks.proof.outcome).toBe('invalid');
  const other = await verifyPassport({ ...reader, expected: { passportId: PASSPORT_ID + '2', revision: 'r2' } }, first.bytes);
  expect(other.checks.subjectBinding.outcome).toBe('invalid');
  expect(other.checks.revisionBinding.outcome).toBe('invalid');
  const late = await verifyPassport({ ...reader, evaluationTime: '2028-01-01T00:00:00Z' }, first.bytes);
  expect(late.checks.temporal.outcome).toBe('invalid');
  expect(late.status).toBe('unknown');
  const stale = await verifyPassport({ ...reader, evaluationTime: '2026-09-06T12:01:00Z', maxAgeMs: 1000 }, first.bytes);
  expect(stale.checks.status.outcome).toBe('indeterminate');
  const tampered = Buffer.from(Buffer.from((await current())!.bytes).toString().replace('uH4s', 'uAAAA'));
  for (const list of [undefined, tampered]) expect((await verifyPassport({ ...reader, readStatusList: async () => list }, first.bytes)).status).toBe('unknown');
  await expect(publishStatusList(config, '2026-01-01T00:00:00Z')).rejects.toThrow('backdate');
});

it('refuses serial aliases, extra qualifiers, an invalid GTIN and query data', async () => {
  for (const id of [PASSPORT_ID.replace('788/', '789/'), PASSPORT_ID + '?owner=private', PASSPORT_ID.replace('/21/', '/10/LOT/21/'), PASSPORT_ID.split('/21/')[0]]) {
    await expect(issuePassport(config, { ...passport, passportId: id }, options())).rejects.toThrow();
  }
});

it('reissues an expired list without losing earlier revocations or exposing internal metadata', async () => {
  const first = await issuePassport(config, passport, options());
  await revokePassport(config, first, NOW);
  const later = '2026-09-08T12:00:00Z';
  const next = await issuePassport(config, { ...passport, revision: 'r2' }, { ...options(), validFrom: later });
  expect(await readPassport(config, first.profile, ref)).toEqual(first);
  expect(await readPassport({ ...config, nativeIssuer: 'other' }, first.profile, ref)).toBeUndefined();
  const renewed = await readStatusList(config);
  expect(renewed?.mediaType).toBe('application/vc+ld+json');
  expect((await verifyPassport({ ...reader, evaluationTime: later }, first.bytes)).status).toBe('revoked');
  expect((await verifyPassport({ ...reader, evaluationTime: later, expected: next }, next.bytes)).status).toBe('active');
});

it('refuses an untrusted pointer, missing entry and malformed proof without consulting an arbitrary status URL', async () => {
  const first = await issuePassport(config, passport, options());
  const value = JSON.parse(Buffer.from(first.bytes).toString());
  const readStatusList = vi.fn(async () => (await current())?.bytes);
  const inspect = async (changes: object) => verifyPassport({ ...reader, readStatusList }, Buffer.from(JSON.stringify({ ...value, ...changes })));
  expect((await inspect({ proof: [null, value.proof] })).checks.issuerBinding.outcome).toBe('invalid');
  expect((await inspect({ proof: { ...value.proof, type: { toString: null } } })).checks.proof.outcome).toBe('unsupported');
  expect((await inspect({ validUntil: { toString: null } })).checks.temporal.outcome).toBe('invalid');
  expect((await inspect({ credentialStatus: { ...value.credentialStatus, statusListCredential: 'https://other.example/list' } })).status).toBe('unknown');
  expect(readStatusList).not.toHaveBeenCalled();
  const { proof, credentialStatus, ...unsigned } = value;
  const f = await fixture();
  const withoutStatus = await signFixture(unsigned, f.keys.issuer, config.documentLoader, NOW);
  const report = await verifyPassport(reader, Buffer.from(JSON.stringify(withoutStatus)));
  expect(report.checks.proof.outcome).toBe('verified');
  expect(report.checks.status.issues[0].code).toBe('status_entry_missing');
  expect(report.status).toBe('unknown');
});

it('rolls back failed first publication and refuses a wrong signer or grant for the serial', async () => {
  const deny = { ...config, authorise: async (q: Parameters<PassportIssuer['authorise']>[0]) => q.operation === 'publish' ? undefined : config.authorise(q) };
  await expect(issuePassport(deny, passport, options())).rejects.toThrow('grant');
  expect(await current()).toBeUndefined();
  const wrong = { ...config, authorise: async (q: Parameters<PassportIssuer['authorise']>[0]) => ({ ...q, revision: 'r2', evidenceRef: 'other' }) };
  await expect(issuePassport(wrong, passport, options())).rejects.toThrow('grant');
  const f = await fixture();
  await expect(issuePassport(config, passport, { ...options(), signer: f.keys.issuerUnauthorised.signer() })).rejects.toThrow('Refusing');
  expect(await store.transaction(config, tx => tx.entries())).toEqual([]);
});

it('does not reserve a URL or network when looking up a missing download', async () => {
  const old = { ...config, statusListUrl: 'https://issuer.example/old' };
  expect(await readStatusList(old)).toBeUndefined();
  expect(await readPassport(old, 'dpp-passport-di@1', ref)).toBeUndefined();
  const first = await issuePassport(config, passport, options());
  expect(await readPassport(config, first.profile, ref)).toEqual(first);
});

it('keeps a valid signature separate from unexpected claims and overlong list lifetimes', async () => {
  const first = await issuePassport(config, passport, options());
  const f = await fixture();
  const resign = async (bytes: Uint8Array, changes: object) => {
    const { proof, ...claims } = JSON.parse(Buffer.from(bytes).toString());
    return Buffer.from(JSON.stringify(await signFixture({ ...claims, ...changes }, f.keys.issuer, config.documentLoader, NOW)));
  };
  const extra = await resign(first.bytes, { registrationId: 'unexpected' });
  const result = await verifyPassport(reader, extra);
  expect(result.checks.proof.outcome).toBe('verified');
  expect(result.checks.mapping.outcome).toBe('invalid');
  const overlong = await resign((await current())!.bytes, { validUntil: '2026-09-15T12:00:00Z' });
  expect((await verifyPassport({ ...reader, readStatusList: async () => overlong }, first.bytes)).status).toBe('unknown');
});
