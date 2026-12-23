import { COLOR_KEY_ID, colorProtocolID, ISSUE, type Custody } from '@bsv/color-permission-module'
import { P2PKH, PublicKey, Transaction, UnlockingScript, Utils, type WalletInterface } from '@bsv/sdk'
import { encodeStrictCbor } from '@bsv/templates'
import {
  check, digest, PROTOCOL, recipientProof, requiresAcceptance, spendingIdentity, supportsCustody, utc, verifies,
  type Acceptance, type Body, type Decision,
} from './record.js'
import { evidenceDigest, inspectProposal, readHistory, type Correction, type Expectations, type Profile } from './reader.js'
import { reviewReplacements, type Approval as ReplacementApproval, type Replacement } from './succession.js'
import { parseTransaction, type Source } from './transaction.js'
import type { PublisherMandate } from './publishers.js'
import type { DelegationReview } from '../../oneColor/delegation.js'
import { checkAllocationAction, reviewAllocation, type AllocationView } from '../../oneColor/allocation.js'

// Local journal state can withhold permission even when the signed
// histories alone would permit the next step. It never grants permission.
export type LocalLotEvidence = AllocationView['evidence'] & { suspended?: string[], pendingIssues?: string[] }

export function checkLotReady(evidence: LocalLotEvidence, passportId: string) {
  check(!evidence.suspended?.includes(passportId), 'reconciliation-required')
}

/** From the wallet's own records and authenticated counterparties. The
 * application supplies neither the trust anchors nor the approval callback. */
export type WalletEvidence = {
  trust: Expectations
  // Installed by the trusted host. Reading a signed receipt needs no live grant.
  publisherForApproval?: () => Promise<PublisherMandate>
  history: readonly string[]
  acceptances: ReadonlyMap<string, Acceptance>
  // Supplied only by the wallet's restore flow, never by a sending app.
  restoreRecordId?: string
  // Exact bytes from the wallet's funded reservation, before key use.
  reservedLayout?: string
  allocations?: AllocationView
  replacement?: {
    source: Expectations
    transactions: readonly string[]
    acceptances?: ReadonlyMap<string, Acceptance>
    approval: ReplacementApproval
    observations: readonly Replacement[]
  }
}
export type Request = {
  originator: string
  assetId: string // Empty until the funding transaction has been signed.
  requestId: string
}
type Purpose = 'fund' | 'accept' | 'spend' | 'receive'
export type Approval = 'fund-issue' | 'accept-offer' | 'receive' | 'restore' | 'hold' | 'release' | 'correct' | 'transfer' | 'retire-and-burn'
  | 'invalidate' | 'reverse-invalidation' | 'release-review'
  | 'accept-issue' | 'fund-direct-issue'
  | 'accept-managed-issue' | 'fund-managed-issue' | 'receive-managed' | 'accept-exit' | 'exit-custody' | 'receive-exit'
  | 'delegated-correction' | 'accept-recovery' | 'transfer-recovery' | 'receive-recovery' | 'release-inherited-hold'
  | 'retain-remainder' | 'reserve-stock' | 'fund-allocation'
export type WalletHost = {
  profile: Profile
  now(): string
  getNetwork?: WalletInterface['getNetwork']
  // Resolve this exact request again after the prompt. Return nothing on
  // stale, conflicting or unavailable evidence, including withdrawn access.
  evidence(request: Request): Promise<WalletEvidence | undefined>
  confirm(review: Readonly<WalletReview>): Promise<Approval | 'decline'>
  discloseBalance?(originator: string, assetId: string): Promise<boolean>
}

export type WalletReview = Request & {
  approval: Approval
  network: Body['network']
  passportId: string
  subject: string
  profile: string
  profileDigest: string
  publicJSON: string
  protectedDigest: string
  dataAccess: 'public-only'
  operation: Body['op']
  issuer: string
  actor: string
  actorRole: 'issuer' | 'controller' | 'delegate' | 'hold-originator'
  delegation?: Readonly<DelegationReview>
  recoveryAuthority?: string
  carriedHolds?: readonly Readonly<{ recordId: string, reason: 'hold' | 'invalidation-reversal', releaseBy: string }>[]
  publisher: string
  publisherPolicyDigest?: string
  controllerBefore: string | null
  controllerAfter: string | null
  custodianBefore?: string | null
  custodianAfter?: string | null
  acceptedAt?: string
  statusBefore: Body['status'] | null
  statusAfter: Body['status']
  reason: string | null
  target: string | null
  correction?: Readonly<Correction>
  grounds?: string
  findingsAfter?: number
  holdsAfter?: number
  opensReviewHold?: boolean
  input: string
  destinationScript: string
  carrierSatoshis: number
  fundingInputs?: readonly Readonly<Source>[]
  miningFee?: Readonly<{ satoshis: number, bytes: number }>
  draftBytes?: number
  outputIndex?: number
  feeSatoshis: number
  changeSatoshis: number
  changeScript: string | null
  irreversibleBurn: boolean
  expiresAt: string
  layoutDigest: string
  replacementClosure: string | null
  allocation?: ReturnType<typeof checkAllocationAction>
}

export function unsignedLayout(tx: Transaction): string {
  return new Transaction(tx.version, tx.inputs.map(i => ({
    ...i, unlockingScript: new UnlockingScript(),
  })), tx.outputs, tx.lockTime).toHex()
}

function requiredApproval(purpose: Purpose, body: Body, role: WalletReview['actorRole']): Approval {
  const exit = body.event?.changeReason === 'profile:managed-exit'
  const recovery = body.event?.changeReason === 'recovery'
  switch (purpose) {
    case 'fund':
      check(body.op === 'ISSUE', 'expected-issue')
      if (body.event?.changeReason === 'succession') return 'fund-allocation'
      if (body.custodian) return 'fund-managed-issue'
      return requiresAcceptance(body) ? 'fund-direct-issue' : 'fund-issue'
    case 'receive':
      check(body.op === 'ISSUE' || body.op === 'TRANSFER', 'unexpected-receipt')
      if (recovery) return 'receive-recovery'
      return body.custodian ? 'receive-managed' : exit ? 'receive-exit' : 'receive'
    case 'accept':
      if (body.op === 'ISSUE' && requiresAcceptance(body)) return body.custodian ? 'accept-managed-issue' : 'accept-issue'
      check(body.op === 'TRANSFER', 'expected-transfer')
      if (recovery) return 'accept-recovery'
      return exit ? 'accept-exit' : 'accept-offer'
    case 'spend':
      check(body.op !== 'ISSUE', 'unexpected-issue')
      if (body.op === 'RETIRE') return 'retire-and-burn'
      if (recovery) return 'transfer-recovery'
      if (body.op === 'TRANSFER') return exit ? 'exit-custody' : 'transfer'
      if (body.event?.changeReason === 'correction') return role === 'delegate' ? 'delegated-correction' : 'correct'
      if (body.event?.changeReason === 'invalidation') return 'invalidate'
      if (body.event?.changeReason === 'invalidation-reversal') return 'reverse-invalidation'
      if (body.event?.changeReason === 'profile:allocation') return 'retain-remainder'
      if (body.event?.changeReason === 'hold' && body.event.references) return 'reserve-stock'
      if (body.event?.changeReason === 'hold') return 'hold'
      check(body.event?.changeReason === 'release', 'bad-event')
      if (role === 'hold-originator') return 'release-inherited-hold'
      return role === 'issuer' ? 'release-review' : 'release'
  }
}

// Supply only the original passport and joint approval separately. Rebuild
// the successor side from the exact history this wallet is about to use.
function verifySuccessor(
  evidence: WalletEvidence, profile: Profile, body: Body, received?: string,
) {
  const { replacement, history, acceptances, trust } = evidence
  check(replacement, 'replacement-evidence-required')
  const { source, transactions, approval, observations } = replacement
  const [pair, ...others] = reviewReplacements([{
    trust: { source, successor: trust },
    evidence: {
      source: transactions, sourceAcceptances: replacement.acceptances, approval,
      successor: received ? [...history, received] : history, successorAcceptances: acceptances,
    },
  }, ...observations], profile)
  check(pair.status === 'verified', pair.reason ?? 'unresolved-replacement')
  const closure = pair.source.history.at(-1)!
  if (!received) {
    check(body.timestamp > closure.body.timestamp, 'premature-continuation')
    check(!others.some(r => [r.source, r.successor].some(branch =>
      branch.checks.some(step => step.spent === body.previous))), 'observed-spend')
  }
  return closure.recordId
}

/** A receipt names the actual signed transaction. All other prompts name
 * the exact unsigned layout. The history always ends just before this step. */
export async function reviewWalletAction(
  host: WalletHost, request: Request, identity: string, purpose: Purpose, hex: string,
) {
  const evidence = await host.evidence({ ...request })
  check(evidence, 'evidence-unavailable')
  const { history, acceptances } = evidence
  const trust = purpose !== 'receive' && evidence.publisherForApproval
    ? { ...evidence.trust, publisher: await evidence.publisherForApproval() }
    : evidence.trust
  check(trust.assetId === request.assetId && request.originator.length > 0, 'wrong-request')
  const receiving = purpose === 'receive'
  const tx = parseTransaction(hex)
  const proposal = receiving ? unsignedLayout(tx) : hex
  const issuing = receiving && !history.length
  // The funding fixture has no independent observer for a new deployment.
  check(receiving || history.length || typeof trust.publisher === 'string', 'fixed-publisher-required')
  const timing = receiving ? { receiptTxid: tx.id('hex') } : { now: host.now() }
  const { body, prior, fee, source, sources, funding, correction, acceptance, dependency, publisherEvidence,
    actorRole, holds, findings, delegation, carriedHolds } = inspectProposal(
    proposal, history, issuing ? { ...trust, assetId: '' } : trust, host.profile, acceptances,
    timing,
  )
  if (funding) {
    check((await host.getNetwork?.({}))?.network === 'testnet', 'wrong-network')
    if (purpose === 'fund' || purpose === 'spend') check(evidence.reservedLayout === proposal, 'review-changed')
  }
  let allocation: WalletReview['allocation']
  if (host.profile.allocation) {
    const view = evidence.allocations
    check(view, 'allocation-evidence-required')
    checkLotReady(view.evidence, body.passportId)
    if (receiving) {
      const report = reviewAllocation(host.profile, view)
      check(report.status === 'verified' && report.lots.some(l => l.passportId === body.passportId &&
        l.recordId === tx.id('hex') + ':0' && l.availableGrams), report.reason ?? 'unresolved-allocation')
    } else {
      allocation = checkAllocationAction(host.profile, view, { body, history, now: host.now(), trust })
    }
  } else {
    check(!dependency || (dependency.role === 'successor' && purpose !== 'fund'), 'unsupported-replacement-action')
  }
  const replacementClosure = dependency && !host.profile.allocation
    ? verifySuccessor(evidence, host.profile, body, receiving ? hex : undefined) : null
  if (receiving && !dependency) {
    const signed = readHistory([...history, hex], trust, host.profile, acceptances)
    check(signed.continuity === 'verified', signed.refusal ?? 'incomplete-history')
  }
  const restoring = evidence.restoreRecordId !== undefined
  if (restoring) {
    // A current output may be a held UPDATE. A restore cannot treat it as
    // an incoming transfer or grant permission to release the hold.
    check(receiving && (!dependency || host.profile.allocation) && body.op !== 'RETIRE' &&
      evidence.restoreRecordId === tx.id('hex') + ':' + body.outputIndex, 'wrong-restore-record')
  }
  const approval = restoring ? 'restore' : requiredApproval(purpose, body, actorRole)
  check(body.requestId === request.requestId, 'wrong-request')
  const expectedIdentity = purpose === 'fund' ? body.issuer
    : purpose === 'spend' ? spendingIdentity(prior!.body) : spendingIdentity(body)
  check(identity === expectedIdentity, 'wrong-wallet')
  if (requiresAcceptance(body) && purpose !== 'accept') check(acceptance === 'verified', 'missing-acceptance')
  const acceptedAt = acceptance === 'verified' ? acceptances.get(body.requestId)!.decision.decisionAt : undefined
  if (!receiving) {
    const now = timing.now
    check(utc(now) && body.timestamp <= now && now < body.expiresAt, 'outside-window')
    if (acceptedAt) check(acceptedAt <= now, 'future-acceptance')
  }
  const ref = body.event?.references?.[0]
  const review: WalletReview = {
    ...request, approval, replacementClosure, network: body.network, subject: body.subject, passportId: body.passportId,
    ...(allocation && { allocation: Object.freeze(allocation) }),
    profile: body.profile, profileDigest: body.profileDigest, publicJSON: body.publicJSON, protectedDigest: body.protectedDigest, dataAccess: 'public-only',
    operation: body.op, actor: body.actor, issuer: body.issuer, publisher: body.publisher,
    ...(publisherEvidence && { publisherPolicyDigest: publisherEvidence.digest }),
    actorRole,
    ...(acceptedAt && { acceptedAt }),
    ...(body.findingGrounds && { grounds: body.findingGrounds }),
    ...(findings && {
      findingsAfter: findings.length, holdsAfter: holds.length,
      opensReviewHold: body.event?.changeReason === 'invalidation-reversal' && findings.length === 0,
    }),
    controllerBefore: prior?.body.controller ?? null, controllerAfter: body.units ? body.controller : null,
    ...(delegation && { delegation: Object.freeze(delegation) }),
    ...(carriedHolds && {
      recoveryAuthority: body.recoveryAuthority,
      carriedHolds: Object.freeze(carriedHolds.map(hold => Object.freeze(hold))),
    }),
    ...(supportsCustody(body.format) && {
      custodianBefore: prior?.body.custodian ?? null, custodianAfter: body.custodian ?? null,
    }),
    statusBefore: prior?.body.status ?? null, statusAfter: body.status, reason: body.event?.changeReason ?? null,
    target: correction?.target ?? (!carriedHolds && ref?.purpose === 'target' ? ref.recordId : null),
    ...(correction && { correction: Object.freeze(correction) }),
    input: source.outpoint, destinationScript: body.destinationScript, carrierSatoshis: body.carrierSatoshis,
    ...(funding && {
      fundingInputs: Object.freeze(sources.slice(prior ? 1 : 0).map(s => Object.freeze({ ...s }))),
      miningFee: Object.freeze({ ...trust.feeTerms![body.requestId].miningFee }),
      draftBytes: funding.draftBytes, outputIndex: body.outputIndex,
    }),
    feeSatoshis: fee, changeSatoshis: tx.outputs[1 - body.outputIndex]?.satoshis ?? 0,
    changeScript: tx.outputs.find((_, index) => index !== body.outputIndex)?.lockingScript.toHex() ?? null,
    irreversibleBurn: body.op === 'RETIRE', expiresAt: body.expiresAt, layoutDigest: digest(tx.toBinary()),
  }
  return { review, body, source, sources, evidence }
}

type Review = Awaited<ReturnType<typeof reviewWalletAction>>

/** The trusted host asks for a specific decision once. A generic approval
 * cannot authorise retirement. Rebuild from the current evidence afterwards. */
export async function confirmOnce(host: WalletHost, inspect: () => Promise<Review>) {
  const { review } = await inspect()
  check(await host.confirm(Object.freeze(review)) === review.approval, 'declined')
  const fresh = await inspect()
  check(digest(encodeStrictCbor(review)) === digest(encodeStrictCbor(fresh.review)), 'review-changed')
  return fresh
}

// Prove the reviewed destination belongs to this wallet before asking it to
// accept. The deploying output keeps its original ISSUE derivation.
async function forDestination(
  wallet: Pick<WalletInterface, 'getPublicKey'>, custody: Custody, result: Review,
) {
  const { assetId, derivationPrefix, derivationSuffix, senderIdentityKey } = custody
  check(assetId === (result.body.assetId ?? ISSUE), 'wrong-selector')
  // Before deployment both parties can derive the recipient's public lock.
  // Only the recipient derives its own spending key.
  const direct = result.body.op === 'ISSUE' && requiresAcceptance(result.body)
  if (direct) check(senderIdentityKey === result.body.issuer, 'wrong-sender')
  const sending = result.review.approval === 'fund-direct-issue' || result.review.approval === 'fund-managed-issue'
  if (result.review.approval === 'accept-exit') check(senderIdentityKey === result.review.custodianBefore, 'wrong-sender')
  if (result.review.approval === 'accept-recovery') check(senderIdentityKey === result.review.controllerBefore, 'wrong-sender')
  const { publicKey } = await wallet.getPublicKey({
    protocolID: colorProtocolID(assetId, derivationPrefix, derivationSuffix),
    keyID: COLOR_KEY_ID, counterparty: sending ? spendingIdentity(result.body) : senderIdentityKey, forSelf: !sending,
  })
  check(new P2PKH().lock(PublicKey.fromString(publicKey).toHash()).toHex() === result.body.destinationScript,
    'uncontrolled-destination')
  return result
}

/** Private acceptance precedes the sending wallet's signature. It grants
 * neither access to protected files nor permission to spend another output. */
export async function acceptOffer(
  host: WalletHost, recipient: Pick<WalletInterface, 'getPublicKey' | 'createSignature'>,
  request: Request, unsigned: string, custody: Custody,
): Promise<Acceptance> {
  const { publicKey } = await recipient.getPublicKey({ identityKey: true })
  const { body, sources } = await confirmOnce(host, async () =>
    forDestination(recipient, custody, await reviewWalletAction(host, request, publicKey, 'accept', unsigned)))
  const decision: Decision = {
    slot: 'recipient', decision: 'accept', decisionAt: host.now(), evidenceDigest: evidenceDigest(body),
  }
  check(utc(decision.decisionAt) && body.timestamp <= decision.decisionAt && decision.decisionAt < body.expiresAt,
    'outside-window')
  const proof = recipientProof(parseTransaction(unsigned), sources.map(s => s.satoshis), body, decision)
  const { signature } = await recipient.createSignature({ ...proof, protocolID: PROTOCOL, counterparty: 'anyone' })
  check(verifies(spendingIdentity(body), proof, Uint8Array.from(signature)), 'bad-acceptance')
  return { decision, signature: Utils.toHex(signature) }
}

/** Issuer-funded deployment. A different first holder accepts before the
 * funding signature. The host must pin the resulting origin separately. */
export async function fundIssue(
  host: WalletHost, issuer: Pick<WalletInterface, 'getPublicKey'>, request: Request,
  unsigned: string, custody: Custody, sign: (layout: string) => Promise<string>,
) {
  const { publicKey } = await issuer.getPublicKey({ identityKey: true })
  const { evidence } = await confirmOnce(host, async () =>
    forDestination(issuer, custody, await reviewWalletAction(host, request, publicKey, 'fund', unsigned)))
  const signed = await sign(unsigned)
  const tx = parseTransaction(signed)
  check(unsignedLayout(tx) === unsigned, 'review-changed')
  const assetId = tx.id('hex') + '_0'
  const result = readHistory([signed], { ...evidence.trust, assetId }, host.profile, evidence.acceptances)
  // This returns the deployment ID only. Dependent stock stays unavailable
  // for use or credit until joint verification succeeds.
  check(result.continuity === 'verified' || (host.profile.allocation && !result.refusal &&
    result.history[0]?.link?.role === 'produce'), result.refusal ?? 'incomplete-history')
  return { signed, assetId }
}
