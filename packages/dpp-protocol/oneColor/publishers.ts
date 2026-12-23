import {
  policyDigest, policyInForceAt, publisherKeysAt, verifyPolicyChain, type PublisherPolicy,
} from '../src/publisherPolicy.js'
import { check, Refusal, utc, type Body } from './record.js'

/** Independent verifier inputs for this passport. A historical observation
 * binds the exact signed outpoint to the policy in force at execution. Neither
 * the record, its publisher nor a block timestamp supplies this evidence. */
export type PublisherObservation = { at: string, digest: string }
export type PublisherMandate = {
  operator: string
  identityKey: string
  chain: PublisherPolicy[]
  observed: Record<string, PublisherObservation>
  current?: PublisherObservation
  maxAgeMs: number
}
export type PublisherTrust = string | PublisherMandate
export type PublisherEvidence = { version: number, digest: string, at: string }

export function fixedPublisher(trust: PublisherTrust): string {
  check(typeof trust === 'string', 'fixed-publisher-required')
  return trust
}

// A narrower use of the reference index policy. Only the separately pinned
// operator may appoint a publisher. Scope changes and federation are outside
// this exercise, even if the reference verifier would accept a handover.
export function validatePublisherPolicy(trust: PublisherMandate) {
  try {
    const { chain, operator, identityKey } = trust
    check(operator.length && chain.every(v =>
      v.scope.operatorProfile === 'single-operator@1' && v.scope.operators.length === 1 &&
      v.scope.operators[0] === operator && v.scope.topics?.length === 1 && v.scope.topics[0] === 'tm_dpp' &&
      v.authorisation.signer === identityKey && v.publishers.every(p => p.key !== identityKey)),
    'wrong-publisher-scope')
    check(verifyPolicyChain(chain, { [operator]: identityKey }).ok, 'invalid-publisher-policy')
  } catch (error) {
    if (error instanceof Refusal) throw error
    throw new Refusal('invalid-publisher-policy')
  }
}

function active(trust: PublisherMandate, at: string) {
  check(utc(at) && Date.parse(at) >= Date.parse(trust.chain[0].issuedAt), 'outside-publisher-policy')
  return publisherKeysAt(trust.chain, at, 'state-publisher')
}

// A fresh appointment of the same key cannot revive a request that lost
// authority. Eligibility can lapse on a policy change or a scheduled retirement.
function authorisedThrough(trust: PublisherMandate, body: Body, at: string) {
  const start = Date.parse(body.timestamp)
  const end = Date.parse(at)
  const key = body.publisher
  const eligible = (time: string) => {
    const t = Date.parse(time)
    return t <= start || t >= end || publisherKeysAt(trust.chain, time, 'state-publisher').includes(key)
  }
  return active(trust, body.timestamp).includes(key) && active(trust, at).includes(key) &&
    trust.chain.every(v => eligible(v.issuedAt) && v.publishers.every(p =>
      p.key !== key || !p.retiredAt || eligible(p.retiredAt)))
}

/** Call after validating the policy chain against the independent pins. */
export function currentPublisherPolicy(trust: PublisherMandate, now: string) {
  const { chain, current, maxAgeMs } = trust
  check(current && utc(current.at) && utc(now) && Number.isSafeInteger(maxAgeMs) && maxAgeMs > 0 &&
    current.at <= now && Date.parse(now) - Date.parse(current.at) < maxAgeMs, 'publisher-policy-unavailable')
  const latest = chain.at(-1)!
  check(Date.parse(latest.issuedAt) <= Date.parse(current.at) && policyDigest(latest) === current.digest,
    'publisher-policy-mismatch')
  return latest
}

/** Choose before requesting the actor's signature. Availability is a hint.
 * The publisher must still countersign and the wallet checks again. */
export function selectPublisher(trust: PublisherTrust, available: readonly string[], now: string): string {
  let keys: string[]
  if (typeof trust === 'string') keys = [trust]
  else {
    validatePublisherPolicy(trust)
    currentPublisherPolicy(trust, now)
    keys = active(trust, now)
  }
  const key = available.find(candidate => keys.includes(candidate))
  check(key, 'publisher-unavailable')
  return key
}

/** Verify the signed chain once per replay. Never reuse a cached verdict
 * across wallet prompts. A missing current checkpoint need not block reads. */
export function publisherCheck(trust: PublisherTrust) {
  if (typeof trust === 'string') return (body: Body) => {
    check(body.publisher === trust, 'wrong-publisher')
    return undefined
  }
  validatePublisherPolicy(trust)
  return (body: Body, recordId?: string, now?: string): PublisherEvidence => {
    let policy: PublisherPolicy
    let at: string
    if (recordId) {
      const observation = trust.observed?.[recordId]
      check(observation, 'missing-publisher-evidence')
      at = observation.at
      check(utc(at), 'wrong-publisher-time')
      policy = policyInForceAt(trust.chain, at)!
      check(policyDigest(policy) === observation.digest, 'publisher-policy-mismatch')
    } else {
      check(now, 'publisher-policy-unavailable')
      policy = currentPublisherPolicy(trust, now)
      at = now
    }
    check(body.timestamp <= at && at < body.expiresAt &&
      (!body.previous || trust.observed?.[body.previous]?.at <= at), 'wrong-publisher-time')
    check(authorisedThrough(trust, body, at), 'unauthorised-publisher')
    return { version: policy.policyVersion, digest: policyDigest(policy), at }
  }
}
