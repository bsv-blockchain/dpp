// Exercise both installed JavaScript readers with the same issuer and key.
import assert from 'node:assert/strict'
import { ECDH } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const reader = path => import(pathToFileURL(createRequire(path).resolve('@bsv/dpp-credentials')))

export async function checkDidConsumer(apiPath, legacyPath) {
  const candidate = await reader(apiPath)
  const legacy = await reader(legacyPath)
  const issuer = 'did:bsv:' + '11'.repeat(32)
  const versionId = '22'.repeat(32)
  const issuerKey = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
  const point = ECDH.convertKey(issuerKey, 'secp256k1', 'hex')
  const method = {
    id: '#issuer', controller: issuer, type: 'JsonWebKey2020',
    publicKeyJwk: { kty: 'EC', crv: 'secp256k1', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') },
  }
  const contentType = 'application/did+ld+json'
  const body = JSON.stringify({
    didDocument: { id: issuer, verificationMethod: [method], authentication: [method.id], assertionMethod: [method.id] },
    didDocumentMetadata: { versionId, method: { transaction_id: versionId } }, didResolutionMetadata: { contentType },
  })
  const options = network => ({
    origin: 'https://' + network + '.example',
    fetcher: async () => new Response(body, { headers: { 'content-type': contentType, 'x-did-bsv-network': network } }),
  })
  const untagged = await legacy.createDidBsvResolver(options('main'))(issuer)
  const main = await candidate.createDidBsvResolver(options('main'))(issuer)
  const test = JSON.parse(JSON.stringify(await candidate.createTestnetDidBsvResolver(options('test'))(issuer)))
  assert.equal(untagged.network, undefined)
  assert.equal(legacy.didBsvAuthorisesAssertion(untagged, issuer, issuerKey), true)
  assert.equal(legacy.didBsvAuthorisesAssertion(test, issuer, issuerKey), false)
  assert.equal(candidate.didBsvAuthorisesAssertion(untagged, issuer, issuerKey), false)
  assert.equal(candidate.testnetDidBsvAuthorisesAssertion(untagged, issuer, issuerKey), false)
  assert.equal(candidate.didBsvAuthorisesAssertion(main, issuer, issuerKey), true)
  assert.equal(candidate.didBsvAuthorisesAssertion(test, issuer, issuerKey), false)
  assert.equal(candidate.testnetDidBsvAuthorisesAssertion(test, issuer, issuerKey), true)
  assert.equal(candidate.testnetDidBsvAuthorisesAssertion(main, issuer, issuerKey), false)
}
