import { Utils } from '@bsv/sdk'
import { encodeStrictCbor } from '@bsv/templates'
import {
  check, DELEGATED_FORMAT, digest, sameMap, signedMessage, supportsDelegation, utc, verifies, type Body, type Proof,
} from './record.js'
import type { State } from './reader.js'

// The grant is one direct appointment. A different product, controlling
// period, purpose or set of fields requires a new decision by the issuer.
export type CareGrant = {
  network: 'test'
  issuer: string
  delegate: string
  passportId: string
  assetId: string
  subject: string
  profile: string
  profileDigest: string
  controlRecord: string
  operation: 'UPDATE'
  reason: 'correction'
  field: '/careNote'
  canDelegate: false
  nonce: string
  validFrom: string
  validUntil: string
}

export type GrantStatus = { grantDigest: string, asOf: string, revokedAt: string | null }
export type Execution = { grantDigest: string, recordId: string, approvedAt: string, spentAt: string }
export type Signed<T> = { statement: T, signature: string }
export type DelegationEvidence = {
  grants: Record<string, Signed<CareGrant>>
  statuses: Record<string, Signed<GrantStatus>>
  executions: Record<string, Signed<Execution>>
}

// Installed independently of the signed documents. A status provided by a
// sender cannot select itself as the latest statement known to the verifier.
export type DelegationPolicy = { observer: string, statusDigests: Record<string, string>, maxAgeMs: number }
export type DelegationInputs = { delegation?: DelegationPolicy, delegationEvidence?: DelegationEvidence }
export type DelegationSource = () => DelegationInputs | undefined
export type DelegationReview = {
  grantDigest: string, principal: string, delegate: string, field: '/careNote',
  controlRecord: string, validFrom: string, validUntil: string, revokedAt: string | null,
  observer: string, statusAsOf: string, statusDigest: string,
}
export type DelegationFinding = DelegationReview & { approvedAt: string, spentAt: string }

export const grantDigest = (terms: CareGrant) => digest(encodeStrictCbor(terms))
export const statusDigest = (terms: GrantStatus) => digest(encodeStrictCbor(terms))
export const grantProof = (terms: CareGrant) =>
  signedMessage(DELEGATED_FORMAT, 'grant', 'grant ' + grantDigest(terms), encodeStrictCbor(terms))
export const statusProof = (terms: GrantStatus) =>
  signedMessage(DELEGATED_FORMAT, 'grant-status', 'status ' + terms.grantDigest, encodeStrictCbor(terms))
export const executionProof = (terms: Execution) =>
  signedMessage(DELEGATED_FORMAT, 'execution', 'execution ' + terms.recordId, encodeStrictCbor(terms))

function genuine<T>(entry: Signed<T>, key: string, proof: Proof) {
  return Object.keys(entry).length === 2 && Object.hasOwn(entry, 'statement') && Object.hasOwn(entry, 'signature') &&
    typeof entry.signature === 'string' && /^(?:[0-9a-f]{2}){1,72}$/.test(entry.signature) &&
    verifies(key, proof, Uint8Array.from(Utils.toArray(entry.signature, 'hex')))
}

export function verifiedStatus(signed: Signed<GrantStatus>, issuer: string, id: string) {
  const status = signed.statement
  check(status && status.grantDigest === id && utc(status.asOf) &&
    (status.revokedAt === null || utc(status.revokedAt)) && Object.keys(status).length === 3 &&
    genuine(signed, issuer, statusProof(status)), 'bad-grant-status')
  return status
}

export function verifyGrantSignature(grant: Signed<CareGrant>, issuer: string) {
  check(grant.statement.issuer === issuer && genuine(grant, issuer, grantProof(grant.statement)), 'bad-grant')
}

export function careScope(body: Body, assetId: string, history: readonly State[]) {
  const control = [...history].reverse().find(s => s.body.op === 'TRANSFER' || s.body.op === 'ISSUE')
  check(control && supportsDelegation(body.format) && body.profile === 'general@2', 'unsupported-delegation')
  const { network, issuer, passportId, subject, profile, profileDigest } = body
  return {
    network, issuer, passportId, assetId, subject, profile, profileDigest, controlRecord: control.recordId,
    operation: 'UPDATE', reason: 'correction', field: '/careNote', canDelegate: false,
  } as const
}

export function checkGrantKeys(body: Body, delegate: string, observer: string) {
  const parties = [body.issuer, body.controller, body.custodian, body.publisher]
  check(typeof delegate === 'string' && /^0[23][a-f0-9]{64}$/.test(delegate) && !parties.includes(delegate), 'bad-delegate')
  check(typeof observer === 'string' && /^0[23][a-f0-9]{64}$/.test(observer) &&
    observer !== delegate && !parties.includes(observer), 'bad-observer')
}

export const missingAuthority = (reason: string) =>
  reason === 'missing-delegation-evidence' || reason === 'delegation-status-unavailable' ||
  reason === 'missing-execution-evidence' || reason === 'delegation-status-conflict'

function authorise(body: Body, history: readonly State[], inputs: DelegationInputs) {
  const id = body.grantDigest
  check(supportsDelegation(body.format) && id && body.assetId && body.op === 'UPDATE' &&
    body.event?.changeReason === 'correction', 'outside-delegation')
  const { delegation: policy, delegationEvidence: evidence } = inputs
  const entry = evidence?.grants?.[id]
  check(policy && entry, 'missing-delegation-evidence')
  const grant = entry.statement
  check(grant && typeof grant.nonce === 'string' && /^[0-9a-f]{64}$/.test(grant.nonce) &&
    utc(grant.validFrom) && utc(grant.validUntil) && grant.validFrom < grant.validUntil, 'bad-grant')
  const { delegate, nonce, validFrom, validUntil } = grant
  checkGrantKeys(body, delegate, policy.observer)
  check(delegate === body.actor && sameMap(grant, {
    ...careScope(body, body.assetId, history), delegate, nonce, validFrom, validUntil,
  }), 'outside-delegation')
  check(grantDigest(grant) === id, 'bad-grant')
  verifyGrantSignature(entry, body.issuer)
  check(validFrom <= body.timestamp && body.timestamp < validUntil, 'outside-grant-window')

  const signed = evidence?.statuses?.[id]
  const pinned = policy.statusDigests?.[id]
  check(signed && pinned, 'delegation-status-unavailable')
  const status = verifiedStatus(signed, body.issuer, id)
  check(statusDigest(status) === pinned, 'delegation-status-conflict')
  // No possible approval within this request window could precede withdrawal.
  check(!status.revokedAt || body.timestamp < status.revokedAt, 'revoked-delegation')
  const review: DelegationReview = {
    grantDigest: id, principal: body.issuer, delegate, field: grant.field, controlRecord: grant.controlRecord,
    validFrom, validUntil, revokedAt: status.revokedAt,
    observer: policy.observer, statusAsOf: status.asOf, statusDigest: pinned,
  }
  return { policy, status, review }
}

function through(body: Body, grant: DelegationReview, at: string) {
  check(utc(at) && body.timestamp <= at && at < body.expiresAt, 'outside-window')
  check(at < grant.validUntil, 'outside-grant-window')
  check(!grant.revokedAt || at < grant.revokedAt, 'revoked-delegation')
}

/** A live action needs a current positive status from the trusted host.
 * An earlier approval timestamp cannot extend the authority to act now. */
export function currentDelegation(body: Body, history: readonly State[], inputs: DelegationInputs, now: string) {
  const { review, policy, status } = authorise(body, history, inputs)
  through(body, review, now)
  check(Number.isSafeInteger(policy.maxAgeMs) && policy.maxAgeMs > 0 && policy.maxAgeMs <= 300_000 &&
    status.asOf <= now && Date.parse(now) - Date.parse(status.asOf) < policy.maxAgeMs, 'delegation-status-unavailable')
  return review
}

/** A witness attests to both the approval and the exact signed spend. An
 * issuer status covering that interval can outlive the delegate's mandate. */
export function historicalDelegation(
  body: Body, history: readonly State[], inputs: DelegationInputs, recordId: string,
): DelegationFinding {
  const { review, policy, status } = authorise(body, history, inputs)
  const entry = inputs.delegationEvidence?.executions?.[recordId]
  check(entry, 'missing-execution-evidence')
  const observed = entry.statement
  check(observed && observed.recordId === recordId && observed.grantDigest === review.grantDigest &&
    utc(observed.approvedAt) && utc(observed.spentAt) && observed.approvedAt <= observed.spentAt &&
    Object.keys(observed).length === 4 && genuine(entry, policy.observer, executionProof(observed)), 'bad-execution-evidence')
  const { approvedAt, spentAt } = observed
  through(body, review, approvedAt)
  through(body, review, spentAt)
  check(status.asOf >= spentAt, 'delegation-status-unavailable')
  return { ...review, approvedAt, spentAt }
}
