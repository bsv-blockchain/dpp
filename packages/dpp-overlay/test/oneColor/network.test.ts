import { expect, it } from 'vitest'
import { MerklePath, Transaction } from '@bsv/sdk'
import { id } from '../../../dpp-protocol/test/oneColor/rice.js'
import { advance, deliverProof } from '../../experimental/oneColor/delivery.js'
import { Provider } from '../../experimental/oneColor/client.js'
import { pullColours, pullPassports } from '../../experimental/oneColor/sync.js'
import { verifiedOutputs } from '../../experimental/oneColor/verify.js'
import { millNetwork } from './network.js'

it('resumes a real writer between colour and passport admission, including late proof after sync', async () => {
  const f = await millNetwork()
  const { a, b, mill, network, headers } = f
  try {
    await mill.issue('A', 0)
    const original = mill.writer.requests()[0]
    await mill.issue('B', 1)
    const merge = mill.transformation(await mill.plan('merge', 2, ['A', 'B'], ['M']))
    await merge.hold('A', 3)
    await merge.hold('B', 4)
    await merge.produce('M', 6)
    const confirmation = await merge.confirm(5, 7)
    const left = await merge.close('A', 8, confirmation)
    const right = await merge.close('B', 8, confirmation)
    await mill.send('A', left)
    mill.reopen()
    expect(mill.writer.resumeAllocation(merge.digest)).toEqual({ step: 'reconcile', pending: [right] })
    await mill.send('B', right)
    const split = mill.transformation(await mill.plan('split', 9, ['M'], ['X1', 'X2', 'D'], 300000))
    await split.hold('M', 10)
    const key = await mill.prepare('X1', split.child('X1', 12))
    const signed = mill.writer.restore(key).signed!
    expect(await advance(mill.writer, key, a.services)).toMatchObject({ network: 'seen', admitted: false })
    expect(await advance(mill.writer, key, a.services)).toMatchObject({
      discovery: 'admitted', colour: 'unsent', passport: 'unsent', currentUnit: false,
    })
    expect(await advance(mill.writer, key, a.services)).toMatchObject({
      colour: 'admitted', passport: 'unsent', admitted: false, inclusion: 'pending',
    })
    mill.reopen()
    expect(mill.writer.resumeAllocation(split.digest)).toEqual({ step: 'reconcile', pending: [key] })
    await mill.send('X1', key)
    expect(mill.writer.restore(key).signed).toEqual(signed)
    await f.sync()
    const paused = await f.read('X1')
    expect(paused).toMatchObject({ status: 'incomplete', reason: 'missing-issue' })
    expect(paused.availableGrams).toBeUndefined()
    await f.observe(key)
    expect(mill.writer.status(key)).toMatchObject({ currentUnit: false, admitted: true, inclusion: 'pending' })
    expect(mill.writer.resumeAllocation(split.digest)).toEqual({ step: 'issue', passports: [id('X2'), id('D')] })
    await split.produce('X2', 13)
    await split.produce('D', 14)
    const receipt = await split.confirm(11, 15)
    const finish = await split.close('M', 16, receipt)
    await mill.send('M', finish)
    const complete = await f.sync()
    expect(complete.passport).toMatchObject({ records: 12, behind: [] })
    const links = await verifiedOutputs(await b.pair.passport.lookup({ relatedPassportId: id('M') }), headers)
    expect(links.size).toBe(5)
    const gs1 = await b.pair.passport.lookup({ gs1Key: '01:09529876000101|10:M' })
    expect((await verifiedOutputs(gs1, headers)).size).toBe(3)
    expect((await verifiedOutputs(await b.pair.passport.lookup({ uid: id('M') }), headers)).size).toBe(0)
    expect(await f.read('D')).toMatchObject({ status: 'verified', availableGrams: 2700000, lossGrams: 300000 })
    expect(await f.read('A')).toEqual(await f.read('X1'))
    expect(network.sent.size).toBe(12)
    expect([...network.sent.values()].every(n => n === 1)).toBe(true)
    expect(mill.signatures.get(key.requestId)).toBe(1)
    expect(mill.fundingCalls.get(key.requestId)).toBe(1)
    await f.observe(key)
    expect(mill.writer.status(key).currentUnit).toBe(true)
    for (const [request, height] of [[key, 900050], [finish, 900051], [left, 900052], [original, 900049]] as const) {
      const tx = Transaction.fromHex(mill.writer.restore(request).signed!.raw)
      const proof = MerklePath.fromHex(headers.include(tx, height))
      expect(await deliverProof(mill.writer, request, proof, headers, a.proof)).toEqual({ passport: true, colour: true })
      expect(mill.writer.status(request).inclusion).toBe('verified')
    }
    const late = await f.sync()
    expect(late.passport.proofs).toBe(4)
    expect(late.colour.proofs).toBe(4)
    const again = await f.sync()
    expect(again.passport.proofs + again.colour.proofs).toBe(0)
    await a.p.close()
    await a.c.close()
    const restored = await f.site()
    const rebuilt = await f.sync(restored, b)
    expect(rebuilt.passport.records).toBe(12)
    expect(rebuilt.colour.admitted).toBe(12)
    expect(await f.read('X2', restored.pair.passport)).toMatchObject({ status: 'verified', availableGrams: 2700000 })
    const x1 = await verifiedOutputs(await restored.pair.passport.lookup({ recordId: signed.recordId }), headers)
    expect(x1.get(signed.recordId)?.merklePath?.blockHeight).toBe(900050)
    const live = await verifiedOutputs(await restored.pair.colour.spendability(signed.assetId, [signed.txid + '.0']), headers)
    expect(live.get(signed.recordId)?.merklePath?.blockHeight).toBe(900050)
    const spent = mill.writer.restore(original).signed!
    const older = await verifiedOutputs(await restored.pair.colour.admission(spent.assetId, [spent.txid + '.0']), headers)
    expect(older.get(spent.recordId)?.merklePath?.blockHeight).toBe(900049)
    const unavailable = await restored.pair.colour.spendability(spent.assetId, [spent.txid + '.0'])
    expect((await verifiedOutputs(unavailable, headers)).size).toBe(0)
    expect(await f.observe(key)).toMatchObject({ routes: { a: 'offline' } })
    expect(mill.writer.status(key).currentUnit).toBe(false)
    await f.observe(key, [b.pair, restored.pair])
    expect(mill.writer.status(key).currentUnit).toBe(true)
  } finally { await f.dispose() }
}, 60000)

it('reconciles queued and lost answers by ticket, never treating an HTTP acknowledgement as admission', async () => {
  const f = await millNetwork()
  const { mill, network, a } = f
  try {
    const key = await mill.prepare('A', mill.action('A', 0, 'ISSUE'))
    const { txid } = mill.writer.restore(key).signed!
    network.state = 'ACCEPTED_BY_NETWORK'
    expect(await advance(mill.writer, key, a.services)).toMatchObject({ network: 'queued', discovery: 'unsent' })
    network.state = 'UNKNOWN'
    expect(await advance(mill.writer, key, a.services)).toMatchObject({ network: 'unavailable', visible: false })
    mill.reopen()
    network.state = 'SEEN_ON_NETWORK'
    expect((await advance(mill.writer, key, a.services)).visible).toBe(true)
    expect(network.sent.get(txid)).toBe(1)
    // Discovery alone succeeds. The service has not seeded the asset.
    const delayed = new Provider(a.c.writer, async () =>
      Response.json({ tm_color: { outputsToAdmit: [0], coinsToRetain: [] } }))
    expect(await advance(mill.writer, key, { ...a.services, colour: delayed })).toMatchObject({
      discovery: 'admitted', colour: 'unsent', currentUnit: false,
    })
    expect(await advance(mill.writer, key, a.services)).toMatchObject({ colour: 'missing', admitted: false })
    await advance(mill.writer, key, a.services)
    expect((await advance(mill.writer, key, a.services)).colour).toBe('admitted')
    let sends = 0
    const lost = new Provider(a.p.writer, async (url, init) => {
      sends++
      const reply = await fetch(url, init)
      await reply.arrayBuffer()
      throw new Error('connection lost after submission')
    })
    const interrupted = await advance(mill.writer, key, { ...a.services, passport: lost })
    expect(interrupted).toMatchObject({ passport: 'unavailable', admitted: false })
    mill.reopen()
    const repaired = await advance(mill.writer, key, a.services)
    expect(repaired.admitted).toBe(true)
    expect(repaired.deliveries.filter(t => t.target === 'passport' && t.answer === 'requested')).toHaveLength(1)
    expect(sends).toBe(1)
    expect(mill.fundingCalls.get(key.requestId)).toBe(1)
    expect(network.sent.get(txid)).toBe(1)
    const raw = mill.writer.restore(key).signed!.raw
    const tx = Transaction.fromHex(raw)
    const proof = MerklePath.fromHex(f.headers.include(tx, 900040))
    const down = new Provider(a.c.proofs, async () => { throw new Error('offline') })
    expect(await deliverProof(mill.writer, key, proof, f.headers, { ...a.proof, colour: down }))
      .toEqual({ passport: true, colour: false })
    expect(await deliverProof(mill.writer, key, proof, f.headers, a.proof)).toEqual({ passport: true, colour: true })
    delete f.headers.roots[900040]
    expect(await deliverProof(mill.writer, key, proof, f.headers, a.proof)).toEqual({ passport: false, colour: false })
    expect(mill.writer.status(key)).toMatchObject({ blocked: true, currentUnit: false, inclusion: 'withdrawn' })
    await expect(advance(mill.writer, key, a.services)).rejects.toThrow('reconciliation-required')
  } finally { await f.dispose() }
}, 20000)

it('withholds use on disagreement, stale answers or outage and needs fresh evidence to restore it', async () => {
  const f = await millNetwork()
  const { mill, a, b } = f
  try {
    await mill.issue('A', 0)
    const key = mill.writer.requests()[0]
    expect((await f.observe(key)).disputed).toBe(true)
    await pullPassports(b.dpp, a.pair.passport)
    expect((await f.observe(key)).disputed).toBe(true)
    await pullColours(b.colour, a.pair.colour)
    expect((await f.observe(key)).disputed).toBe(false)
    expect(mill.writer.status(key).currentUnit).toBe(true)
    mill.tick(2)
    expect(mill.writer.status(key).currentUnit).toBe(false)
    const bad = new Provider(b.c.public, async () => Response.json({ type: 'output-list', outputs: [] }))
    expect((await f.observe(key, [a.pair, { ...b.pair, colour: bad }])).disputed).toBe(true)
    const down = new Provider(b.c.public, async () => { throw new Error('offline') })
    expect(await f.observe(key, [a.pair, { ...b.pair, colour: down }])).toMatchObject({
      disputed: true, routes: { b: 'offline' },
    })
    expect(mill.writer.status(key).currentUnit).toBe(false)
    await expect(f.observe(key, [a.pair, a.pair])).rejects.toThrow('duplicate-provider')
    await f.observe(key)
    expect(mill.writer.status(key).currentUnit).toBe(true)
    const slow = new Provider(b.c.public, (url, init) => { mill.tick(4); return fetch(url, init) })
    expect((await f.observe(key, [a.pair, { ...b.pair, colour: slow }])).disputed).toBe(true)
    expect(mill.writer.status(key).currentUnit).toBe(false)
  } finally { await f.dispose() }
}, 15000)

it('reconciles an unsent network ticket and stops on a competing spend before discovery', async () => {
  const f = await millNetwork()
  const { mill, a, network } = f
  try {
    const key = await mill.prepare('A', mill.action('A', 0, 'ISSUE'))
    const { txid } = mill.writer.restore(key).signed!
    mill.writer.begin(key, 'network')
    mill.reopen()
    expect((await advance(mill.writer, key, a.services)).network).toBe('missing')
    expect(network.sent.size).toBe(0)
    network.competitors = ['ab'.repeat(32)]
    expect(await advance(mill.writer, key, a.services)).toMatchObject({
      network: 'competing', blocked: true, discovery: 'unsent', colour: 'unsent', passport: 'unsent',
    })
    expect(network.sent.get(txid)).toBe(1)
    mill.reopen()
    await expect(advance(mill.writer, key, a.services)).rejects.toThrow('reconciliation-required')
  } finally { await f.dispose() }
}, 20000)
