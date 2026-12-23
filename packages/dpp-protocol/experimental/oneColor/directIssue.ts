import { Utils } from '@bsv/sdk'
import type { FundingTransactions, GeneralExpectations } from '../../oneColor/index.js'
import { generalFor } from './general.js'
import { actorSignatureFor, type SigningWallet } from './issuerUpdate.js'
import { readHistory, verifyControl, verifyProduct, type Profile } from './reader.js'
import {
  actorProof, check, DELEGATED_FORMAT, DIRECT_FORMAT, FUNDED_FORMAT, MANAGED_FORMAT, RECOVERY_FORMAT, originProof, PROCESSOR, processors, utc,
  type Acceptance, type Body,
} from './record.js'
import { plainLock } from './transaction.js'

type Offer = Pick<Body, 'requestId' | 'nonce' | 'timestamp' | 'expiresAt' | 'publicJSON' | 'protectedDigest' | 'carrierSatoshis'>

/** Start with an authenticated holder and ISSUE lock. The publisher countersigns
 * before the recipient reviews the final funding layout and any change. */
export async function signDirectIssue(trust: GeneralExpectations, offer: Offer, issuer: SigningWallet, now: string) {
  return signOffer(trust, offer, issuer, now, DIRECT_FORMAT)
}

export async function signManagedIssue(trust: GeneralExpectations, offer: Offer, issuer: SigningWallet, now: string) {
  return signOffer(trust, offer, issuer, now, MANAGED_FORMAT)
}

export async function signDelegableIssue(trust: GeneralExpectations, offer: Offer, issuer: SigningWallet, now: string) {
  return signOffer(trust, offer, issuer, now, DELEGATED_FORMAT)
}

export async function signRecoverableIssue(trust: GeneralExpectations, offer: Offer, issuer: SigningWallet, now: string) {
  return signOffer(trust, offer, issuer, now, RECOVERY_FORMAT)
}

export async function signFundedIssue(
  trust: GeneralExpectations, offer: Offer, issuer: SigningWallet, now: string, profile?: Profile,
) {
  check(offer.carrierSatoshis === 1 && trust.feeLimitSatoshis > 0, 'bad-funding')
  return signOffer(trust, offer, issuer, now, FUNDED_FORMAT, profile)
}

async function signOffer(
  trust: GeneralExpectations, offer: Offer, issuer: SigningWallet, now: string,
  format: typeof DIRECT_FORMAT | typeof MANAGED_FORMAT | typeof DELEGATED_FORMAT | typeof RECOVERY_FORMAT | typeof FUNDED_FORMAT,
  profile = generalFor(trust.subject),
) {
  const { initialHolder, funding, feeLimitSatoshis, passportId, subject, publisher } = trust
  check(trust.assetId === '' && initialHolder && initialHolder.controller !== trust.issuer, 'expected-direct-issue')
  const { controller, destinationScript, custodian } = initialHolder
  const { requestId, nonce, timestamp, expiresAt, publicJSON, protectedDigest, carrierSatoshis } = offer
  check([trust.issuer, publisher, controller].every(key => typeof key === 'string' && /^0[23][a-f0-9]{64}$/.test(key)) &&
    typeof passportId === 'string' && passportId.length > 0 && typeof requestId === 'string' &&
    /^[a-z0-9-]{1,64}$/.test(requestId) && typeof nonce === 'string' && /^[a-f0-9]{64}$/.test(nonce) &&
    typeof protectedDigest === 'string' && /^[a-f0-9]{64}$/.test(protectedDigest), 'bad-request')
  check(utc(timestamp) && utc(expiresAt) && utc(now) && timestamp <= now && now < expiresAt, 'outside-window')
  check(plainLock(destinationScript) && destinationScript !== funding.lockingScript, 'wrong-destination')
  check(plainLock(funding.lockingScript) && /^[a-f0-9]{64}:(0|[1-9][0-9]{0,9})$/.test(funding.outpoint) &&
    Number(funding.outpoint.split(':')[1]) <= 0xffffffff &&
    Number.isSafeInteger(funding.satoshis) && Number.isSafeInteger(carrierSatoshis) &&
    carrierSatoshis > 0 && funding.satoshis >= carrierSatoshis &&
    Number.isSafeInteger(feeLimitSatoshis) && feeLimitSatoshis >= 0, 'bad-funding')
  const body: Body = {
    format, network: 'test', op: 'ISSUE', status: 'active', passportId, subject, publicJSON,
    protectedDigest, profile: profile.edition, profileDigest: profile.manifestDigest,
    profileUri: PROCESSOR, req: structuredClone(processors[format]), ...(custodian && { custodian }),
    issuer: trust.issuer, actor: trust.issuer, publisher, controller, requestId, nonce, timestamp, expiresAt,
    outputIndex: 0, units: 1, carrierSatoshis, feeLimitSatoshis, destinationScript,
  }
  verifyControl(body, trust)
  verifyProduct(body, trust, profile, [])
  const actorSignature = await actorSignatureFor(issuer, body.issuer, actorProof(body))
  return { body, actorSignature }
}

// The issuer's trusted journal supplies the signed result and exact asset ID.
// A retry here never asks the funding wallet to spend the input a second time.
export async function confirmDirectIssue(
  signed: string, trust: GeneralExpectations, acceptances: ReadonlyMap<string, Acceptance>, issuer: SigningWallet,
  fundingTransactions?: FundingTransactions, profile = generalFor(trust.subject),
) {
  const result = readHistory([signed], { ...trust, fundingTransactions }, profile, acceptances)
  check(result.continuity === 'verified', result.refusal ?? 'incomplete-history')
  const [{ body, recordId, recordDigest }] = result.history
  const signature = await actorSignatureFor(issuer, body.issuer, originProof(body, recordId, recordDigest))
  return Utils.toHex(Array.from(signature))
}
