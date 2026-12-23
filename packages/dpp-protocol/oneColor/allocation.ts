/** Reconstruct allocations from independently pinned, funded lot histories.
 * The same ordered checks run before approving an action and on signed facts. */
import { Ajv2020 } from 'ajv/dist/2020.js'
import { parseTransaction, inputPoint } from './transaction.js'
import { check, Refusal, RESULT, sameMap, utc, type Acceptance, type Body, type Endpoint } from './record.js'
import { readLink } from './links.js'
import { requiredActor, transition } from './lifecycle.js'
import { evidenceDigest, readHistory, verifyControl, verifyProduct, type Expectations, type Profile, type State } from './reader.js'
import { resolveEdition, type resolveLot } from './lotProfile.js'
import { allocationExpectations } from './lotSchemas.js'
import type { FundingTransactions } from './funding.js'
import {
  checkAncestry, checkSignatures, commitment, endpoint, mass, validatePlan,
  type Approval, type Receipt, type AllocationPlan, type AllocationPin,
} from './allocationPlan.js'

export type LotBranch = {
  passportId: string
  transactions: string[]
  acceptances?: Record<string, Acceptance>
  fundingTransactions?: FundingTransactions
}
export type AllocationEvidence = { branches: LotBranch[], approvals: Approval[], receipts: Receipt[] }
export type AllocationView = { pins: AllocationPin[], evidence: AllocationEvidence }
export type AllocationSource = {
  branches: (passportId: string) => Promise<LotBranch[]>
  documents: (digest: string) => Promise<Pick<AllocationEvidence, 'approvals' | 'receipts'>>
}
type Process = {
  processId: string, digest: string, kind: 'merge' | 'split' | 'combined' | 'conversion'
  inputs: string[], outputs: string[], inputGrams: number, outputGrams: number, lossGrams: number
  held: number, issued: number, decided: number, confirmed: boolean, completedAt?: string
}
type Lot = {
  passportId: string, recordId: string, status: Body['status'], units: number, declaredGrams: number,
  remainingGrams?: number, availableGrams?: number, sources: Endpoint[], outputs: Endpoint[], dependencies: string[]
}
export type AllocationReport = {
  reportVersion: 'dpp-1color-allocation@1', status: 'verified' | 'incomplete' | 'refused', reason?: string
  lots: Lot[], processes: Process[], availableGrams?: number, lossGrams?: number
  settlement: 'unknown', spendability: 'unknown'
}

const valid = new Ajv2020({ strict: true, ownProperties: true }).compile<AllocationPin>(allocationExpectations)
class Missing extends Refusal {}
function need(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Missing(reason)
}
function grams(body: Body) {
  const { commodity, netMassGrams } = JSON.parse(body.publicJSON)
  check(commodity === 'rice', 'wrong-commodity')
  return mass(netMassGrams)
}
type Histories = Map<string, State[]>
type Proposal = { body: Body, history: readonly string[], now: string, trust: Expectations }

function proposed(profile: Profile, pin: AllocationPin, body: Body, history: State[]) {
  const prior = history.at(-1)
  check(prior ? body.op !== 'ISSUE' && prior.body.op !== 'RETIRE' && body.previous === prior.recordId &&
    body.previousDigest === prior.recordDigest && body.assetId === pin.assetId && prior.body.timestamp < body.timestamp :
    body.op === 'ISSUE' && !pin.assetId && !body.previous && !body.assetId, 'stale-source')
  check(body.network === 'test' && body.issuer === pin.issuer && body.publisher === pin.publisher &&
    body.actor === requiredActor(body, history, pin.issuer), 'unauthorised-actor')
  check(!history.some(s => s.body.nonce === body.nonce || s.body.requestId === body.requestId), 'replayed-request')
  verifyProduct(body, pin, profile, history)
  verifyControl(body, pin, prior, true)
  const link = readLink(body, true)
  const { status, ...restrictions } = transition(body, 'proposed', link, history, profile)
  check(body.status === status && body.outputIndex === 0 && body.units === (body.op === 'RETIRE' ? 0 : 1) &&
    (body.op !== 'RETIRE' || body.destinationScript === '') &&
    body.carrierSatoshis === body.units && body.feeLimitSatoshis <= pin.feeLimitSatoshis, 'wrong-effect')
  return { recordId: 'proposed', recordDigest: '', body, link, ...restrictions }
}

function collect(profile: Profile, view: AllocationView, report: AllocationReport, proposal?: Proposal) {
  const { evidence } = view
  check(profile.allocation && view.pins.length <= 64 && evidence.branches.length <= 128 &&
    evidence.approvals.length <= 64 && evidence.receipts.length <= 64, 'allocation-limit')
  const pins = new Map<string, AllocationPin>()
  const subjects = new Set<string>(), coins = new Set<string>()
  for (const pin of view.pins) {
    check(valid(pin) && !pins.has(pin.passportId) && !subjects.has(pin.subject), 'duplicate-or-invalid-pin')
    check(!coins.has(pin.funding.outpoint), 'reused-funding')
    coins.add(pin.funding.outpoint)
    subjects.add(pin.subject)
    pins.set(pin.passportId, pin)
  }
  const histories: Histories = new Map()
  const raw = new Map<string, string[]>()
  const spent = new Set<string>()
  const requests = new Set<string>()
  for (const branch of evidence.branches) {
    const { passportId, transactions } = branch
    const pin = pins.get(passportId)
    need(pin?.assetId, 'missing-origin')
    check(Array.isArray(transactions) && transactions.length > 0 && transactions.length <= 64 &&
      transactions.every(s => typeof s === 'string' && s.length <= 131072), 'invalid-branch')
    const previous = raw.get(passportId)
    if (previous) {
      check(previous.length === transactions.length && previous.every((s, i) => transactions[i] === s),
        'competing-history')
    }
    const reading = readHistory(transactions, { ...pin, fundingTransactions: branch.fundingTransactions },
      profile, new Map(Object.entries(branch.acceptances ?? {})))
    if (reading.refusal) {
      if (reading.continuity === 'incomplete') throw new Missing(reading.refusal)
      throw new Refusal(reading.refusal)
    }
    need(!reading.checks.some(c => c.acceptance === 'undisclosed'), 'missing-consent')
    if (previous) continue
    for (const [i, hex] of transactions.entries()) {
      const tx = parseTransaction(hex)
      for (const input of tx.inputs) {
        const point = inputPoint(input)
        check(!spent.has(point), 'reused-input')
        spent.add(point)
      }
      const { nonce } = reading.history[i].body
      check(!requests.has(nonce), 'replayed-request')
      requests.add(nonce)
    }
    histories.set(passportId, reading.history)
    raw.set(passportId, transactions)
  }
  if (proposal) {
    const { body, history, now } = proposal
    const pin = pins.get(body.passportId)
    need(pin, 'missing-passport')
    check(pin.assetId === proposal.trust.assetId && sameMap(pin.funding, proposal.trust.funding) &&
      pin.feeLimitSatoshis === proposal.trust.feeLimitSatoshis &&
      sameMap(pin.feeTerms?.[body.requestId] ?? {}, proposal.trust.feeTerms?.[body.requestId] ?? {}),
    'wrong-lot-expectations')
    const branch = histories.get(body.passportId) ?? []
    const bytes = raw.get(body.passportId) ?? []
    check(bytes.length === history.length && bytes.every((hex, i) => hex === history[i]) &&
      !requests.has(body.nonce) && !spent.has(body.previous ?? pin.funding.outpoint), 'stale-source')
    check(utc(now) && body.timestamp <= now && now < body.expiresAt, 'outside-window')
    branch.push(proposed(profile, pin, body, branch))
    histories.set(body.passportId, branch)
  }
  for (const [passportId, states] of histories) {
    const tip = states.at(-1)!
    const lot: Lot = { passportId, recordId: tip.recordId, status: tip.body.status, units: tip.body.units,
      declaredGrams: grams(tip.body), sources: [], outputs: [], dependencies: [] }
    for (const { link } of states) {
      if (!link) continue
      if (!lot.dependencies.includes(link.digest)) lot.dependencies.push(link.digest)
      if (link.role === 'produce') lot.sources = link.sources
      if (link.role === 'consume' || link.role === 'retain') lot.outputs.push(...link.outputs)
    }
    report.lots.push(lot)
  }
  report.lots.sort((a, b) => a.passportId.localeCompare(b.passportId))
  return { pins, histories }
}

type Work = {
  plan: AllocationPlan, process: Process, holds: Map<string, State>, issues: Map<string, State>,
  result?: string, confirmedAt?: string
}
type Moment = { at: string } & ({ approval: Approval } | { receipt: Receipt } | { state: State })
const ordered = (ids: string[], found: Map<string, State>) => ids.map(id => endpoint(found.get(id)!))

function moments(histories: Histories, evidence: AllocationEvidence) {
  const events: Moment[] = []
  const edges = new Map<string, Set<string>>()
  const seen = new Set<string>()
  for (const states of histories.values()) for (const state of states) events.push({ at: state.body.timestamp, state })
  for (const approval of evidence.approvals) {
    check(Array.isArray(approval.plan?.outputs) && approval.plan.outputs.length <= 16 &&
      Array.isArray(approval.plan.sources) && approval.plan.sources.length <= 16, 'bad-participant-count')
    const id = commitment(approval)
    if (seen.has(id)) continue
    seen.add(id)
    const { plan } = approval
    for (const s of plan.sources) {
      const edgesFrom = edges.get(s.passportId) ?? new Set<string>()
      for (const o of plan.outputs) edgesFrom.add(o.passportId)
      edges.set(s.passportId, edgesFrom)
    }
    events.push({ at: plan.approvedAt, approval })
  }
  checkAncestry(edges)
  for (const receipt of evidence.receipts) {
    const id = commitment(receipt)
    if (seen.has(id)) continue
    seen.add(id)
    events.push({ at: receipt.result.confirmedAt, receipt })
  }
  check(events.every(e => utc(e.at)), 'bad-time')
  return events.sort((a, b) => a.at.localeCompare(b.at))
}

function replay(profile: Profile, view: AllocationView, report: AllocationReport, proposal?: Proposal) {
  const { pins, histories } = collect(profile, view, report, proposal)
  const tips = new Map<string, State>()
  const balances = new Map<string, number>()
  const processes = new Map<string, Work>()
  const allocated = new Map<string, Work>()
  const owners = new Set<string>()
  const releasedAt = new Map<string, string>()

  function approve(approval: Approval) {
    const { plan, signatures } = approval
    const { processId, sources, outputs, approvedAt } = plan
    check(Object.keys(approval).length === 2 && !owners.has(processId), 'replayed-process')
    owners.add(processId)
    const inputs = sources.map(s => s.passportId), results = outputs.map(o => o.passportId)
    for (const id of [...inputs, ...results]) {
      need(pins.has(id), 'missing-passport')
      check(!allocated.has(id) && (!releasedAt.has(id) || releasedAt.get(id)! < approvedAt), 'double-allocation')
    }
    const { incoming, produced } = validatePlan(plan, profile, pins)
    for (const s of sources) {
      const before = tips.get(s.passportId)
      need(before, 'missing-source')
      check(before.body.status === 'active' && before.body.timestamp < approvedAt &&
        sameMap(s, { ...endpoint(before), recordDigest: before.recordDigest, controller: before.body.controller,
          grams: s.grams, remainingGrams: s.remainingGrams }), 'wrong-source')
      check(balances.get(s.passportId) === s.grams + s.remainingGrams, 'over-allocation')
    }
    check(results.every(id => !tips.has(id)), 'reused-result')
    checkSignatures(plan, pins, signatures)
    const process: Process = {
      processId, digest: commitment(approval), inputs, outputs: results, inputGrams: incoming,
      outputGrams: produced, lossGrams: plan.lossGrams, held: 0, issued: 0, decided: 0, confirmed: false,
      kind: inputs.length > 1 ? results.length > 1 ? 'combined' : 'merge' : results.length > 1 ? 'split' : 'conversion',
    }
    const work: Work = { plan, process, holds: new Map(), issues: new Map() }
    processes.set(process.digest, work)
    for (const id of [...inputs, ...results]) allocated.set(id, work)
    report.processes.push(process)
  }

  function confirm(receipt: Receipt) {
    const { result, signatures } = receipt
    const { confirmedAt, measuredAt, approval } = result
    const work = processes.get(approval)
    need(work, 'missing-approval')
    const { plan, process, holds, issues } = work
    check(!work.result && Object.keys(receipt).length === 2, 'competing-confirmation')
    need(issues.size === process.outputs.length, 'missing-issue')
    check(utc(measuredAt) && [...holds.values()].every(s => s.body.timestamp < measuredAt) &&
      [...issues.values()].every(s => measuredAt <= s.body.timestamp && s.body.timestamp < confirmedAt) &&
      confirmedAt < plan.expiresAt, 'wrong-measurement-window')
    check(sameMap(result, {
      format: RESULT, approval, measuredAt, confirmedAt,
      holds: ordered(process.inputs, holds), issues: ordered(process.outputs, issues),
    }), 'wrong-result')
    checkSignatures(plan, pins, signatures, result)
    work.result = commitment(receipt)
    work.confirmedAt = confirmedAt
    process.confirmed = true
  }

  function apply(state: State) {
    const { body, link } = state
    const { passportId: id, timestamp } = body
    const work = allocated.get(id)
    const prior = tips.get(id)
    check(!releasedAt.has(id) || releasedAt.get(id)! < timestamp, 'premature-continuation')
    if (!work) {
      if (link) {
        check(!processes.has(link.digest), 'replayed-allocation')
        throw new Missing('missing-approval')
      }
      if (body.op === 'ISSUE') balances.set(id, grams(body))
      check(body.op !== 'RETIRE', 'allocation-decision-required')
    } else {
      const { process, plan, holds, issues } = work
      check(timestamp > plan.approvedAt && timestamp < plan.expiresAt &&
        (state.recordId !== 'proposed' || proposal!.now < plan.expiresAt), 'allocation-window')
      check(link?.digest === process.digest, 'premature-continuation')
      if (link.role === 'reserve') {
        const source = plan.sources.find(s => s.passportId === id)
        check(source && prior?.recordId === source.recordId && !holds.has(id), 'wrong-reservation')
        holds.set(id, state)
        process.held++
      } else if (link.role === 'produce') {
        need(holds.size === process.inputs.length, 'missing-reservation')
        check([...holds.values()].every(s => s.body.timestamp < timestamp) &&
          sameMap({ refs: link.sources }, { refs: ordered(process.inputs, holds) }), 'wrong-reservation')
        const output = plan.outputs.find(o => o.passportId === id)
        check(output && !issues.has(id) && grams(body) === output.grams &&
          evidenceDigest(body) === output.evidenceDigest, 'wrong-output')
        issues.set(id, state)
        process.issued++
      } else {
        check(link.role === 'consume' || link.role === 'retain', 'wrong-allocation-action')
        if (!work.result && view.evidence.receipts.some(r => r.result.approval === process.digest)) {
          throw new Refusal('late-confirmation')
        }
        need(work.result && work.confirmedAt, 'missing-confirmation')
        const source = plan.sources.find(s => s.passportId === id)
        check(source && work.confirmedAt < timestamp && link.result === work.result &&
          link.target === holds.get(id)?.recordId && sameMap({ refs: link.outputs }, { refs: ordered(process.outputs, issues) }) &&
          link.role === (source.remainingGrams ? 'retain' : 'consume'), 'wrong-disposition')
        process.decided++
        if (process.decided === process.inputs.length) {
          process.completedAt = timestamp
          for (const s of plan.sources) balances.set(s.passportId, s.remainingGrams)
          for (const o of plan.outputs) balances.set(o.passportId, o.grams)
          for (const participant of [...process.inputs, ...process.outputs]) {
            allocated.delete(participant)
            releasedAt.set(participant, timestamp)
          }
        }
      }
    }
    tips.set(id, state)
  }

  for (const moment of moments(histories, view.evidence)) {
    if (proposal) check(moment.at <= proposal.now, 'future-evidence')
    if ('approval' in moment) approve(moment.approval)
    else if ('receipt' in moment) confirm(moment.receipt)
    else apply(moment.state)
  }
  if (proposal) return
  need(tips.size > 0, 'missing-history')
  for (const process of report.processes) {
    need(process.held === process.inputs.length, 'missing-reservation')
    need(process.issued === process.outputs.length, 'missing-issue')
    need(process.confirmed, 'missing-confirmation')
    need(process.completedAt, 'missing-closure')
  }
  for (const lot of report.lots) {
    lot.remainingGrams = balances.get(lot.passportId)!
    lot.availableGrams = lot.status === 'active' ? lot.remainingGrams : 0
  }
  report.availableGrams = report.lots.reduce((n, l) => n + l.availableGrams!, 0)
  report.lossGrams = report.processes.reduce((n, p) => n + p.lossGrams, 0)
  report.status = 'verified'
}

function empty(): AllocationReport {
  return { reportVersion: 'dpp-1color-allocation@1', status: 'incomplete', lots: [], processes: [],
    settlement: 'unknown', spendability: 'unknown' }
}

/** Called by the signing host with its own current evidence. Never infer
 * completion from the recorded active status of an individual output. */
export function checkAllocationAction(profile: Profile, view: AllocationView, proposal: Proposal) {
  const report = empty()
  replay(profile, view, report, proposal)
  const ref = proposal.body.event?.references?.[0]
  return ref?.purpose === 'approval' ? report.processes.find(p => p.digest === ref.digest) : undefined
}

export function reviewAllocation(profile: Profile, view: AllocationView) {
  const report = empty()
  try { replay(profile, view, report) }
  catch (error) {
    report.status = error instanceof Missing ? 'incomplete' : 'refused'
    report.reason = error instanceof Refusal ? error.message : 'invalid-allocation'
  }
  return report
}

export async function openAllocationProfile(...args: Parameters<typeof resolveLot>) {
  const { profile, edition } = await resolveEdition(true, ...args)
  function review(view: AllocationView) {
    const report = empty()
    if (edition.status !== 'verified') {
      report.status = edition.status === 'failed' ? 'refused' : 'incomplete'
      report.reason = edition.reason
      return report
    }
    return reviewAllocation(profile, view)
  }
  // Lookup results supply bytes, never direction, authority or a completion
  // verdict. Only visit independently recognised identifiers, at most once.
  async function discover(start: string, expected: AllocationPin[], source: AllocationSource) {
    const pins = structuredClone(expected)
    const evidence: AllocationEvidence = { branches: [], approvals: [], receipts: [] }
    const view = { pins, evidence }
    if (edition.status !== 'verified') return review(view)
    const queue = new Set([start])
    const documents = new Set<string>()
    const allowed = new Map(pins.map(p => [p.passportId, p]))
    try {
      check(pins.length <= 64 && allowed.size === pins.length && allowed.has(start), 'invalid-start')
      for (const passportId of queue) {
        if (!allowed.has(passportId)) continue
        const branches = structuredClone(await source.branches(passportId))
        check(Array.isArray(branches) && branches.every(b => b.passportId === passportId), 'wrong-lookup')
        if (!branches.length) continue
        const one = empty()
        collect(profile, { pins, evidence: { branches, approvals: [], receipts: [] } }, one)
        evidence.branches.push(...branches)
        const lot = one.lots[0]
        for (const ref of [...lot.sources, ...lot.outputs]) queue.add(ref.passportId)
        for (const digest of lot.dependencies) {
          if (documents.has(digest)) continue
          check(documents.size < 64, 'allocation-limit')
          documents.add(digest)
          const found = structuredClone(await source.documents(digest))
          check(Array.isArray(found.approvals) && Array.isArray(found.receipts) &&
            evidence.approvals.length + found.approvals.length <= 64 &&
            evidence.receipts.length + found.receipts.length <= 64, 'allocation-limit')
          for (const approval of found.approvals) {
            check(Array.isArray(approval.plan?.sources) && approval.plan.sources.length <= 16 &&
              Array.isArray(approval.plan.outputs) && approval.plan.outputs.length <= 16, 'bad-participant-count')
            check(commitment(approval) === digest, 'wrong-approval')
            // A hold can precede every issue. Its signed commitment identifies
            // the intended peers even before the source has a forward link.
            for (const p of [...approval.plan.sources, ...approval.plan.outputs]) queue.add(p.passportId)
            evidence.approvals.push(approval)
          }
          for (const receipt of found.receipts) {
            check(receipt.result.approval === digest, 'wrong-confirmation')
            evidence.receipts.push(receipt)
          }
        }
      }
    } catch (error) {
      const report = empty()
      if (error instanceof Refusal && !(error instanceof Missing)) report.status = 'refused'
      report.reason = error instanceof Refusal ? error.message : 'lookup-unavailable'
      return report
    }
    return review(view)
  }
  return Object.freeze({ profile, edition, review, discover })
}
