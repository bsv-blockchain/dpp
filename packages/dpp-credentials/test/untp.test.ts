import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { createExternalDocumentLoader, loadUntpExchange, type PassportReader, type UntpReader } from '../src/exchange.js';
import { resolveIssuer } from '../src/passport/issuer.js';
import type { JsonObject } from '../src/types.js';

const { importUntp } = await loadUntpExchange();
const fixture = (name: string) => readFileSync(new URL('../../../examples/passport-exchange/fixtures/' + name, import.meta.url));
const did = JSON.parse(fixture('issuer.json').toString());
const original = fixture('r1.jwt');
const [header, payload, signature] = original.toString().split('.');
const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString());
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const loader = (doc: JsonObject) => createExternalDocumentLoader(new Map([[did.id, doc], [did.verificationMethod[0].id, did.verificationMethod[0]]]));
const reader: PassportReader = {
  expected: { passportId: 'https://id.example.org/01/09520123456788/21/SERIAL-0001', revision: 'r1' },
  issuer: did.id, network: 'testnet', nativeIssuer: 'urn:example:native-issuer:1',
  statusKeyId: did.id + '#di', statusListUrl: 'https://issuer.example/status/passports',
  evaluationTime: '2026-12-01T12:15:00Z', documentLoader: loader(did),
  authorise: async request => ({ ...request, evidenceRef: 'fixture' }),
  readStatusList: async () => fixture('active.json'),
};

// The clean consumer separately exercises successful validation with both pinned UN/CEFACT files.
it('retains exact bytes and proof evidence without accepting absent or changed artefacts', async () => {
  const report = await importUntp(reader, original, {});
  expect(Buffer.from(report.bytes)).toEqual(original);
  expect(report.checks.proof.outcome).toBe('verified');
  expect(report.checks.schema.outcome).toBe('indeterminate');
  expect(report.checks.contexts.outcome).toBe('indeterminate');
  expect(report.projection).toBeUndefined();
  expect(report.status).toBe('active');
  const bad = await importUntp({ ...reader, readStatusList: async () => fixture('revoked.json') }, original, { schema: original, context: original });
  expect(bad.checks.proof.outcome).toBe('verified');
  expect(bad.checks.schema.outcome).toBe('invalid');
  expect(bad.checks.contexts.outcome).toBe('invalid');
  expect(bad.status).toBe('revoked');
});

it('separates cryptographic proof, assertion method and network-specific issuer authority', async () => {
  const noAssertion = loader({ ...did, assertionMethod: [reader.statusKeyId] });
  const denied = await importUntp({ ...reader, documentLoader: noAssertion }, original, {});
  expect(denied.checks.proof.outcome).toBe('verified');
  expect(denied.checks.issuerBinding.outcome).toBe('invalid');
  const other = await importUntp({ ...reader, network: 'mainnet' }, original, {});
  expect(other.checks.authority.outcome).toBe('invalid');
  const query = vi.fn(reader.authorise);
  const mismatch = await importUntp({ ...reader, authorise: query, expected: { passportId: 'https://other.example/01/09520123456788/21/SERIAL-0001', revision: 'r2' } }, original, {});
  expect(mismatch.checks.subjectBinding.outcome).toBe('invalid');
  expect(mismatch.checks.revisionBinding.outcome).toBe('invalid');
  expect(query).not.toHaveBeenCalled();
});

it('refuses untrusted headers, duplicate keys, non-canonical inputs and tampering before status resolution', async () => {
  const readStatusList = vi.fn(reader.readStatusList);
  const inspect = (h: string, p = payload, sig = signature) => importUntp({ ...reader, readStatusList }, Buffer.from([h, p, sig].join('.')), {});
  for (const extra of [{ alg: 'none' }, { alg: 'ES256' }, { crit: ['b64'] }, { jwk: {} }, { typ: 'JWT' }]) {
    expect((await inspect(encode({ ...decode(header), ...extra }))).checks.proof.outcome).toBe('unsupported');
  }
  const duplicate = Buffer.from('{"alg":"ES256K","alg":"ES256K"}').toString('base64url');
  for (const malformed of [duplicate, header + '=', '!', '']) expect((await inspect(malformed)).checks.parse.outcome).toBe('invalid');
  const changed = await inspect(header, encode({ ...decode(payload), name: 'altered' }));
  expect(changed.checks.proof.outcome).toBe('invalid');
  expect(changed.status).toBe('unknown');
  expect(readStatusList).not.toHaveBeenCalled();
});

it('requires signed revocation status and rejects serial or granularity conflicts on otherwise valid signatures', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
  const key = { ...did.verificationMethod[1], publicKeyJwk: publicKey.export({ format: 'jwk' }) };
  const documentLoader = loader({ ...did, verificationMethod: [did.verificationMethod[0], key] });
  const inspect = (value: JsonObject) => {
    const data = header + '.' + encode(value);
    const proof = sign('sha256', Buffer.from(data), { key: privateKey, dsaEncoding: 'ieee-p1363' });
    return importUntp({ ...reader, documentLoader }, Buffer.from(data + '.' + proof.toString('base64url')), {});
  };
  const doc = decode(payload);
  delete doc.credentialStatus;
  const missing = await inspect(doc);
  expect(missing.checks.proof.outcome).toBe('verified');
  expect(missing.checks.status.issues[0].code).toBe('status_entry_missing');
  expect(missing.status).toBe('unknown');
  for (const change of [{ itemNumber: 'other' }, { idGranularity: 'batch' }, { batchNumber: 'private' }]) {
    const bad = await inspect({ ...doc, credentialSubject: { ...doc.credentialSubject, ...change } });
    expect(bad.checks.proof.outcome).toBe('verified');
    expect(bad.checks.mapping.outcome).toBe('invalid');
  }
});

const { inspectUntpDocument, verifyUntpCredential, DPP, DCC, DTE } = await loadUntpExchange();
const external: UntpReader = {
  issuer: reader.issuer, evaluationTime: reader.evaluationTime, documentLoader: reader.documentLoader,
  expected: { kind: DPP, version: '0.8.0', subjectIds: [reader.expected.passportId] },
  statusLists: [{ url: reader.statusListUrl, keyId: reader.statusKeyId, read: async () => fixture('active.json') }],
  authorise: async (request: { sha256: string }) => ({ sha256: request.sha256, evidenceRef: 'urn:example:evidence' }),
};

it('keeps sample inspection separate from verification and rejects duplicate members and unknown profiles', async () => {
  const value = decode(payload);
  const json = Buffer.from(JSON.stringify(value));
  const plain = await inspectUntpDocument(json, {});
  expect(plain.subjectIds).toEqual([reader.expected.passportId]);
  expect(plain).not.toHaveProperty('accepted');
  expect(plain.checks.vcSchema.outcome).toBe('indeterminate');
  expect((await verifyUntpCredential(external, json, {})).accepted).toBe(false);
  const duplicate = Buffer.from('{"type":[],' + json.toString().slice(1));
  expect((await inspectUntpDocument(duplicate, {})).checks.parse.outcome).toBe('invalid');
  for (const extra of [{ type: [DCC, DTE, 'VerifiableCredential'] }, { '@context': [value['@context'][0], 'https://unknown.example/'] }]) {
    const result = await inspectUntpDocument(Buffer.from(JSON.stringify({ ...value, ...extra })), {});
    expect(result.checks.type.outcome).toBe('unsupported');
  }
});

it('requires all schema pins in addition to issuer proof, authority, subject and fresh status', async () => {
  const result = await verifyUntpCredential(external, original, {});
  expect(result.accepted).toBe(false);
  expect(result).not.toHaveProperty('projection');
  expect(Buffer.from(result.bytes)).toEqual(original);
  expect(result.status).toBe('active');
  for (const check of [result.checks.proof, result.checks.issuerBinding, result.checks.authority, result.checks.subjectBinding]) {
    expect(check.outcome).toBe('verified');
  }
  const denied = await verifyUntpCredential({ ...external, authorise: async () => ({ evidenceRef: 'other', sha256: 'wrong' }) }, original, {});
  expect(denied.checks.authority.outcome).toBe('invalid');
  const revoked = await verifyUntpCredential({ ...external, statusLists: [{ ...external.statusLists[0], read: async () => fixture('revoked.json') }] }, original, {});
  expect(revoked.status).toBe('revoked');
});

it('checks did:webvh components before requesting history and preserves the complete issuer', async () => {
  const resolveHistory = vi.fn(async (id: string) => ({ document: { id }, versionId: 'v1' }));
  const resolve = (issuer: string) => resolveIssuer({ ...reader, issuer, resolveHistory, requireHistory: true });
  for (const suffix of ['scid', ':issuer.example:team', 'scid::team', 'scid:issuer.example:', 'scid:issuer.example#key',
    'scid:issuer.example?key', 'scid:issuer.example/branch', 'scid:bad host']) {
    await expect(resolve('did:webvh:' + suffix)).rejects.toThrow('Missing issuer history');
  }
  expect(resolveHistory).not.toHaveBeenCalled();
  for (const issuer of ['did:webvh:scid:issuer.example', 'did:webvh:scid:issuer.example%3A443:team:branch']) {
    const policy = await resolve(issuer);
    expect(resolveHistory).toHaveBeenLastCalledWith(issuer);
    expect(await policy.documentLoader(issuer)).toEqual({ document: { id: issuer } });
  }
});

it('never follows a credential URL and never treats history as an optional fallback', async () => {
  const read = vi.fn(async () => fixture('active.json'));
  const authorise = vi.fn(external.authorise);
  const policy = { ...external, authorise, statusLists: [{ ...external.statusLists[0], read }] };
  const unauthorised = await verifyUntpCredential({ ...policy, requireHistory: true }, original, {});
  expect(unauthorised.checks.issuerBinding.outcome).toBe('indeterminate');
  const corrupt = Buffer.from(original);
  corrupt[corrupt.length - 4] ^= 1;
  expect((await verifyUntpCredential(policy, corrupt, {})).accepted).toBe(false);
  expect(read).not.toHaveBeenCalled();
  expect(authorise).not.toHaveBeenCalled();
  const wrongUrl = await verifyUntpCredential({ ...policy, statusLists: [{ ...policy.statusLists[0], url: 'https://unknown.example/' }] }, original, {});
  expect(wrongUrl.checks.status.issues[0].code).toBe('status_untrusted');
  expect(read).not.toHaveBeenCalled();
});

it('rejects malformed and detached COSE objects before any key or list lookup', async () => {
  const loader = vi.fn(reader.documentLoader);
  for (const original of [Buffer.from('d2844040f640', 'hex'), Buffer.from('d28440a0f640', 'hex'), Buffer.from('d2', 'hex')]) {
    const result = await verifyUntpCredential({ ...external, documentLoader: loader }, original, {});
    expect(result.mediaType).toBe('application/vc+cose');
    expect(result.accepted).toBe(false);
    expect(result.checks.parse.outcome).toBe('invalid');
  }
  expect(loader).not.toHaveBeenCalled();
});
