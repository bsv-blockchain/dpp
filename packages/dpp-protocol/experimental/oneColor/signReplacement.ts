import { type DataSigner } from '../../src/signatures.js'
import { replacementEvent } from './links.js'
import { actorProof, check, PROTOCOL, utc, verifies, type Body } from './record.js'
import { plainLock } from './transaction.js'
import { fixedPublisher } from './publishers.js'
import { reviewReplacements, type Replacement } from './succession.js'
import type { Profile, Reading } from './reader.js'

export type Action = Pick<Body, 'requestId' | 'nonce' | 'timestamp' | 'expiresAt'> &
  { fee: number } & ({ op: 'ISSUE' } | { op: 'RETIRE' } | { op: 'TRANSFER', recipient: string })

function checkRequest(action: Action, history: Reading) {
  check(typeof action.requestId === 'string' && /^[a-z0-9-]{1,64}$/.test(action.requestId) &&
    typeof action.nonce === 'string' && /^[a-f0-9]{64}$/.test(action.nonce), 'bad-request')
  check(!history.history.some(s => s.body.requestId === action.requestId || s.body.nonce === action.nonce),
    'replayed-request')
  check(utc(action.timestamp) && utc(action.expiresAt) && action.timestamp < action.expiresAt, 'bad-time')
}

/** Gate the actor's data signature. The proposed effect is built from the
 * verified histories. Publisher, recipient and spending signatures follow
 * separately. No signing decision is accepted as an input. */
export async function signReplacementAction(
  candidate: Replacement, profile: Profile, action: Action, actor: DataSigner,
  otherCandidates: readonly Replacement[] = [],
) {
  const [review, ...others] = reviewReplacements([candidate, ...otherCandidates], profile)
  const { status, reason, source, successor } = review
  const { trust, evidence } = candidate
  check(status !== 'refused', reason ?? 'bad-replacement')
  const issuing = action.op === 'ISSUE'
  const closing = action.op === 'RETIRE'
  if (issuing) {
    check(reason === 'missing-issue', reason ?? 'already-issued')
    check(!trust.successor.assetId && source.history.at(-1)?.link?.role === 'reservation', 'already-issued')
  } else if (closing) {
    check(reason === 'missing-closure', reason ?? 'already-closed')
    check(successor.history.length === 1, 'premature-continuation')
  } else {
    check(action.op === 'TRANSFER' && status === 'verified', reason ?? 'unresolved-replacement')
  }
  const branch = closing ? source : successor
  const policy = closing ? trust.source : trust.successor
  const tip = (issuing ? source : branch).history.at(-1)!
  const link = source.history.find(s => s.link?.role === 'reservation')?.link
  check(link && evidence.approval, 'missing-approval')
  // A later copy of a partially replayed history may already contain the
  // proposed action. Retrieve that result instead of issuing another signature.
  const outpoint = issuing ? policy.funding.outpoint : tip.recordId
  for (const other of others) {
    const samePlan = [other.source, other.successor].some(r => r.history.some(s => s.link?.digest === link.digest))
    const observed = closing ? other.source : other.successor
    check(!samePlan || observed.history.length <= branch.history.length, 'already-recorded')
    // An unexpected spend can leave the accepted record count unchanged.
    for (const history of [other.source, other.successor]) {
      check(!history.checks.some(step => step.spent === outpoint), 'observed-spend')
    }
  }
  checkRequest(action, branch)
  check(action.timestamp > tip.body.timestamp, 'bad-time')
  if (issuing || closing) check(action.timestamp < evidence.approval.plan.expiresAt, 'approval-window')
  if (closing) check(action.timestamp > successor.history[0].body.timestamp, 'closure-window')
  if (action.op === 'TRANSFER') {
    check(tip.body.status === 'active' && tip.holds.length === 0, 'restricted-successor')
    check(action.timestamp > source.history.at(-1)!.body.timestamp, 'premature-continuation')
  }

  const { requestId, nonce, timestamp, expiresAt, fee } = action
  const input = issuing ? policy.funding.satoshis : tip.body.carrierSatoshis
  check(Number.isSafeInteger(input) && Number.isSafeInteger(fee) && fee >= 0 &&
    fee <= policy.feeLimitSatoshis && fee < input, 'fee-limit')
  const controller = action.op === 'TRANSFER' ? action.recipient : issuing ? policy.issuer : tip.body.controller
  const destination = policy.destinations[controller]
  check(Object.hasOwn(policy.destinations, controller) && plainLock(destination), 'wrong-destination')
  if (action.op === 'TRANSFER') check(controller !== tip.body.controller && destination !== tip.body.destinationScript,
    'wrong-destination')
  const { format, network, subject, profile: edition, profileDigest, publicJSON, protectedDigest, profileUri, req } = tip.body
  const body: Body = {
    format, network, subject, profile: edition, profileDigest, publicJSON, protectedDigest, profileUri, req,
    op: action.op, status: closing ? 'archived' : 'active', requestId, nonce, timestamp, expiresAt,
    issuer: policy.issuer, publisher: fixedPublisher(policy.publisher), passportId: policy.passportId, controller,
    actor: action.op === 'TRANSFER' ? tip.body.controller : policy.issuer,
    units: closing ? 0 : 1, destinationScript: closing ? '' : destination, feeLimitSatoshis: fee,
    carrierSatoshis: closing ? 0 : input - fee, outputIndex: closing ? 1 : 0,
  }
  if (issuing) {
    body.event = replacementEvent({
      role: 'successor', digest: link.digest,
      source: { passportId: tip.body.passportId, genesis: source.history[0].recordId, recordId: tip.recordId },
    })
  } else {
    body.assetId = policy.assetId
    body.previous = tip.recordId
    body.previousDigest = tip.recordDigest
    if (closing) {
      const issue = successor.history[0]
      body.event = replacementEvent({
        role: 'closure', digest: link.digest, target: tip.recordId,
        successor: { passportId: issue.body.passportId, genesis: issue.recordId, recordId: issue.recordId },
      })
    }
  }

  const proof = actorProof(body)
  const { signature } = await actor.createSignature({ ...proof, protocolID: PROTOCOL, counterparty: 'anyone' })
  const actorSignature = Uint8Array.from(signature)
  check(verifies(body.actor, proof, actorSignature), 'bad-actor-signature')
  return { body, actorSignature }
}
