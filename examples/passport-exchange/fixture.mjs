// Fixed public facts. All signing keys are ephemeral, for this offline example only.
import { generateKeyPairSync, sign } from 'node:crypto';
import { generate } from '@digitalbazaar/ecdsa-multikey';
import { createExternalDocumentLoader, DID_V1_CONTEXT, MULTIKEY_V1_CONTEXT } from '@bsv/dpp-credentials/exchange';

export const issuer = 'did:web:issuer.example';
export const scope = {
  issuer, network: 'testnet', nativeIssuer: 'urn:example:native-issuer:1',
  statusKeyId: issuer + '#di', statusListUrl: 'https://issuer.example/status/passports',
};
export const issuedAt = '2026-12-01T12:00:00Z';
export const revokedAt = '2026-12-01T12:10:00Z';
export const evaluationTime = '2026-12-01T12:15:00Z';
export const validUntil = '2027-12-01T12:00:00Z';
export const passportId = 'https://id.example.org/01/09520123456788/21/SERIAL-0001';
export const passports = ['r1', 'r2'].map((revision, i) => ({
  passportId, revision, productName: i ? 'Demonstration module, revised label' : 'Demonstration module',
}));
export const production = {
  issuerName: 'Demonstration manufacturer',
  countryCode: 'AU', facility: { id: 'https://issuer.example/facilities/1', name: 'Example plant' },
  category: { schemeId: 'https://issuer.example/categories', schemeName: 'Example catalogue', code: 'M', name: 'Modules' },
};

export async function testKeys(issuer = scope.issuer) {
  const di = await generate({ id: issuer + '#di', controller: issuer, curve: 'P-256' });
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
  const jose = {
    id: issuer + '#jose', algorithm: 'ES256K',
    async sign({ data }) { return sign('sha256', data, { key: privateKey, dsaEncoding: 'ieee-p1363' }); },
  };
  const did = {
    '@context': [DID_V1_CONTEXT, MULTIKEY_V1_CONTEXT], id: issuer,
    verificationMethod: [
      await di.export({ publicKey: true }),
      { id: jose.id, type: 'JsonWebKey', controller: issuer, publicKeyJwk: publicKey.export({ format: 'jwk' }) },
    ],
    assertionMethod: [di.id, jose.id],
  };
  return { did, di: di.signer(), jose };
}

export function policy(did) {
  const documents = new Map([[issuer, did]]);
  for (const key of did.verificationMethod) documents.set(key.id, { '@context': MULTIKEY_V1_CONTEXT, ...key });
  return {
    ...scope, documentLoader: createExternalDocumentLoader(documents),
    // Test-only grant. Real operators check authenticated callers and independent issuer evidence.
    async authorise(q) {
      const key = q.profile === 'untp-0.8.0-jose@1' ? issuer + '#jose' : scope.statusKeyId;
      if (q.network !== scope.network || q.nativeIssuer !== scope.nativeIssuer || q.issuer !== issuer || q.keyId !== key ||
          q.statusListUrl !== scope.statusListUrl || q.statusKeyId !== scope.statusKeyId) return;
      if (q.operation !== 'publish' && !passports.some(p => p.passportId === q.passportId && p.revision === q.revision)) return;
      return { ...q, evidenceRef: 'urn:example:authority:testnet:1' };
    },
  };
}
