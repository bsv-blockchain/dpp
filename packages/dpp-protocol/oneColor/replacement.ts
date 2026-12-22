import { Utils } from '@bsv/sdk'
import { encodeStrictCbor } from '@bsv/templates'
import { check, digest, message, REPLACEMENT, Refusal, sameMap, utc, verifies, type Acceptance, type Endpoint } from './record.js'
import { evidenceDigest, readHistory, type Expectations, type Profile, type Reading, type State } from './reader.js'
import { plainLock } from './transaction.js'
import { fixedPublisher } from './publishers.js'

type ReplacementWindow = { processId: string, approvedAt: string, expiresAt: string }
export type ReplacementTrust = { source: Expectations, successor: Expectations }
export type ReplacementEvidence = {
  source: readonly string[]
  successor: readonly string[]
  approval?: Approval
  sourceAcceptances?: ReadonlyMap<string, Acceptance>
  successorAcceptances?: ReadonlyMap<string, Acceptance>
}
export type Replacement = { trust: ReplacementTrust, evidence: ReplacementEvidence }
export type Review = {
  source: Reading
  successor: Reading
  status: 'verified' | 'incomplete' | 'refused'
  reason?: string
}

/** Before the reservation, agree exactly one result and its funding input.
 * Neither its future transaction ID nor the hold's is known at this point. */
export function replacementPlan(window: ReplacementWindow, source: State, trust: ReplacementTrust) {
  const { processId, approvedAt, expiresAt } = window
  const next = trust.successor
  return {
    format: REPLACEMENT, network: 'test', processId, approvedAt, expiresAt,
    subject: source.body.subject, profile: source.body.profile, profileDigest: source.body.profileDigest,
    evidenceDigest: evidenceDigest(source.body),
    source: {
      passportId: source.body.passportId, genesis: trust.source.assetId.slice(0, 64) + ':0',
      recordId: source.recordId, recordDigest: source.recordDigest, issuer: source.body.issuer,
      controller: source.body.controller, outcome: 'retire',
    },
    result: {
      position: 0, passportId: next.passportId, issuer: next.issuer, publisher: fixedPublisher(next.publisher),
      destination: next.destinations[next.issuer], funding: next.funding,
    },
  }
}

export type Plan = ReturnType<typeof replacementPlan>
export type Approval = { plan: Plan, sourceSignature: string, issuerSignature: string }
export const approvalDigest = (approval: Approval) => digest(encodeStrictCbor(approval))
export const planProof = (plan: Plan, role: 'source' | 'issuer') =>
  message('replacement-' + role, role + ' ' + plan.processId, encodeStrictCbor(plan))

function signature(hex: string): Uint8Array {
  check(typeof hex === 'string' && /^(?:[a-f0-9]{2}){1,72}$/.test(hex), 'bad-approval')
  return Uint8Array.from(Utils.toArray(hex, 'hex'))
}

function verifyApproval(approval: Approval, trust: ReplacementTrust, before: State, hold: State) {
  const { plan, sourceSignature, issuerSignature } = approval
  check(plan && Object.keys(approval).length === 3 && typeof plan.processId === 'string' &&
    /^[a-z0-9-]{1,64}$/.test(plan.processId), 'bad-approval')
  check(utc(plan.approvedAt) && utc(plan.expiresAt) && before.body.timestamp < plan.approvedAt &&
    plan.approvedAt <= hold.body.timestamp && hold.body.timestamp < plan.expiresAt, 'approval-window')
  const { funding } = trust.successor
  check(/^[a-f0-9]{64}:(0|[1-9][0-9]{0,9})$/.test(funding.outpoint) &&
    Number(funding.outpoint.split(':')[1]) <= 0xffffffff && plainLock(funding.lockingScript) &&
    Number.isSafeInteger(funding.satoshis) && funding.satoshis > 0, 'bad-funding')
  check(sameMap(plan, replacementPlan(plan, before, trust)), 'wrong-plan')
  check(verifies(trust.source.issuer, planProof(plan, 'source'), signature(sourceSignature)), 'bad-source-approval')
  check(verifies(trust.successor.issuer, planProof(plan, 'issuer'), signature(issuerSignature)), 'bad-issuer-approval')
  check(hold.link?.digest === approvalDigest(approval), 'wrong-approval')
}

function matches(ref: Endpoint, issue: State, state: State) {
  return ref.passportId === issue.body.passportId && ref.genesis === issue.recordId && ref.recordId === state.recordId
}

function compare(trust: ReplacementTrust, evidence: ReplacementEvidence, source: Reading, successor: Reading): string | undefined {
  // These plans name fixed signers. A change here needs another approval.
  fixedPublisher(trust.source.publisher)
  fixedPublisher(trust.successor.publisher)
  check(source.continuity !== 'broken', source.refusal ?? 'broken-source')
  check(successor.continuity !== 'broken', successor.refusal ?? 'broken-successor')
  check(trust.source.passportId !== trust.successor.passportId && trust.source.assetId !== trust.successor.assetId,
    'cyclic-relationship')
  check(trust.source.subject === trust.successor.subject, 'wrong-subject')
  check(trust.source.funding.outpoint !== trust.successor.funding.outpoint &&
    !source.history.some(s => s.recordId === trust.successor.funding.outpoint), 'reused-funding')
  if (!source.history.length) return 'missing-source'
  const position = source.history.findIndex(s => s.link?.role === 'reservation')
  if (position < 0) {
    check(source.history.at(-1)?.body.op !== 'RETIRE', 'source-closed')
    return 'missing-reservation'
  }
  const hold = source.history[position]
  const before = source.history[position - 1]
  // This trial covers a single replacement. A nested dependency needs its own
  // verified ancestry before this history could itself become a source.
  check(!source.history.slice(0, position).some(s => s.link) &&
    !successor.history.slice(1).some(s => s.link), 'unresolved-ancestry')
  if (!evidence.approval) return 'missing-approval'
  verifyApproval(evidence.approval, trust, before, hold)
  if (source.checks.some(s => s.acceptance === 'undisclosed')) return 'missing-source-consent'
  const issue = successor.history[0]
  if (!issue) return 'missing-issue'
  check(issue.link?.role === 'successor' && issue.link.digest === hold.link?.digest &&
    matches(issue.link.source, source.history[0], hold), 'wrong-source')
  // The existing joint approval has no permission to change processing rules.
  check(issue.body.format === before.body.format, 'format-changed')
  check(evidenceDigest(issue.body) === evidence.approval.plan.evidenceDigest, 'product-changed')
  const expires = evidence.approval.plan.expiresAt
  check(hold.body.timestamp < issue.body.timestamp && issue.body.timestamp < expires, 'issue-window')
  const close = source.history[position + 1]
  if (!close) return 'missing-closure'
  check(close.link?.role === 'closure' && matches(close.link.successor, issue, issue), 'wrong-successor')
  check(issue.body.timestamp < close.body.timestamp && close.body.timestamp < expires, 'closure-window')
  // The approval must already have been effective when the first dependent
  // action was taken. No later receipt can retrospectively clear that action.
  check(!successor.history[1] || successor.history[1].body.timestamp > close.body.timestamp, 'premature-continuation')
  if (successor.checks.some(s => s.acceptance === 'undisclosed')) return 'missing-successor-consent'
}

function review({ trust, evidence }: Replacement, profile: Profile): Review {
  const source = readHistory(evidence.source, trust.source, profile, evidence.sourceAcceptances)
  const successor = readHistory(evidence.successor, trust.successor, profile, evidence.successorAcceptances)
  try {
    const reason = compare(trust, evidence, source, successor)
    return reason ? { source, successor, status: 'incomplete', reason } : { source, successor, status: 'verified' }
  } catch (error) {
    return { source, successor, status: 'refused', reason: error instanceof Refusal ? error.message : 'bad-approval' }
  }
}

/** Reconcile all supplied candidates. Re-reading an identical reservation or
 * result is harmless. Competing signed histories block both, in either order. */
export function reviewReplacements(cases: readonly Replacement[], profile: Profile): Review[] {
  const reports = cases.map(c => review(c, profile))
  const claims = new Map<string, { value: string, report: Review }[]>()
  function claim(key: string, value: string, report: Review) {
    const choices = claims.get(key) ?? []
    choices.push({ value, report })
    claims.set(key, choices)
  }
  for (const [i, report] of reports.entries()) {
    const { source, successor } = report
    // A locally verified input signature remains evidence of a competing
    // spend even if the new output failed the passport checks.
    for (const branch of [source, successor]) {
      for (const step of branch.checks) {
        if (step.spent && step.txid) claim('spend/' + step.spent, step.txid, report)
      }
      const first = branch.history[0]
      if (first) claim('passport/' + first.body.passportId, first.recordId, report)
    }
    if (report.status === 'refused') continue
    const hold = source.history.find(s => s.link?.role === 'reservation')
    const issue = successor.history[0]
    if (!hold?.link) continue
    const key = 'source/' + hold.body.passportId
    claim(key, hold.recordId, report)
    const approval = cases[i].evidence.approval
    if (approval) claim('process/' + approval.plan.processId, hold.link.digest, report)
    if (issue) claim('slot/' + hold.link.digest, issue.recordId, report)
  }
  for (const choices of claims.values()) {
    if (choices.every(c => c.value === choices[0].value)) continue
    for (const { report } of choices) {
      if (report.status === 'refused') continue
      report.status = 'refused'
      report.reason = 'competing-replacement'
    }
  }
  for (const report of reports) {
    if (report.status !== 'verified') continue
    report.source.continuity = 'verified'
    report.successor.continuity = 'verified'
  }
  return reports
}
