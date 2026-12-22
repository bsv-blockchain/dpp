import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { P2PKH, Transaction, Utils } from '@bsv/sdk'
import { commitment } from '../../oneColor/allocationPlan.js'
import { allocationEvent } from '../../oneColor/links.js'
import { recipientProof } from '../../oneColor/record.js'
import { evidenceDigest } from '../../oneColor/reader.js'
import { identity, receiver, receiverSpend, sign } from './bicycle.js'
import { admit } from './recovery.js'
import { at, id, riceTrial } from './rice.js'

it('resumes merge and split with the original first child and no duplicate issuance', async () => {
  const mill = await riceTrial()
  try {
    const rival = await mill.build('A', { ...mill.action('A', 0, 'ISSUE'), nonce: 'ef'.repeat(32) }, true)
    await mill.issue('A', 0)
    const origin = mill.writer.requests()[0]
    await mill.issue('B', 1)
    const merge = mill.transformation(await mill.plan('merge', 2, ['A', 'B'], ['M']))
    await merge.hold('A', 3)
    await merge.hold('B', 4)
    await merge.produce('M', 6)
    const receipt = await merge.confirm(5, 7)
    const a = await merge.close('A', 8, receipt)
    expect(() => mill.writer.begin(a, 'network')).toThrow('decisions-not-prepared')
    const b = await merge.close('B', 8, receipt)
    mill.deliver('A', a)
    mill.reopen()
    expect(mill.reader.review(mill.view())).toMatchObject({ status: 'incomplete', reason: 'missing-closure' })
    expect(mill.writer.resumeAllocation(merge.digest)).toEqual({ step: 'reconcile', pending: [b] })
    mill.deliver('B', b)
    expect(mill.reader.review(mill.view())).toMatchObject({ status: 'verified', availableGrams: 3000000 })
    const split = mill.transformation(await mill.plan('split', 9, ['M'], ['X1', 'X2', 'D'], 300000))
    await split.hold('M', 10)
    const first = await split.produce('X1', 12)
    const original = mill.writer.restore(first).signed!
    mill.reopen()
    mill.observe(first, original.recordId)
    expect(mill.writer.status(first)).toMatchObject({ admitted: true, currentUnit: false })
    const partial = mill.reader.review(mill.view())
    expect(partial).toMatchObject({ status: 'incomplete', reason: 'missing-issue' })
    expect(partial.lots.find(l => l.passportId === id('X1'))).toMatchObject({ status: 'active', units: 1 })
    expect(partial.availableGrams).toBeUndefined()
    expect(mill.writer.restore(first).signed).toEqual(original)
    const next = mill.writer.resumeAllocation(split.digest)
    expect(next).toEqual({ step: 'issue', passports: [id('X2'), id('D')] })
    if (next.step !== 'issue') throw new Error('Expected outstanding issues')
    for (const [i, passport] of next.passports.entries()) {
      await split.produce(passport === id('X2') ? 'X2' : 'D', 13 + i)
    }
    const result = await split.confirm(11, 15)
    mill.deliver('M', await split.close('M', 16, result))
    const ready = mill.reader.review(mill.view())
    expect(ready).toMatchObject({ status: 'verified', availableGrams: 2700000, lossGrams: 300000 })
    expect(ready.lots.filter(l => l.units === 1)).toHaveLength(3)
    expect(mill.writer.resumeAllocation(split.digest)).toEqual({ step: 'complete' })
    expect(mill.view()).toEqual(sample('sequence'))
    expect(mill.signatures.get(first.requestId)).toBe(1)
    expect(mill.fundingCalls.get(first.requestId)).toBe(1)
    mill.observe(first, original.recordId)
    expect(mill.writer.status(first).currentUnit).toBe(true)
    // A valid competing spend at the first deployment invalidates the
    // dependency even when all later deliveries succeeded before the dispute.
    mill.writer.competingSpend(origin, await rival.fund())
    mill.reopen()
    expect(mill.history('A')).toEqual([])
    expect(mill.reader.review(mill.view()).availableGrams).toBeUndefined()
    expect(mill.writer.resumeAllocation(split.digest)).toEqual({ step: 'reconcile', pending: [origin] })
    expect(mill.writer.status(first).currentUnit).toBe(false)
    expect(mill.writer.restore(first).signed).toEqual(original)
  } finally { mill.dispose() }
}, 30000)

const sample = (name: string) => JSON.parse(readFileSync(new URL('./allocation/' + name + '.json', import.meta.url), 'utf8'))

it('rechecks sibling disputes across the funding prompt and never repeats an uncertain wallet call', async () => {
  const mill = await riceTrial()
  try {
    await mill.issue('A', 0)
    const split = mill.transformation(await mill.plan('partial', 1, ['A'], ['P', 'Q'], 0, 400000))
    await split.hold('A', 2)
    const first = await split.produce('P', 4)
    const { draft, host, release } = await mill.build('Q', split.child('Q', 5))
    const { key } = mill.writer.reserve(draft)
    host.duringPrompt = () => { mill.writer.beginReconciliation(first) }
    await expect(mill.writer.sign(key, release)).rejects.toThrow('reconciliation-required')
    mill.reopen()
    expect(mill.writer.resumeAllocation(split.digest)).toEqual({ step: 'reconcile', pending: [first, key] })
    await expect(mill.writer.sign(key, release)).rejects.toThrow('signing-unavailable')
    expect(mill.signatures.get(key.requestId)).toBe(1)
    expect(mill.fundingCalls.has(key.requestId)).toBe(false)
  } finally { mill.dispose() }
})

it('blocks a prepared sibling before network hand-off and keeps its signed bytes', async () => {
  const mill = await riceTrial()
  try {
    await mill.issue('A', 0)
    const split = mill.transformation(await mill.plan('partial', 1, ['A'], ['P', 'Q'], 0, 400000))
    await split.hold('A', 2)
    const first = await split.produce('P', 4)
    const second = await mill.prepare('Q', split.child('Q', 5))
    const original = mill.writer.restore(second).signed
    mill.writer.beginReconciliation(first)
    mill.reopen()
    expect(() => mill.writer.begin(second, 'network')).toThrow('reconciliation-required')
    expect(mill.writer.status(second).deliveries).toEqual([])
    expect(mill.writer.restore(second).signed).toEqual(original)
    expect(mill.fundingCalls.get(second.requestId)).toBe(1)
  } finally { mill.dispose() }
})

it('reconciles an unanswered final issue of a combined transformation by exact transaction', async () => {
  const mill = await riceTrial()
  try {
    await mill.issue('A', 0)
    await mill.issue('B', 1)
    const approved = await mill.plan('combined', 2, ['A', 'B'], ['X1', 'X2', 'D'], 300000)
    const work = mill.transformation(approved)
    expect(mill.writer.retainAllocation(approved)).toBe(false)
    await work.hold('B', 3)
    mill.reopen()
    expect(mill.writer.resumeAllocation(work.digest)).toEqual({ step: 'reserve', passports: [id('A')] })
    await work.hold('A', 4)
    await work.produce('X1', 6)
    await work.produce('X2', 7)
    const key = await mill.prepare('D', work.child('D', 8))
    const packet = mill.writer.begin(key, 'network')
    mill.reopen()
    expect(mill.reader.review(mill.view()).reason).toBe('missing-issue')
    expect(mill.writer.resumeAllocation(work.digest)).toEqual({ step: 'reconcile', pending: [key] })
    expect(() => mill.writer.begin(key, 'network')).toThrow('already-requested')
    expect(mill.writer.restore(key).signed?.raw).toBe(packet.raw)
    mill.writer.answer(key, packet.ticket, 'seen')
    for (const route of ['discovery', 'colour', 'passport'] as const) admit(mill.writer, key, route)
    mill.recognise('D', key)
    expect(mill.writer.resumeAllocation(work.digest).step).toBe('confirm')
    const confirmed = await work.confirm(5, 9)
    const a = await work.close('A', 10, confirmed)
    const b = await work.close('B', 10, confirmed)
    mill.deliver('B', b)
    mill.deliver('A', a)
    const full = mill.reader.review(mill.view())
    expect(full).toMatchObject({ status: 'verified', processes: [{ kind: 'combined', decided: 2 }],
      availableGrams: 2700000, lossGrams: 300000 })
    expect(full.lots).toHaveLength(5)
    expect(mill.fundingCalls.get(key.requestId)).toBe(1)
    expect(mill.view()).toEqual(sample('combined'))
  } finally { mill.dispose() }
}, 30000)

it('retains the original measurement and releases only the unconsumed remainder', async () => {
  const mill = await riceTrial()
  try {
    await mill.issue('A', 0)
    const work = mill.transformation(await mill.plan('partial', 1, ['A'], ['P', 'Q'], 0, 400000))
    await work.hold('A', 2)
    const hold = mill.tip('A').recordId
    await work.produce('P', 4)
    await work.produce('Q', 5)
    const result = await work.confirm(3, 6)
    mill.deliver('A', await work.close('A', 7, result))
    const held = mill.reader.review(mill.view())
    expect(held).toMatchObject({ status: 'verified', availableGrams: 600000 })
    expect(held.lots.find(l => l.passportId === id('A'))).toMatchObject({ status: 'inactive', availableGrams: 0 })
    const release = mill.action('A', 8, 'UPDATE', {
      eventFormat: 'dpp-event@1', changeReason: 'release', references: [{ purpose: 'target', recordId: hold }],
    })
    mill.deliver('A', await mill.prepare('A', release))
    const complete = mill.reader.review(mill.view())
    expect(complete).toMatchObject({ status: 'verified', availableGrams: 1000000 })
    expect(complete.lots.find(l => l.passportId === id('A'))).toMatchObject({
      status: 'active', declaredGrams: 1000000, availableGrams: 400000,
    })
    expect(mill.view()).toEqual(sample('partial'))
    await expect(mill.plan('again', 9, ['A'], ['X2'], 400000)).rejects.toThrow('over-allocation')
    expect(mill.view().evidence.approvals).toHaveLength(1)
  } finally { mill.dispose() }
}, 30000)

it('blocks an incomplete child at actor, writer and reader even with a valid spend and recipient signature', async () => {
  const mill = await riceTrial()
  try {
    await mill.issue('M', 0)
    const approval = await mill.plan('split', 1, ['M'], ['X1', 'X2', 'D'], 300000)
    const work = mill.transformation(approval)
    await work.hold('M', 2)
    await work.produce('X1', 4)
    const child = mill.pin('X1')
    const destinationScript = new P2PKH().lock(receiverSpend.toPublicKey().toHash()).toHex()
    child.destinations = { ...child.destinations, [identity(receiver)]: destinationScript }
    const body = { ...mill.action('X1', 5, 'TRANSFER'), controller: identity(receiver), destinationScript }
    await expect(mill.authorise('X1', body)).rejects.toThrow('premature-continuation')
    expect(mill.signatures.has(body.requestId)).toBe(false)
    const unchecked = await mill.build('X1', body, true)
    const raw = await unchecked.fund()
    const tx = Transaction.fromHex(raw)
    const decision = { slot: 'recipient', decision: 'accept', decisionAt: at(5), evidenceDigest: evidenceDigest(body) } as const
    const inputs = Transaction.fromHex(mill.history('X1')[0]).outputs.map(o => o.satoshis!)
    const signature = Utils.toHex(Array.from(await sign(receiver, recipientProof(tx, inputs, body, decision))))
    const receipt = { decision, signature }
    expect(() => mill.writer.reserve({ ...unchecked.draft, acceptances: [[body.requestId, receipt]] }))
      .toThrow('premature-continuation')
    const exposed = mill.view()
    const branch = exposed.evidence.branches.find(b => b.passportId === id('X1'))!
    branch.transactions.push(raw)
    branch.acceptances = { [body.requestId]: receipt }
    expect(mill.reader.review(exposed)).toMatchObject({ status: 'refused', reason: 'premature-continuation' })
    const second = mill.action('X1', 6, 'UPDATE', allocationEvent({ role: 'reserve', digest: commitment(approval) }))
    await expect(mill.authorise('X1', second)).rejects.toThrow('wrong-reservation')
    expect(mill.signatures.has(second.requestId)).toBe(false)
    const release = mill.action('M', 7, 'UPDATE', { eventFormat: 'dpp-event@1', changeReason: 'release',
      references: [{ purpose: 'target', recordId: mill.tip('M').recordId }] })
    await expect(mill.authorise('M', release)).rejects.toThrow('source-reserved')
  } finally { mill.dispose() }
}, 30000)
