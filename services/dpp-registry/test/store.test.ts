import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { after, before, describe, type TestContext } from 'node:test'
import { signLifecycleClaim, type LifecycleClaim } from '@bsv/dpp-protocol'
import { LockingScript, PrivateKey, ProtoWallet, Transaction, UnlockingScript } from '@bsv/sdk'
import { MongoClient } from 'mongodb'
import { MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server-core'
import { readAnchor } from '../src/anchor.js'
import type { RecordInput, StoredRecord } from '../src/model.js'
import { MemoryStore, MongoStore, type FilterBy, type Store } from '../src/store.js'
import { instant, Problem, sha256 } from '../src/util.js'
import { loadSchema, verify } from '../src/verify.js'

const json = (path: string) => JSON.parse(readFileSync(new URL('../../../fixtures/' + path, import.meta.url), 'utf8'))
const fixture = json('attestation-anchor-v1.json')
const signer = new ProtoWallet(PrivateKey.fromHex(fixture.issuerPrivateKey))
const receivedAt = '2026-12-12T00:00:00Z'
const policyId = 'sha256:' + sha256('storage-test')
const mongo = Boolean(process.env.MONGOMS_SYSTEM_BINARY) || process.env.REGISTRY_TEST_MONGO === '1'

async function admission(body: object, schemaDir?: string): Promise<RecordInput> {
  const { claim, result } = await verify({ ...body }, {
    now: receivedAt, policyId, schemaCheck: schemaDir ? await loadSchema(schemaDir) : undefined,
  })
  assert.ok(claim, JSON.stringify(result.issues))
  return { ...claim, admission: {
    receivedAt, submitter: 'test', policyId, reports: result.report ? [result.report] : [], checks: result.checks,
  } }
}

async function signed(timestamp: string, changes: Partial<LifecycleClaim> = {}) {
  return admission(await signLifecycleClaim({ ...fixture.unsignedClaim, timestamp, ...changes }, signer))
}

function proof(row: RecordInput) {
  const tx = new Transaction()
  tx.addInput({ sourceTXID: 'ab'.repeat(32), sourceOutputIndex: 2, unlockingScript: new UnlockingScript() })
  tx.addOutput({ satoshis: 1, lockingScript: LockingScript.fromHex(fixture.lockingScript) })
  return readAnchor(row, tx.toHex(), fixture.anchor.anchoredBy, receivedAt)
}

async function scan(store: Store, snapshot: number, query: FilterBy = {}, after = 0) {
  const records: StoredRecord[] = []
  for await (const row of store.scan(query, snapshot, after)) records.push(row)
  return records
}

function problem(code: string, status = 409) {
  return (error: unknown) => error instanceof Problem && error.status === status && error.code === code
}

// Both backends must give the same results. With MongoDB the two handles use independent clients.
function contract(open: (t: TestContext) => Promise<[Store, Store]>) {
  test('concurrent duplicate and distinct admissions allocate one sequence per accepted claim', async t => {
    const [a, b] = await open(t)
    const common = await admission(fixture.claim)
    const unique = await Promise.all(Array.from({ length: 6 }, (_, i) => signed('2026-09-05T00:00:0' + (i + 1) + 'Z')))
    const attempts = unique.flatMap(row => [common, row, common])
    const writes = await Promise.allSettled(attempts.map((row, i) => (i % 2 ? a : b).insert(row)))
    const accepted = writes.filter(w => w.status === 'fulfilled').map(w => w.value)
    assert.equal(accepted.length, 1 + unique.length)
    for (const w of writes) if (w.status === 'rejected') assert.ok(problem('duplicate_attestation')(w.reason))
    const high = await b.head()
    assert.equal(high, accepted.length)
    const rows = await scan(a, high)
    assert.deepEqual(rows.map(r => r.sequence), Array.from({ length: high }, (_, i) => i + 1))
    assert.deepEqual(new Set(rows.map(r => r.attestationId)), new Set(attempts.map(r => r.attestationId)))
    assert.deepEqual(rows, accepted.sort((x, y) => x.sequence - y.sequence))
  })

  test('failed writes, collisions and duplicates roll back the sequence and leave the original intact', async t => {
    const [a, b] = await open(t)
    const first = await admission(fixture.claim)
    const next = await signed('2026-09-05T00:00:01Z')
    await assert.rejects(a.attach(first.attestationId, proof(first)), problem('not-found', 404))
    assert.equal(await b.head(), 0)
    const saved = await a.insert(first)
    await assert.rejects(b.insert(first), problem('duplicate_attestation'))
    await assert.rejects(b.insert({ ...next, attestationId: first.attestationId }), problem('credential_id_collision'))
    await assert.rejects(a.insert({ ...next, digest: first.digest }), /integrity/)
    assert.equal(await b.head(), 1)
    assert.equal(await a.find(next.attestationId), undefined)
    assert.deepEqual(await b.find(first.attestationId), saved)
    assert.equal((await b.insert(next)).sequence, 2)
  })

  test('a resumed snapshot hides later admissions and the single winning proof attachment', async t => {
    const [a, b] = await open(t)
    const row = await admission(fixture.claim)
    const evidence = proof(row)
    await a.insert(await signed('2026-09-05T00:00:01Z'))
    const saved = await a.insert(row)
    const snapshot = await b.head()
    const writes = await Promise.allSettled([a.attach(row.attestationId, evidence), b.attach(row.attestationId, evidence)])
    assert.equal(writes.filter(w => w.status === 'fulfilled').length, 1)
    for (const w of writes) if (w.status === 'rejected') assert.ok(problem('anchor-exists')(w.reason))
    assert.equal(await b.head(), snapshot + 1)
    assert.equal((await b.insert(await signed('2026-09-05T00:00:02Z'))).sequence, snapshot + 2)
    assert.deepEqual(await scan(a, snapshot, {}, 1), [saved])
    assert.deepEqual(await scan(b, snapshot + 1, {}, 1), [{ ...saved, anchor: evidence }])
    assert.deepEqual(await a.find(row.attestationId), { ...saved, anchor: evidence })
    assert.deepEqual((await scan(b, await b.head())).map(r => r.sequence), [1, 2, 4])
  })

  test('inclusive filters distinguish sub-millisecond instants while preserving admission order', async t => {
    const [a, b] = await open(t)
    const rows = [
      await signed('2026-09-04T23:00:00.0000002-01:00'),
      await signed('2026-09-05T00:00:00.000000100Z', { eventType: 'Transfer' }),
      await signed('2026-09-05T01:00:00.00000030+01:00', { passportId: 'urn:example:another' }),
      await signed('2026-09-05T00:00:00Z'),
    ]
    for (const row of rows) await a.insert(row)
    const matches = async (filter: FilterBy) => (await scan(b, 4, filter)).map(row => row.sequence)
    const from = instant('2026-09-05T00:00:00.0000001Z')
    const to = instant('2026-09-05T00:00:00.000000200Z')
    assert.deepEqual(await matches({ from, to }), [1, 2])
    assert.deepEqual(await matches({ from: to, to }), [1])
    assert.deepEqual(await matches({ to: from }), [2, 4])
    assert.deepEqual(await matches({ from: to }), [1, 3])
    const { passportId: subject, issuer } = fixture.claim
    assert.deepEqual(await matches({ subject }), [1, 2, 4])
    assert.deepEqual(await matches({ issuer, subject, type: 'Origin', representation: 'dpp-lifecycle-json-v1', from }), [1])
    assert.deepEqual(await matches({ issuer: 'did:web:another.example' }), [])
    assert.deepEqual(await matches({ representation: 'dpp-epcis-lifecycle-json@1' }), [])
  })

  test('one signed EPCIS admission is visible from either passport', { skip: !process.env.DPP_GS1_ARTEFACTS_DIR }, async t => {
    const [a, b] = await open(t)
    const { input } = json('vectors/dpp/epcis-lifecycle/v1.json').vectors
      .find(({ id }: { id: string }) => id === 'association-event-component-removed')
    const row = await admission({ representation: input.representation, claim: input.claim }, process.env.DPP_GS1_ARTEFACTS_DIR)
    const saved = await a.insert(row)
    assert.equal(row.subjects.length, 2)
    for (const subject of row.subjects) {
      assert.deepEqual(await scan(b, 1, { subject, representation: input.representation }), [saved])
    }
    assert.deepEqual(await scan(b, 1), [saved])
  })
}

describe('MemoryStore', () => contract(async () => {
  const store = new MemoryStore()
  return [store, store]
}))

describe('MongoStore', { skip: !mongo, concurrency: false }, () => {
  let set: MongoMemoryReplSet | undefined
  let uri: string
  let index = 0
  before(async () => {
    set = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    uri = set.getUri()
  })
  after(async () => { await set?.stop() })

  async function connect(t: TestContext, database: string) {
    const store = await MongoStore.open(uri, database)
    t.after(() => store.close())
    return store
  }

  contract(async t => {
    const database = 'registry_store_' + ++index
    return [await connect(t, database), await connect(t, database)]
  })

  test('synthetic torn projections, admission bytes and proof bytes fail closed', async t => {
    const database = 'registry_integrity'
    const store = await connect(t, database)
    const client = await new MongoClient(uri).connect()
    t.after(() => client.close())
    const rows = client.db(database).collection<{ _id: string, data: string, issuer: string, publication: { checksum: string } }>('attestations')
    const row = await admission(fixture.claim)
    const saved = await store.insert(row)
    await store.attach(row.attestationId, proof(row))
    const key = { _id: row.attestationId }
    const original = await rows.findOne(key)
    assert.ok(original)
    await rows.updateOne(key, { $set: { issuer: 'did:web:wrong.example' } })
    await assert.rejects(store.find(key._id), /integrity/)
    await assert.rejects(scan(store, 2), /integrity/)
    await rows.updateOne(key, { $set: { issuer: original.issuer, data: original.data + ' ' } })
    await assert.rejects(store.find(key._id), /integrity/)
    await rows.updateOne(key, { $set: { data: original.data, 'publication.checksum': '00'.repeat(32) } })
    await assert.rejects(store.find(key._id), /proof.*integrity/i)
    assert.deepEqual(await scan(store, 1), [saved])
  })

  test('startup rejects a counter ahead of or behind retained events and an unknown store version', async t => {
    const database = 'registry_counter'
    const store = await connect(t, database)
    const row = await admission(fixture.claim)
    await store.insert(row)
    await store.attach(row.attestationId, proof(row))
    const client = await new MongoClient(uri).connect()
    t.after(() => client.close())
    const counters = client.db(database).collection<{ _id: string, value: number, storeVersion: number }>('registry')
    await assert.rejects(MongoStore.open(uri, database, []), /earlier anchor key/)
    const checked = await MongoStore.open(uri, database, [fixture.anchor.anchoredBy])
    await checked.close()
    for (const value of [0, 1, 3, 42]) {
      await counters.updateOne({ _id: 'head' }, { $set: { value } })
      await assert.rejects(connect(t, database), /counter is inconsistent/)
    }
    await client.db(database).collection('attestations').deleteMany({})
    await assert.rejects(connect(t, database), /counter is inconsistent/)
    await counters.updateOne({ _id: 'head' }, { $set: { value: 2, storeVersion: 999 } })
    await assert.rejects(connect(t, database), /Unknown store version/)
  })

  test('a replica-set restart preserves committed rows, publications and old snapshot positions', async t => {
    const database = 'registry_restart'
    const row = await admission(fixture.claim)
    const evidence = proof(row)
    const original = await MongoStore.open(uri, database)
    try {
      await original.insert(row)
      await original.attach(row.attestationId, evidence)
    } finally {
      await original.close()
    }
    // Restart mongod on the same port and data directory without asking
    // the test harness to initialise or reconfigure the replica set again.
    const server = set?.servers[0]
    assert.ok(server)
    assert.ok(await server.stop({ doCleanup: false, force: false }))
    await server.start(true)
    const ready = new MongoClient(uri, { serverSelectionTimeoutMS: 15_000 })
    try { await ready.connect() } finally { await ready.close() }
    const reopened = await connect(t, database)
    assert.equal(await reopened.head(), 2)
    assert.deepEqual((await reopened.find(row.attestationId))?.anchor, evidence)
    const old = await scan(reopened, 1)
    assert.deepEqual(old.map(r => [r.attestationId, r.anchor]), [[row.attestationId, undefined]])
    assert.equal((await reopened.insert(await signed('2026-09-05T00:03:00Z'))).sequence, 3)
  })
})

test('MongoStore refuses a standalone deployment before accepting writes', { skip: !mongo }, async t => {
  const standalone = await MongoMemoryServer.create()
  t.after(async () => { await standalone.stop() })
  await assert.rejects(MongoStore.open(standalone.getUri(), 'registry_standalone'), /replica set required/)
})
