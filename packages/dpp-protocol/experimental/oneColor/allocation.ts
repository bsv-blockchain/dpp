import type { WalletInterface } from '@bsv/sdk'
import { decodeStrictCbor, encodeStrictCbor } from '@bsv/templates'
import { actorProof, check, PROTOCOL, readBody, verifies, type Body } from './record.js'
import type { Expectations, Profile } from './reader.js'
import { checkAllocationAction, type AllocationView } from '../../oneColor/allocation.js'
import { checkLotReady, type LocalLotEvidence } from './walletReview.js'

type Authority = Pick<WalletInterface, 'getNetwork' | 'getPublicKey' | 'createSignature'>

/** The wallet supplies the evidence and clock. The application cannot assert
 * that an active lot has cleared its dependencies. Check again before the
 * funding signature and before handing the transaction to a transport. */
export async function signLotAction(
  profile: Profile, trust: Expectations, history: readonly string[], action: Body,
  current: () => AllocationView, now: () => string, wallet: Authority,
) {
  const body = readBody(decodeStrictCbor(encodeStrictCbor(action)))
  check((await wallet.getNetwork({})).network === 'testnet', 'wrong-network')
  check((await wallet.getPublicKey({ identityKey: true })).publicKey === body.actor, 'wrong-wallet')
  const view: AllocationView & { evidence: LocalLotEvidence } = current()
  checkLotReady(view.evidence, body.passportId)
  // Funding the reserved layout may still be necessary. A second actor
  // approval for the same issue is never part of that recovery.
  check(body.op !== 'ISSUE' || !view.evidence.pendingIssues?.includes(body.passportId), 'reconciliation-required')
  checkAllocationAction(profile, view, { body, trust, history, now: now() })
  const proof = actorProof(body)
  const { signature } = await wallet.createSignature({ ...proof, protocolID: PROTOCOL, counterparty: 'anyone' })
  const actorSignature = Uint8Array.from(signature)
  check(verifies(body.actor, proof, actorSignature), 'bad-actor-signature')
  return { body, actorSignature }
}
