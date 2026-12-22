import { copyFileSync, renameSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { millBackup } from '../../../dpp-protocol/test/oneColor/millBackup.js'
import { advance } from '../../experimental/oneColor/delivery.js'
import { capture, competing, finish, interrupted, verifyComplete, withheld } from './allocationTrial.js'

async function checkpointed() {
  const store = millBackup(true)
  const f = await interrupted(false, store)
  const { mill } = f
  const { witness, protection } = store.files
  const { checkpoint } = protection!
  mill.close()
  const through = store.separate()
  copyFileSync(witness, witness + '.old')
  copyFileSync(checkpoint, checkpoint + '.old')
  mill.reopen(store.journal())

  function lose() {
    const changes = store.changes()
    store.lose(mill)
    unlinkSync(witness)
    return { through, later: changes.length - through }
  }
  function rebuild() {
    mill.reopen(store.journal('rebuild'))
    const { approvals } = mill.writer.lotEvidence()
    const split = mill.transformation(approvals.find(a => a.plan.processId === 'split')!)
    expect(split.digest).toBe(f.split.digest)
    const keys = mill.writer.requests()
    expect(withheld(f).next).toEqual({ step: 'reconcile', pending: keys })
    mill.reopen(store.journal())
    return { keys, split }
  }
  async function checkEarlier(count: number) {
    const checked: string[] = []
    for (const key of mill.writer.requests().slice(0, count)) {
      expect((await f.check(key)).decision, key.requestId).toBe('clear')
      checked.push(key.requestId)
    }
    expect(checked).toHaveLength(count)
    return checked
  }
  return { f, store, witness, checkpoint, lose, rebuild, checkEarlier }
}

it('recovers X2 from the wallet after losing the journal and witness during signing', async () => {
  const { f, store, checkpoint, lose, rebuild, checkEarlier } = await checkpointed()
  const { mill, network } = f
  const action = f.split.child('X2', 13)
  const { draft, release } = await mill.build('X2', action)
  const { key } = mill.writer.reserve(draft)
  // Only the scripted wallet retains the result. The writer has committed
  // the signing attempt and neither provider has seen this deployment.
  let walletResult = ''
  await expect(mill.writer.sign(key, async layout => {
    walletResult = await release(layout)
    throw Error('wallet-reply-lost')
  })).rejects.toThrow('wallet-reply-lost')
  const saved = lose()
  renameSync(checkpoint, checkpoint + '.current')
  copyFileSync(checkpoint + '.old', checkpoint)
  expect(() => mill.reopen(store.journal('rebuild'))).toThrow('mill-checkpoint-mismatch')
  renameSync(checkpoint + '.current', checkpoint)
  const { keys, split } = rebuild()
  const second = keys.at(-1)!
  expect(second).toEqual(key)
  const checked = await checkEarlier(9)
  const paused = withheld(f)
  expect(paused.next).toEqual({ step: 'reconcile', pending: [second] })
  const waiting = mill.writer.status(second).phase
  expect(waiting).toBe('signing')
  expect(network.sent.size).toBe(9)
  await expect(mill.writer.sign(second, release)).rejects.toThrow('signing-unavailable')
  await expect(mill.authorise('X2', action)).rejects.toThrow('reconciliation-required')
  const next = split.child('D', 14)
  await expect(mill.authorise('D', next)).rejects.toThrow('reconciliation-required')
  expect(mill.signatures.has(next.requestId)).toBe(false)
  expect(() => mill.writer.recover(second, f.signed(f.first).atomicBeef)).toThrow('review-changed')
  const txid = mill.writer.recover(second, walletResult)
  expect(mill.writer.recover(second, walletResult)).toBe(txid)
  const complete = await finish({ ...f, split }, second)
  capture('wallet-checkpoint', { saved, checked, paused, waiting, txid, complete })
}, 30000)

it('extends a stale witness only from the verified archive and never repeats a network send', async () => {
  const { f, store, witness, lose, rebuild, checkEarlier } = await checkpointed()
  const { mill, network, a } = f
  const second = await mill.prepare('X2', f.split.child('X2', 13))
  const original = f.signed(second)
  const { ticket } = mill.writer.begin(second, 'network')
  await network.send(original.raw)
  const finalChange = join(store.files.archive, store.changes().at(-1)!)
  const saved = lose()
  copyFileSync(witness + '.old', witness)
  expect(() => mill.reopen(store.journal('recover'))).toThrow('stale-mill-witness')
  renameSync(finalChange, finalChange + '.missing')
  expect(() => mill.reopen(store.journal('rebuild'))).toThrow('missing-mill-change')
  expect(store.changes()).toHaveLength(saved.through)
  renameSync(finalChange + '.missing', finalChange)
  const { keys, split } = rebuild()
  const recovered = keys.at(-1)!
  const checked = await checkEarlier(9)
  expect(f.signed(recovered)).toEqual(original)
  expect(mill.writer.status(recovered).deliveries[0]).toMatchObject(ticket)
  network.state = 'UNKNOWN'
  expect((await advance(mill.writer, recovered, a.services)).network).toBe('unavailable')
  expect(withheld(f).next).toEqual({ step: 'reconcile', pending: [recovered] })
  network.state = 'SEEN_ON_NETWORK'
  expect((await advance(mill.writer, recovered, a.services)).network).toBe('seen')
  expect(network.sent.get(original.txid)).toBe(1)
  const complete = await finish({ ...f, split }, recovered)
  capture('send-checkpoint', { saved, checked, ticket, complete })
}, 30000)

it('keeps a proven rival after witness loss when both live sites show the original child', async () => {
  const { f, lose, rebuild, checkEarlier } = await checkpointed()
  const { mill, first } = f
  const { isolated, rival } = await competing(f, 'X1')
  expect((await f.check(first, isolated)).decision).toBe('competing')
  const path = f.headers.include(rival, 900055)
  expect(await mill.writer.proof(first, path, f.headers, rival.id('hex'))).toBe(true)
  const saved = lose()
  const { split } = rebuild()
  const checked = await checkEarlier(8)
  const result = await f.check(first)
  expect(result).toMatchObject({ decision: 'blocked', a: { passport: 'present' }, b: { passport: 'present' } })
  const paused = withheld(f)
  expect(paused.next).toEqual({ step: 'reconcile', pending: [first] })
  const action = split.child('X2', 13)
  await expect(mill.authorise('X2', action)).rejects.toThrow('reconciliation-required')
  const included = mill.writer.status(first).includedCompetitors
  expect(included).toEqual([rival.id('hex')])
  const siblingSigned = mill.signatures.has(action.requestId)
  expect(siblingSigned).toBe(false)
  expect(f.network.sent.size).toBe(9)
  capture('rival-checkpoint', { saved, checked, result, paused, included, siblingSigned, networkTransactions: f.network.sent.size })
}, 30000)

it('rebuilds a second time after completion without reviving the retired sources', async () => {
  const { f, lose, rebuild, checkEarlier } = await checkpointed()
  const saved = lose()
  const { split } = rebuild()
  const checked = await checkEarlier(9)
  const complete = await finish({ ...f, split })
  const latest = lose()
  rebuild()
  const rechecked = await checkEarlier(12)
  expect(await verifyComplete(f)).toEqual(complete)
  capture('repeat-checkpoint', { saved, checked, complete, latest, rechecked })
}, 30000)
