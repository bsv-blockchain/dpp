import { readBranch } from './reader.mjs'
import { digest, encode, equal, keys, requireThat as check, signature, time } from './wire.mjs'

export const point = (history, state) => ({
  passportId: state.body.passportId, genesis: history[0].recordId, recordId: state.recordId,
})
export const proofOfProduct = ({ publicJSON, protectedDigest }) => digest({ publicJSON, protectedDigest })
export const reference = (purpose, endpoint) => ({ purpose, ...endpoint })
export const approvalRef = (representation, digest) => ({ purpose: 'approval', representation, digest })

export function mandate(m, trust, issue) {
  check(m.passportId === trust.passportId && m.issuer === trust.issuer && m.publisher === trust.publisher &&
    m.destination === issue.body.destinationScript && equal(m.funding, trust.funding) &&
    proofOfProduct(issue.body) === m.evidenceDigest, 'mandate-mismatch')
}

export async function replacement(trust, evidence, policy, alternative) {
  const report = { reportVersion: 'replacement-exercise@1', status: 'incomplete' }
  const read = (key, transactions) => readBranch({ transactions, trust: trust[key],
    relationship: 'dpp-replacement@1' }, policy)
  const source = await read('source', evidence.source)
  const target = await read('successor', evidence.successor)
  check(source.continuity === 'verified' && target.continuity === 'verified', 'invalid-history')
  if (!evidence.approval) return { ...report, reason: 'missing-approval' }
  const { plan, sourceSignature, issuerSignature } = evidence.approval
  const { approvedAt, expiresAt, processId } = plan
  check(/^[a-z0-9-]{1,64}$/.test(processId) && plan.format === 'dpp-replacement@1' && plan.network === 'test' && time(approvedAt) && time(expiresAt) &&
    plan.subject === trust.source.subject && plan.subject === trust.successor.subject &&
    trust.source.passportId !== trust.successor.passportId && trust.source.assetId !== trust.successor.assetId &&
    plan.profile === policy.profile && plan.profileDigest === policy.bindingDigest, 'invalid-plan')
  for (const [role, key, sig] of [['source', trust.source.issuer, sourceSignature], ['issuer', trust.successor.issuer, issuerSignature]]) {
    await signature(key, role + ' ' + processId, 'dpp-1color@1/replacement-' + role, [encode(plan)], sig, 'bad-approval')
  }
  const history = source.history
  const i = history.findIndex(s => s.recordId === plan.source.recordId)
  const prior = history[i], hold = history[i + 1], closure = history[i + 2], issue = target.history[0]
  check(prior && hold && issue && prior.body.timestamp < approvedAt && approvedAt <= hold.body.timestamp &&
    hold.body.timestamp <= issue.body.timestamp && issue.body.timestamp < expiresAt, 'wrong-window')
  check(equal(plan.source, { ...point(history, prior), controller: prior.body.controller, issuer: prior.body.issuer,
    recordDigest: prior.recordDigest, outcome: 'retire' }) && plan.result.position === 0, 'wrong-source')
  mandate({ ...plan.result, evidenceDigest: plan.evidenceDigest }, trust.successor, issue)
  const hash = digest(evidence.approval), approval = approvalRef(plan.format, hash)
  const from = point(history, hold), to = point(target.history, issue)
  check(hold.body.event.changeReason === 'hold' && equal(hold.body.event.references, [approval]) &&
    equal(issue.body.event.references, [approval, reference('source', from)]), 'wrong-links')
  if (!closure) return { ...report, reason: 'missing-closure' }
  check(closure.body.op === 'RETIRE' && closure.body.timestamp >= issue.body.timestamp && closure.body.timestamp < expiresAt &&
    equal(closure.body.event.references, [approval, reference('successor', to),
      { purpose: 'target', recordId: hold.recordId }]), 'wrong-closure')
  if (alternative) {
    const other = await read('source', alternative)
    const competing = other.checks.find(s => s.spent === hold.recordId && s.txid !== source.checks[i + 2].txid)
    if (competing) return { ...report, status: 'refused', reason: 'competing-replacement',
      alternative: competing.refusal, successorContinuity: 'incomplete' }
  }
  return { ...report, status: 'verified', reason: null, source: from, successor: to,
    digest: hash, closure: closure.recordId }
}

export async function components({ policy, histories, changes }, rules) {
  const records = new Map()
  check(new Set(policy.eventIds).size === policy.eventIds.length &&
    equal(changes.map(c => c.change.event.eventID), policy.eventIds), 'missing-events')
  for (const trust of policy.items) {
    const branches = histories.filter(h => h.passportId === trust.passportId)
    check(branches.length === 1 && !records.has(trust.passportId), 'missing-history')
    const result = await readBranch({ ...branches[0], trust }, rules)
    check(result.continuity === 'verified', 'incomplete-assembly')
    records.set(trust.passportId, result.history)
  }
  return associations(records, changes)
}

// Only a pending decision can omit signatures. Its event, participants,
// installation and time still have to satisfy the same rules as a replay.
export async function associations(records, changes, validate, pending) {
  const open = new Map(), intervals = []
  let last = ''
  const candidate = pending && { change: pending }
  for (const entry of candidate ? [...changes, candidate] : changes) {
    const { change } = entry
    const { event, parent, component } = change
    const at = event.eventTime
    check(change.format === 'dpp-component@1' && change.network === 'test' && time(at) && at > last &&
      event.type === 'AssociationEvent' && event.eventTimeZoneOffset === '+00:00', 'invalid-association')
    check(keys(event, 'type eventID eventTime eventTimeZoneOffset action parentID childEPCs') &&
      keys(change, 'format network parent component event' + (event.action === 'DELETE' ? ' installation' : '')) &&
      (!validate || validate(event)), 'invalid-association')
    last = at
    for (const role of ['parent', 'component']) {
      const pin = change[role], history = records.get(pin.passportId)
      const state = history?.findLast(s => s.body.timestamp <= at)
      check(state?.body.status === 'active' && equal(pin, point(history, state)) &&
        (role === 'parent' ? event.parentID === state.body.subject : equal(event.childEPCs, [state.body.subject])),
      'wrong-component')
      if (entry !== candidate) await signature(state.body.controller, 'association ' + digest(change), 'dpp-1color@1/component-' + role,
        [encode(change)], entry[role + 'Signature'], 'unsigned-association')
    }
    const id = component.passportId
    if (event.action === 'ADD') {
      check(!open.has(id), 'already-installed')
      let cursor = parent.passportId
      while (cursor) { check(cursor !== id, 'component-cycle'); cursor = open.get(cursor)?.parent }
      const interval = { parent: parent.passportId, component: id, installation: event.eventID, from: at }
      open.set(id, interval)
      intervals.push(interval)
    } else {
      const active = open.get(id)
      check(event.action === 'DELETE' && active?.parent === parent.passportId &&
        change.installation === active.installation, 'unknown-association')
      Object.assign(active, { removal: event.eventID, until: at })
      open.delete(id)
    }
  }
  return { reportVersion: 'dpp-1color-components@1', status: 'verified', intervals }
}
