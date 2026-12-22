import { renameSync } from 'node:fs'
import { expect, it } from 'vitest'
import { Transaction } from '@bsv/sdk'
import { id } from '../../../dpp-protocol/test/oneColor/rice.js'
import { millBackup } from '../../../dpp-protocol/test/oneColor/millBackup.js'
import { advance } from '../../experimental/oneColor/delivery.js'
import { Provider } from '../../experimental/oneColor/client.js'
import { reconcilePair } from '../../experimental/oneColor/reconcile.js'
import { capture, competing, finish, interrupted, verifyComplete, withheld } from './allocationTrial.js'

it('holds the next delivery across a dispute on a retired merge source', async () => {
  const f = await interrupted()
  const { mill, first, hold, split, a } = f
  const second = await mill.prepare('X2', split.child('X2', 13))
  await advance(mill.writer, second, a.services)
  expect((await advance(mill.writer, second, a.services)).discovery).toBe('admitted')
  expect((await advance(mill.writer, second, a.services)).colour).toBe('admitted')
  const original = [f.signed(first), f.signed(second)]
  const { isolated, rival } = await competing(f, 'A')
  const conflict = await f.check(hold, isolated)
  mill.reopen()
  expect(mill.writer.restore(hold).publication.competitors).toEqual([rival.toHex()])
  expect(mill.writer.resumeAllocation(split.digest)).toEqual({ step: 'reconcile', pending: [hold, second] })
  expect(mill.writer.status(first).currentUnit).toBe(false)
  const paused = withheld(f)
  await expect(advance(mill.writer, second, a.services)).rejects.toThrow('reconciliation-required')
  expect(conflict).toMatchObject({ decision: 'competing', a: { passport: 'present', colour: 'present' } })
  expect((await f.check(hold)).decision).toBe('blocked')
  const path = f.headers.include(Transaction.fromHex(f.signed(hold).raw), 900050)
  expect(await mill.writer.proof(hold, path, f.headers)).toBe(true)
  expect((await f.check(hold, isolated)).decision).toBe('competing')
  // An interrupted review of the later retirement must not erase the
  // known continuation or prevent recovery of the earlier hold.
  mill.writer.beginReconciliation(f.left)
  mill.reopen()
  const resolved = await f.check(hold)
  expect(resolved.decision).toBe('clear')
  expect(mill.writer.status(hold).currentUnit).toBe(false)
  expect(mill.writer.resumeAllocation(split.digest)).toEqual({ step: 'reconcile', pending: [f.left, second] })
  await expect(advance(mill.writer, second, a.services)).rejects.toThrow('reconciliation-required')
  expect((await f.check(f.left)).decision).toBe('clear')
  expect(mill.writer.resumeAllocation(split.digest)).toEqual({ step: 'reconcile', pending: [second] })
  const complete = await finish(f, second)
  expect([f.signed(first), f.signed(second)]).toEqual(original)

  // The last source has retired. A new disagreement on one child
  // must also stop the other children, even with fresh local observations.
  const empty = new Provider(f.b.c.public, async () => Response.json({ type: 'output-list', outputs: [] }))
  expect((await f.observe(first, [a.pair, { ...f.b.pair, colour: empty }])).disputed).toBe(true)
  mill.reopen()
  const changed = withheld(f)
  expect(changed.next).toEqual({ step: 'reconcile', pending: [first] })
  expect((await f.observe(first)).disputed).toBe(false)
  expect(mill.writer.status(second).currentUnit).toBe(true)

  delete f.headers.roots[900050]
  mill.reopen()
  expect((await f.check(hold)).decision).toBe('blocked')
  const withdrawn = withheld(f)
  expect(withdrawn.next).toEqual({ step: 'reconcile', pending: [hold] })
  expect(mill.writer.status(hold).inclusion).toBe('withdrawn')
  capture('merge-source', { source: f.signed(hold).txid, rival: rival.id('hex'), rivalRaw: rival.toHex(),
    conflict, paused, resolved, complete, changed, withdrawn })
}, 30000)

it('recovers the original child after losing the passport reply and finding a rival deployment', async () => {
  const f = await interrupted(true)
  const { mill, first, split } = f
  const original = f.signed(first)
  const proposed = split.child('X2', 13)
  await expect(mill.authorise('X2', proposed)).rejects.toThrow('reconciliation-required')
  expect(mill.signatures.has(proposed.requestId)).toBe(false)
  const { isolated, rival } = await competing(f, 'X1')
  let lookups = 0
  isolated.pair.passport = new Provider(isolated.p.public, (url, init) => {
    if (String(url).endsWith('/lookup') && ++lookups > 1) throw new Error('second read unavailable')
    return fetch(url, init)
  })
  const conflict = await f.check(first, isolated)
  mill.reopen()
  expect(mill.writer.resumeAllocation(split.digest)).toEqual({ step: 'reconcile', pending: [first] })
  const paused = withheld(f)
  expect(conflict).toMatchObject({ decision: 'competing', b: { passport: 'competing' } })
  expect(lookups).toBe(1)
  expect(mill.writer.restore(first).publication.competitors).toEqual([rival.toHex()])
  expect(mill.pin('X1').assetId).toBe('')
  expect((await f.check(first)).decision).toBe('blocked')
  const path = f.headers.include(Transaction.fromHex(original.raw), 900054)
  await mill.writer.proof(first, path, f.headers)
  mill.reopen()
  const resolved = await f.check(first)
  expect(resolved.decision).toBe('confirmed')
  expect(mill.writer.status(first).currentUnit).toBe(false)
  mill.recognise('X1', first)
  expect(mill.pin('X1').assetId).toBe(original.assetId)
  expect(mill.writer.resumeAllocation(split.digest)).toEqual({ step: 'issue', passports: [id('X2'), id('D')] })
  const complete = await finish(f)
  expect(f.signed(first)).toEqual(original)
  const sent = mill.writer.status(first).deliveries.filter(d => d.answer === 'requested').map(d => d.target)
  expect(sent).toEqual(['network', 'discovery', 'colour', 'passport'])
  capture('first-child', { child: original.txid, rival: rival.id('hex'), rivalRaw: rival.toHex(),
    conflict, paused, resolved, sent, complete })
}, 30000)

it('refuses a sibling signature while the first child is disputed', async () => {
  const f = await interrupted()
  const { mill, first, split } = f
  const { isolated, rival } = await competing(f, 'X1')
  await f.check(first, isolated)
  mill.reopen()
  const proposed = split.child('X2', 13)
  await expect(mill.authorise('X2', proposed)).rejects.toThrow('reconciliation-required')
  expect(mill.signatures.has(proposed.requestId)).toBe(false)
  const path = f.headers.include(rival, 900055)
  expect(await mill.writer.proof(first, path, f.headers, rival.id('hex'))).toBe(true)
  mill.reopen()
  expect((await f.check(first)).decision).toBe('blocked')
  const paused = withheld(f)
  const state = mill.writer.status(first)
  expect(state.includedCompetitors).toEqual([rival.id('hex')])
  expect(mill.writer.resumeAllocation(f.merge.digest)).toEqual(paused.next)
  expect(mill.pin('X1').assetId).toBe(f.signed(first).assetId)
  // An unrelated lot has no edge to either signed plan.
  const unrelated = mill.action('P', 14, 'ISSUE')
  await expect(mill.authorise('P', unrelated)).resolves.toMatchObject({ body: unrelated })
  expect(f.network.sent.size).toBe(9)
  capture('rival-child', { child: f.signed(first).txid, included: state.includedCompetitors, paused,
    networkTransactions: f.network.sent.size, siblingSigned: mill.signatures.has(proposed.requestId) })
}, 30000)

async function retained(lostReply = false) {
  const backup = millBackup()
  const f = await interrupted(lostReply, backup)
  const through = backup.separate()
  const { mill } = f
  function restore() {
    const keys = mill.writer.requests()
    const signed = keys.map(f.signed)
    const latest = backup.changes().length
    backup.lose(mill)
    if (latest > through) {
      // A frozen copy predating the later hand-off or dispute is not
      // permission to repeat it, even if the providers appear empty.
      renameSync(backup.files.archive, backup.files.archive + '.offline')
      expect(() => mill.reopen(backup.journal('recover'))).toThrow('missing-mill-change')
      renameSync(backup.files.archive + '.offline', backup.files.archive)
    }
    mill.reopen(backup.journal('recover'))
    expect(mill.writer.requests()).toEqual(keys)
    expect(keys.map(f.signed)).toEqual(signed)
    const paused = withheld(f)
    expect(paused.next).toEqual({ step: 'reconcile', pending: keys })
    mill.reopen(backup.journal())
    expect(withheld(f)).toEqual(paused)
    return { through, later: latest - through, requests: keys.map(k => k.requestId) }
  }
  async function recheck() {
    const checked: string[] = []
    for (const key of mill.writer.requests()) {
      if (key.requestId === f.first.requestId) break
      expect((await f.check(key)).decision).toBe('clear')
      checked.push(key.requestId)
    }
    expect(checked).toHaveLength(8)
    return checked
  }
  return { f, backup, restore, recheck }
}

it('rebuilds a lost mill journal from a current backup and rechecks the interrupted passport ticket', async () => {
  const { f, restore, recheck } = await retained(true)
  const { mill, split, first, network, a, b, headers } = f
  const original = f.signed(first)
  const saved = restore()
  expect(saved.later).toBe(0)
  const checked = await recheck()
  const next = split.child('X2', 13)
  await expect(mill.authorise('X2', next)).rejects.toThrow('reconciliation-required')
  expect(mill.signatures.has(next.requestId)).toBe(false)
  const trust = f.select(first.passportId)
  const unobserved = await reconcilePair(mill.writer, first, [a.pair, b.pair], trust, headers)
  expect(unobserved.decision).toBe('network-pending')
  network.state = 'UNKNOWN'
  expect((await f.check(first)).decision).toBe('network-pending')
  network.state = 'SEEN_ON_NETWORK'
  const silent = new Provider(b.c.public, async () => { throw Error('offline') })
  const offline = await reconcilePair(mill.writer, first, [a.pair, { ...b.pair, colour: silent }], trust, headers, network)
  expect(offline.decision).toBe('offline')
  expect(withheld(f).next).toEqual({ step: 'reconcile', pending: [first] })
  const confirmed = await f.check(first)
  expect(confirmed.decision).toBe('confirmed')
  mill.recognise('X1', first)
  expect(f.signed(first)).toEqual(original)
  const deliveries = mill.writer.status(first).deliveries.filter(d => d.answer === 'requested').map(d => d.target)
  expect(deliveries).toEqual(['network', 'discovery', 'colour', 'passport'])
  const complete = await finish(f)
  capture('current-backup', { saved, checked, unknown: unobserved.decision, outage: offline.decision,
    confirmed: confirmed.decision, deliveries, complete })
}, 30000)

it('replays changes after an older backup and queries the original network send without issuing again', async () => {
  const { f, restore, recheck } = await retained()
  const { mill, split, first, network, a } = f
  const action = split.child('X2', 13)
  const second = await mill.prepare('X2', action)
  const original = f.signed(second)
  const { ticket } = mill.writer.begin(second, 'network')
  await network.send(original.raw)
  // The network has received X2. Neither provider knows about it yet.
  const saved = restore()
  expect(saved.later).toBeGreaterThan(0)
  const checked = await recheck()
  expect((await f.check(first)).decision).toBe('clear')
  expect(withheld(f).next).toEqual({ step: 'reconcile', pending: [second] })
  await expect(mill.authorise('X2', action)).rejects.toThrow('reconciliation-required')
  expect(() => mill.writer.begin(second, 'network')).toThrow('already-requested')
  expect(mill.writer.status(second).deliveries[0]).toMatchObject(ticket)
  expect((await advance(mill.writer, second, a.services)).network).toBe('seen')
  expect(network.sent.get(original.txid)).toBe(1)
  expect(f.signed(second)).toEqual(original)
  await expect(mill.authorise('X2', action)).rejects.toThrow('reconciliation-required')
  const complete = await finish(f, second)
  capture('older-backup', { saved, checked, ticket, complete })
}, 30000)

it('retains a later rival inclusion when the backup and both live providers show the original child', async () => {
  const { f, restore, recheck } = await retained()
  const { mill, first, split } = f
  const { isolated, rival } = await competing(f, 'X1')
  expect((await f.check(first, isolated)).decision).toBe('competing')
  const path = f.headers.include(rival, 900055)
  expect(await mill.writer.proof(first, path, f.headers, rival.id('hex'))).toBe(true)
  const saved = restore()
  const checked = await recheck()
  const result = await f.check(first)
  expect(result).toMatchObject({ decision: 'blocked', a: { passport: 'present' }, b: { passport: 'present' } })
  const paused = withheld(f)
  expect(paused.next).toEqual({ step: 'reconcile', pending: [first] })
  const proposed = split.child('X2', 13)
  await expect(mill.authorise('X2', proposed)).rejects.toThrow('reconciliation-required')
  expect(mill.signatures.has(proposed.requestId)).toBe(false)
  expect(f.network.sent.size).toBe(9)
  const included = mill.writer.status(first).includedCompetitors
  expect(included).toEqual([rival.id('hex')])
  capture('disputed-backup', { saved, checked, result, included, paused, networkTransactions: f.network.sent.size,
    siblingSigned: mill.signatures.has(proposed.requestId) })
}, 30000)

it('rechecks a restored hold when the final retirement reached only the colour service', async () => {
  const { f, restore } = await retained()
  const { mill, split, a } = f
  await split.produce('X2', 13)
  await split.produce('D', 14)
  const receipt = await split.confirm(11, 15)
  const last = await split.close('M', 16, receipt)
  await advance(mill.writer, last, a.services)
  expect((await advance(mill.writer, last, a.services)).colour).toBe('admitted')
  await f.sync()
  const saved = restore()
  const checked: string[] = []
  for (const key of mill.writer.requests()) {
    const seen = await f.check(key)
    expect(seen.decision, key.requestId).toBe('clear')
    checked.push(key.requestId)
  }
  expect(mill.writer.resumeAllocation(split.digest)).toEqual({ step: 'reconcile', pending: [last] })
  expect(mill.writer.status(last).passport).toBe('unsent')
  expect(mill.reader.review(mill.view()).availableGrams).toBeUndefined()
  await mill.send('M', last)
  const complete = await verifyComplete(f)
  expect(mill.writer.retainAllocation(receipt)).toBe(false)
  capture('retirement-backup', { saved, checked, complete })
}, 30000)
