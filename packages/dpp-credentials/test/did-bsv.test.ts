import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { PrivateKey, ProtoWallet } from '@bsv/sdk';
import { signLifecycleClaim, verifyPassportEvidence } from '@bsv/dpp-protocol';
import { createDidBsvResolver, didBsvAuthorisesAssertion } from '../src/index.js';

const did = 'did:bsv:' + 'a'.repeat(64);
const versionId = 'b'.repeat(64);
const revocation = 'c'.repeat(64);
const contentType = 'application/did+ld+json';
const headers = { 'content-type': contentType, 'x-did-bsv-network': 'main' };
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
  expect(await resolve(did)).toEqual({ ...active, versionId, historical: false, deactivated: false, pendingUpdate: false });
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
  expect(await resolve(did)).toEqual({ ...revoked, versionId, historical: false, deactivated: true, pendingUpdate: false });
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
