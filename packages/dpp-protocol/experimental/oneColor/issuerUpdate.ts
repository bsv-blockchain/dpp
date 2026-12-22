import type { WalletInterface } from '@bsv/sdk'
import { canonicalJson } from '../../src/canonicalJson.js'
import { actorRole, requiredActor, transition } from '../../oneColor/lifecycle.js'
import { currentDelegation, type DelegationSource } from '../../oneColor/delegation.js'
import { generalFor } from './general.js'
import { fixedPublisher } from './publishers.js'
import { readHistory, verifyControl, verifyProduct, type Expectations } from './reader.js'
import { plainLock } from './transaction.js'
import { actorProof, check, FUNDED_FORMAT, PROTOCOL, spendingIdentity, utc, verifies, type Acceptance, type Body, type EventData, type Proof } from './record.js'

export type Request = Pick<Body, 'requestId' | 'nonce' | 'timestamp' | 'expiresAt'> & {
  previous: string
  fee: number
}

export type CorrectionRequest = Request & { target?: string, careNote: string }
export type Decision =
  | { changeReason: 'invalidation', grounds: string }
  | { changeReason: 'invalidation-reversal', grounds: string, target: string }
  | { changeReason: 'release', target: string }
export type DecisionRequest = Request & Decision
export type SigningWallet = Pick<WalletInterface, 'getPublicKey' | 'createSignature'>

export async function actorSignatureFor(wallet: SigningWallet, expected: string, proof: Proof, recheck?: () => void) {
  const { publicKey } = await wallet.getPublicKey({ identityKey: true })
  check(publicKey === expected, 'unauthorised-actor')
  recheck?.()
  const { signature } = await wallet.createSignature({ ...proof, protocolID: PROTOCOL, counterparty: 'anyone' })
  recheck?.()
  const bytes = Uint8Array.from(signature)
  check(verifies(expected, proof, bytes), 'bad-actor-signature')
  return bytes
}

export function checkFields(request: Request, ...fields: string[]) {
  const allowed = ['previous', 'fee', 'requestId', 'nonce', 'timestamp', 'expiresAt', ...fields]
  check(Object.keys(request).every(key => allowed.includes(key)), 'bad-request')
}

export async function signGeneralCorrection(
  transactions: readonly string[], trust: Expectations, acceptances: ReadonlyMap<string, Acceptance>,
  request: CorrectionRequest, issuer: SigningWallet, now: string,
) {
  return signChange(transactions, trust, acceptances, request, issuer, now, correctionEvent(request), { careNote: request.careNote })
}

function correctionEvent(request: CorrectionRequest): EventData {
  checkFields(request, 'careNote', 'target')
  const { careNote, target } = request
  check(typeof careNote === 'string' && (target === undefined || typeof target === 'string'), 'bad-request')
  return {
    eventFormat: 'dpp-event@1', changeReason: 'correction',
    ...(target !== undefined && { references: [{ purpose: 'target', recordId: target }] }),
  }
}

type Appointment = { grantDigest: string, source: DelegationSource, now: () => string }

export async function signDelegatedCorrection(
  transactions: readonly string[], trust: Expectations, acceptances: ReadonlyMap<string, Acceptance>,
  request: CorrectionRequest, delegate: SigningWallet, appointment: Appointment,
) {
  const { grantDigest, source, now } = appointment
  check(typeof grantDigest === 'string' && /^[a-f0-9]{64}$/.test(grantDigest), 'bad-grant')
  const inputs = source()
  check(inputs, 'missing-delegation-evidence')
  return signChange(transactions, { ...trust, delegation: inputs.delegation, delegationEvidence: inputs.delegationEvidence },
    acceptances, request, delegate, now(), correctionEvent(request), { careNote: request.careNote, appointment })
}

export async function signGeneralDecision(
  transactions: readonly string[], trust: Expectations, acceptances: ReadonlyMap<string, Acceptance>,
  request: DecisionRequest, issuer: SigningWallet, now: string,
) {
  const { changeReason } = request
  check(changeReason === 'invalidation' || changeReason === 'invalidation-reversal' || changeReason === 'release',
    'bad-request')
  const event: EventData = { eventFormat: 'dpp-event@1', changeReason }
  if (changeReason !== 'invalidation') {
    check(typeof request.target === 'string', 'bad-request')
    event.references = [{ purpose: 'target', recordId: request.target }]
  }
  const findingGrounds = changeReason === 'release' ? undefined : request.grounds
  check(changeReason === 'release' || typeof findingGrounds === 'string', 'bad-request')
  checkFields(request, 'changeReason', ...(event.references ? ['target'] : []), ...(changeReason === 'release' ? [] : ['grounds']))
  return signChange(transactions, trust, acceptances, request, issuer, now, event, { findingGrounds })
}

export type ManagedInstruction = Request & (
  | { changeReason: 'hold' | 'profile:managed-exit' }
  | { changeReason: 'release', target: string }
)

/** Sign a single controller instruction. The wallet receiving an exit must
 * still accept the final layout after the publisher has countersigned. */
export async function signManagedInstruction(
  transactions: readonly string[], trust: Expectations, acceptances: ReadonlyMap<string, Acceptance>,
  request: ManagedInstruction, controller: SigningWallet, now: string,
) {
  const { changeReason } = request
  check(changeReason === 'hold' || changeReason === 'release' || changeReason === 'profile:managed-exit', 'bad-request')
  checkFields(request, 'changeReason', ...(changeReason === 'release' ? ['target'] : []))
  const event: EventData = { eventFormat: 'dpp-event@1', changeReason }
  if (changeReason === 'release') {
    check(typeof request.target === 'string', 'bad-request')
    event.references = [{ purpose: 'target', recordId: request.target }]
  }
  return signChange(transactions, trust, acceptances, request, controller, now, event, { instruction: true })
}

/** Only the imposing party can authorise release of a voluntary hold that
 * followed a recovery. The current wallet must still approve the spend. */
export async function signInheritedRelease(
  transactions: readonly string[], trust: Expectations, acceptances: ReadonlyMap<string, Acceptance>,
  request: Request & { target: string }, originator: SigningWallet, now: string,
) {
  checkFields(request, 'target')
  return signChange(transactions, trust, acceptances, request, originator, now, {
    eventFormat: 'dpp-event@1', changeReason: 'release', references: [{ purpose: 'target', recordId: request.target }],
  }, { inherited: true })
}

export function checkedRequest(
  transactions: readonly string[], trust: Expectations, acceptances: ReadonlyMap<string, Acceptance>,
  request: Request, now: string,
) {
  const profile = generalFor(trust.subject)
  const reading = readHistory(transactions, trust, profile, acceptances)
  check(reading.continuity === 'verified', reading.refusal ?? 'incomplete-history')
  const prior = reading.history.at(-1)!
  const { previous, fee, requestId, nonce, timestamp, expiresAt } = request
  check(prior.body.op !== 'RETIRE', 'after-retirement')
  check(previous === prior.recordId, 'wrong-predecessor')
  check(typeof requestId === 'string' && /^[a-z0-9-]{1,64}$/.test(requestId) &&
    typeof nonce === 'string' && /^[a-f0-9]{64}$/.test(nonce), 'bad-request')
  check(!reading.history.some(s => s.body.requestId === requestId || s.body.nonce === nonce), 'replayed-request')
  check(utc(timestamp) && utc(expiresAt) && timestamp > prior.body.timestamp && timestamp < expiresAt, 'bad-time')
  check(utc(now) && timestamp <= now && now < expiresAt, 'outside-window')
  check(Number.isSafeInteger(fee) && fee >= 0 && fee <= trust.feeLimitSatoshis &&
    (prior.body.format === FUNDED_FORMAT ? fee > 0 : fee < prior.body.carrierSatoshis), 'fee-limit')
  return { prior, reading, profile }
}

/** Derive the effect from a verified branch before requesting an actor's
 * data signature. Publisher approval and wallet spending remain separate. */
async function signChange(
  transactions: readonly string[], trust: Expectations, acceptances: ReadonlyMap<string, Acceptance>,
  request: Request, signer: SigningWallet, now: string, event: EventData,
  { careNote, findingGrounds, instruction, appointment, inherited }: {
    careNote?: string, findingGrounds?: string, instruction?: true, appointment?: Appointment, inherited?: true,
  },
) {
  const { prior, reading, profile } = checkedRequest(transactions, trust, acceptances, request, now)
  const { previous, fee, requestId, nonce, timestamp, expiresAt } = request
  if (instruction) check(prior.body.custodian, 'not-in-custody')
  const exit = event.changeReason === 'profile:managed-exit'
  const recipient = exit ? prior.body.controller : spendingIdentity(prior.body)
  const destinationScript = trust.destinations[recipient]
  check(Object.hasOwn(trust.destinations, recipient) && plainLock(destinationScript) &&
    destinationScript !== trust.initialHolder?.destinationScript, 'wrong-destination')
  const body: Body = {
    ...prior.body, op: exit ? 'TRANSFER' : 'UPDATE', requestId, nonce, timestamp, expiresAt,
    actor: instruction ? prior.body.controller : trust.issuer, publisher: fixedPublisher(trust.publisher),
    assetId: trust.assetId, previous, previousDigest: prior.recordDigest,
    outputIndex: 0, carrierSatoshis: prior.body.format === FUNDED_FORMAT ? 1 : prior.body.carrierSatoshis - fee, feeLimitSatoshis: fee,
    publicJSON: careNote === undefined ? prior.body.publicJSON
      : canonicalJson({ ...JSON.parse(prior.body.publicJSON), careNote }),
    event, destinationScript,
  }
  if (exit) delete body.custodian
  delete body.recoveryAuthority
  // A grant covers this decision only. No successor inherits its use.
  delete body.grantDigest
  if (appointment) {
    const grant = trust.delegationEvidence?.grants[appointment.grantDigest]
    check(grant, 'missing-delegation-evidence')
    body.actor = grant.statement.delegate
    body.grantDigest = appointment.grantDigest
  }
  // Grounds describe one decision. They never carry over to a later record.
  if (findingGrounds === undefined) delete body.findingGrounds
  else body.findingGrounds = findingGrounds
  body.status = transition(body, 'proposed', undefined, reading.history, profile).status
  if (inherited) {
    check(actorRole(body, reading.history) === 'hold-originator', 'not-inherited-hold')
    body.actor = requiredActor(body, reading.history, trust.issuer)
  } else {
    check(actorRole(body, reading.history) === (instruction ? 'controller' : 'issuer'),
      instruction ? 'wrong-controller-action' : 'wrong-issuer-action')
  }
  verifyControl(body, trust, prior)
  verifyProduct(body, trust, profile, reading.history)
  const recheck = appointment && (() => {
    const inputs = appointment.source()
    check(inputs, 'missing-delegation-evidence')
    currentDelegation(body, reading.history, inputs, appointment.now())
  })
  const actorSignature = await actorSignatureFor(signer, body.actor, actorProof(body), recheck)
  return { body, actorSignature }
}
