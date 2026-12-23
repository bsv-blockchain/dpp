import { Decision, digest, encode, equal, keys, requireThat as check, signature, time } from './wire.mjs'

const reversals = new Map([
  ['duplicate-issuance', 'duplicate-ruled-out'],
  ['subject-mismatch', 'subject-confirmed'],
])

async function appointment(state, history, policy, papers, reviewAt) {
  const { body, recordId } = state
  const id = body.grantDigest
  const grant = papers?.grants?.[id], status = papers?.statuses?.[id], execution = papers?.executions?.[recordId]
  const pending = recordId === 'pending' && reviewAt !== undefined
  check(grant && status && (pending || execution) && policy?.observer, 'missing-delegation-evidence', true)
  const g = grant.statement, s = status.statement, x = pending ? undefined : execution.statement
  check((pending ? [grant, status] : [grant, status, execution]).every(item => keys(item, 'statement signature') && typeof item.signature === 'string') &&
    keys(g, 'network issuer delegate passportId assetId subject profile profileDigest controlRecord operation reason field canDelegate nonce validFrom validUntil') &&
    keys(s, 'grantDigest asOf revokedAt') && (pending || keys(x, 'grantDigest recordId approvedAt spentAt')), 'wrong-grant')
  const principals = [body.issuer, body.publisher, body.controller, body.custodian]
  check(/^[0-9a-f]{64}$/.test(g.nonce) && body.profile === 'general@2' && policy.observer !== g.delegate &&
    !principals.includes(g.delegate) && !principals.includes(policy.observer), 'wrong-scope')
  const statusDigest = digest(s)
  check(statusDigest === policy.statusDigests?.[id], 'disputed-status', true)
  check(digest(g) === id && s.grantDigest === id && (pending || x.grantDigest === id && x.recordId === recordId), 'wrong-grant')
  const control = history.findLast(e => e.body.op === 'ISSUE' || e.body.op === 'TRANSFER')
  check(['network', 'issuer', 'passportId', 'assetId', 'subject', 'profile', 'profileDigest']
    .every(k => body[k] === g[k]) && g.controlRecord === control?.recordId && g.delegate === body.actor &&
    g.reason === 'correction' && g.operation === 'UPDATE' && g.field === '/careNote' && g.canDelegate === false, 'wrong-scope')
  const { validFrom, validUntil } = g
  const approvedAt = pending ? reviewAt : x.approvedAt
  const spentAt = pending ? reviewAt : x.spentAt
  check([approvedAt, spentAt, validFrom, validUntil, s.asOf].every(time) && validFrom <= body.timestamp &&
    body.timestamp <= approvedAt && approvedAt <= spentAt && spentAt < validUntil && spentAt < body.expiresAt &&
    (s.revokedAt === null || time(s.revokedAt) && s.revokedAt <= s.asOf && spentAt < s.revokedAt), 'invalid-grant-time')
  if (pending) {
    const age = Date.parse(reviewAt) - Date.parse(s.asOf)
    check(Number.isSafeInteger(policy.maxAgeMs) && policy.maxAgeMs <= 300000 &&
      age >= 0 && age < policy.maxAgeMs, 'stale-grant-status')
  } else check(s.asOf >= spentAt, 'invalid-grant-time')
  for (const [item, role, key, signer] of [
    [grant, 'grant', 'grant ' + id, body.issuer], [status, 'grant-status', 'status ' + id, body.issuer],
    ...(pending ? [] : [[execution, 'execution', 'execution ' + recordId, policy.observer]]),
  ]) {
    // The appointment evidence keeps its own domain on later record editions.
    await signature(signer, key, 'dpp-1color@6/' + role, [encode(item.statement)], item.signature, 'bad-' + role)
  }
  return { grantDigest: id, principal: body.issuer, delegate: g.delegate, field: g.field,
    controlRecord: g.controlRecord, validFrom, validUntil, revokedAt: s.revokedAt, observer: policy.observer,
    approvedAt, spentAt, statusAsOf: s.asOf, statusDigest }
}

export async function transition(state, history, version, context, step) {
  const { body: b, recordId } = state
  const { trust, delegationEvidence, relationship } = context
  const { issuer, event, controller, custodian, op } = b
  const change = event?.changeReason, refs = event?.references ?? []
  const before = history.at(-1), last = before?.body
  const holds = state.holds = [...before?.holds ?? []]
  const findings = [...before?.findings ?? []]
  if (version >= 3) state.findings = findings
  check(Array.isArray(refs) && refs.every(r => r && typeof r.purpose === 'string'), 'bad-event')
  const approval = refs.find(r => r.purpose === 'approval')
  const linked = approval || change === 'succession' || change === 'profile:allocation'
  if (linked) check(relationship && approval?.representation === relationship, 'unresolved-relationship', true)
  const destination = op === 'ISSUE' ? trust.initialHolder?.destinationScript ?? trust.issueDestination ??
    trust.destinations[issuer] : trust.destinations[custodian ?? controller]
  let expectedActor = issuer
  if (event) {
    check(event.eventFormat === 'dpp-event@1' && typeof change === 'string' && Array.isArray(refs) &&
      Object.keys(event).every(k => ['eventFormat', 'changeReason', 'references', 'scope'].includes(k)), 'bad-event')
    if (version >= 3) check(!('scope' in event), 'bad-event')
  }
  if (change !== 'invalidation' && change !== 'invalidation-reversal') check(!b.findingGrounds, 'bad-grounds')
  if (change !== 'recovery') check(!b.recoveryAuthority, 'bad-recovery')
  if (change !== 'correction') check(!b.grantDigest, 'wrong-scope')
  const target = () => {
    check(refs.length === 1 && refs[0].purpose === 'target' && keys(refs[0], 'recordId purpose'), 'bad-target')
    return refs[0].recordId
  }
  const live = !holds.length && !findings.length
  if (!last) {
    check(op === 'ISSUE' && (!event || linked && change === 'succession'), 'wrong-operation')
    check(b.actor === issuer, 'unauthorised-actor')
    step.authority = 'verified'
    const initial = trust.initialHolder
    check(custodian === initial?.custodian && controller === (initial?.controller ?? issuer) &&
      (!initial || version >= 4) && (!custodian || version >= 5 &&
        ![issuer, b.publisher, controller].includes(custodian)), 'wrong-custody')
  } else if (op === 'TRANSFER') {
    expectedActor = last.controller
    check(!custodian && destination !== last.destinationScript, 'wrong-destination')
    if (change === 'profile:managed-exit') {
      check(version >= 5 && last.custodian && controller === last.controller && live && !refs.length, 'wrong-custody')
    } else {
      check(controller !== last.controller && !last.custodian, 'wrong-custody')
      if (change === 'recovery') {
        check(version >= 7 && holds.length > 0 && !findings.length && !linked &&
          equal(refs, holds.map(id => ({ purpose: 'target', recordId: id }))), 'wrong-holds')
        check(trust.recoveryAuthority, 'missing-recovery-authority', true)
        check(b.recoveryAuthority === trust.recoveryAuthority &&
          ![issuer, b.publisher, last.controller, controller].includes(b.recoveryAuthority), 'bad-recovery')
      } else check(!event && live, 'restricted-transfer')
    }
  } else {
    check(b.controller === last.controller && b.custodian === last.custodian, 'wrong-custody')
    check(!findings.length || ['invalidation', 'invalidation-reversal'].includes(change), 'open-finding')
    if (op === 'RETIRE') {
      check(!custodian && (linked ? change === 'succession' && holds.length === 1 &&
        refs.some(r => r.purpose === 'target' && r.recordId === holds[0]) :
        live && change === 'profile:voluntary-closure' && !refs.length), 'wrong-closure')
      if (linked) holds.pop()
    } else {
      check(op === 'UPDATE', 'wrong-operation')
      switch (change) {
        case 'hold':
          check(linked ? live : !refs.length && (version >= 3 || event.scope === 'transfer-and-retirement'), 'bad-hold')
          expectedActor = last.controller
          holds.push(recordId)
          break
        case 'release': {
          const id = target()
          check(holds.includes(id), 'wrong-hold')
          const hold = history.find(e => e.recordId === id)
          expectedActor = hold.body.actor
          holds.splice(holds.indexOf(id), 1)
          break
        }
        case 'invalidation':
          check(version >= 3 && reversals.has(b.findingGrounds) && !refs.length, 'bad-grounds')
          findings.push(recordId)
          break
        case 'invalidation-reversal': {
          const id = target()
          check(version >= 3 && findings.includes(id) &&
            reversals.get(history.find(e => e.recordId === id).body.findingGrounds) === b.findingGrounds, 'bad-reversal')
          findings.splice(findings.indexOf(id), 1)
          if (!findings.length) holds.push(recordId)
          break
        }
        case 'correction': {
          const id = refs.length ? target() : before.recordId
          const i = history.findIndex(e => e.recordId === id)
          check(version >= 2 && i >= 0 && !history.slice(i + 1).some(e => e.correction), 'wrong-correction')
          const { careNote: from, ...original } = JSON.parse(last.publicJSON)
          const { careNote: to, ...remaining } = JSON.parse(b.publicJSON)
          check(equal(original, remaining) && typeof from === 'string' && typeof to === 'string' &&
            to.trim() && from !== to, 'wrong-correction')
          state.correction = { field: '/careNote', before: from, after: to, target: id }
          if (b.grantDigest) {
            check(version >= 6 && b.actor !== issuer, 'wrong-scope')
            step.delegation = await appointment(state, history, trust.delegation, delegationEvidence, context.reviewAt)
            expectedActor = b.actor
          }
          break
        }
        case 'profile:allocation':
          check(relationship === 'dpp-allocation@1' && holds.length === 1, 'bad-allocation')
          break
        default: throw new Decision('unsupported-event')
      }
    }
  }
  const status = op === 'RETIRE' ? 'archived' : findings.length ? 'invalid' : holds.length ? 'inactive' : 'active'
  check(expectedActor === b.actor, 'unauthorised-actor')
  check(b.status === status, 'wrong-status')
  check(b.destinationScript === (op === 'RETIRE' ? '' : destination), 'wrong-destination')
}
