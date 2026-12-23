import { Utils } from '@bsv/sdk'
import {
  careScope, checkGrantKeys, grantDigest, grantProof, statusDigest, statusProof, verifiedStatus, verifyGrantSignature,
  type CareGrant, type DelegationInputs, type GrantStatus, type Signed,
} from '../../oneColor/delegation.js'
import { generalFor } from './general.js'
import { actorSignatureFor, type SigningWallet } from './issuerUpdate.js'
import { readHistory, type Expectations } from './reader.js'
import { check, utc, type Acceptance } from './record.js'

type Appointment = Pick<CareGrant, 'delegate' | 'nonce' | 'validFrom' | 'validUntil'>

/** The issuer appoints one signer for one public field under the current
 * controller. The app cannot specify another issuer, operation or product. */
export async function appointCareDelegate(
  history: readonly string[], trust: Expectations, acceptances: ReadonlyMap<string, Acceptance>,
  terms: Appointment, issuer: SigningWallet, now: string,
): Promise<Signed<CareGrant>> {
  const profile = generalFor(trust.subject)
  const reading = readHistory(history, trust, profile, acceptances)
  check(reading.continuity === 'verified', reading.refusal ?? 'incomplete-history')
  const state = reading.history.at(-1)!
  check(state.body.op !== 'RETIRE', 'after-retirement')
  const { delegate, nonce, validFrom, validUntil } = terms
  check(Object.keys(terms).every(k => ['delegate', 'nonce', 'validFrom', 'validUntil'].includes(k)) &&
    typeof nonce === 'string' && /^[a-f0-9]{64}$/.test(nonce), 'bad-grant')
  check(utc(now) && state.body.timestamp <= now && utc(validFrom) && utc(validUntil) &&
    now <= validFrom && validFrom < validUntil, 'outside-grant-window')
  check(trust.delegation, 'missing-delegation-evidence')
  checkGrantKeys(state.body, delegate, trust.delegation.observer)
  const statement: CareGrant = {
    ...careScope(state.body, trust.assetId, reading.history), delegate, nonce, validFrom, validUntil,
  }
  const signature = await actorSignatureFor(issuer, trust.issuer, grantProof(statement))
  return { statement, signature: Utils.toHex(Array.from(signature)) }
}

/** A withdrawal is terminal for this appointment. Reappointment requires
 * another grant. A later statement can report an earlier effective date. */
export async function signGrantStatus(
  issuer: SigningWallet, identity: string, grant: Signed<CareGrant>, asOf: string, revokedAt: string | null,
): Promise<Signed<GrantStatus>> {
  verifyGrantSignature(grant, identity)
  check(utc(asOf) && (revokedAt === null || utc(revokedAt)), 'bad-grant-status')
  const statement = { grantDigest: grantDigest(grant.statement), asOf, revokedAt }
  const signature = await actorSignatureFor(issuer, identity, statusProof(statement))
  return { statement, signature: Utils.toHex(Array.from(signature)) }
}

/** Called only by an independently configured status source. Check the last
 * retained statement before advancing. Readers never promote a supplied
 * document to a trust anchor on their own. */
export function advanceStatus(inputs: DelegationInputs, issuer: string, next: Signed<GrantStatus>) {
  const { delegation: policy, delegationEvidence: evidence } = inputs
  const id = next.statement.grantDigest
  check(policy && evidence && Object.hasOwn(evidence.grants, id) &&
    grantDigest(evidence.grants[id].statement) === id, 'bad-grant')
  verifyGrantSignature(evidence.grants[id], issuer)
  const status = verifiedStatus(next, issuer, id)
  const pin = policy.statusDigests[id]
  if (pin !== undefined) {
    const previous = evidence.statuses[id]
    check(previous, 'delegation-status-unavailable')
    const last = verifiedStatus(previous, issuer, id)
    check(statusDigest(last) === pin && (last.asOf < status.asOf || statusDigest(status) === pin) &&
      (!last.revokedAt || status.revokedAt === last.revokedAt), 'delegation-status-conflict')
  }
  policy.statusDigests[id] = statusDigest(status)
  evidence.statuses[id] = structuredClone(next)
}
