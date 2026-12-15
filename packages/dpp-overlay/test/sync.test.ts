import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InMemoryOverlayStorage } from '../src/engineStorage.js'
import { parseSyncPeers, startPeerSynchronisation, syncSettingsFromEnvironment, type SyncConfiguration, type SyncRound } from '../src/sync.js'

/**
 * The reconciliation after a round (sync.ts): the SDK moves the checkpoint to
 * the newest offered output before fetching any, skips a graph that fails,
 * and a lineage lost that way never returned. Here a stand-in peer offers
 * outputs, a stand-in engine does what the SDK does to the checkpoint, and
 * the storage says what arrived.
 */
const HOST = '127.0.0.1'
const TXID_A = 'aa'.repeat(32)
const TXID_B = 'bb'.repeat(32)
let server: Server | undefined
afterEach(async () => {
  await new Promise<void>((resolve) => (server == null ? resolve() : server.close(() => resolve())))
  server = undefined
  vi.unstubAllEnvs()
})

async function peerOffering(offered: Record<string, Array<{ txid: string; outputIndex: number; score: number }>>): Promise<{ base: string; requests: Array<{ topic: string; since: number }> }> {
  const requests: Array<{ topic: string; since: number }> = []
  server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => { body += chunk.toString('utf8') })
    request.on('end', () => {
      const topic = String(request.headers['x-bsv-topic'] ?? '')
      const { since } = JSON.parse(body) as { since: number }
      requests.push({ topic, since })
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify({ since: 0, UTXOList: (offered[topic] ?? []).filter((o) => o.score >= since) }))
    })
  })
  await new Promise<void>((resolve) => server!.listen(0, HOST, resolve))
  return { base: `http://${HOST}:${(server.address() as AddressInfo).port}`, requests }
}

function admitted(storage: InMemoryOverlayStorage, txid: string, topic: string): Promise<void> {
  return storage.insertOutput({ txid, outputIndex: 0, outputScript: [0x51], satoshis: 1, topic, spent: false, outputsConsumed: [], consumedBy: [] } as never)
}

describe('configured sync peers', () => {
  it('requires an explicit request and a named source for a startup rescan', () => {
    vi.stubEnv('SYNC_PEERS', 'https://a.example')
    vi.stubEnv('SYNC_RESCAN', '')
    expect(syncSettingsFromEnvironment().rescan).toBe(false)
    vi.stubEnv('SYNC_RESCAN', '0')
    expect(syncSettingsFromEnvironment().rescan).toBe(false)
    vi.stubEnv('SYNC_RESCAN', 'true')
    expect(() => syncSettingsFromEnvironment()).toThrow('SYNC_RESCAN')
    vi.stubEnv('SYNC_RESCAN', '1')
    expect(syncSettingsFromEnvironment().rescan).toBe(true)
    vi.stubEnv('SYNC_PEERS', '')
    vi.stubEnv('SYNC_DISCOVERY', 'ship')
    expect(() => syncSettingsFromEnvironment()).toThrow('SYNC_PEERS')
  })

  it('normalises HTTPS endpoints and refuses unsupported peer URLs', () => {
    expect(parseSyncPeers('https://a.example/,https://a.example')).toEqual(['https://a.example'])
    for (const url of ['http://a.example', 'https://user@a.example', 'https://a.example/?q=1', 'https://a.example/#a']) {
      expect(() => parseSyncPeers(url)).toThrow('SYNC_PEERS')
    }
  })
})

describe('reconciliation after a synchronisation round', () => {
  it('can recover an older output behind a saved checkpoint once, then resume incremental pulls', async () => {
    const storage = new InMemoryOverlayStorage()
    const peer = await peerOffering({ tm_dpp: [{ txid: TXID_A, outputIndex: 0, score: 40 }] })
    await storage.updateLastInteraction(peer.base, 'tm_dpp', 100)
    const observed: number[] = []
    const engine = { startGASPSync: async () => {
      const since = await storage.getLastInteraction(peer.base, 'tm_dpp')
      observed.push(since)
      if (since <= 40) await admitted(storage, TXID_A, 'tm_dpp')
      await storage.updateLastInteraction(peer.base, 'tm_dpp', 110)
    } }
    const start = (rescan?: boolean) => startPeerSynchronisation(engine, {
      intervalMs: 0, peers: [peer.base], log: () => {},
      reconcile: { fetchImpl: fetch, storage, topics: ['tm_dpp'], rescan },
    })
    const normal = start()
    await normal.runOnce()
    normal.stop()
    expect(await storage.findOutput(TXID_A, 0, 'tm_dpp')).toBeFalsy()
    const recovery = start(true)
    expect((await recovery.runOnce()).reconciliation?.[0]).toMatchObject({ offered: 1, missing: 0 })
    expect(await storage.findOutput(TXID_A, 0, 'tm_dpp')).toBeTruthy()
    await recovery.runOnce()
    recovery.stop()
    expect(observed).toEqual([100, 0, 110])
    expect(peer.requests.map(r => r.since)).toEqual(observed)
  })

  it('rescans only configured topics and named peers, including a peer first selected on a later round', async () => {
    const storage = new InMemoryOverlayStorage()
    const peer = await peerOffering({})
    const found = 'https://discovered.example'
    const topics = ['tm_dpp', 'tm_attestation', 'tm_uora_dpp']
    for (const p of [peer.base, found]) {
      for (const topic of [...topics, 'other']) await storage.updateLastInteraction(p, topic, 100)
    }
    const sync = startPeerSynchronisation({ startGASPSync: async () => {} }, {
      intervalMs: 0, peers: [peer.base], log: () => {},
      plan: async round => Object.fromEntries(topics.map(topic => [topic, round === 1 ? [found] : [found, peer.base]])),
      reconcile: { storage, topics, rescan: true, fetchImpl: async () => Response.json({ UTXOList: [] }) },
    })
    await sync.runOnce()
    expect(await storage.getLastInteraction(peer.base, 'tm_dpp')).toBe(100)
    await sync.runOnce()
    for (const topic of topics) {
      expect(await storage.getLastInteraction(found, topic)).toBe(100)
      expect(await storage.getLastInteraction(peer.base, topic)).toBe(0)
    }
    expect(await storage.getLastInteraction(peer.base, 'other')).toBe(100)
    sync.stop()
  })

  it('keeps a failed rescan request pending until the checkpoint write succeeds', async () => {
    const peer = await peerOffering({})
    const storage = new InMemoryOverlayStorage()
    await storage.updateLastInteraction(peer.base, 'tm_dpp', 80)
    vi.spyOn(storage, 'updateLastInteraction').mockRejectedValueOnce(new Error('write unavailable'))
    const warnings: string[] = []
    const sync = startPeerSynchronisation({ startGASPSync: async () => {} }, {
      intervalMs: 0, peers: [peer.base], log: () => {}, warn: message => warnings.push(message),
      reconcile: { storage, topics: ['tm_dpp'], rescan: true, fetchImpl: fetch },
    })
    await sync.runOnce()
    expect(warnings.join(' ')).toContain('write unavailable')
    expect(await storage.getLastInteraction(peer.base, 'tm_dpp')).toBe(80)
    await sync.runOnce()
    expect(await storage.getLastInteraction(peer.base, 'tm_dpp')).toBe(0)
    sync.stop()
  })

  it('holds the checkpoint at the earliest offered output that did not arrive, so the next round offers it again', async () => {
    const storage = new InMemoryOverlayStorage()
    const peer = await peerOffering({ tm_dpp: [{ txid: TXID_A, outputIndex: 0, score: 40 }, { txid: TXID_B, outputIndex: 0, score: 60 }] })
    // What the SDK does: the checkpoint moves to the newest output listed, whatever arrived.
    const engine = { startGASPSync: async () => { await storage.updateLastInteraction(peer.base, 'tm_dpp', 100) } }
    const warnings: string[] = []
    const sync = startPeerSynchronisation(engine, {
      intervalMs: 0, peers: [peer.base], log: () => {}, warn: (line) => warnings.push(line),
      reconcile: { fetchImpl: fetch, storage, topics: ['tm_dpp'], maxAttempts: 3 },
    })
    const first = await sync.runOnce()
    expect(first.ok).toBe(true)
    expect(first.reconciliation).toEqual([{ peer: peer.base, topic: 'tm_dpp', offered: 2, missing: 2, heldAt: 40, abandoned: [], partial: false }])
    expect(await storage.getLastInteraction(peer.base, 'tm_dpp')).toBe(40)
    expect(peer.requests).toEqual([{ topic: 'tm_dpp', since: 0 }])
    expect(warnings.some((w) => w.includes('2 of 2 outputs offered') && w.includes('held at 40'))).toBe(true)

    // The first arrives; the checkpoint is held at the second.
    await admitted(storage, TXID_A, 'tm_dpp')
    const second = await sync.runOnce()
    expect(second.reconciliation?.[0]).toMatchObject({ offered: 2, missing: 1, heldAt: 60 })
    expect(await storage.getLastInteraction(peer.base, 'tm_dpp')).toBe(60)
    expect(peer.requests[1]).toEqual({ topic: 'tm_dpp', since: 40 })

    // Everything arrived: the SDK's checkpoint stands and nothing is held.
    await admitted(storage, TXID_B, 'tm_dpp')
    const third = await sync.runOnce()
    expect(third.reconciliation?.[0]).toMatchObject({ offered: 1, missing: 0 })
    expect(third.reconciliation?.[0].heldAt).toBeUndefined()
    expect(await storage.getLastInteraction(peer.base, 'tm_dpp')).toBe(100)
    sync.stop()
  })

  it('leaves an output behind after maxAttempts rounds and says so once, so a refused state is not asked for for ever', async () => {
    const storage = new InMemoryOverlayStorage()
    const peer = await peerOffering({ tm_dpp: [{ txid: TXID_A, outputIndex: 0, score: 40 }] })
    const engine = { startGASPSync: async () => { await storage.updateLastInteraction(peer.base, 'tm_dpp', 100) } }
    const warnings: string[] = []
    const sync = startPeerSynchronisation(engine, {
      intervalMs: 0, peers: [peer.base], log: () => {}, warn: (line) => warnings.push(line),
      reconcile: { fetchImpl: fetch, storage, topics: ['tm_dpp'], maxAttempts: 2 },
    })
    expect((await sync.runOnce()).reconciliation?.[0]).toMatchObject({ missing: 1, heldAt: 40, abandoned: [] })
    expect(await storage.getLastInteraction(peer.base, 'tm_dpp')).toBe(40)
    expect((await sync.runOnce()).reconciliation?.[0]).toMatchObject({ missing: 0, abandoned: [`${TXID_A}.0`] })
    expect(await storage.getLastInteraction(peer.base, 'tm_dpp')).toBe(100)
    expect(warnings.filter((w) => w.includes('left behind after 2 rounds'))).toHaveLength(1)
    sync.stop()
  })

  it('checks every configured topic, and a peer that cannot be read is a warning and not a failed round', async () => {
    const storage = new InMemoryOverlayStorage()
    const peer = await peerOffering({ tm_attestation: [{ txid: TXID_B, outputIndex: 0, score: 7 }] })
    const engine = { startGASPSync: async () => {} }
    const warnings: string[] = []
    const sync = startPeerSynchronisation(engine, {
      intervalMs: 0, peers: [peer.base, 'http://127.0.0.1:1'], log: () => {}, warn: (line) => warnings.push(line),
      reconcile: { fetchImpl: fetch, storage, topics: ['tm_dpp', 'tm_attestation'] },
    })
    const round = await sync.runOnce()
    expect(round.ok).toBe(true)
    expect(round.reconciliation).toEqual([
      { peer: peer.base, topic: 'tm_dpp', offered: 0, missing: 0, abandoned: [], partial: false },
      { peer: peer.base, topic: 'tm_attestation', offered: 1, missing: 1, abandoned: [], partial: false },
    ])
    // Nothing to hold below: the checkpoint was already 0.
    expect(await storage.getLastInteraction(peer.base, 'tm_attestation')).toBe(0)
    expect(warnings.filter((w) => w.includes('could not read what http://127.0.0.1:1 offered'))).toHaveLength(2)
    sync.stop()
  })

  it('does nothing without reconciliation settings, exactly as before', async () => {
    const engine = { startGASPSync: async () => {} }
    const sync = startPeerSynchronisation(engine, { intervalMs: 0, peers: ['http://127.0.0.1:1'], log: () => {}, warn: () => {} })
    const round = await sync.runOnce()
    expect(round.ok).toBe(true)
    expect(round.reconciliation).toBeUndefined()
    sync.stop()
  })

  it('asks for an output left behind again once its wait is over, doubling the wait each time, and forgets it once it arrives', async () => {
    const storage = new InMemoryOverlayStorage()
    const peer = await peerOffering({ tm_dpp: [{ txid: TXID_A, outputIndex: 0, score: 40 }] })
    const engine = { startGASPSync: async () => { await storage.updateLastInteraction(peer.base, 'tm_dpp', 100) } }
    const logs: string[] = []
    const warnings: string[] = []
    const sync = startPeerSynchronisation(engine, {
      intervalMs: 0, peers: [peer.base], log: (line) => logs.push(line), warn: (line) => warnings.push(line),
      reconcile: { fetchImpl: fetch, storage, topics: ['tm_dpp'], maxAttempts: 1, retryAfterRounds: 2, maxRetryAfterRounds: 3 },
    })
    // Round 1 leaves it behind; rounds 2 waits; round 3 asks again from its score and leaves it behind again, for longer.
    expect((await sync.runOnce()).reconciliation?.[0]).toMatchObject({ offered: 1, abandoned: [`${TXID_A}.0`] })
    expect((await sync.runOnce()).reconciliation?.[0]).toMatchObject({ offered: 0, abandoned: [] })
    expect((await sync.runOnce()).reconciliation?.[0]).toMatchObject({ offered: 1, abandoned: [`${TXID_A}.0`] })
    expect(warnings.filter((w) => w.includes('left behind after 1 rounds'))).toHaveLength(2)
    expect(warnings.some((w) => w.endsWith('asked for again in 2 rounds'))).toBe(true)
    expect(warnings.some((w) => w.endsWith('asked for again in 3 rounds'))).toBe(true)
    expect(logs.filter((l) => l.includes(`asking ${peer.base} again for 1 output left behind for tm_dpp`))).toHaveLength(1)
    // It arrives meanwhile; round 6 asks again, finds it held and forgets it.
    await admitted(storage, TXID_A, 'tm_dpp')
    await sync.runOnce()
    await sync.runOnce()
    expect((await sync.runOnce()).reconciliation?.[0]).toMatchObject({ offered: 1, missing: 0, abandoned: [] })
    expect(peer.requests.map((r) => r.since)).toEqual([0, 100, 40, 100, 100, 40])
    expect(await storage.getLastInteraction(peer.base, 'tm_dpp')).toBe(100)
    // Nothing left to ask for: a later round starts where the SDK left it.
    await sync.runOnce()
    expect(peer.requests.at(-1)?.since).toBe(100)
    sync.stop()
  })

  it('takes each round\'s peers from a plan, writes them into the engine and checks exactly those', async () => {
    const storage = new InMemoryOverlayStorage()
    const peer = await peerOffering({ tm_dpp: [{ txid: TXID_A, outputIndex: 0, score: 5 }] })
    const engine = { syncConfiguration: { tm_dpp: false, tm_attestation: false } as SyncConfiguration, startGASPSync: async () => {} }
    const finished: SyncRound[] = []
    const plans = [{ tm_dpp: [peer.base, 'http://127.0.0.1:1'], tm_attestation: [] }]
    const sync = startPeerSynchronisation(engine, {
      intervalMs: 0, peers: [], log: () => {}, warn: () => {},
      reconcile: { fetchImpl: fetch, storage, topics: ['tm_dpp', 'tm_attestation'] },
      plan: async () => {
        const next = plans.shift()
        if (next == null) throw new Error('the trackers are down')
        return next
      },
      afterRound: (round) => finished.push(round),
    })
    const round = await sync.runOnce()
    expect(engine.syncConfiguration).toEqual({ tm_dpp: [peer.base, 'http://127.0.0.1:1'], tm_attestation: false })
    expect(round.peers).toEqual({ tm_dpp: [peer.base, 'http://127.0.0.1:1'], tm_attestation: [] })
    expect(round.reconciliation).toEqual([{ peer: peer.base, topic: 'tm_dpp', offered: 1, missing: 1, abandoned: [], partial: false }])
    expect(round.unreachable).toEqual(['http://127.0.0.1:1'])
    expect(finished).toEqual([round])
    // A plan that fails keeps the last one, so the engine and the check still agree.
    const second = await sync.runOnce()
    expect(second.peers).toEqual({ tm_dpp: [peer.base, 'http://127.0.0.1:1'], tm_attestation: [] })
    expect(engine.syncConfiguration.tm_dpp).toEqual([peer.base, 'http://127.0.0.1:1'])
    sync.stop()
  })
})
