import { writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { CachedKeyDeriver, P2PKH, SatoshisPerKilobyte, Transaction, Utils } from '@bsv/sdk'
import { COLOR_KEY_ID, colorProtocolID, colorTopic } from '@bsv/color-permission-module'
import { OneColor } from '@bsv/templates'
import { generalItem } from '../../../dpp-protocol/oneColor/general.js'
import { identity, issuer, receiver } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import { fundedJourney } from '../../../dpp-protocol/test/oneColor/funded.js'
import { handover, sandbox } from '../../../dpp-protocol/test/oneColor/recovery.js'
import { TestHeaders } from '../../../dpp-protocol/test/oneColor/inspection.js'
import { colourHost, passportHost } from '../../experimental/oneColor/host.js'
import type { Enrolment } from '../../experimental/oneColor/directory.js'
import { advance, deliverProof, refresh, type Providers } from '../../experimental/oneColor/delivery.js'
import { reconcilePair } from '../../experimental/oneColor/reconcile.js'
import { Offline, Provider } from '../../experimental/oneColor/client.js'
import { pullColours, pullPassports } from '../../experimental/oneColor/sync.js'
import { LocalNetwork, millNetwork } from './network.js'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })

// Only synthetic public IDs, observations and counts leave the fixture.
// Never include endpoint credentials, wallet packets or the SQLite journal.
function capture(name: string, evidence: object) {
  const directory = process.env.DPP_1COLOR_PARTITION_OUTPUT
  if (!directory) return
  if (!isAbsolute(directory)) throw new Error('Use an absolute output directory')
  writeFileSync(join(directory, name + '.json'), JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
}

// A partition stops replication between two independent stores. Drop the
// HTTP reply only after the selected host has processed the request.
async function setup(entry: Enrolment, history: Transaction[]) {
  const headers = new TestHeaders(), network = new LocalNetwork()
  const { assetId } = entry.trust
  async function site() {
    const dpp = passportHost([entry], headers), colour = colourHost([assetId], headers)
    const p = await dpp.listen()
    cleanup.push(p.close)
    const c = await colour.listen()
    cleanup.push(c.close)
    const posts: string[] = []
    let drop: string | undefined
    const submit = (target: string): typeof fetch => async (url, init) => {
      const reply = await fetch(url, init)
      if (new URL(String(url)).pathname === '/submit') {
        posts.push(target)
        if (drop === target) {
          drop = undefined
          await reply.arrayBuffer()
          throw new Error('lost after processing')
        }
      }
      return reply
    }
    return {
      dpp, colour, p, c, posts, lose: (target: string) => { drop = target },
      public: { passport: new Provider(p.public), colour: new Provider(c.public) },
      services: { headers, network, passport: new Provider(p.writer, submit('passport')),
        colour: new Provider(c.writer, submit('colour')) },
    }
  }
  const a = await site(), b = await site()
  const routes: [Providers, Providers] = [a.public, b.public]
  const sync = async (to = b, from = a) => {
    await pullPassports(to.dpp, from.public.passport)
    await pullColours(to.colour, from.public.colour)
  }
  for (const [i, tx] of history.entries()) {
    headers.include(tx, 900000 + i)
    await a.services.passport.submit(['tm_dpp'], tx.toBEEF())
    await a.services.colour.submit([i ? colorTopic(assetId) : 'tm_color'], tx.toBEEF())
  }
  await sync()
  a.posts.length = 0
  return { headers, network, a, b, entry, assetId, site, routes, sync }
}

async function partition() {
  const first = await handover()
  const sites = await setup({ trust: first.flow.pins, profile: generalItem }, [first.flow.tx])
  const { headers, entry, routes } = sites
  async function sign(alternative = false) {
    const f = alternative ? await handover(true) : first
    const box = sandbox({ required: 2, maxAgeMs: 60000 })
    cleanup.push(box.dispose)
    box.clock.time = f.flow.host.time
    const now = () => box.clock.time
    let writer = box.open()
    const { key } = writer.reserve(f.draft)
    const input = writer.status(key).point
    await refresh(writer, key, input, routes, entry, headers, now)
    await writer.sign(key, async () => {
      const tx = Transaction.fromAtomicBEEF(Utils.toArray(await f.release(), 'hex'))
      headers.include(tx.inputs[0].sourceTransaction!, 900000)
      return Utils.toHex(tx.toAtomicBEEF())
    })
    const signed = writer.restore(key).signed!
    const tx = Transaction.fromAtomicBEEF(Utils.toArray(signed.atomicBeef, 'hex'))
    const reads: Awaited<ReturnType<typeof reconcilePair>>[] = []
    return { get writer() { return writer }, key, input, signed, tx, now, calls: f.calls, clock: box.clock,
      reads, async reconcile(peers = routes) {
        const read = await reconcilePair(writer, key, peers, entry, headers)
        reads.push(read)
        return read
      },
      reopen() { box.stop(writer); writer = box.open() } }
  }
  return { ...sites, sign }
}

it('does not infer absence from the lagging peer after an accepted colour reply is lost', async () => {
  const { a, b, sign, network, sync } = await partition()
  const f = await sign()
  const lostNetwork = {
    async send(raw: string) { await network.send(raw); throw new Offline('lost-network-reply') },
    status: network.status.bind(network),
  }
  expect((await advance(f.writer, f.key, { ...a.services, network: lostNetwork })).network).toBe('unavailable')
  f.reopen()
  expect((await advance(f.writer, f.key, a.services)).network).toBe('seen')
  a.lose('colour')
  expect((await advance(f.writer, f.key, a.services)).colour).toBe('unavailable')
  f.reopen()
  await advance(f.writer, f.key, b.services)
  expect(f.writer.status(f.key).colour).toBe('unavailable')
  expect(f.writer.status(f.key).deliveries.at(-1)?.origin).toBe(a.c.writer.url)
  expect(await f.reconcile()).toMatchObject({
    decision: 'behind', a: { colour: 'present' }, b: { colour: 'absent' },
  })
  f.reopen()
  await expect(advance(f.writer, f.key, a.services)).rejects.toThrow('reconciliation-required')
  await sync()
  expect((await f.reconcile()).decision).toBe('confirmed')
  expect(f.writer.status(f.key)).toMatchObject({ colour: 'admitted', passport: 'unsent', currentUnit: false })
  a.lose('passport')
  expect((await advance(f.writer, f.key, a.services)).passport).toBe('unavailable')
  f.reopen()
  expect((await f.reconcile()).decision).toBe('behind')
  await sync()
  expect((await f.reconcile()).decision).toBe('confirmed')
  expect((await f.reconcile()).decision).toBe('clear')
  const state = f.writer.status(f.key)
  expect(state).toMatchObject({ currentUnit: true, admitted: true, blocked: false })
  expect(state.deliveries.filter(d => d.answer === 'requested').map(d => d.target))
    .toEqual(['network', 'colour', 'passport'])
  expect(f.writer.restore(f.key).signed).toEqual(f.signed)
  expect(network.sent.get(f.signed.txid)).toBe(1)
  expect(f.calls()).toBe(1)
  expect(a.posts).toEqual(['colour', 'passport'])
  expect(b.posts).toEqual([])
  capture('lost-replies', {
    input: f.input, txid: f.signed.txid, signatures: f.calls(), networkSends: network.sent.get(f.signed.txid),
    submissions: { a: a.posts, b: b.posts }, reads: f.reads, currentUnit: state.currentUnit,
    deliveries: state.deliveries.map(({ target, sequence, answer }) => ({ target, sequence, answer })),
  })
})

it('retains the exact other spend across a restart when the isolated sites each accept a different transfer', async () => {
  const { a, b, sign, assetId, headers } = await partition()
  const f = await sign(), rival = await sign(true)
  expect(f.input).toBe(rival.input)
  expect(f.signed.txid).not.toBe(rival.signed.txid)
  await advance(f.writer, f.key, a.services)
  a.lose('colour')
  await advance(f.writer, f.key, a.services)
  expect((await b.services.colour.submit([colorTopic(assetId)], rival.tx.toBEEF()))[colorTopic(assetId)].outputsToAdmit).toEqual([0])
  await advance(f.writer, f.key, b.services)
  f.reopen()
  expect(f.writer.status(f.key).blocked).toBe(true)
  expect(f.writer.restore(f.key).publication.competitors).toEqual([rival.signed.raw])
  const path = headers.include(Transaction.fromHex(f.signed.raw), 900019)
  await f.writer.proof(f.key, path, headers)
  expect(f.writer.status(f.key)).toMatchObject({ blocked: true, inclusion: 'verified' })
  expect((await f.reconcile()).decision).toBe('competing')
})

it('requires verified inclusion and two matching sites after a fork, even when both sites later agree', async () => {
  const { a, b, entry, headers, network, assetId, site, sync, sign } = await partition()
  const left = await sign(), right = await sign(true)
  for (const [f, origin] of [[left, a], [right, b]] as const) {
    await advance(f.writer, f.key, origin.services)
    await advance(f.writer, f.key, origin.services)
    origin.lose('passport')
    expect((await advance(f.writer, f.key, origin.services)).passport).toBe('unavailable')
    f.reopen()
  }
  for (const [f, rival] of [[left, right], [right, left]]) {
    expect((await f.reconcile()).decision).toBe('competing')
    f.reopen()
    expect(f.writer.restore(f.key).publication.competitors).toEqual([rival.signed.raw])
    expect(f.writer.status(f.key)).toMatchObject({ blocked: true, disputed: true, currentUnit: false })
    await expect(advance(f.writer, f.key, a.services)).rejects.toThrow('reconciliation-required')
  }
  // Neither direction may select a branch, move its checkpoint, or merge
  // two individually valid histories that consume the same outpoint.
  for (const [to, from, own] of [[a, b, left], [b, a, right]] as const) {
    const since = await to.dpp.storage.getLastInteraction(from.public.passport.origin, 'tm_dpp')
    await expect(pullPassports(to.dpp, from.public.passport)).rejects.toThrow('divergent-history')
    expect(await to.dpp.storage.getLastInteraction(from.public.passport.origin, 'tm_dpp')).toBe(since)
    await expect(pullColours(to.colour, from.public.colour)).rejects.toThrow('colour-replay-failed')
    const branch = await to.public.passport.exportPassport(entry, headers)
    expect(branch.history).toEqual([...own.writer.restore(own.key).draft.history, own.signed.raw])
    const log = await to.public.colour.colourHistory(assetId, headers)
    expect([...log.values()].map(tx => tx.toHex())).toEqual(branch.history)
  }
  const replacement = await site()
  await sync(replacement, a)
  const recovered: [Providers, Providers] = [a.public, replacement.public]
  expect((await left.reconcile(recovered)).decision).toBe('blocked')
  const winner = Transaction.fromHex(left.signed.raw)
  const path = headers.include(winner, 900020)
  expect(await deliverProof(left.writer, left.key, winner.merklePath!, headers, {
    colour: new Provider(a.c.proofs), passport: new Provider(a.p.proofs),
  })).toEqual({ passport: true, colour: true })
  await right.writer.proof(right.key, path, headers, left.signed.txid)
  expect((await left.reconcile()).decision).toBe('competing')
  expect(left.writer.status(left.key)).toMatchObject({ blocked: true, currentUnit: false, inclusion: 'verified' })
  await sync(replacement, a)
  const offline = new Provider(b.p.public, async () => { throw new Error('partition') })
  expect((await left.reconcile([a.public, { passport: offline, colour: b.public.colour }])).decision).toBe('competing')
  left.reopen()
  expect((await left.reconcile(recovered)).decision).toBe('confirmed')
  expect(left.writer.status(left.key)).toMatchObject({ blocked: false, admitted: true, currentUnit: true })
  expect((await right.reconcile(recovered)).decision).toBe('competing')
  right.reopen()
  expect(right.writer.status(right.key)).toMatchObject({
    blocked: true, currentUnit: false, includedCompetitors: [left.signed.txid],
  })
  for (const f of [left, right]) {
    expect(f.writer.restore(f.key).signed).toEqual(f.signed)
    expect(network.sent.get(f.signed.txid)).toBe(1)
    expect(f.calls()).toBe(1)
  }
  expect(a.posts).toEqual(['colour', 'passport'])
  expect(b.posts).toEqual(a.posts)
  expect(replacement.posts).toEqual([])
  const recoveredUnit = left.writer.status(left.key).currentUnit
  delete headers.roots[900020]
  expect(await left.writer.proof(left.key, path, headers)).toBe(false)
  expect(left.writer.status(left.key)).toMatchObject({ blocked: true, currentUnit: false, inclusion: 'withdrawn' })
  capture('transfers', {
    input: left.input, branches: [left, right].map(f => ({
      txid: f.signed.txid, signatures: f.calls(), networkSends: network.sent.get(f.signed.txid), reads: f.reads,
    })),
    submissions: { a: a.posts, b: b.posts, replacement: replacement.posts },
    recoveredUnit, includedCompetitors: right.writer.status(right.key).includedCompetitors,
    afterWithdrawal: left.writer.status(left.key).inclusion, currentUnit: left.writer.status(left.key).currentUnit,
  })
}, 20000)

it('allows one same-origin retry after the original and a peer both show the live predecessor', async () => {
  const { a, b, site, sign, sync, network } = await partition()
  const f = await sign()
  await advance(f.writer, f.key, a.services)
  // Process stops after persisting the outbound ticket but before sending.
  f.writer.begin(f.key, 'colour', a.c.writer.url)
  f.reopen()
  const other = await site()
  await sync(other, b)
  expect((await f.reconcile([other.public, b.public])).decision).toBe('offline')
  expect((await f.reconcile()).decision).toBe('retry')
  expect(() => f.writer.begin(f.key, 'colour', a.c.writer.url + '/?token=private')).toThrow('invalid-origin')
  expect(() => f.writer.begin(f.key, 'colour')).toThrow('different-provider')
  await expect(advance(f.writer, f.key, b.services)).rejects.toThrow('different-provider')
  expect((await advance(f.writer, f.key, a.services)).colour).toBe('admitted')
  expect(f.writer.restore(f.key).signed).toEqual(f.signed)
  expect(a.posts).toEqual(['colour'])
  expect(b.posts).toEqual([])
  expect(network.sent.get(f.signed.txid)).toBe(1)
  expect(f.calls()).toBe(1)
  capture('before-send', {
    input: f.input, txid: f.signed.txid, signatures: f.calls(), networkSends: network.sent.get(f.signed.txid),
    submissions: { a: a.posts, b: b.posts }, reads: f.reads, colour: f.writer.status(f.key).colour,
  })
})

it('recovers a lost rice lot deployment response without a second announcement or funding call', async () => {
  const f = await millNetwork()
  cleanup.push(f.dispose)
  const { mill, a, b, headers, network } = f
  const key = await mill.prepare('A', mill.action('A', 0, 'ISSUE'))
  const signed = mill.writer.restore(key).signed!
  const reconcile = () => reconcilePair(mill.writer, key, [a.pair, b.pair], f.select(key.passportId), headers)
  await expect(reconcile()).rejects.toThrow('network-pending')
  await advance(mill.writer, key, a.services)
  let announcements = 0
  const lost = new Provider(a.c.writer, async (url, init) => {
    const response = await fetch(url, init)
    if (!String(url).endsWith('/submit')) return response
    announcements++
    await response.arrayBuffer()
    throw new Error('lost discovery reply')
  })
  const services = { ...a.services, colour: lost }
  expect((await advance(mill.writer, key, services)).discovery).toBe('unavailable')
  mill.reopen()
  // Suppressing the log on a seeded host must not authorise rediscovery.
  const empty = new Provider(a.c.public, async (url, init) => {
    const response = await fetch(url, init)
    if (!String(url).includes('/one-color/history?')) return response
    return Response.json({ ...await response.json(), transactions: [] })
  })
  const omitted = await reconcilePair(mill.writer, key, [{ ...a.pair, colour: empty }, b.pair],
    f.select(key.passportId), headers)
  expect(omitted).toMatchObject({ decision: 'invalid', a: { colour: 'invalid' }, b: { colour: 'absent' } })
  expect(mill.writer.status(key)).toMatchObject({ blocked: true, discovery: 'unavailable' })
  const paused = await reconcile()
  expect(paused.decision).toBe('behind')
  await f.sync()
  const recovered = await reconcile()
  expect(recovered.decision).toBe('confirmed')
  expect(mill.writer.status(key)).toMatchObject({ discovery: 'admitted', colour: 'unsent', currentUnit: false })
  expect((await advance(mill.writer, key, services)).colour).toBe('admitted')
  await advance(mill.writer, key, services)
  await f.sync()
  const complete = await reconcile()
  expect(complete.decision).toBe('clear')
  // Provider agreement cannot set the mill's local deployment pin.
  expect(mill.writer.status(key)).toMatchObject({ admitted: true, currentUnit: false })
  mill.recognise('A', key)
  expect(mill.writer.status(key).currentUnit).toBe(true)
  expect(mill.writer.restore(key).signed).toEqual(signed)
  expect(announcements).toBe(1)
  expect(mill.signatures.get(key.requestId)).toBe(1)
  expect(mill.fundingCalls.get(key.requestId)).toBe(1)
  expect(network.sent.get(signed.txid)).toBe(1)
  capture('rice-issue', {
    txid: signed.txid, assetId: signed.assetId, announcements, fundingCalls: mill.fundingCalls.get(key.requestId),
    signatures: mill.signatures.get(key.requestId),
    networkSends: network.sent.get(signed.txid), reads: [omitted, paused, recovered, complete],
    currentUnit: mill.writer.status(key).currentUnit,
  })
}, 20000)

it.each(['retirement', 'external-spend'])('checks the included %s when both spendability sets are empty', async winner => {
  const flow = await fundedJourney()
  for (const i of [1, 2, 3] as const) {
    const step = await flow.prepare(i)
    await step.receive(await step.release())
  }
  const close = await flow.prepare(4)
  const { a, b, headers, routes, entry, assetId, network, site, sync } =
    await setup({ trust: close.draft.trust, profile: generalItem }, flow.history)
  const box = sandbox({ required: 2, maxAgeMs: 60000 })
  cleanup.push(box.dispose)
  box.clock.time = close.sender.time
  const writer = box.open()
  const { key } = writer.reserve(close.draft)
  const point = writer.status(key).point
  await refresh(writer, key, point, routes, entry, headers, () => box.clock.time)
  await writer.sign(key, async () => {
    const tx = Transaction.fromAtomicBEEF(Utils.toArray(await close.release(), 'hex'))
    for (const input of tx.inputs) {
      const parent = flow.history.find(t => t.id('hex') === input.sourceTXID)!
      input.sourceTransaction!.merklePath = parent.merklePath
    }
    return Utils.toHex(tx.toAtomicBEEF())
  })
  const signed = writer.restore(key).signed!
  await advance(writer, key, a.services)
  a.lose('colour')
  expect((await advance(writer, key, a.services)).colour).toBe('unavailable')
  box.stop(writer)

  // A second copy of the fixture key spends the same token and fee inputs
  // into an ordinary output. It creates no authorised DPP receipt.
  const spend = new CachedKeyDeriver(issuer).derivePrivateKey(
    colorProtocolID(assetId, 'bicycle', 'second'), COLOR_KEY_ID, identity(receiver))
  const outside = new Transaction()
  outside.addInput({ sourceTransaction: flow.history[3], sourceOutputIndex: 0,
    unlockingScriptTemplate: new OneColor().unlock(spend, 'all', false) })
  outside.addInput({ sourceTransaction: flow.history[0], sourceOutputIndex: 1,
    unlockingScriptTemplate: new P2PKH().unlock(flow.issue.keys[0], 'all', false) })
  outside.addOutput({ lockingScript: new P2PKH().lock(issuer.toPublicKey().toHash()), change: true })
  await outside.fee(new SatoshisPerKilobyte(1))
  await outside.sign()
  const topic = colorTopic(assetId)
  expect((await b.services.colour.submit([topic], outside.toBEEF()))[topic])
    .toEqual({ outputsToAdmit: [], coinsToRetain: [0], coinsRemoved: [] })
  const live = await Promise.all(routes.map(site => site.colour.spendability(assetId, [point.replace(':', '.')])))
  expect(live).toMatchObject([{ outputs: [] }, { outputs: [] }])
  const restored = box.open()
  const read = await reconcilePair(restored, key, routes, entry, headers)
  expect(read).toMatchObject({
    decision: 'competing', a: { passport: 'absent', colour: 'present' },
    b: { passport: 'absent', colour: 'competing' },
  })
  expect(restored.restore(key).publication.competitors).toEqual([outside.toHex()])
  expect(restored.status(key)).toMatchObject({ blocked: true, passport: 'unsent', currentUnit: false, admitted: false })
  expect(network.sent.get(signed.txid)).toBe(1)
  expect(a.posts).toEqual(['colour'])
  await expect(advance(restored, key, a.services)).rejects.toThrow('reconciliation-required')

  const retired = winner === 'retirement'
  const included = retired ? Transaction.fromHex(signed.raw) : outside
  const proof = headers.include(included, 900025)
  await restored.proof(key, proof, headers, retired ? undefined : outside.id('hex'))
  expect(restored.status(key).blocked).toBe(true)
  const source = retired ? a : b
  const replacement = await site()
  await sync(replacement, source)
  const pair: [Providers, Providers] = [source.public, replacement.public]
  const recovery = await reconcilePair(restored, key, pair, entry, headers)
  if (retired) {
    expect(recovery.decision).toBe('confirmed')
    expect((await advance(restored, key, a.services)).passport).toBe('admitted')
    await sync(replacement, a)
    expect((await reconcilePair(restored, key, pair, entry, headers)).decision).toBe('clear')
    expect(a.posts).toEqual(['colour', 'passport'])
  } else {
    expect(recovery.decision).toBe('competing')
    expect(restored.status(key).includedCompetitors).toEqual([outside.id('hex')])
    await expect(advance(restored, key, a.services)).rejects.toThrow('reconciliation-required')
    expect(a.posts).toEqual(['colour'])
  }
  const history = (await replacement.public.passport.exportPassport(entry, headers)).history
  expect(history).toEqual([...close.draft.history, ...(retired ? [signed.raw] : [])])
  expect(restored.status(key)).toMatchObject({ admitted: retired, blocked: !retired, currentUnit: false })
  expect(restored.restore(key).signed).toEqual(signed)
  expect(network.sent.get(signed.txid)).toBe(1)
  const { blocked, passport, currentUnit } = restored.status(key)
  capture(winner, {
    input: point, txid: signed.txid, externalSpend: outside.id('hex'), live, read,
    included: included.id('hex'), recovery, passportRecords: history.length, blocked, passport, currentUnit,
    networkSends: network.sent.get(signed.txid), submissions: { a: a.posts, b: b.posts },
  })
}, 20000)

it('persists an interrupted check and refuses stale, malformed and superseded evidence', async () => {
  const { a, b, sign, sync } = await partition()
  const f = await sign()
  await advance(f.writer, f.key, a.services)
  a.lose('colour')
  await advance(f.writer, f.key, a.services)
  await sync()
  await expect(f.reconcile([a.public, a.public])).rejects.toThrow('duplicate-provider')
  f.writer.beginReconciliation(f.key)
  f.reopen()
  expect(f.writer.status(f.key)).toMatchObject({ blocked: true, currentUnit: false })
  await expect(advance(f.writer, f.key, a.services)).rejects.toThrow('reconciliation-required')
  const delayed = new Provider(b.c.public, async (url, init) => {
    f.clock.time = new Date(Date.parse(f.clock.time) + 61000).toISOString()
    return fetch(url, init)
  })
  const withColour = (colour: Provider): [Providers, Providers] => [a.public, { ...b.public, colour }]
  await expect(f.reconcile(withColour(delayed))).rejects.toThrow('stale-reconciliation')
  const down = new Provider(b.c.public, async () => { throw new Error('no route') })
  expect((await f.reconcile(withColour(down))).decision).toBe('offline')
  const inconsistent = new Provider(b.c.public, (url, init) => String(url).endsWith('/lookup')
    ? Promise.resolve(Response.json({ type: 'output-list', outputs: [] })) : fetch(url, init))
  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  const late = new Provider(b.c.public, async (url, init) => { await hold; return fetch(url, init) })
  const original = f.reconcile(withColour(late))
  try {
    expect((await f.reconcile(withColour(inconsistent))).decision).toBe('invalid')
  } finally { release() }
  await expect(original).rejects.toThrow('stale-reconciliation')
  f.reopen()
  expect(f.writer.status(f.key)).toMatchObject({ colour: 'unavailable', blocked: true })
  expect((await f.reconcile()).decision).toBe('confirmed')
  expect(f.writer.status(f.key)).toMatchObject({ colour: 'admitted', blocked: false })
  expect(a.posts).toEqual(['colour'])
  a.lose('passport')
  await advance(f.writer, f.key, a.services)
  await sync()
  const inflight = f.reconcile()
  f.clock.time = new Date(Date.parse(f.clock.time) + 1000).toISOString()
  f.writer.observe(f.key, f.signed.recordId, {
    a: { at: f.clock.time, passport: f.signed.recordId, spendable: null }, b: 'offline',
  })
  await expect(inflight).rejects.toThrow('stale-reconciliation')
  f.reopen()
  expect(f.writer.status(f.key)).toMatchObject({
    passport: 'unavailable', observation: { disputed: true }, blocked: true, currentUnit: false,
  })
  expect((await f.reconcile()).decision).toBe('confirmed')
  expect(f.writer.status(f.key)).toMatchObject({ passport: 'admitted', blocked: false, currentUnit: true })
  expect(a.posts).toEqual(['colour', 'passport'])
  capture('interrupted', { txid: f.signed.txid, reads: f.reads, submissions: a.posts,
    currentUnit: f.writer.status(f.key).currentUnit })
})

it('does not use a cached winning proof after its trusted root is withdrawn', async () => {
  const { a, sign, sync, headers } = await partition()
  const f = await sign(), other = await sign(true)
  for (let i = 0; i < 3; i++) await advance(f.writer, f.key, a.services)
  await sync()
  f.writer.competingSpend(f.key, other.signed.raw)
  expect((await f.reconcile()).decision).toBe('blocked')
  const path = headers.include(Transaction.fromHex(f.signed.raw), 900021)
  await f.writer.proof(f.key, path, headers)
  expect((await f.reconcile()).decision).toBe('clear')
  expect(f.writer.status(f.key).currentUnit).toBe(true)
  // The providers still serve unmined transactions with valid ancestry.
  delete headers.roots[900021]
  f.reopen()
  expect((await f.reconcile()).decision).toBe('blocked')
  expect(f.writer.status(f.key)).toMatchObject({ currentUnit: false, inclusion: 'withdrawn' })
  const { blocked, currentUnit, inclusion } = f.writer.status(f.key)
  capture('withdrawal', { input: f.input, txid: f.signed.txid, reads: f.reads, blocked, currentUnit, inclusion })
})
