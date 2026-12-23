import { writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { afterEach, expect } from 'vitest'
import { Transaction, Utils } from '@bsv/sdk'
import { colorTopic } from '@bsv/color-permission-module'
import type { Signed } from '../../../dpp-protocol/experimental/oneColor/publication.js'
import type { Key } from '../../../dpp-protocol/experimental/oneColor/writer.js'
import { allocationEvent } from '../../../dpp-protocol/oneColor/links.js'
import { id, riceTrial } from '../../../dpp-protocol/test/oneColor/rice.js'
import type { millBackup } from '../../../dpp-protocol/test/oneColor/millBackup.js'
import { advance } from '../../experimental/oneColor/delivery.js'
import { Provider } from '../../experimental/oneColor/client.js'
import { reconcilePair } from '../../experimental/oneColor/reconcile.js'
import { millNetwork } from './network.js'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })

export function capture(name: string, observations: object) {
  const dir = process.env.DPP_1COLOR_ALLOCATION_OUTPUT
  if (!dir) return
  if (!isAbsolute(dir)) throw new Error('Use an absolute output directory')
  writeFileSync(join(dir, name + '.json'), JSON.stringify(observations, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
}

type Sites = Awaited<ReturnType<typeof millNetwork>>
type Plan = ReturnType<Sites['mill']['transformation']>
type Trial = Sites & {
  split: Plan, merge: Plan, first: Key, hold: Key, left: Key
  pinsAtIssue: ReturnType<Sites['mill']['view']>['pins']
  signed(key: Key): Signed
  check(key: Key, other?: Sites['b']): ReturnType<typeof reconcilePair>
  store?: ReturnType<typeof millBackup>
}

export async function interrupted(loseReply = false, store?: Trial['store']): Promise<Trial> {
  if (store) cleanup.push(store.dispose)
  const f = await millNetwork(store?.journal('enrol'))
  cleanup.push(f.dispose)
  const { mill, headers, a, b } = f
  await mill.issue('A', 0)
  await mill.issue('B', 1)
  const merge = mill.transformation(await mill.plan('merge', 2, ['A', 'B'], ['M']))
  await merge.hold('A', 3)
  const hold = mill.writer.requests().at(-1)!
  await merge.hold('B', 4)
  await merge.produce('M', 6)
  const receipt = await merge.confirm(5, 7)
  const left = await merge.close('A', 8, receipt)
  const right = await merge.close('B', 8, receipt)
  await mill.send('A', left)
  await mill.send('B', right)
  const split = mill.transformation(await mill.plan('split', 9, ['M'], ['X1', 'X2', 'D'], 300000))
  await split.hold('M', 10)
  const first = await mill.prepare('X1', split.child('X1', 12))
  // Recognition changes the X1 pin after the last delivery edit. Keep the
  // settings that the holder actually has until publication commits.
  const pinsAtIssue = mill.view().pins
  if (loseReply) {
    for (let i = 0; i < 3; i++) await advance(mill.writer, first, a.services)
    const passport = new Provider(a.p.writer, async (url, init) => {
      const response = await fetch(url, init)
      if (!String(url).endsWith('/submit')) return response
      await response.arrayBuffer()
      throw new Error('lost after processing')
    })
    expect((await advance(mill.writer, first, { ...a.services, passport })).passport).toBe('unavailable')
    mill.reopen(store?.journal())
  } else await mill.send('X1', first)
  await f.sync()
  const signed = (key: Key) => mill.writer.restore(key).signed!
  const check = (key: Key, other = b) => reconcilePair(mill.writer, key, [a.pair, other.pair],
    f.select(key.passportId), headers, f.network)
  return { ...f, split, merge, first, hold, left, signed, check, store, pinsAtIssue }
}

// A disconnected second copy of the fixture wallet can spend the same
// input. Only the isolated hosts enrol the alternative deployment.
export async function competing(f: Trial, target: 'A' | 'X1'): Promise<{ isolated: Sites['a'], rival: Transaction }> {
  const peer = await riceTrial()
  cleanup.push(peer.dispose)
  if (target === 'A') {
    await peer.issue('A', 0)
    await peer.issue('B', 1)
    const plan = peer.transformation(await peer.plan('merge', 2, ['A', 'B'], ['M']))
    const action = peer.action('A', 3, 'UPDATE', allocationEvent({ role: 'reserve', digest: plan.digest }))
    peer.deliver('A', await peer.prepare('A', { ...action, nonce: 'ee'.repeat(32) }))
  } else {
    await peer.issue('X1', 12)
  }
  const pin = peer.pin(target)
  const isolated = await f.site(target === 'A' ? undefined : pin)
  const history = peer.history(target)
  const txs = peer.writer.requests().filter(k => k.passportId === pin.passportId).map(k =>
    Transaction.fromAtomicBEEF(Utils.toArray(peer.writer.restore(k).signed!.atomicBeef, 'hex')))
  for (const [i, tx] of txs.entries()) {
    const deploy = i ? tx.inputs[0].sourceTransaction! : tx
    f.headers.include(deploy.inputs[0].sourceTransaction!, target === 'A' ? 900000 : 900003)
    await isolated.services.passport.submit(['tm_dpp'], tx.toBEEF())
    await isolated.services.colour.submit([i ? colorTopic(pin.assetId) : 'tm_color'], tx.toBEEF())
  }
  const entry = isolated.dpp.entries.find(e => e.trust.passportId === pin.passportId)!
  expect((await isolated.pair.passport.exportPassport(entry, f.headers)).history).toEqual(history)
  const log = await isolated.pair.colour.colourHistory(pin.assetId, f.headers)
  expect([...log.values()].map(tx => tx.toHex())).toEqual(history)
  const rival = txs.at(-1)!
  const original = Transaction.fromHex(f.signed(target === 'A' ? f.hold : f.first).raw)
  expect(rival.id('hex')).not.toBe(original.id('hex'))
  const points = (tx: Transaction) => tx.inputs.map(input => [input.sourceTXID, input.sourceOutputIndex])
  expect(points(rival)).toEqual(points(original))
  return { isolated, rival }
}

export function withheld(f: Trial) {
  const { mill, split } = f
  const next = mill.writer.resumeAllocation(split.digest)
  expect(next.step).toBe('reconcile')
  const view = mill.reader.review(mill.view())
  expect(view.availableGrams).toBeUndefined()
  expect(view.lossGrams).toBeUndefined()
  expect(view.lots.every(lot => lot.availableGrams === undefined)).toBe(true)
  const current = mill.writer.requests().filter(k => mill.writer.status(k).currentUnit)
  expect(current).toEqual([])
  return { next, status: view.status, reason: view.reason, current }
}

export async function finish(f: Trial, second?: Key) {
  const { mill, split } = f
  if (second) await mill.send('X2', second)
  else await split.produce('X2', 13)
  expect(mill.writer.resumeAllocation(split.digest)).toEqual({ step: 'issue', passports: [id('D')] })
  await split.produce('D', 14)
  const receipt = await split.confirm(11, 15)
  expect(mill.writer.retainAllocation(receipt)).toBe(false)
  await mill.send('M', await split.close('M', 16, receipt))
  return verifyComplete(f)
}

export async function verifyComplete(f: Trial) {
  const { mill, split, network } = f
  mill.reopen(f.store?.journal())
  await f.sync()
  await f.sync()
  expect(mill.writer.resumeAllocation(split.digest)).toEqual({ step: 'complete' })
  const view = mill.view()
  const report = mill.reader.review(view)
  expect(report).toMatchObject({ status: 'verified', availableGrams: 2700000, lossGrams: 300000 })
  expect(await f.read('A')).toEqual(report)
  expect(await f.read('X1', f.a.pair.passport)).toEqual(report)
  expect(view.evidence.branches).toHaveLength(6)
  expect(view.evidence.approvals).toHaveLength(2)
  expect(view.evidence.receipts).toHaveLength(2)
  const requests = mill.writer.requests()
  for (const key of requests.filter(k => mill.writer.restore(k).op === 'ISSUE')) {
    if (['X1', 'X2', 'D'].some(n => id(n) === key.passportId)) await f.observe(key)
  }
  const live = requests.filter(k => mill.writer.status(k).currentUnit).map(k => k.passportId)
  expect(live).toEqual(['X1', 'X2', 'D'].map(id))
  const actions = requests.map(k => ({
    request: k.requestId, txid: f.signed(k).txid, signatures: mill.signatures.get(k.requestId),
    fundingCalls: mill.fundingCalls.get(k.requestId), sends: network.sent.get(f.signed(k).txid),
  }))
  expect(actions).toHaveLength(12)
  expect(network.sent.size).toBe(12)
  expect(actions.every(x => x.signatures === 1 && x.fundingCalls === 1 && x.sends === 1)).toBe(true)
  return { actions, live, availableGrams: report.availableGrams, lossGrams: report.lossGrams }
}
