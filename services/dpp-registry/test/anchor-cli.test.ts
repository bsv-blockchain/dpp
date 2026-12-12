import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { signLifecycleClaim } from '@bsv/dpp-protocol'
import { LockingScript, PrivateKey, ProtoWallet, Transaction, UnlockingScript } from '@bsv/sdk'
import { MongoMemoryReplSet } from 'mongodb-memory-server-core'
import { publish } from '../src/publish.js'
import { MemoryStore, MongoStore, type Store } from '../src/store.js'
import type { PolicyFile } from '../src/policy.js'
import { now, sha256 } from '../src/util.js'
import { loadSchema, verify } from '../src/verify.js'

const fixture = JSON.parse(readFileSync(new URL('../../../fixtures/attestation-anchor-v1.json', import.meta.url), 'utf8'))
const id: string = fixture.anchor.attestationId
const broadcastAt = now()
const prepare = ['prepare', id]
const database = 'registry_anchor_test'

async function enrol(store: Store, body = fixture.claim, context = {}) {
  const { claim, result } = await verify(body, { now: now(), ...context })
  assert.ok(claim)
  return store.insert({ ...claim, admission: {
    receivedAt: now(), submitter: 'registered', policyId: 'sha256:' + '01'.repeat(32),
    reports: [result.report!], checks: result.checks,
  } })
}

function setup(t: TestContext, uri = 'unused') {
  const dir = mkdtempSync(join(tmpdir(), 'dpp-anchor-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const write = (name: string, value: string) => writeFileSync(join(dir, name), value, { mode: 0o600 })
  const policy: PolicyFile = {
    version: 1, database, publicEvidence: true, read: 'public', export: 'public', issuerKeys: {},
    submitters: [{
      id: 'registered', tokenSha256: sha256('test-token'),
      grants: [{ issuer: fixture.claim.issuer, subjects: [fixture.claim.passportId] }],
    }],
  }
  const configure = (changes: Partial<PolicyFile>) => write('policy.json', JSON.stringify({ ...policy, ...changes }))
  configure({})
  write('export.key', fixture.anchoringPrivateKey)
  write('cursor.key', '12'.repeat(32))
  write('mongo.url', uri)
  const env = { REGISTRY_MODE: 'persistent', REGISTRY_CONFIG_DIR: dir }
  const store = new MemoryStore()
  const run = (args: string[]) => publish(args, env, async () => store)
  const tx = new Transaction()
  tx.addInput({ sourceTXID: 'af'.repeat(32), sourceOutputIndex: 0, unlockingScript: new UnlockingScript() })
  tx.addOutput({ satoshis: 1, lockingScript: LockingScript.fromHex(fixture.lockingScript) })
  write('tx.hex', tx.toHex() + '\r\n')
  const attach = ['attach', id, join(dir, 'tx.hex'), broadcastAt, '--broadcast-txid', tx.id('hex')]
  return { attach, configure, env, policy, run, store, tx, write }
}

test('the CLI requires a specific action, persistent configuration and an explicit broadcast assertion', async t => {
  const { attach, run } = setup(t)
  for (const args of [[], ['prepare'], ['prepare', 'bad-id'], [...prepare, 'extra'], ['broadcast', id],
    attach.slice(0, 4), attach.slice(0, 5), attach.with(2, '--unexpected'), [...attach, '--extra'], [...attach.slice(0, 5), 'invalid']]) {
    await assert.rejects(run(args), /anchor-usage/)
  }
  await assert.rejects(publish(prepare, {}), /persistent-mode-required/)
  await assert.rejects(publish(prepare, { REGISTRY_MODE: 'demo' }), /persistent-mode-required/)
  await assert.rejects(run(attach.with(3, 'yesterday')), /time-invalid/)
  await assert.rejects(run(attach.with(3, '9999-12-01T00:00:00Z')), /broadcast-in-future/)
})

test('prepare is read-only and attach records a checked operator assertion exactly once', async t => {
  const { attach, run, store, tx, write } = setup(t)
  await assert.rejects(run(prepare), /not-found/)
  await enrol(store)
  const prepared = await run(prepare)
  assert.equal(prepared.broadcast, 'none')
  assert.equal(prepared.anchoredBy, fixture.anchor.anchoredBy)
  assert.deepEqual(prepared.outputs, [{ subject: fixture.claim.passportId, lockingScript: fixture.lockingScript }])
  assert.equal(await store.head(), 1)
  assert.equal((await store.find(id))?.anchor, undefined)
  await assert.rejects(run(attach.with(5, 'aa'.repeat(32))), /broadcast-txid-mismatch/)
  write('tx.hex', tx.toHex() + '\n\n')
  await assert.rejects(run(attach), /lowercase transaction hex/)
  write('tx.hex', tx.toHex() + '\n')
  assert.equal(await store.head(), 1)
  const attached = await run(attach)
  assert.equal(attached.broadcast, 'operator-asserted')
  assert.equal(attached.inclusion, 'unknown')
  assert.deepEqual(attached.outputs, [{ subject: fixture.claim.passportId, outputIndex: 0 }])
  assert.equal((await store.find(id))?.anchor?.recordId, tx.id('hex'))
  await assert.rejects(run(attach), /anchor-exists/)
  await assert.rejects(run(prepare), /anchor-exists/)
  assert.equal(await store.head(), 2)
})

test('permissions, active signing key and the retained bytes are checked again before either action', async t => {
  const { attach, configure, policy, run, store, write } = setup(t)
  await enrol(store)
  configure({ export: 'disabled' })
  await assert.rejects(run(prepare), /anchor-signing-disabled/)
  await assert.rejects(run(attach), /anchor-signing-disabled/)
  configure({ submitters: [{ ...policy.submitters[0]!, grants: [{ issuer: fixture.claim.issuer, subjects: ['other'] }] }] })
  await assert.rejects(run(prepare), /anchor-forbidden/)
  await assert.rejects(run(attach), /anchor-forbidden/)
  configure({})
  write('export.key', fixture.issuerPrivateKey)
  await assert.rejects(run(attach), /Unexpected/)
  write('export.key', '')
  await assert.rejects(run(prepare), /signing key/)
  assert.equal(await store.head(), 1)
})

test('the CLI refuses stored claims with an invalid signature even if the digest and grant agree', async t => {
  const { run, store } = setup(t)
  await enrol(store)
  const row = (await store.find(id))!
  const securedBytes = row.securedBytes.replace('Origin', 'Transfer')
  const digest = sha256(securedBytes)
  const attestationId = 'urn:sha256:' + digest
  await store.insert({ ...row, digest, attestationId, securedBytes, attestationType: 'Transfer' })
  await assert.rejects(run(['prepare', attestationId]), /anchor-claim-unverified/)
})

test('a new issuer key policy can block an earlier, correctly signed admission', async t => {
  const { configure, policy, run, store } = setup(t)
  const issuer = 'did:web:example.org'
  const issuerKeys = { [issuer]: fixture.claim.issuer }
  const signed = await signLifecycleClaim({ ...fixture.unsignedClaim, issuer, issuerKeyDid: fixture.claim.issuer },
    new ProtoWallet(PrivateKey.fromHex(fixture.issuerPrivateKey)))
  const { attestationId } = await enrol(store, signed, { issuerKeys })
  const submitters = [{ ...policy.submitters[0]!, grants: [{ issuer, subjects: [fixture.claim.passportId] }] }]
  configure({ submitters, issuerKeys })
  assert.equal((await run(['prepare', attestationId])).outputs.length, 1)
  configure({ submitters, issuerKeys: {} })
  await assert.rejects(run(['prepare', attestationId]), /anchor-claim-unverified/)
})

test('EPCIS publication requires the pinned schema and current grants over every bound subject', {
  skip: !process.env.DPP_GS1_ARTEFACTS_DIR,
}, async t => {
  const dir = process.env.DPP_GS1_ARTEFACTS_DIR!
  const { configure, env, policy, run, store } = setup(t)
  const name = new URL('../../../fixtures/vectors/dpp/epcis-lifecycle/v1.json', import.meta.url)
  const { input } = JSON.parse(readFileSync(name, 'utf8')).vectors
    .find(({ id }: { id: string }) => id === 'association-event-component-removed')
  const row = await enrol(store, { representation: 'dpp-epcis-lifecycle-json@1', claim: input.claim },
    { schemaCheck: await loadSchema(dir) })
  const grant = (subjects: string[]) => configure({
    submitters: [{ ...policy.submitters[0]!, grants: [{ issuer: row.issuer, subjects }] }],
  })
  const args = ['prepare', row.attestationId]
  grant(row.subjects.slice(0, 1))
  await assert.rejects(run(args), /anchor-forbidden/)
  grant(row.subjects)
  await assert.rejects(run(args), /schema-required/)
  const result = await publish(args, { ...env, DPP_GS1_ARTEFACTS_DIR: dir }, async () => store)
  assert.deepEqual(result.outputs.map(o => o.subject), row.subjects)
})

test('two CLI processes racing different receipts can attach only one transaction to a claim', {
  skip: !process.env.MONGOMS_SYSTEM_BINARY && process.env.REGISTRY_TEST_MONGO !== '1',
}, async t => {
  const set = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
  try {
    const uri = set.getUri()
    const { env, attach, tx, write } = setup(t, uri)
    const store = await MongoStore.open(uri, database)
    try {
      await enrol(store)
      const script = fileURLToPath(new URL('../src/publish.ts', import.meta.url))
      const run = async (args: string[]) => {
        const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', script, ...args], { env })
        return JSON.parse(stdout)
      }
      const prepared = await run(prepare)
      assert.equal(prepared.outputs[0].lockingScript, fixture.lockingScript)
      const other = Transaction.fromHex(tx.toHex())
      other.addOutput({ satoshis: 1, lockingScript: LockingScript.fromHex('51') })
      write('other.hex', other.toHex())
      const alternate = attach.with(2, join(env.REGISTRY_CONFIG_DIR, 'other.hex')).with(5, other.id('hex'))
      const attempts = await Promise.allSettled([run(attach), run(alternate)])
      const winner = attempts.findIndex(r => r.status === 'fulfilled')
      assert.ok(winner >= 0)
      const accepted = attempts[winner]!
      const refused = attempts[1 - winner]!
      assert.equal(accepted.status, 'fulfilled')
      assert.equal(refused.status, 'rejected')
      assert.match(refused.reason.message, /anchor-exists/)
      const recorded = winner === 0 ? tx : other
      assert.equal(accepted.value.recordId, recorded.id('hex'))
      await assert.rejects(run(attach), /anchor-exists/)
      await assert.rejects(run(alternate), /anchor-exists/)
      assert.equal((await store.find(id))?.anchor?.rawTransaction, recorded.toHex())
      assert.equal(await store.head(), 2)
    } finally {
      await store.close()
    }
  } finally {
    await set.stop()
  }
})

test('publication after key rotation requires every earlier anchor key before preparing or attaching', {
  skip: !process.env.MONGOMS_SYSTEM_BINARY && process.env.REGISTRY_TEST_MONGO !== '1',
}, async t => {
  const set = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
  const uri = set.getUri()
  t.after(() => set.stop())
  const { attach, configure, env, write } = setup(t, uri)
  const store = await MongoStore.open(uri, database)
  try {
    await enrol(store)
    await publish(attach, env)
    const first = await store.find(id)
    const signed = await signLifecycleClaim({ ...fixture.unsignedClaim, timestamp: '2026-09-05T00:01:00Z' },
      new ProtoWallet(PrivateKey.fromHex(fixture.issuerPrivateKey)))
    const next = await enrol(store, signed)
    const args = ['prepare', next.attestationId]
    const rotated = PrivateKey.fromRandom()
    write('export.key', rotated.toHex().padStart(64, '0'))
    await assert.rejects(publish(args, env), /earlier anchor key/)

    const history = { anchorKeys: [fixture.anchor.anchoredBy] }
    configure(history)
    const prepared = await publish(args, env)
    assert.equal(prepared.anchoredBy, rotated.toPublicKey().toString())
    assert.equal(prepared.action, 'prepare')
    const tx = new Transaction()
    tx.addInput({ sourceTXID: 'bc'.repeat(32), sourceOutputIndex: 1, unlockingScript: new UnlockingScript() })
    tx.addOutput({ satoshis: 1, lockingScript: LockingScript.fromHex(prepared.outputs[0]!.lockingScript) })
    write('tx.hex', tx.toHex())
    const receipt = attach.with(1, next.attestationId).with(5, tx.id('hex'))

    configure({})
    await assert.rejects(publish(receipt, env), /earlier anchor key/)
    assert.equal((await store.find(next.attestationId))?.anchor, undefined)
    assert.equal(await store.head(), 3)
    configure(history)
    await publish(receipt, env)
    assert.equal((await store.find(next.attestationId))?.anchor?.anchoredBy, prepared.anchoredBy)
    assert.deepEqual(await store.find(id), first)
    assert.equal(await store.head(), 4)
  } finally {
    await store.close()
  }
})
