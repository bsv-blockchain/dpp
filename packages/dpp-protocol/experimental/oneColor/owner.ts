/** A wallet view never takes product data, roles or action labels from the
 * requesting application. The wallet supplies its own identity, policy and
 * verified provider observation. A historical view remains readable offline. */
import { encodeStrictCbor } from '@bsv/templates'
import { check, digest, spendingIdentity, type Acceptance } from './record.js'
import { readHistory, type Expectations, type Profile } from './reader.js'
import { optionalPhoto, recoverHandover, type HandoverOptions, type HandoverPolicy } from '../../oneColor/handover.js'
import type { WalletReview } from './walletReview.js'

export type OwnerEvidence = {
  trust: Expectations
  profile: Profile
  history: readonly string[]
  acceptances?: ReadonlyMap<string, Acceptance>
}
export type Observation = {
  passport: string
  spendable: string | null
  admissionComplete: boolean
}

export function ownerView(evidence: OwnerEvidence, identity?: string, observations: readonly Observation[] = []) {
  const { trust, profile, history, acceptances } = evidence
  const result = readHistory(history, trust, profile, acceptances)
  const tip = result.history.at(-1)
  check(tip && !result.refusal && result.history.length === history.length, result.refusal ?? 'incomplete-history')
  const { body, recordId, holds, findings = [] } = tip
  const retired = body.op === 'RETIRE'
  const controller = !retired && identity === body.controller
  const spender = !retired && identity === spendingIdentity(body)
  const issuer = identity === body.issuer
  const match = observations.every(o => o.passport === recordId && o.spendable === (retired ? null : recordId))
  const standing = !observations.length ? 'offline' : !match ? 'disputed' :
    observations.some(o => !o.admissionComplete) || result.continuity !== 'verified' ? 'incomplete' :
      retired ? 'retired' : 'current'
  // This is the General holder's menu. Issuer decisions, a delegated
  // instruction and an exceptional transfer need separate authority evidence.
  const available = standing === 'current' && !tip.link && !findings.length && !profile.allocation
  const release = available ? holds.filter(id =>
    result.history.some(s => s.recordId === id && s.body.actor === identity && !s.link)) : []
  return {
    assetId: trust.assetId, passportId: body.passportId, subject: body.subject, profile: body.profile,
    profileDigest: body.profileDigest, product: JSON.parse(body.publicJSON) as Record<string, unknown>,
    issuer: body.issuer, publisher: body.publisher, recordId, asOf: body.timestamp, status: body.status,
    controller: retired ? null : body.controller, custody: retired ? null : body.custodian ?? null,
    heldBy: retired ? null : spendingIdentity(body), roles: { controller, spender, issuer },
    standing, continuity: result.continuity, settlement: result.settlement, holds, findings,
    actions: {
      hold: available && controller, release,
      transfer: available && controller && !body.custodian && !holds.length,
      exit: available && controller && !!body.custodian && !holds.length,
      retire: available && issuer && spender && !body.custodian && !holds.length,
    },
    // Signed public fields only. No request decisions, undo records, derived
    // custody keys, encrypted grant, private identity settings or wallet labels.
    history: result.history.map(({ body, recordId, recordDigest, holds, findings }) =>
      ({ body, recordId, recordDigest, holds, findings: findings ?? [] })),
  }
}
export type OwnerView = ReturnType<typeof ownerView>

/** One trusted local approval bound to the entire reconstructed review. The
 * host consumes it at the actual module callback. A mismatch also consumes it. */
export function approvalFor(review: WalletReview) {
  const fingerprint = digest(encodeStrictCbor(review))
  let used = false
  return async (actual: Readonly<WalletReview>) => {
    check(!used, 'approval-used')
    used = true
    check(fingerprint === digest(encodeStrictCbor(actual)), 'review-changed')
    return actual.approval
  }
}

export type Delivery = {
  policy: HandoverPolicy
  files: ReadonlyMap<string, Uint8Array>
  options: HandoverOptions
}

// A local preview of explicitly selected public fields. Never merge a
// recipient decision or a workshop document into a shareable presentation.
export function publicExcerpt(view: OwnerView, fields: readonly string[]) {
  check(fields.length && fields.length <= 32 && fields.length === new Set(fields).size &&
    fields.every(field => typeof field === 'string' && Object.hasOwn(view.product, field)), 'bad-selection')
  return {
    passportId: view.passportId, recordId: view.recordId,
    fields: structuredClone(Object.fromEntries(fields.map(k => [k, view.product[k]]))),
  }
}

// Retain public material across later changes. A past transfer does not
// itself entitle the current or former holder to the workshop document.
export async function ownerFiles(view: OwnerView, delivery: Delivery, openDocument = false) {
  const { policy } = delivery
  const transfer = view.history.find(s => s.recordId === policy.transfer)
  check(policy.passport.assetId === view.assetId && policy.passport.passportId === view.passportId &&
    transfer?.body.op === 'TRANSFER', 'wrong-delivery')
  const files = new Map([...delivery.files].map(([path, bytes]) => [path, Uint8Array.from(bytes)]))
  const { recipient, ...publicOptions } = delivery.options
  if (openDocument) check(view.standing === 'current' && view.roles.controller &&
    view.controller === transfer.body.controller && recipient, 'access-denied')
  const result = await recoverHandover(files, policy, { ...publicOptions, recipient: openDocument ? recipient : undefined })
  const { report, photo } = result
  // Permission may be withdrawn while a remote wallet is decrypting.
  if (result.document && recipient) {
    check(await recipient.entitled(recipient.grant.permit) === 'allow', 'access-denied')
  }
  const bound = report.manifest === 'verified' && report.snapshot?.recordId === transfer.recordId &&
    report.history === 'verified' && report.profile === 'verified' && report.transfer === 'verified' &&
    report.inclusion === 'verified'
  const claim = bound && report.inspection?.outcome === 'verified'
  const asText = (path: string) => Buffer.from(files.get(path)!).toString('utf8')
  return {
    report, photo: bound ? photo?.bytes : undefined,
    optional: bound && report.optionalPhoto === 'verified' ? files.get(optionalPhoto) : undefined,
    inspection: claim ? { claim: asText('inspection/claim.json'), source: asText('inspection/source.json'),
      anchor: asText('inspection/anchor.hex'), proof: asText('inspection/anchor.proof') } : undefined,
    document: openDocument && bound && report.access === 'granted' ? result.document : undefined,
  }
}
