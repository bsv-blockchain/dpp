import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { retractOutput } from '../src/retraction.js'
import type { ComparisonHistory } from '../src/comparisonHistory.js'
import { Engine } from '@bsv/overlay'
import { Beef, LockingScript, MerklePath, Transaction, UnlockingScript } from '@bsv/sdk'
import { MongoClient, type Db } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  AttestationLookupService, AttestationTopicManager, buildCapabilities, DppLookupService, DppTopicManager,
  MongoAttestationStorage, MongoDppStorage, MongoOverlayStorage, MongoUoraAnchorStorage,
  UoraAnchorLookupService, UoraAnchorTopicManager,
} from '../src/lib.js'
import { compareHoldings, monitor } from '../src/comparison.js'
import { ANCHOR_V3_FIXTURE as legacy } from './anchor-v3-fixture.js'
import { runComparison } from '../src/comparisonCommand.js'
import { startOverlayService } from '../src/index.js'
import { fundingTx, newNode } from './helpers.js'
import { makeHistory, trust } from './shutdown/lifecycle.js'

let server: MongoMemoryServer
let client: MongoClient
let left: Db
let right: Db
const source = 'https://source.example'
const settings = { exportAvailable: false, networkOracleConfigured: false, at: new Date() }
const primary = buildCapabilities(settings)
const secondary = buildCapabilities({ ...settings, syncPeers: [source], syncLegacy: true })
const check = (capabilities = secondary, history?: ComparisonHistory) => compareHoldings({ db: left, capabilities: primary, url: source },
  { db: right, capabilities, url: 'https://second.example' }, history)

async function node(db: Db) {
  const records = new MongoDppStorage(db)
  const storage = new MongoOverlayStorage(db)
  await records.ensureReady()
  await storage.ensureIndexes()
  return new Engine({
    tm_dpp: new DppTopicManager(trust.publisherKeys[0], { managedAcceptance: true, admittedOutputs: storage }),
    tm_attestation: new AttestationTopicManager(trust.authority.anchoringServices),
    tm_uora_dpp: new UoraAnchorTopicManager([legacy.anchoredBy]),
  }, {
    ls_dpp: new DppLookupService(records),
    ls_attestation: new AttestationLookupService(new MongoAttestationStorage(db)),
    ls_uora_dpp: new UoraAnchorLookupService(new MongoUoraAnchorStorage(db)),
  }, storage, 'scripts only')
}

beforeAll(async () => {
  server = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1', args: ['--nounixsocket'] } })
  client = new MongoClient(server.getUri())
  await client.connect()
}, 120_000)

let pair = 0
beforeEach(() => {
  pair++
  left = client.db('source' + pair)
  right = client.db('replica' + pair)
})

afterAll(async () => {
  await client?.close()
  await server?.stop()
}, 60_000)

async function fixture() {
  const { states, anchor } = await makeHistory()
  const historical = new Transaction()
  historical.addInput({ sourceTransaction: fundingTx(), sourceOutputIndex: 0, unlockingScript: new UnlockingScript([]) })
  historical.addOutput({ satoshis: 1, lockingScript: LockingScript.fromHex(legacy.lockingScript) })
  historical.merklePath = MerklePath.fromCoinbaseTxidAndHeight(historical.id('hex'), 800_012)
  const a = await node(left)
  const b = await node(right)
  const replay = async (engine: Engine) => {
    for (const [topic, txs] of Object.entries({ tm_dpp: states, tm_attestation: [anchor], tm_uora_dpp: [historical] })) {
      for (const tx of txs) {
        const result = await engine.submit({ beef: tx.toBEEF(), topics: [topic] })
        expect(result[topic].outputsToAdmit).toEqual([0])
      }
    }
  }
  return { a, b, states, anchor, historical, replay }
}

async function endpoints(run: (env: NodeJS.ProcessEnv) => Promise<void>) {
  const firstNode = newNode()
  const service = await startOverlayService(firstNode.engine, { host: '127.0.0.1', port: 0, components: firstNode.components })
  const url = 'http://127.0.0.1:' + service.port
  const secondNode = newNode()
  const second = await startOverlayService(secondNode.engine, { host: '127.0.0.1', port: 0,
    components: { ...secondNode.components, sync: { peers: [url], legacy: true, intervalMs: 60_000 } } })
  try {
    const env = { MONGO_URL: server.getUri(), MONGO_DB: left.databaseName, PUBLIC_URL: url,
      REPLICA_MONGO_URL: server.getUri(), REPLICA_MONGO_DB: right.databaseName, REPLICA_URL: 'http://127.0.0.1:' + second.port }
    await run(env)
  } finally {
    await service.close()
    await second.close()
  }
}

describe('the three retained index topics', () => {
  it('enforces the pull policy even when all three inventories agree', async () => {
    const { a, b, replay } = await fixture()
    await replay(a)
    await replay(b)
    const mismatch = async (change: (doc: typeof secondary) => void, issue: string) => {
      const doc = structuredClone(secondary)
      change(doc)
      const result = await check(doc)
      expect(result.topics.every(t => t.history.equal && t.current.equal)).toBe(true)
      expect(result.issues).toContain(issue)
      expect(result.ok).toBe(false)
    }
    await mismatch(d => { d.profiles[0].options!.syncIntervalMs = d.limits.syncIntervalMs = 0 }, 'replica-interval')
    await mismatch(d => { d.limits.syncIntervalMs = 90_000 }, 'replica-interval')
    await mismatch(d => {
      delete d.limits.syncIntervalMs
      delete d.profiles[0].options!.syncIntervalMs
    }, 'replica-interval')
    await mismatch(d => { d.profiles[0].options!.gasp = false }, 'replica-sync')
    await mismatch(d => { d.profiles[0].options!.peers = ['https://another.example'] }, 'replica-sync')
    await mismatch(d => { d.profiles.push(d.profiles[0]) }, 'replica-sync')
    await mismatch(d => { d.implementation.sourceRevision = 'unknown' }, 'implementation')
    await mismatch(d => { d.profiles[0].options!.syncLegacy = 'true' }, 'legacy-sync')
    expect((await check()).ok).toBe(true)
  })

  it('requires the local baseline and schema-valid revisions as part of the pull policy', async () => {
    for (const patch of [{ baselineId: 'different' }, { baselineId: undefined }, { sourceRevision: 'unknown' }]) {
      const leftDoc = { ...primary, implementation: { ...primary.implementation, ...patch } }
      const rightDoc = { ...secondary, implementation: { ...secondary.implementation, ...patch } }
      const result = await compareHoldings({ db: left, capabilities: leftDoc, url: source },
        { db: right, capabilities: rightDoc, url: 'https://second.example' })
      expect(result.revisionKnown).toBe(false)
      expect(result.issues).toContain('implementation')
    }
  })

  it('binds a single private store receipt to the retained pair and both outpoint sets', async () => {
    const { a, b, states, anchor, replay } = await fixture()
    await replay(a)
    await replay(b)
    const directory = mkdtempSync(join(tmpdir(), 'compare-receipt-'))
    try {
      await endpoints(async settings => {
        const env: NodeJS.ProcessEnv = { ...settings, COMPARE_STATE_FILE: join(directory, 'state') }
        const compact = { ...env, COMPARE_RECEIPT: '1' }
        for (const change of [{ COMPARE_INTERVAL_MS: '2000' }, { COMPARE_INITIALISE: '1' }, { COMPARE_STATE_FILE: '' },
          { COMPARE_RECEIPT: 'yes' }, { COMPARE_RETRACTION: 'unknown' }]) {
          await expect(runComparison({ ...compact, ...change })).rejects.toThrow('COMPARE_RECEIPT')
        }
        const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
        await runComparison({ ...env, COMPARE_INITIALISE: '1' }, report => {
          expect(report.receipt).toBeUndefined()
          expect(report.result?.topics[0]).not.toHaveProperty('inventory')
        })
        const original = readFileSync(env.COMPARE_STATE_FILE!, 'utf8')
        const saved = JSON.parse(original)
        for (const field of ['MONGO_URL', 'REPLICA_MONGO_URL']) {
          const other = env[field]!.replace('127.0.0.1', 'localhost')
          expect(other).not.toBe(env[field])
          await expect(runComparison({ ...compact, [field]: other })).rejects.toThrow('comparison state')
          expect(readFileSync(env.COMPARE_STATE_FILE!, 'utf8')).toBe(original)
        }
        // Old checkpoints omitted seed addresses. Even with a valid checksum they cannot identify the pair.
        const legacyFile = join(directory, 'legacy')
        const legacy = { format: saved.format, scope: hash([env.PUBLIC_URL, env.MONGO_DB, env.REPLICA_URL, env.REPLICA_MONGO_DB]),
          alerting: saved.alerting, entries: saved.entries }
        const previous = JSON.stringify({ ...legacy, checksum: hash(legacy) }) + '\n'
        writeFileSync(legacyFile, previous, { mode: 0o600 })
        await expect(runComparison({ ...compact, COMPARE_STATE_FILE: legacyFile })).rejects.toThrow('comparison state')
        expect(readFileSync(legacyFile, 'utf8')).toBe(previous)
        const points = states.map(tx => tx.id('hex') + '.0')
        let scope: string | undefined
        expect(await runComparison(compact, ({ receipt }) => {
          const { checksum, ...body } = receipt!
          scope = body.scope
          expect(saved.scope).toBe(body.scope)
          expect(checksum).toBe(hash(body))
          expect(body.scope).toBe(hash([[env.PUBLIC_URL, new URL(env.MONGO_URL!).host, env.MONGO_DB],
            [env.REPLICA_URL, new URL(env.REPLICA_MONGO_URL!).host, env.REPLICA_MONGO_DB]]))
          expect(body.ok).toBe(true)
          expect(body.bases).toEqual([env.PUBLIC_URL, env.REPLICA_URL])
          expect(body.startedAt <= body.at).toBe(true)
          expect(body.topics.map(t => t.topic)).toEqual(['tm_dpp', 'tm_attestation', 'tm_uora_dpp'])
          expect(body.topics[0].history).toEqual(Array(2).fill({ count: points.length, sha256: hash([...points].sort()) }))
          expect(body.topics[0].current).toEqual(Array(2).fill({ count: 1, sha256: hash(points.slice(-1)) }))
          for (const privateValue of [env.MONGO_URL!, env.MONGO_DB!, env.REPLICA_MONGO_DB!, ...points]) {
            expect(JSON.stringify(body)).not.toContain(privateValue)
          }
        })).toBe(true)
        anchor.merklePath = undefined
        for (const db of [left, right]) await new MongoOverlayStorage(db).updateTransactionBEEF(anchor.id('hex'), anchor.toBEEF())
        expect(await runComparison(compact, ({ receipt }) => {
          expect(receipt).toMatchObject({ scope, ok: false, event: 'alert' })
          expect(receipt!.topics[1]).toMatchObject({ topic: 'tm_attestation', drift: false, loss: true })
          expect(JSON.stringify(receipt)).not.toContain(anchor.id('hex'))
        })).toBe(false)
      })
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('alerts while a replica is stalled, clears after replay and catches divergence behind identical tips', async () => {
    const { a, b, states, anchor, historical, replay } = await fixture()
    expect((await check()).issues).toContain('empty')
    await replay(a)
    const events: string[] = []
    const rounds: unknown[] = []
    const stop = new AbortController()
    await monitor(history => check(secondary, history), 1, async report => {
      events.push(report.event)
      rounds.push(report)
      if (events.length === 1) {
        expect(report.result?.topics.map(t => [t.topic, t.history.left, t.current.left, t.current.right])).toEqual([
          ['tm_dpp', 3, 1, 0], ['tm_attestation', 1, 1, 0], ['tm_uora_dpp', 1, 1, 0],
        ])
        await replay(b)
      } else stop.abort()
    }, stop.signal)
    expect(events).toEqual(['alert', 'recovered'])
    expect((await check()).ok).toBe(true)
    await endpoints(async env => {
      const reports: string[] = []
      expect(await runComparison(env, event => { reports.push(event.event) })).toBe(true)
      expect(reports).toEqual(['equal'])
      await expect(runComparison({ ...env, REPLICA_MONGO_DB: left.databaseName })).rejects.toThrow('distinct')
      await expect(runComparison({ ...env, COMPARE_INTERVAL_MS: '100' })).rejects.toThrow('COMPARE_INTERVAL_MS')
    })
    const compound = new MerklePath(800_012, [[
      { offset: 0, hash: historical.id('hex'), txid: true }, { offset: 1, hash: 'aa'.repeat(32), txid: true },
      { offset: 2, hash: 'bb'.repeat(32), txid: true }, { offset: 3, hash: 'cc'.repeat(32), txid: true },
    ]])
    const replacePath = async (db: Db, path: MerklePath) => {
      const beef = Beef.fromBinary(historical.toBEEF())
      beef.bumps[0] = path
      await new MongoOverlayStorage(db).updateTransactionBEEF(historical.id('hex'), beef.toBinary())
    }
    const single = compound.extract([historical.id('hex')])
    delete single.path[0][1].txid
    expect(compound.toHex()).not.toEqual(single.toHex())
    await replacePath(left, compound)
    await replacePath(right, single)
    expect((await check()).topics[2].current.equal).toBe(true)
    await replacePath(right, MerklePath.fromCoinbaseTxidAndHeight('ab'.repeat(32), 800_012))
    expect((await check()).topics[2].invalidRight).toEqual([historical.id('hex') + '.0'])
    await replacePath(right, single)
    const old = { ...secondary, implementation: { ...secondary.implementation, version: '0.0.1' } }
    const disclosure = await check({ ...old, implementation: { ...old.implementation, secret: 'do-not-log' } } as typeof old)
    expect(disclosure.issues).toContain('implementation')
    expect(JSON.stringify(disclosure)).not.toContain('do-not-log')
    expect((await check(buildCapabilities({ ...settings, syncPeers: [source] }))).issues).toContain('legacy-sync')
    const first = states[0].id('hex') + '.0'
    await right.collection('dppRecords').deleteOne({ txid: states[0].id('hex') })
    await right.collection('overlayOutputs').deleteOne({ txid: states[0].id('hex') })
    const behind = await check()
    expect(behind.ok).toBe(false)
    expect(behind.topics[0]).toMatchObject({
      history: { left: 3, right: 2, missingRight: [first] }, current: { left: 1, right: 1, changed: [], missingRight: [] },
    })
    await right.collection('attestationAnchorsV1').updateOne({}, { $set: { digest: 'aa'.repeat(32) } })
    await right.collection('overlayTransactions').updateOne({ txid: historical.id('hex') }, { $set: { beef: 'AA==' } })
    const damaged = await check()
    expect(damaged.topics[1].current.changed).toEqual([anchor.id('hex') + '.0'])
    expect(damaged.topics[2].invalidRight).toEqual([historical.id('hex') + '.0'])
    expect(JSON.stringify(damaged)).not.toContain(legacy.subject)
    if (process.env.DPP_COMPARISON_REPORT) {
      const evidence = { format: 'dpp-comparison-test@1', synthetic: true, rounds, behind, damaged }
      writeFileSync(process.env.DPP_COMPARISON_REPORT, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    }
  }, 60_000)

  it('checks both local page ranges, chronology and signed selectors even when the peers agree', async () => {
    const { a, b, states, replay } = await fixture()
    await replay(a)
    await replay(b)
    const services = secondary.services.filter(name => name !== 'ls_uora_dpp')
    expect((await check({ ...secondary, services })).issues).toContain('tm_uora_dpp:unsupported')
    const records = new MongoDppStorage(right)
    const counters = right.collection<{ _id: string; value: number }>('dppCounters')
    const rows = right.collection('dppRecords')
    const { passportId } = (await rows.findOne({}))!
    await records.ensureReady()
    const page = async () => records.findPage({ passportId }, { after: 0, upTo: await records.highestSequence() }, 10)
    expect(await page()).toHaveLength(3)
    const { value } = (await counters.findOneAndDelete({ _id: 'dppRecords' }))!
    expect(await page()).toHaveLength(0)
    expect((await check()).topics[0].invalidRight).toHaveLength(3)
    expect(await counters.countDocuments()).toBe(0)
    await counters.insertOne({ _id: 'dppRecords', value: value + 10 })
    await rows.updateMany({}, { $inc: { sequence: 10 } })
    expect((await check()).ok).toBe(true)
    const genesis = { txid: states[0].id('hex') }
    for (const sequence of [0, 12, 13.5, 14]) {
      await rows.updateOne(genesis, { $set: { sequence } })
      expect((await check()).issues).toContain('tm_dpp:invalid')
    }
    await rows.updateOne(genesis, { $set: { sequence: 11 } })
    await rows.updateMany({}, [{ $set: { sequence: { $subtract: [24, '$sequence'] } } }])
    expect((await check()).issues).toContain('tm_dpp:invalid')
    await rows.updateMany({}, [{ $set: { sequence: { $subtract: [24, '$sequence'] } } }])
    expect((await check()).ok).toBe(true)
    for (const db of [left, right]) {
      await db.collection('attestationAnchorsV1').updateOne({}, { $set: { digest: 'aa'.repeat(32) } })
      for (const name of ['dppRecords', 'overlayOutputs']) await db.collection(name).deleteOne(genesis)
      await db.collection('uoraAnchors').deleteMany({})
      await db.collection('overlayOutputs').deleteMany({ topic: 'tm_uora_dpp' })
    }
    const lost = await check()
    expect(lost.topics.every(t => t.history.equal && t.current.equal)).toBe(true)
    expect(lost.issues).toEqual(expect.arrayContaining(['tm_dpp:invalid', 'tm_attestation:invalid', 'tm_uora_dpp:empty']))
  })

  it('keeps evidence and an undelivered recovery across independent runs, including equal-count replacements', async () => {
    const { a, b, states, anchor, historical, replay } = await fixture()
    await replay(a)
    const directory = mkdtempSync(join(tmpdir(), 'index-check-'))
    const path = join(directory, 'state')
    try {
      await endpoints(async settings => {
        const env = { ...settings, COMPARE_STATE_FILE: path }
        const events: string[] = []
        const observe = (report: { event: string }) => { events.push(report.event) }
        await expect(runComparison(env, observe)).rejects.toThrow('comparison state')
        const initial = { ...env, COMPARE_INITIALISE: '1' }
        expect(await runComparison(initial, observe)).toBe(false)
        expect(statSync(path).mode & 0o777).toBe(0o600)
        const first = readFileSync(path, 'utf8')
        expect(first).not.toContain('mongodb')
        expect(first).not.toContain('127.0.0.1')
        expect(first).not.toContain(legacy.subject)
        await expect(runComparison(initial, observe)).rejects.toThrow('comparison state')
        await expect(runComparison({ ...env, MONGO_DB: 'different' }, observe)).rejects.toThrow('comparison state')
        writeFileSync(path, first.replace('true', 'false'))
        await expect(runComparison(env, observe)).rejects.toThrow('comparison state')
        writeFileSync(path, first)
        await replay(b)
        await expect(runComparison(env, report => {
          expect(report.event).toBe('recovered')
          throw new Error('interrupted')
        })).rejects.toThrow('interrupted')
        expect(await runComparison(env, observe)).toBe(true)
        expect(await runComparison(env, observe)).toBe(true)
        expect(events).toEqual(['alert', 'recovered', 'equal'])
        // Losing a previously held path on both sides is different from never having it.
        const pathProof = anchor.merklePath
        anchor.merklePath = undefined
        for (const db of [left, right]) await new MongoOverlayStorage(db).updateTransactionBEEF(anchor.id('hex'), anchor.toBEEF())
        expect((await check()).ok).toBe(true)
        expect(await runComparison(env, report => {
          expect(report.result?.topics[1].retention.left.lostProof).toEqual([anchor.id('hex') + '.0'])
          expect(report.result?.topics[1].retention.right.lostProof).toEqual([anchor.id('hex') + '.0'])
        })).toBe(false)
        anchor.merklePath = pathProof
        for (const db of [left, right]) await new MongoOverlayStorage(db).updateTransactionBEEF(anchor.id('hex'), anchor.toBEEF())
        expect(await runComparison(env, observe)).toBe(true)
        const firstId = states[0].id('hex') + '.0'
        await expect(runComparison({ ...env, COMPARE_RETRACTION: firstId }, observe)).rejects.toThrow('comparison state')
        // Replace one historical anchor by another with the same script and a different outpoint on both sides.
        const priorId = historical.id('hex')
        const replacement = Transaction.fromHex(historical.toHex())
        replacement.lockTime = 42
        replacement.merklePath = MerklePath.fromCoinbaseTxidAndHeight(replacement.id('hex'), 800_013)
        for (const [db, engine] of [[left, a], [right, b]] as const) {
          await db.collection('overlayOutputs').deleteMany({ topic: 'tm_uora_dpp' })
          await db.collection('uoraAnchors').deleteMany({})
          const admission = await engine.submit({ beef: replacement.toBEEF(), topics: ['tm_uora_dpp'] })
          expect(admission.tm_uora_dpp.outputsToAdmit).toEqual([0])
        }
        expect((await check()).ok).toBe(true)
        expect(await runComparison(env, report => {
          const topic = report.result?.topics[2]
          expect(topic?.history).toMatchObject({ left: 1, right: 1, equal: true })
          expect(topic?.retention.right.missing).toEqual([priorId + '.0'])
          expect(topic?.retention.left.missing).toEqual([priorId + '.0'])
        })).toBe(false)
        writeFileSync(path + '.pending', 'other writer')
        expect(await runComparison(env, report => { expect(report.error).toBe('comparison-unavailable') })).toBe(false)
        expect(readFileSync(path + '.pending', 'utf8')).toBe('other writer')
      })
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('requires explicit reconciliation after both operators retract an unproved tip', async () => {
    const { a, b, states, replay } = await fixture()
    const last = states.at(-1)!
    last.merklePath = undefined
    await replay(a)
    await replay(b)
    const directory = mkdtempSync(join(tmpdir(), 'index-retraction-'))
    try {
      await endpoints(async settings => {
        const env: NodeJS.ProcessEnv = { ...settings, COMPARE_STATE_FILE: join(directory, 'state') }
        const events: string[] = []
        const observe = (report: { event: string }) => { events.push(report.event) }
        const acknowledgement = { ...env, COMPARE_RETRACTION: last.id('hex') + '.0' }
        expect(await runComparison({ ...env, COMPARE_INITIALISE: '1' }, observe)).toBe(true)
        expect(await runComparison(acknowledgement, observe)).toBe(false)
        for (const [db, engine] of [[left, a], [right, b]] as const) {
          await retractOutput({ storage: new MongoOverlayStorage(db), records: new MongoDppStorage(db),
            lookupServices: engine.lookupServices, txid: last.id('hex'), outputIndex: 0, topic: 'tm_dpp', reason: 'test' })
          expect(await runComparison(env, observe)).toBe(false)
        }
        expect(await runComparison(acknowledgement, observe)).toBe(true)
        expect(await runComparison(env, observe)).toBe(true)
        expect(events).toEqual(['equal', 'alert', 'alert', 'alert', 'recovered', 'equal'])
        await expect(runComparison(acknowledgement, observe)).rejects.toThrow('comparison state')
      })
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('alerts on unavailable inputs without logging database credentials', async () => {
    const alerts: unknown[] = []
    const ok = await monitor(async () => { throw new Error('secret') }, 0, report => { alerts.push(report) })
    expect(ok).toBe(false)
    expect(alerts).toEqual([expect.objectContaining({ event: 'alert', error: 'comparison-unavailable' })])
    expect(JSON.stringify(alerts)).not.toContain('secret')
  })
})
