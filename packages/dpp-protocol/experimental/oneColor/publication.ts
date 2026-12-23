import { colorTopic } from '@bsv/color-permission-module'
import { check, utc } from './record.js'

export type Signed = {
  txid: string
  assetId: string
  recordId: string
  raw: string
  atomicBeef: string
}

// Normalised answers from the host's trusted adapters. The outpoint binds
// the entire transaction and output position. A null answer is a successful
// lookup with a missing result, distinct from a provider outage.
export type Route = 'offline' | { at: string, passport: string | null, spendable: string | null }
export type Routes = { a: Route, b: Route }
export type Policy = { required: 1 | 2, maxAgeMs: number }
export type Observation = { time: string, routes: Routes, disputed: boolean }

export function observe(
  previous: Observation | undefined, routes: Routes, outpoint: string, time: string, policy: Policy,
): Observation {
  check(utc(time) && (!previous || previous.time <= time), 'bad-observation-time')
  const answers = [routes.a, routes.b].filter(r => r !== 'offline')
  const inconsistent = answers.some(r => r.passport !== outpoint || r.spendable !== outpoint ||
    !fresh(r.at, time, policy))
  // Require a fresh reconciliation from both routes after disagreement.
  // An outage or replaying an earlier good answer cannot clear the dispute.
  const unresolved = previous?.disputed && (answers.length < 2 || answers.some(r => r.at < previous.time))
  return { time, routes, disputed: inconsistent || !!unresolved }
}

export function fresh(at: string, now: string, policy: Policy) {
  const age = Date.parse(now) - Date.parse(at)
  return utc(at) && utc(now) && age >= 0 && age <= policy.maxAgeMs
}

export function current(observation: Observation | undefined, time: string, policy: Policy) {
  if (!observation || observation.disputed || observation.time > time) return false
  const { a, b } = observation.routes
  const answers = [a, b].filter(r => r !== 'offline')
  return answers.length >= policy.required && answers.every(r => fresh(r.at, time, policy))
}

export type Target = 'network' | 'discovery' | 'passport' | 'colour'
export type Ticket = { target: Target, txid: string, sequence: number, origin?: string }
type Network = 'queued' | 'seen' | 'competing' | 'rejected'
export type Answer = Network | 'admitted' | 'missing' | 'unavailable'
export type Delivery = Ticket & { time: string, answer: Answer | 'requested' }
export type Publication = {
  log: Delivery[]
  proofs: { time: string, path: string, valid: boolean, competitor?: string }[]
  competitors: string[]
  reconciling?: boolean
}

export function destination(target: Target, signed: Signed) {
  switch (target) {
    case 'network': return 'network'
    case 'discovery': return 'tm_color'
    case 'passport': return 'tm_dpp'
    case 'colour': return colorTopic(signed.assetId)
  }
}

function latest(log: Delivery[], target: Target) {
  for (let i = log.length - 1; i >= 0; i--) if (log[i].target === target) return log[i]
}

export function outcome(publication: Publication, issue: boolean) {
  const { log, proofs, competitors } = publication
  const network = latest(log, 'network')?.answer ?? 'unsent'
  const discovery = issue ? latest(log, 'discovery')?.answer ?? 'unsent' : 'not-required'
  const colour = latest(log, 'colour')?.answer ?? 'unsent'
  const passport = latest(log, 'passport')?.answer ?? 'unsent'
  const proof = proofs.filter(p => !p.competitor).at(-1)
  const included = new Set<string>()
  for (const p of proofs) {
    if (!p.competitor) continue
    if (p.valid) included.add(p.competitor)
    else included.delete(p.competitor)
  }
  const inclusion = !proof ? 'pending' : proof.valid ? 'verified' : 'withdrawn'
  const disputed = competitors.length > 0 || network === 'competing' || network === 'rejected'
  // Both branches appearing included means the header evidence needs review.
  const blocked = publication.reconciling === true || included.size > 0 ||
    (inclusion !== 'verified' && (disputed || inclusion === 'withdrawn'))
  const visible = !blocked && (network === 'seen' || inclusion === 'verified')
  const admitted = visible && (!issue || discovery === 'admitted') && colour === 'admitted' && passport === 'admitted'
  return {
    network, discovery, colour, passport, inclusion, disputed, includedCompetitors: [...included],
    blocked, visible, admitted,
  }
}

/** Record the hand-off before the caller can see the outbound packet.
 * An interrupted send must be reconciled by querying this exact ticket. */
export function beginDelivery(
  publication: Publication, signed: Signed, issue: boolean, target: Target, time: string, origin?: string,
): Ticket {
  const result = outcome(publication, issue)
  check(!result.blocked, 'reconciliation-required')
  check(target === 'network' ? !result.visible : result.visible, 'network-state')
  check(target !== 'discovery' || issue, 'not-a-deployment')
  check(target !== 'colour' || !issue || result.discovery === 'admitted', 'discovery-pending')
  const last = latest(publication.log, target)
  const lookup = latest(publication.log, 'colour')
  // Permit one repeat of the deployment announcement per unsuccessful
  // per-asset lookup. A provider may have acknowledged discovery alone.
  const rediscover = target === 'discovery' && last?.answer === 'admitted' &&
    lookup?.answer === 'missing' && lookup.sequence > last.sequence
  check(!last || last.answer === 'missing' || rediscover, 'already-requested')
  // Store the original service origin before sending. Never journal a URL
  // containing credentials, a path, a fragment or a query string.
  if (origin !== undefined) {
    check(target !== 'network' && /^https?:\/\//.test(origin) && new URL(origin).origin === origin, 'invalid-origin')
  }
  if (last?.origin) check(origin === last.origin, 'different-provider')
  const ticket = { txid: signed.txid, target, sequence: publication.log.length + 1, ...(origin && { origin }) }
  publication.log.push({ ...ticket, time, answer: 'requested' })
  return ticket
}

/** The network answer comes from a status lookup, never a submit HTTP code.
 * A missing result permits a retry of the same bytes only. A stale response
 * cannot undo evidence for another attempt. */
export function recordAnswer(publication: Publication, ticket: Ticket, answer: Answer, time: string) {
  const { target, sequence, txid } = ticket
  const previous = latest(publication.log, target)
  check(previous && previous.sequence === sequence && previous.txid === txid, 'wrong-delivery')
  if (answer === previous.answer) return
  const network = target === 'network'
  check(['missing', 'unavailable'].includes(answer) ||
    (network ? ['queued', 'seen', 'competing', 'rejected'].includes(answer) : answer === 'admitted'), 'wrong-answer')
  // A possible competing spend remains material after a positive network read.
  const warning = network && (answer === 'competing' || answer === 'rejected')
  check(warning || !['seen', 'competing', 'rejected', 'admitted'].includes(previous.answer), 'settled-observation')
  publication.log.push({ ...previous, time, answer })
}
