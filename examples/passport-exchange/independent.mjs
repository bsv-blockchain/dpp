import { decode as decodeBase58 } from 'base58-universal';
// No DPP verifier or issuer imports. The caller supplies public documents and the evaluation time.
import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import jsonld from 'jsonld';
import { verifyCredential } from '@digitalbazaar/vc';
import { checkStatus } from '@digitalbazaar/vc-bitstring-status-list';
import { DataIntegrityProof } from '@digitalbazaar/data-integrity';
import { cryptosuite } from '@digitalbazaar/ecdsa-rdfc-2019-cryptosuite';
import { from, toJwk } from '@digitalbazaar/ecdsa-multikey';

// A second signature check using canonical N-Quads and Node's P-256 verifier.
async function checkRdfSignature(credential, documentLoader) {
  const { proof, ...claims } = credential;
  const { proofValue, ...options } = proof;
  const canonicalHash = async value => {
    const nquads = await jsonld.canonize(value, { algorithm: 'RDFC-1.0', format: 'application/n-quads', safe: true, documentLoader });
    return createHash('sha256').update(nquads).digest();
  };
  const data = Buffer.concat([await canonicalHash({ '@context': claims['@context'], ...options }), await canonicalHash(claims)]);
  const { document } = await documentLoader(proof.verificationMethod);
  const publicKey = createPublicKey({ format: 'jwk', key: await toJwk({ keyPair: await from(document) }) });
  assert.equal(proofValue[0], 'z');
  const signature = decodeBase58(proofValue.slice(1));
  return verify('sha256', data, { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature);
}

export async function independentStatus(credential, list, documentLoader, now) {
  const suite = new DataIntegrityProof({ cryptosuite });
  assert.equal(list.id, credential.credentialStatus.statusListCredential);
  assert.equal(list.issuer, credential.issuer.id ?? credential.issuer);
  assert.equal(credential.credentialStatus.statusPurpose, 'revocation');
  assert.ok(await checkRdfSignature(list, documentLoader));
  const proof = await verifyCredential({ credential: list, documentLoader, suite, now, maxClockSkew: 0 });
  assert.ok(proof.verified, proof.error?.message);
  // checkStatus does not forward a fixed evaluation time. Verify that exact list above, then read its bit.
  const result = await checkStatus({
    credential: { ...credential, issuer: list.issuer }, verifyBitstringStatusListCredential: false,
    documentLoader: async url => { assert.equal(url, list.id); return { document: list }; },
  });
  assert.ok(result.verified, result.error?.message);
  return result.results[0].status ? 'revoked' : 'active';
}

export async function independentW3c(bytes, list, documentLoader, now) {
  const credential = JSON.parse(Buffer.from(bytes).toString());
  const suite = new DataIntegrityProof({ cryptosuite });
  let status;
  const result = await verifyCredential({
    credential, documentLoader, suite, now, maxClockSkew: 0,
    async checkStatus() {
      status = await independentStatus(credential, list, documentLoader, now);
      return { verified: status === 'active' };
    },
  });
  const proof = await checkRdfSignature(credential, documentLoader);
  assert.equal(result.verified, proof && status === 'active', result.error?.message);
  return { proof, status };
}
