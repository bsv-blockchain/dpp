import { check, supportsRecovery, Refusal, sameMap, supportsFindings, type Body, type EventData } from './record.js'
import type { Link } from './links.js'
import type { Profile, State } from './reader.js'

function targetOf(event: EventData) {
  const ref = event.references?.[0]
  return ref?.purpose === 'target' && typeof ref.recordId === 'string' ? ref.recordId : undefined
}

export function holdOrigin(history: readonly State[], target?: string) {
  return history.find(s => s.recordId === target)?.body
}

export function actorRole(body: Body, history: readonly State[]): 'issuer' | 'controller' | 'hold-originator' {
  if (body.op === 'ISSUE' || body.op === 'RETIRE') return 'issuer'
  if (body.op !== 'UPDATE' || !body.event) return 'controller'
  switch (body.event.changeReason) {
    case 'correction':
    case 'invalidation':
    case 'invalidation-reversal':
      return 'issuer'
    case 'release': {
      // A review hold belongs to the issuer even when the controller has
      // another hold on the same passport. Only its exact origin determines this.
      const target = targetOf(body.event)
      const origin = holdOrigin(history, target)
      if (origin?.event?.changeReason === 'invalidation-reversal') return 'issuer'
      if (supportsRecovery(body.format) && origin?.event?.changeReason === 'hold' &&
        origin.actor !== history.at(-1)?.body.controller) return 'hold-originator'
      return 'controller'
    }
    default:
      return 'controller'
  }
}

export function requiredActor(body: Body, history: readonly State[], issuer: string) {
  switch (actorRole(body, history)) {
    case 'issuer': return issuer
    case 'controller': return history.at(-1)!.body.controller
    case 'hold-originator': return holdOrigin(history, targetOf(body.event!))!.actor
  }
}

export function recoveryEvent(holds: readonly string[]): EventData {
  return {
    eventFormat: 'dpp-event@1', changeReason: 'recovery',
    references: holds.map(recordId => ({ purpose: 'target', recordId })),
  }
}

/** The issuer signs the finding itself. The output of the last reversal
 * identifies the new review hold, so a release needs its own later spend. */
function decide(
  event: EventData, profile: Profile, history: readonly State[], recordId: string,
  findings: Set<string>, holds: Set<string>, grounds: string | undefined,
) {
  const { changeReason } = event
  const policy = profile.issuerFindings
  check(policy, 'unsupported-invalidation')
  check(typeof grounds === 'string', 'bad-grounds')
  if (changeReason === 'invalidation') {
    check(Object.hasOwn(policy, grounds), 'bad-grounds')
    check(sameMap(event, { eventFormat: 'dpp-event@1', changeReason }), 'bad-event')
    findings.add(recordId)
    return
  }
  const target = targetOf(event)
  check(target && findings.has(target), 'wrong-finding')
  check(sameMap(event, {
    eventFormat: 'dpp-event@1', changeReason, references: [{ purpose: 'target', recordId: target }],
  }), 'bad-event')
  const original = history.find(s => s.recordId === target)?.body
  check(original?.event?.changeReason === 'invalidation' && original.findingGrounds, 'wrong-finding')
  const reversal = policy[original.findingGrounds]
  check(reversal != null, 'reversal-forbidden')
  check(reversal === grounds, 'bad-grounds')
  findings.delete(target)
  if (!findings.size) holds.add(recordId)
}

/** Rebuild restrictions from the accepted prefix. Never take the proposed
 * status or a caller's list of outstanding decisions as authority. */
export function transition(
  body: Body, recordId: string, link: Link | undefined, history: readonly State[], profile: Profile,
) {
  const previous = history.at(-1)
  const holds = new Set(previous?.holds)
  const findings = new Set(previous?.findings)
  const event = body.event
  const decision = body.op === 'UPDATE' &&
    (event?.changeReason === 'invalidation' || event?.changeReason === 'invalidation-reversal')
  check(!findings.size || decision, 'outstanding-finding')
  check(decision || body.findingGrounds === undefined, 'bad-grounds')
  if (previous?.link?.role === 'reserve') {
    check((link?.role === 'consume' || link?.role === 'retain') && link.digest === previous.link.digest &&
      link.target === previous.recordId && holds.size === 1 && holds.has(link.target), 'source-reserved')
    if (link.role === 'consume') holds.delete(link.target)
  } else if (link?.role === 'consume' || link?.role === 'retain') {
    throw new Refusal('missing-reservation')
  } else if (link?.role === 'reserve') {
    check(holds.size === 0 && previous?.body.status === 'active', 'outstanding-hold')
    holds.add(recordId)
  } else if (previous?.link?.role === 'reservation') {
    check(link?.role === 'closure' && link.digest === previous.link.digest &&
      link.target === previous.recordId && holds.delete(link.target) && holds.size === 0, 'source-reserved')
  } else if (link?.role === 'closure') {
    throw new Refusal('missing-reservation')
  } else if (link?.role === 'reservation') {
    check(holds.size === 0 && previous?.body.status === 'active', 'outstanding-hold')
    holds.add(recordId)
  } else if (body.op === 'TRANSFER' && event?.changeReason === 'recovery') {
    // The signed list acknowledges every outstanding hold in history order.
    // It cannot add, release or replace one. Findings and reservations are
    // already barred above, including a reservation masquerading as a hold.
    check(supportsRecovery(body.format) && profile.recoveryWhileHeld && !previous?.body.custodian &&
      !body.custodian, 'unsupported-recovery')
    check(previous?.body.status === 'inactive' && holds.size > 0, 'recovery-requires-hold')
    check(sameMap(event, recoveryEvent([...holds])), 'wrong-recovery-holds')
  } else if (decision) {
    check(supportsFindings(body.format), 'unsupported-invalidation')
    decide(event, profile, history, recordId, findings, holds, body.findingGrounds)
  } else if (body.op === 'UPDATE') {
    check(event, 'bad-event')
    if (event.changeReason === 'hold') {
      const legacy = !supportsFindings(body.format)
      check(sameMap(event, {
        eventFormat: 'dpp-event@1', changeReason: 'hold', ...(legacy && { scope: 'transfer-and-retirement' }),
      }), 'bad-event')
      holds.add(recordId)
    } else if (event.changeReason !== 'correction') {
      const target = targetOf(event)
      check(target && holds.has(target) && sameMap(event, {
        eventFormat: 'dpp-event@1', changeReason: 'release', references: [{ purpose: 'target', recordId: target }],
      }), 'wrong-hold')
      holds.delete(target)
    }
  } else {
    check(holds.size === 0, 'outstanding-hold')
    if (body.op === 'RETIRE') check(event && sameMap(event, {
      eventFormat: 'dpp-event@1', changeReason: 'profile:voluntary-closure',
    }), 'bad-closure')
  }
  const status: Body['status'] = body.op === 'RETIRE' ? 'archived'
    : findings.size ? 'invalid' : holds.size ? 'inactive' : 'active'
  return { status, holds: [...holds], ...(supportsFindings(body.format) && { findings: [...findings] }) }
}
