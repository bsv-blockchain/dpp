import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { openLotProfile } from '../../oneColor/lot.js'
import { openAllocationProfile, type AllocationView } from '../../oneColor/allocation.js'
import { commitment } from '../../oneColor/allocationPlan.js'
import { allocationFiles, at, authority, id, riceTrial } from './rice.js'
import { approval, lotFiles } from './lot.js'

const sample = (name = 'sequence'): AllocationView =>
  JSON.parse(readFileSync(new URL('./allocation/' + name + '.json', import.meta.url), 'utf8'))
const reader = openAllocationProfile(authority, allocationFiles())

it('keeps the first edition closed to allocation, including under an altered or unavailable edition', async () => {
  const legacy = await openLotProfile(authority, allocationFiles())
  expect(legacy.edition.status).not.toBe('verified')
  const old = await openAllocationProfile(approval, lotFiles())
  expect(old.review(sample()).status).not.toBe('verified')
  const limited = await openAllocationProfile({ ...authority, state: 'retired' }, allocationFiles())
  expect(limited.review(sample())).toMatchObject({ status: 'incomplete', reason: 'profile-retired' })
  const files = allocationFiles()
  const key = [...files.keys()].find(k => k.endsWith('mass.schema.json'))!
  files.get(key)![0] ^= 1
  expect((await openAllocationProfile(authority, files)).review(sample()).status).toBe('refused')
  files.delete(key)
  expect((await openAllocationProfile(authority, files)).review(sample()).status).toBe('incomplete')
})

it('uses signed endpoints in either direction and recognises only the exact same evidence on replay', async () => {
  const { review } = await reader
  const view = sample()
  const full = review(view)
  expect(full.status).toBe('verified')
  const m = full.lots.find(l => l.passportId === id('M'))!
  expect(m.sources.map(s => s.passportId)).toEqual([id('A'), id('B')])
  expect(m.outputs.map(s => s.passportId)).toEqual([id('X1'), id('X2'), id('D')])
  expect(m.remainingGrams).toBe(0)
  for (const o of m.outputs) {
    const lot = full.lots.find(l => l.passportId === o.passportId)!
    expect(lot.recordId).toBe(o.genesis)
    expect(lot.sources[0].passportId).toBe(m.passportId)
    expect(lot.sources[0].genesis).toBe(full.lots.find(l => l.passportId === id('A'))!.outputs[0].recordId)
  }
  const { approvals, branches, receipts } = view.evidence
  approvals.push(...structuredClone(approvals))
  receipts.push(...structuredClone(receipts))
  branches.push(...structuredClone(branches))
  approvals.reverse()
  receipts.reverse()
  branches.reverse()
  expect(review(view)).toEqual(full)
  const alternative = structuredClone(branches.find(b => b.passportId === id('A'))!)
  alternative.transactions.pop()
  branches.push(alternative)
  expect(review(view).status).toBe('refused')
  branches.reverse()
  expect(review(view).status).toBe('refused')
})

it('shows the signed source of a lone active child without lending it any stock', async () => {
  const { review } = await reader
  const view = sample()
  const branch = view.evidence.branches.find(b => b.passportId === id('D'))!
  const result = review({ pins: view.pins.filter(p => p.passportId === id('D')),
    evidence: { branches: [branch], approvals: [], receipts: [] } })
  expect(result).toMatchObject({ status: 'incomplete', reason: 'missing-approval',
    lots: [{ status: 'active', units: 1, sources: [{ passportId: id('M') }] }] })
  expect(result.lots[0].availableGrams).toBeUndefined()
})

it.each([
  ['one-kilogram discrepancy', (v: AllocationView) => { v.evidence.approvals[1].plan.lossGrams += 1000 }, 'mass-imbalance'],
  ['fractional gram', (v: AllocationView) => { v.evidence.approvals[1].plan.sources[0].grams += 0.5 }, 'invalid-mass'],
  ['unapproved mass unit', (v: AllocationView) => { Object.assign(v.evidence.approvals[0].plan, { unit: 'KGM' }) }, 'wrong-allocation-plan'],
  ['stale source digest', (v: AllocationView) => { v.evidence.approvals[0].plan.sources[0].recordDigest = '00'.repeat(32) }, 'wrong-source'],
  ['reused result funding', (v: AllocationView) => { v.pins[2].funding = v.pins[0].funding }, 'reused-funding'],
  ['changed approval', (v: AllocationView) => { v.evidence.approvals[0].signatures.reverse() }, 'bad-allocation-signature'],
  ['competing plan', (v: AllocationView) => {
    const extra = structuredClone(v.evidence.approvals[0])
    extra.plan.processId = 'another-attempt'
    v.evidence.approvals.push(extra)
  }, 'double-allocation'],
  ['ancestry cycle', (v: AllocationView) => { v.evidence.approvals[1].plan.outputs[0].passportId = id('A') }, 'cyclic-relationship'],
  ['source closed too soon', (v: AllocationView) => { v.evidence.receipts[0].result.confirmedAt = at(8) }, 'late-confirmation'],
  ['missing controller decision', (v: AllocationView) => { v.evidence.receipts[0].signatures.pop() }, 'wrong-approval-count'],
  ['swapped outputs', (v: AllocationView) => { v.evidence.receipts[1].result.issues.reverse() }, 'wrong-result'],
  ['substituted result signature', (v: AllocationView) => { v.evidence.receipts[1].signatures[1] = v.evidence.approvals[1].signatures[1] }, 'bad-allocation-signature'],
] as const)('withholds all dependent amounts for %s', async (_, change, reason) => {
  const view = sample()
  change(view)
  const r = (await reader).review(view)
  expect(r.status).not.toBe('verified')
  expect(r.reason).toBe(reason)
  expect(r.availableGrams).toBeUndefined()
  expect(r.lots.every(l => l.availableGrams === undefined)).toBe(true)
})

it('cannot allocate a source twice even with two properly signed proposals', async () => {
  const mill = await riceTrial()
  try {
    await mill.issue('A', 0)
    const original = await mill.plan('first', 1, ['A'], ['P', 'Q'], 0, 400000)
    const plan = { ...original.plan, processId: 'competing' }
    const competing = { plan, signatures: await mill.endorse(plan) }
    expect(() => mill.writer.retainAllocation(competing)).toThrow('double-allocation')
    const view = mill.view()
    view.evidence.approvals.push(competing)
    for (let i = 0; i < 2; i++) {
      expect(mill.reader.review(view)).toMatchObject({ status: 'refused', reason: 'double-allocation' })
      view.evidence.approvals.reverse()
    }
    expect(mill.writer.lotEvidence().approvals).toEqual([original])
  } finally { mill.dispose() }
})

it('rechecks the exact plan after the wallet prompt and refuses a changed outpoint', async () => {
  const mill = await riceTrial()
  try {
    await mill.issue('A', 0)
    const group = mill.transformation(await mill.plan('partial', 1, ['A'], ['P', 'Q'], 0, 400000))
    await group.hold('A', 2)
    const body = group.child('P', 4)
    await expect(mill.authorise('P', Object.assign({}, body, { profileUri: 'https://unapproved.example/' })))
      .rejects.toThrow('wrong-processor')
    await expect(mill.authorise('P', { ...body, feeLimitSatoshis: -1 })).rejects.toThrow('bad-amount')
    const changed = structuredClone(body)
    const ref = changed.event!.references![1]
    if (ref.purpose !== 'source') throw new Error('Expected held source')
    ref.recordId = 'ab'.repeat(32) + ':0'
    await expect(mill.authorise('P', changed)).rejects.toThrow('wrong-reservation')
    expect(mill.signatures.has(body.requestId)).toBe(false)
    const { draft, host, release } = await mill.build('P', body)
    const { key } = mill.writer.reserve(draft)
    host.duringPrompt = () => { host.evidence = async () => host.facts }
    await expect(mill.writer.sign(key, release)).rejects.toThrow('allocation-evidence-required')
    expect(mill.fundingCalls.has(key.requestId)).toBe(false)
    mill.reopen()
    expect(mill.writer.resumeAllocation(group.digest)).toEqual({ step: 'reconcile', pending: [key] })
    await expect(mill.writer.sign(key, release)).rejects.toThrow('signing-unavailable')
  } finally { mill.dispose() }
})

it('discovers the complete sequence from either end using signed references only', async () => {
  const { review, discover } = await reader
  const view = sample()
  const { pins, evidence } = view
  const seen = new Set<string>()
  const source = {
    async branches(passportId: string) {
      expect(seen.has(passportId)).toBe(false)
      seen.add(passportId)
      return evidence.branches.filter(b => b.passportId === passportId)
    },
    async documents(digest: string) {
      return {
        approvals: evidence.approvals.filter(a => commitment(a) === digest),
        receipts: evidence.receipts.filter(r => r.result.approval === digest),
      }
    },
  }
  for (const start of ['A', 'X1', 'D']) {
    seen.clear()
    expect(await discover(id(start), pins, source)).toEqual(review(view))
    expect(seen.size).toBe(6)
  }
  const wrong = await discover(id('D'), pins, { ...source, branches: async () => [evidence.branches[0]] })
  expect(wrong).toMatchObject({ status: 'refused', reason: 'wrong-lookup' })
  seen.clear()
  const swapped = await discover(id('X1'), pins, { ...source, documents: async () => evidence })
  expect(swapped).toMatchObject({ status: 'refused', reason: 'wrong-approval' })
  seen.clear()
  const absent = await discover(id('A'), pins, {
    ...source, branches: async p => p === id('X2') ? [] : source.branches(p),
  })
  expect(absent).toMatchObject({ status: 'incomplete', reason: 'missing-issue' })
  expect(absent.availableGrams).toBeUndefined()
  const lost = await discover(id('X1'), pins, { ...source, branches: async () => { throw new Error('offline') } })
  expect(lost).toMatchObject({ status: 'incomplete', reason: 'lookup-unavailable' })
}, 15000)
