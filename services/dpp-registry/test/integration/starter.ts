import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { KeyDeriver, LockingScript, MerklePath, Transaction, UnlockingScript } from '@bsv/sdk'
import { parseEpcisLifecycleClaim } from '@bsv/dpp-credentials/epcis-lifecycle'
import { buildScripts, readAnchor } from '../../src/anchor.js'
import { createRegistry } from '../../src/http.js'
import type { SecuredClaim } from '../../src/model.js'
import { demoPolicy } from '../../src/policy.js'
import { MemoryStore } from '../../src/store.js'
import { loadSchema } from '../../src/verify.js'

const root = process.env.DPP_STARTER_ROOT
const gs1 = process.env.DPP_GS1_ARTEFACTS_DIR
if (!root || !gs1) throw new Error('Set DPP_STARTER_ROOT and DPP_GS1_ARTEFACTS_DIR or run scripts/test-starter.sh')
const starter = (name: string) => import(pathToFileURL(join(root, 'apps/api/src', name + '.ts')).href)
const { startDevIndex } = await starter('dev-index')
const { IndexClient } = await starter('index-client')
const { Claims } = await starter('claims')
const { readPassportClaims, eventSchemaCheck } = await starter('lifecycle')
const { MemoryStore: StarterStore } = await starter('store')

interface Fixture {
  id: string
  input: { claim: string }
  expected: { digest_hex: string, attestation_id: string, bound_passports: string[] }
}
const vectors = new URL('../../../../fixtures/vectors/dpp/epcis-lifecycle/v1.json', import.meta.url)
const { vectors: fixtures } = JSON.parse(readFileSync(vectors, 'utf8')) as { vectors: Fixture[] }

// Use a distinct synthetic source per claim. Only the loopback development
// index sees this BEEF. No wallet, broadcaster or header source is involved.
async function syntheticTransaction(claim: SecuredClaim, signer: KeyDeriver, sequence: number) {
  const scripts = await buildScripts(claim, signer.identityKey, {
    async createSignature({ data, protocolID, keyID, counterparty }) {
      const key = signer.derivePrivateKey(protocolID, keyID, counterparty)
      return { signature: key.sign(data).toDER() as number[] }
    },
  })
  const source = new Transaction()
  source.addOutput({ lockingScript: LockingScript.fromHex('51'), satoshis: 1000 + sequence })
  source.merklePath = MerklePath.fromCoinbaseTxidAndHeight(source.id('hex'), 800000 + sequence)
  const tx = new Transaction()
  tx.addInput({ sourceTransaction: source, sourceOutputIndex: 0, unlockingScript: new UnlockingScript() })
  for (const { lockingScript } of scripts) tx.addOutput({ lockingScript: LockingScript.fromHex(lockingScript), satoshis: 1 })
  return tx
}

test('public starter submits exact signed claims, then fresh readers discover every bound passport', async t => {
  const policy = demoPolicy()
  const signer = new KeyDeriver(policy.signer!)
  const store = new MemoryStore()
  const schemaCheck = await loadSchema(gs1)
  const server = createRegistry({ policy, store, schemaCheck })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    await once(server, 'close')
    await store.close()
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const registry = { url: 'http://127.0.0.1:' + address.port }
  const index = await startDevIndex({ publisherKey: signer.identityKey, network: 'test' })
  t.after(() => index.close())
  const client = new Claims({ store: new StarterStore(), registry })

  const read = (passport: string, configured = true) => readPassportClaims(passport, {
    store: new StarterStore(), index: new IndexClient({ url: index.url }),
    schemaCheck: eventSchemaCheck(gs1), registry: configured ? registry : undefined,
  })

  for (const id of ['object-event-commissioning', 'association-event-component-removed']) {
    const v = fixtures.find(item => item.id === id)!
    const { digest_hex: digest, attestation_id: attestationId, bound_passports: subjects } = v.expected
    const bytes = v.input.claim
    const signed = parseEpcisLifecycleClaim(bytes)
    const input = {
      id, attestationId, digest, bytes, boundPassports: subjects, passportId: subjects[0],
      claimFormat: signed.claimFormat, issuer: signed.issuer, issuedBy: signed.issuer, createdAt: signed.issuedAt,
      eventId: signed.event.eventID, eventType: signed.event.type,
    }
    const first = await client.submit({ ...input })
    assert.equal(first.registry.status, 202, first.registry.detail)
    assert.equal(first.registry.accepted, true)
    assert.equal(first.registry.attestationId, attestationId)
    const again = await client.submit({ ...input })
    assert.equal(again.registry.status, 409)
    assert.equal(again.registry.accepted, false)

    const held = await store.find(attestationId)
    assert.ok(held)
    assert.equal(held.securedBytes, bytes)
    assert.equal(held.anchor, undefined)
    assert.deepEqual(held.admission.reports.map(report => report.expectedSubject.passportId), subjects)
    for (const subject of subjects) {
      const list = await fetch(registry.url + '/attestations?' + new URLSearchParams({ subject }))
      assert.equal(list.status, 200)
      const { items } = await list.json() as { items: { attestationId: string, passportId: string, anchored: boolean }[] }
      assert.equal(items.length, 1)
      assert.equal(items[0]!.attestationId, attestationId)
      assert.equal(items[0]!.passportId, subject)
      assert.equal(items[0]!.anchored, false)
      assert.deepEqual((await read(subject)).lifecycle, [])
    }

    const tx = await syntheticTransaction(held, signer, held.sequence)
    const deliver = (token?: string) => fetch(index.url + '/submit', {
      method: 'POST', body: Uint8Array.from(tx.toAtomicBEEF()),
      headers: {
        'Content-Type': 'application/octet-stream', 'X-Topics': '["tm_attestation"]',
        ...(token && { Authorization: 'Bearer ' + token }),
      },
    })
    const unauthorised = await deliver()
    assert.equal(unauthorised.status, 401)
    await unauthorised.arrayBuffer()
    const admitted = await deliver(index.submitToken)
    assert.equal(admitted.status, 200, await admitted.text())
    assert.equal(admitted.headers.get('x-admission'), 'tm_attestation=admitted')
    const anchor = readAnchor(held, tx.toHex(), signer.identityKey, new Date().toISOString())
    assert.deepEqual(anchor.outputs.map(output => output.subject), subjects)
    await store.attach(attestationId, anchor)

    for (const subject of subjects) {
      const withoutRegistry = await read(subject, false)
      assert.equal(withoutRegistry.lifecycle[0].held, false)
      assert.equal(withoutRegistry.lifecycle[0].participation, 'not-established')
      const fresh = await read(subject)
      assert.equal(fresh.discovery.index, 'asked', fresh.discovery.indexDetail)
      assert.equal(fresh.discovery.registry, 'configured')
      assert.equal(fresh.lifecycle.length, 1)
      const item = fresh.lifecycle[0]
      assert.deepEqual(item.foundBy, ['anchor'])
      assert.equal(item.held, true, item.unavailable)
      assert.equal(item.attestationId, attestationId)
      assert.equal(item.digest, digest)
      assert.equal(item.participation, 'item')
      assert.deepEqual(item.boundPassports, subjects)
      assert.equal(item.anchors, subjects.length)
      for (const check of ['signature', 'productBinding', 'eventStructure', 'eventSemantics', 'anchorCommitment']) {
        assert.equal(item.findings[check].status, 'pass', check)
      }
      assert.equal(item.findings.authority.status, 'unavailable')
      assert.equal(item.findings.inclusion.status, 'unknown')
    }
  }
})
