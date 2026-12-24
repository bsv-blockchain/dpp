import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { LockingScript, OP, PrivateKey, ProtoWallet, Transaction, UnlockingScript } from '@bsv/sdk';
import { signLifecycleClaim, verifyPassportEvidence } from '@bsv/dpp-protocol';
import {
  createDidBsvResolver, createTestnetDidBsvResolver, didBsvAuthorisesAssertion, testnetDidBsvAuthorisesAssertion,
} from '../src/index.js';

const did = 'did:bsv:' + 'a'.repeat(64);
const versionId = 'b'.repeat(64);
const revocation = 'c'.repeat(64);
const contentType = 'application/did+ld+json';
const headers = { 'content-type': contentType, 'x-did-bsv-network': 'main' };
const testOrigin = 'https://test-resolver.example';
const testHeaders = { ...headers, 'x-did-bsv-network': 'test' };
const active = {
  didDocument: { id: did },
  didResolutionMetadata: { contentType, blockHeight: 1000 },
  didDocumentMetadata: { versionId, method: { transaction_id: versionId } },
};
const revoked = {
  ...active,
  didDocumentMetadata: { versionId, deactivated: true, method: { transaction_id: revocation } },
  didResolutionMetadata: { contentType, error: 'deactivated' },
};

function reply(body: unknown, status = 200, responseHeaders: Record<string, string> = headers) {
  return vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status, headers: responseHeaders }));
}

it('reads the current mainnet document from BSVA and keeps both metadata objects', async () => {
  const fetcher = reply(active);
  const resolve = createDidBsvResolver({ fetcher });
  expect(fetcher).not.toHaveBeenCalled();
  expect(await resolve(did)).toEqual({ ...active, network: 'main', versionId, historical: false, deactivated: false, pendingUpdate: false });
  const [url, options] = fetcher.mock.calls[0];
  expect(String(url)).toBe('https://did.bsvblockchain.com/1.0/identifiers/' + did);
  expect(options).toMatchObject({ redirect: 'error', dispatcher: { dispatch: expect.any(Function) } });
  expect(new Headers(options?.headers).get('accept')).toBe(contentType);
});

it('selects a document transaction on a configured mainnet resolver and keeps subsequent deactivation visible', async () => {
  const fetcher = reply({ ...active, didDocumentMetadata: { ...active.didDocumentMetadata, deactivated: true } });
  const resolve = createDidBsvResolver({ origin: 'https://resolver.example/', fetcher });
  expect(await resolve(did, versionId)).toMatchObject({ historical: true, versionId, deactivated: true, pendingUpdate: false });
  expect(String(fetcher.mock.calls[0][0])).toBe('https://resolver.example/1.0/identifiers/' + did + '?versionId=' + versionId);
});

it('retains the last document on a current 410 and distinguishes its version from the revocation', async () => {
  const resolve = createDidBsvResolver({ fetcher: reply(revoked, 410) });
  expect(await resolve(did)).toEqual({ ...revoked, network: 'main', versionId, historical: false, deactivated: true, pendingUpdate: false });
});

it('reports the last mined document while an update is pending', async () => {
  const resolve = createDidBsvResolver({ fetcher: reply({ ...active, didDocumentMetadata: { ...active.didDocumentMetadata, pendingUpdate: true } }) });
  expect(await resolve(did)).toMatchObject({ versionId, pendingUpdate: true, deactivated: false });
});

it('rejects invalid bare identifiers and document selectors before dispatch', async () => {
  const fetcher = reply(active);
  const resolve = createDidBsvResolver({ fetcher });
  for (const invalid of ['did:web:issuer.example', did.slice(0, -1), did + 'f', did + '#subject-key', did + '/path', did + '?versionId=' + versionId, 'did:bsv:' + 'A'.repeat(64)]) {
    await expect(resolve(invalid)).rejects.toThrow('did:bsv');
  }
  for (const invalid of ['', versionId.toUpperCase(), versionId + '&versionTime=now']) {
    await expect(resolve(did, invalid)).rejects.toThrow('versionId');
  }
  expect(fetcher).not.toHaveBeenCalled();
});

it('accepts only public HTTPS origins and bounded retrieval settings', () => {
  for (const origin of ['http://resolver.example', 'https://user@resolver.example', 'https://127.0.0.1', 'https://resolver.example/path', 'https://resolver.example?q=1', 'https://resolver.example/#fragment']) {
    expect(() => createDidBsvResolver({ origin })).toThrow();
  }
  expect(() => createDidBsvResolver({ timeoutMs: 0 })).toThrow('limits');
  expect(() => createDidBsvResolver({ maxBytes: 1_048_577 })).toThrow('limits');
});

it('rejects the wrong network or response profile', async () => {
  for (const invalid of [{ 'content-type': contentType }, { ...headers, 'x-did-bsv-network': 'test' }, { ...headers, 'content-type': 'application/did-resolution' }]) {
    await expect(createDidBsvResolver({ fetcher: reply(active, 200, invalid) })(did)).rejects.toThrow();
  }
});

it('requires a dedicated public HTTPS testnet origin before dispatch', () => {
  const fetcher = reply(active, 200, testHeaders);
  for (const origin of ['', 'https://did.bsvblockchain.com', 'https://DID.BSVBLOCKCHAIN.COM.:443/',
    'http://resolver.example', 'https://localhost', 'https://127.0.0.1', 'https://user@resolver.example',
    testOrigin + '/path', testOrigin + '?id=1', testOrigin + '#fragment']) {
    expect(() => createTestnetDidBsvResolver({ origin, fetcher })).toThrow();
  }
  // @ts-expect-error Test JavaScript callers that omit the required origin.
  expect(() => createTestnetDidBsvResolver({ fetcher })).toThrow('HTTPS origin');
  const wrongForMain = { network: 'test', fetcher };
  const wrongForTest = { network: 'main', origin: testOrigin, fetcher };
  expect(() => createDidBsvResolver(wrongForMain)).toThrow('network');
  expect(() => createTestnetDidBsvResolver(wrongForTest)).toThrow('network');
  expect(fetcher).not.toHaveBeenCalled();
});

it('pins the testnet origin for current and historical requests and retains deactivation', async () => {
  const selected = { ...active, didDocumentMetadata: { ...active.didDocumentMetadata, deactivated: true } };
  const fetcher = reply(revoked, 410, testHeaders);
  fetcher.mockResolvedValueOnce(new Response(JSON.stringify(selected), { headers: testHeaders }));
  const options = { origin: testOrigin + '/', fetcher };
  const resolve = createTestnetDidBsvResolver(options);
  options.origin = 'https://another.example';
  expect(await resolve(did, versionId)).toMatchObject({ network: 'test', selection: 'historical', versionId, deactivated: true });
  expect(await resolve(did)).toEqual({ ...revoked, network: 'test', versionId, selection: 'current', deactivated: true, pendingUpdate: false });
  const endpoint = testOrigin + '/1.0/identifiers/' + did;
  expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([endpoint + '?versionId=' + versionId, endpoint]);
  expect(fetcher.mock.calls[0][1]).toMatchObject({ redirect: 'error', dispatcher: { dispatch: expect.any(Function) } });
});

it.each(['main', 'test'] as const)('requires exactly the %s network header without fallback', async expected => {
  const other = expected === 'main' ? 'test' : 'main';
  for (const network of [undefined, '', other, 'stn', expected + 'net', expected.toUpperCase(), expected + ', ' + expected, 'main, test']) {
    const responseHeaders: Record<string, string> = { 'content-type': contentType };
    if (network !== undefined) responseHeaders['X-DID-BSV-Network'] = network;
    const fetcher = reply(active, 200, responseHeaders);
    const resolve = expected === 'main' ? createDidBsvResolver({ fetcher }) : createTestnetDidBsvResolver({ origin: testOrigin, fetcher });
    await expect(resolve(did)).rejects.toThrow(expected + 'net');
    expect(fetcher).toHaveBeenCalledTimes(1);
  }
});

it('rejects mismatched identity, version and transaction evidence', async () => {
  const resolve = createDidBsvResolver({ fetcher: reply(active) });
  await expect(resolve(did, revocation)).rejects.toThrow('versionId');
  await expect(resolve('did:bsv:' + revocation)).rejects.toThrow('identifier');
  const issuance = did.slice('did:bsv:'.length);
  for (const didDocumentMetadata of [
    {}, { versionId: 'invalid' }, { versionId, method: { transaction_id: revocation } },
    { versionId: issuance, method: { transaction_id: issuance } },
  ]) {
    await expect(createDidBsvResolver({ fetcher: reply({ ...active, didDocumentMetadata }) })(did)).rejects.toThrow();
  }
});

it('rejects incomplete or contradictory resolution status, including deactivation in the wrong HTTP profile', async () => {
  for (const body of [
    null, active.didDocument, { ...active, didDocument: null }, { ...active, didResolutionMetadata: null },
    { ...active, didResolutionMetadata: { contentType, error: 'serviceUnavailable' } },
    ...[{ deactivated: true }, { deactivated: 'false' }, { pendingUpdate: null }].map(flags => ({
      ...active, didDocumentMetadata: { ...active.didDocumentMetadata, ...flags },
    })),
  ]) {
    await expect(createDidBsvResolver({ fetcher: reply(body) })(did)).rejects.toThrow();
  }
  await expect(createDidBsvResolver({ fetcher: reply(revoked, 410) })(did, versionId)).rejects.toThrow();
  for (const body of [
    { ...revoked, didResolutionMetadata: { contentType } },
    { ...revoked, didDocumentMetadata: { ...revoked.didDocumentMetadata, pendingUpdate: true } },
    { ...revoked, didDocumentMetadata: { ...revoked.didDocumentMetadata, deactivated: false } },
  ]) {
    await expect(createDidBsvResolver({ fetcher: reply(body, 410) })(did)).rejects.toThrow();
  }
});

it.each([206, 302, 400, 404, 500, 501, 502, 503])('never uses a document returned with HTTP %i', async status => {
  await expect(createDidBsvResolver({ fetcher: reply(active, status) })(did)).rejects.toThrow(String(status));
});

it('bounds the entire envelope and rejects duplicate JSON fields', async () => {
  await expect(createDidBsvResolver({ fetcher: reply(active), maxBytes: 128 })(did)).rejects.toThrow('size limit');
  const fetcher = async () => new Response('{"didDocument":null,' + JSON.stringify(active).slice(1), { headers });
  await expect(createDidBsvResolver({ fetcher })(did)).rejects.toThrow('Duplicate JSON key');
});

// The native fixture's signing root expressed as a public secp256k1 JWK.
const fixture = JSON.parse(readFileSync(new URL('../../../fixtures/attestation-anchor-v1.json', import.meta.url), 'utf8'));
const subject = {
  id: '#subject-key', controller: did, type: 'JsonWebKey2020',
  publicKeyJwk: {
    kty: 'EC', crv: 'secp256k1',
    x: 'FhfTjtjYZX2k1HYegFe8OW6p5LnSl3bUvglgFtvSUJs', y: 'RO_Z5XP72cNA4qH0MsCP8SYcgoc0FfNHqtb-Ms5f-kg',
  },
};
const document = {
  '@context': 'https://www.w3.org/ns/did/v1', id: did, verificationMethod: [subject],
  authentication: [subject.id], assertionMethod: [did + subject.id],
};

it('keeps identical DIDs and signing roots on separate networks even after serialisation', async () => {
  const body = { ...active, didDocument: document };
  const main = await createDidBsvResolver({ fetcher: reply(body) })(did);
  const resolveTest = createTestnetDidBsvResolver({ origin: testOrigin, fetcher: reply(body, 200, testHeaders) });
  const test = await resolveTest(did);
  expect(didBsvAuthorisesAssertion(main, did, fixture.issuerKey)).toBe(true);
  expect(testnetDidBsvAuthorisesAssertion(test, did, fixture.issuerKey)).toBe(true);
  // Older mainnet helpers require historical === false. Never produce this shape on testnet.
  expect(JSON.parse(JSON.stringify(test))).not.toHaveProperty('historical');
  expect(didBsvAuthorisesAssertion(JSON.parse(JSON.stringify(test)), did, fixture.issuerKey)).toBe(false);
  expect(testnetDidBsvAuthorisesAssertion(JSON.parse(JSON.stringify(main)), did, fixture.issuerKey)).toBe(false);
  expect(testnetDidBsvAuthorisesAssertion(JSON.parse(JSON.stringify({ ...test, historical: true })), did, fixture.issuerKey)).toBe(false);
  expect(didBsvAuthorisesAssertion(JSON.parse(JSON.stringify({ ...main, selection: 'historical' })), did, fixture.issuerKey)).toBe(false);
  const unlabelled = JSON.parse(JSON.stringify(test));
  delete unlabelled.network;
  expect(didBsvAuthorisesAssertion(unlabelled, did, fixture.issuerKey)).toBe(false);
  expect(testnetDidBsvAuthorisesAssertion(unlabelled, did, fixture.issuerKey)).toBe(false);
  expect(testnetDidBsvAuthorisesAssertion(await resolveTest(did, versionId), did, fixture.issuerKey)).toBe(false);
  expect(testnetDidBsvAuthorisesAssertion({ ...test, deactivated: true }, did, fixture.issuerKey)).toBe(false);
  expect(testnetDidBsvAuthorisesAssertion(test, did, '03' + fixture.issuerKey.slice(2))).toBe(false);
  expect(testnetDidBsvAuthorisesAssertion({ ...test, didDocument: { ...document, assertionMethod: [] } }, did, fixture.issuerKey)).toBe(false);
});

it('binds an independently permitted issuer to the root of a signed native claim through the policy', async () => {
  const resolve = createDidBsvResolver({ fetcher: reply({ ...active, didDocument: document }) });
  const claim = await signLifecycleClaim({ ...fixture.unsignedClaim, issuer: did, issuerKeyDid: fixture.claim.issuer },
    new ProtoWallet(PrivateKey.fromHex(fixture.issuerPrivateKey)));
  const report = await verifyPassportEvidence({ nativeClaims: [claim] }, { passportId: fixture.claim.passportId, source: 'request-context' }, {
    authority: {
      required: true, claimIssuers: [did],
      verify: async ({ identity, issuerKey }) => {
        const result = await resolve(identity);
        return issuerKey && didBsvAuthorisesAssertion(result, identity, issuerKey)
          ? { status: 'pass', evidenceRefs: [result.versionId] }
          : { status: 'fail', reasonCode: 'authority-unconfirmed' };
      },
    },
  });
  expect(report.checks.find(c => c.name === 'issuerAuthority')).toMatchObject({
    status: 'pass', evidenceRefs: expect.arrayContaining([versionId]),
  });
});

it('requires a current assertion grant for the exact issuer and public point', async () => {
  const resolve = createDidBsvResolver({ fetcher: reply({ ...active, didDocument: document }) });
  const current = await resolve(did);
  const matches = (didDocument: Record<string, unknown>) => didBsvAuthorisesAssertion({ ...current, didDocument }, did, fixture.issuerKey);
  expect(matches({ ...document, verificationMethod: [{ ...subject, id: did + '#auth' }], authentication: ['#auth'], assertionMethod: [subject] })).toBe(true);
  expect(matches({ ...document, assertionMethod: undefined })).toBe(false);
  expect(matches({ ...document, assertionMethod: [subject] })).toBe(false);
  expect(matches({ ...document, assertionMethod: ['#other'] })).toBe(false);
  expect(matches({ ...document, verificationMethod: [], authentication: [subject] })).toBe(false);
  expect(matches({ ...document, verificationMethod: [subject, { ...subject, id: did + subject.id }] })).toBe(false);
  expect(matches({ ...document, id: 'did:bsv:' + revocation })).toBe(false);
  for (const change of [{ crv: 'P-256' }, { y: subject.publicKeyJwk.y + '=' }, { x: 'invalid' }, { d: 'invalid' }]) {
    expect(matches({ ...document, verificationMethod: [{ ...subject, publicKeyJwk: { ...subject.publicKeyJwk, ...change } }] })).toBe(false);
  }
  expect(didBsvAuthorisesAssertion(current, did, '03' + fixture.issuerKey.slice(2))).toBe(false);
  expect(didBsvAuthorisesAssertion(current, did, '02' + 'ff'.repeat(32))).toBe(false);
  expect(didBsvAuthorisesAssertion(await resolve(did, versionId), did, fixture.issuerKey)).toBe(false);
  expect(didBsvAuthorisesAssertion({ ...current, deactivated: true }, did, fixture.issuerKey)).toBe(false);
  expect(didBsvAuthorisesAssertion({ ...current, pendingUpdate: true }, did, fixture.issuerKey)).toBe(true);
});

const requireTransaction = { sdk: { Transaction, OP, LockingScript } };

it('requires a transaction reader when strict mode is requested', () => {
  // @ts-expect-error An invalid JavaScript option must not silently downgrade the check.
  expect(() => createDidBsvResolver({ requireTransaction: true })).toThrow('SDK');
});

function transactionEvidence(doc: unknown, revoke?: string, marker = 'BSVDID') {
  const script = new LockingScript();
  const point = [...Buffer.from(fixture.issuerKey, 'hex')];
  if (revoke) script.writeOpCode(OP.OP_0);
  else script.writeOpCode(OP.OP_1).writeBin(point).writeBin(point).writeOpCode(OP.OP_2).writeOpCode(OP.OP_CHECKMULTISIG);
  script.writeOpCode(OP.OP_RETURN).writeBin([...Buffer.from(marker)]).writeBin([...Buffer.from('example')]);
  if (revoke) script.writeOpCode(OP.OP_3);
  else script.writeBin([...Buffer.from(JSON.stringify(doc))]);
  const tx = new Transaction();
  tx.addInput({ sourceTXID: revoke ?? did.slice(8), sourceOutputIndex: 0, unlockingScript: new UnlockingScript([]) });
  tx.addOutput({ satoshis: revoke ? 0 : 1, lockingScript: script });
  const method = { transaction_id: tx.id('hex'), transaction_raw: tx.toHex() };
  return {
    ...(revoke ? revoked : active), didDocument: doc,
    didDocumentMetadata: { method, versionId: revoke ?? method.transaction_id, deactivated: !!revoke },
  };
}

it('checks the document and exact publishing root independently of the subject on both networks', async () => {
  const publisher = PrivateKey.fromHex('01').toPublicKey();
  const point = Buffer.from(publisher.encode(false) as number[]);
  const key = { ...subject, id: '#publisher', publicKeyJwk: {
    ...subject.publicKeyJwk, x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url'),
  } };
  const body = transactionEvidence({ ...document, assertionMethod: [key] });
  const resolve = createDidBsvResolver({ requireTransaction, fetcher: reply(body) });
  const main = await resolve(did);
  expect(didBsvAuthorisesAssertion(main, did, publisher.toString())).toBe(true);
  expect(didBsvAuthorisesAssertion(main, did, fixture.issuerKey)).toBe(false);
  const test = await createTestnetDidBsvResolver({
    origin: testOrigin, requireTransaction, fetcher: reply(body, 200, testHeaders),
  })(did);
  expect(testnetDidBsvAuthorisesAssertion(test, did, publisher.toString())).toBe(true);
  const unrelated = transactionEvidence({ ...document, authentication: [key] });
  await expect(createDidBsvResolver({ requireTransaction, fetcher: reply(unrelated) })(did)).rejects.toThrow('subject');
});

it('checks a historical document separately from the revocation spending that document', async () => {
  const body = transactionEvidence(document);
  const version = body.didDocumentMetadata.versionId;
  body.didDocumentMetadata.deactivated = true;
  const old = await createDidBsvResolver({ requireTransaction, fetcher: reply(body) })(did, version);
  expect(old).toMatchObject({ historical: true, deactivated: true });
  expect(didBsvAuthorisesAssertion(old, did, fixture.issuerKey)).toBe(false);
  const gone = transactionEvidence(document, version);
  const current = await createDidBsvResolver({ requireTransaction, fetcher: reply(gone, 410) })(did);
  expect(current).toMatchObject({ historical: false, deactivated: true, versionId: version });
  gone.didDocumentMetadata.versionId = revocation;
  await expect(createDidBsvResolver({ requireTransaction, fetcher: reply(gone, 410) })(did)).rejects.toThrow();
});

it('refuses missing or substituted bytes, scripts, grants and unresolved methods in strict mode', async () => {
  const body = transactionEvidence(document);
  const wrongId = transactionEvidence(document);
  wrongId.didDocumentMetadata.method.transaction_id = wrongId.didDocumentMetadata.versionId = versionId;
  const extra = transactionEvidence(document);
  extra.didDocumentMetadata.method.transaction_raw += '00';
  for (const invalid of [
    active, wrongId, extra, transactionEvidence(document, undefined, 'BADTAG'),
    { ...body, didDocument: { ...document, assertionMethod: [] } },
    transactionEvidence({ ...document, assertionMethod: ['#missing'] }),
    transactionEvidence({ ...document, verificationMethod: [subject, subject] }),
  ]) {
    await expect(createDidBsvResolver({ requireTransaction, fetcher: reply(invalid) })(did)).rejects.toThrow();
  }
});
