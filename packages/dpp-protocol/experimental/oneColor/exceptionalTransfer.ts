import { recoveryEvent, transition } from '../../oneColor/lifecycle.js'
import { actorSignatureFor, checkedRequest, checkFields, type Request, type SigningWallet } from './issuerUpdate.js'
import { fixedPublisher } from './publishers.js'
import { checkRecoveryAuthority, verifyControl, verifyProduct, type Expectations } from './reader.js'
import { actorProof, check, FUNDED_FORMAT, recoveryProof, sameMap, utc, verifies, type Acceptance, type Body } from './record.js'
import { plainLock } from './transaction.js'

type RecoveryRequest = Request & {
  recipient: string
  holds: readonly string[]
}

type Instruction = { body: Body, actorSignature: Uint8Array }

// The controller and authority each reconstruct the instruction from their
// own trusted history. Neither signs an arbitrary body supplied by the app.
function prepare(
  history: readonly string[], trust: Expectations, acceptances: ReadonlyMap<string, Acceptance>,
  request: RecoveryRequest, now: () => string,
) {
  checkFields(request, 'recipient', 'holds')
  const { prior, reading, profile } = checkedRequest(history, trust, acceptances, request, now())
  const { requestId, timestamp, expiresAt, fee, nonce, recipient, holds } = request
  check(!prior.body.custodian && !prior.link, 'unsupported-recovery')
  check(trust.recoveryAuthority, 'missing-recovery-authority')
  check(Array.isArray(holds) && holds.every(id => typeof id === 'string'), 'wrong-recovery-holds')
  const destinationScript = trust.destinations[recipient]
  check(typeof recipient === 'string' && /^0[23][a-f0-9]{64}$/.test(recipient) &&
    Object.hasOwn(trust.destinations, recipient) && plainLock(destinationScript), 'wrong-destination')
  const body: Body = {
    ...prior.body, op: 'TRANSFER', event: recoveryEvent(holds), requestId, nonce, timestamp, expiresAt,
    issuer: trust.issuer, actor: prior.body.controller, publisher: fixedPublisher(trust.publisher),
    recoveryAuthority: trust.recoveryAuthority, controller: recipient, destinationScript,
    assetId: trust.assetId, previous: prior.recordId, previousDigest: prior.recordDigest,
    outputIndex: 0, carrierSatoshis: prior.body.format === FUNDED_FORMAT ? 1 : prior.body.carrierSatoshis - fee, feeLimitSatoshis: fee,
  }
  delete body.findingGrounds
  delete body.grantDigest
  verifyControl(body, trust, prior)
  verifyProduct(body, trust, profile, reading.history)
  const next = transition(body, 'proposed', undefined, reading.history, profile)
  check(next.status === body.status, 'wrong-status')
  const checkCurrent = () => {
    const at = now()
    check(utc(at) && timestamp <= at && at < expiresAt, 'outside-window')
    checkRecoveryAuthority(body, trust)
    check(trust.destinations[recipient] === destinationScript, 'wrong-destination')
  }
  checkCurrent()
  return { body, checkCurrent }
}

export async function signRecoveryInstruction(
  history: readonly string[], trust: Expectations, acceptances: ReadonlyMap<string, Acceptance>,
  request: RecoveryRequest, controller: SigningWallet, now: () => string,
): Promise<Instruction> {
  const { body, checkCurrent } = prepare(history, trust, acceptances, request, now)
  const actorSignature = await actorSignatureFor(controller, body.actor, actorProof(body), checkCurrent)
  return { body, actorSignature }
}

export async function approveRecoveryTransfer(
  history: readonly string[], trust: Expectations, acceptances: ReadonlyMap<string, Acceptance>,
  request: RecoveryRequest, instruction: Instruction, authority: SigningWallet, now: () => string,
) {
  const { body, checkCurrent } = prepare(history, trust, acceptances, request, now)
  const actorSignature = Uint8Array.from(instruction.actorSignature)
  check(sameMap(body, instruction.body) && verifies(body.actor, actorProof(body), actorSignature), 'bad-recovery-instruction')
  const recoverySignature = await actorSignatureFor(authority, body.recoveryAuthority!,
    recoveryProof(body, actorSignature), checkCurrent)
  return { body, actorSignature, recoverySignature }
}
