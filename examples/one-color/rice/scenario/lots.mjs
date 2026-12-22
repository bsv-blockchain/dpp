import assert from 'node:assert/strict'
import { allocationFiles, id, riceTrial } from '../../packages/dpp-protocol/test/oneColor/rice.js'

// A different question from identifying an individual consumer pack.
// Never add an unconfirmed child or the consumed parent to usable stock.
export async function lots(observe) {
  const mill = await riceTrial()
  const files = Object.fromEntries([...allocationFiles()].map(([p, v]) => [p.split('/').at(-1), v]))
  const readings = []
  async function compare(stage, expected, view = mill.view()) {
    const primary = mill.reader.review(view)
    const second = await observe({ kind: 'lots', files, view })
    for (const result of [primary, second]) {
      assert.equal(result.status, expected, stage + ' ' + result.reason)
      if (expected !== 'verified') {
        assert.equal(result.availableGrams, undefined)
        assert.equal(result.lossGrams, undefined)
      }
    }
    if (expected === 'verified') assert.deepEqual(primary, second)
    if (expected === 'incomplete') assert.equal(primary.reason, second.reason)
    readings.push({ stage, status: primary.status, reason: primary.reason ?? null,
      availableGrams: primary.availableGrams ?? null, lossGrams: primary.lossGrams ?? null })
    return primary
  }
  try {
    await mill.issue('A', 0)
    await mill.issue('B', 1)
    const merge = mill.transformation(await mill.plan('merge', 2, ['A', 'B'], ['M']))
    await merge.hold('A', 3)
    await merge.hold('B', 4)
    await merge.produce('M', 6)
    const result = await merge.confirm(5, 7)
    const a = await merge.close('A', 8, result), b = await merge.close('B', 8, result)
    mill.deliver('A', a)
    mill.reopen()
    assert.deepEqual(mill.writer.resumeAllocation(merge.digest), { step: 'reconcile', pending: [b] })
    await compare('missing-parent-closure', 'incomplete')
    mill.deliver('B', b)
    assert.equal((await compare('merged', 'verified')).availableGrams, 3000000)

    const split = mill.transformation(await mill.plan('split', 9, ['M'], ['X1', 'X2', 'D'], 300000))
    await split.hold('M', 10)
    const first = await split.produce('X1', 12)
    const original = mill.writer.restore(first).signed
    mill.reopen()
    mill.observe(first, original.recordId)
    assert.equal(mill.writer.status(first).currentUnit, false)
    await compare('interrupted-after-X1', 'incomplete')
    const pending = mill.writer.resumeAllocation(split.digest)
    assert.deepEqual(pending, { step: 'issue', passports: [id('X2'), id('D')] })
    const resumed = pending.passports.map(p => p.split('/').at(-1))
    for (const [i, lot] of resumed.entries()) await split.produce(lot, i + 13)
    const receipt = await split.confirm(11, 15)
    const closure = await split.close('M', 16, receipt)
    await compare('awaiting-mill-closure', 'incomplete')
    mill.deliver('M', closure)
    mill.reopen()
    const verified = await compare('reconciled', 'verified')
    assert.equal(mill.writer.resumeAllocation(split.digest).step, 'complete')
    assert.deepEqual(mill.writer.restore(first).signed, original)
    assert.equal(mill.signatures.get(first.requestId), 1)
    assert.equal(mill.fundingCalls.get(first.requestId), 1)
    assert.equal(verified.lots.length, 6)
    const mass = Object.fromEntries(verified.lots.map(l => [l.passportId.split('/').at(-1), l.availableGrams]))
    assert.deepEqual(mass, { A: 0, B: 0, M: 0, X1: 1200000, X2: 600000, D: 900000 })
    assert.equal(verified.availableGrams + verified.lossGrams, 3000000)
    const retry = mill.view()
    for (const kind of ['approvals', 'receipts']) retry.evidence[kind].push(structuredClone(retry.evidence[kind][0]))
    assert.deepEqual(await compare('duplicate-delivery', 'verified', retry), verified)
    for (const [name, alter] of [
      ['changed-loss', e => { e.approvals[1].plan.lossGrams++ }],
      ['wrong-unit', e => { e.approvals[0].plan.unit = 'KGM' }],
      ['conflicting-result', e => {
        const conflict = structuredClone(e.receipts[0])
        conflict.result.confirmedAt = '2026-12-19T09:00:00.000Z'
        e.receipts.push(conflict)
      }],
    ]) {
      const input = mill.view()
      alter(input.evidence)
      await compare(name, 'refused', input)
    }
    return { edition: 'example-rice-lot@2', basis: 'net', unit: 'GRM', inputGrams: [1000000, 2000000],
      resumed, firstSignatures: mill.signatures.get(first.requestId), firstFundingCalls: mill.fundingCalls.get(first.requestId),
      availableByLot: mass, readings, settlement: verified.settlement, spendability: verified.spendability }
  } finally { mill.dispose() }
}
