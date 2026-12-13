import { Hash, LockingScript, Transaction, Utils, type ChainTracker } from '@bsv/sdk'
import { inspectAttestationAnchor, type AnchorMetadata } from './anchor.js'
import { nativeAnchorMetadataMismatches, parseCanonicalClaimBytes } from './nativeAnchorBinding.js'
import {
  LIFECYCLE_REPRESENTATION,
  lifecycleClaimDigest,
  verifyLifecycleClaim,
  type SignedLifecycleClaim,
} from './attestation.js'
import { didKeyFromIdentityKey } from './did.js'
import { inspectChain, type ChainInspection, type StateInspection } from './verifyChain.js'
import { verifyPolicyChain, type PublisherPolicy } from './publisherPolicy.js'
import { bindAcceptanceToState, inspectManagedAcceptance, type ManagedAcceptanceRecord } from './acceptance.js'
import type { DppStateV2, Outpoint } from './types.js'

/**
 * The one verification contract (`spec/verification.md`): sixteen named checks,
 * four answers each, an independently expected subject and an observation of
 * the latest state that is never a proof. `verifyChain` stays the verifier of
 * supplied history; this is the report every surface produces from it and
 * from the attestation, anchor and credential rails beside it.
 *
 * The core is dependency-light, so the pieces that need a proof suite, a
 * status list or an authority registry arrive through the policy as
 * functions. A caller that supplies none gets `unknown` on those checks, with
 * a reason that says why, which is the contract's whole point: nothing is
 * passed because it was not looked at.
 */

/**
 * Version 2 of the report, from 12 November 2026. It drops the shared reason
 * codes nothing produces any more (those of the parked token carrier, the
 * removed owner-signed transfer and the parked instruction record, and
 * `resource-limit`) and the per-state `ownerConsentValid` and `tokenId`;
 * everything else is version 1's.
 */
export const REPORT_VERSION = '2' as const

export const EVIDENCE_CHECK_NAMES = [
  'recordEncoding',
  'actorSignatures',
  'publisherSignatures',
  'linkage',
  'inclusion',
  'nativeAttestationSignature',
  'anchorSignature',
  'anchorKeyDerivation',
  'anchorDigestAndMetadataBinding',
  'externalCredentialProof',
  'subjectBinding',
  'issuerAuthority',
  'schema',
  'credentialTime',
  'credentialStatus',
  'evidenceAvailability',
] as const
export type EvidenceCheckName = (typeof EVIDENCE_CHECK_NAMES)[number]
export type CheckStatus = 'pass' | 'fail' | 'unknown' | 'not-applicable'

export type { Outpoint }

export interface CheckScope {
  artefact?: string
  digest?: string
  outpoint?: Outpoint
  stateIndex?: number
}

export interface EvidenceCheck {
  name: EvidenceCheckName
  status: CheckStatus
  reasonCode?: string
  evidenceRefs: string[]
  scope?: CheckScope
  detail?: unknown
}

export interface ExpectedSubject {
  passportId: string
  source: 'request-context' | 'established-binding' | 'none'
  productIdentifier?: string
  expectedIssuer?: string
  expectedGenesisOutpoint?: Outpoint
  expectedStateOutpoint?: Outpoint
}

export type ObservationKind = 'overlay-lookup' | 'spend-status' | 'header-source' | 'registry' | 'other'
export type ObservationResult = 'unspent' | 'spent' | 'not-found' | 'unavailable' | 'conflicting'

export interface ObservationSource {
  id: string
  kind: ObservationKind
  observedAt: string
  result: ObservationResult
  height?: number
  blockHash?: string
  spendingTxid?: string
  detail?: string
}

export interface Observations {
  latestState: 'observed' | 'superseded' | 'conflicting' | 'unknown'
  sources: ObservationSource[]
  queryScope: string
  observedAt: string
  candidateOutpoints: Outpoint[]
}

export interface EvidenceReport {
  reportVersion: typeof REPORT_VERSION
  checkedAt: string
  expectedSubject: ExpectedSubject
  suppliedTip: Outpoint | null
  policyId: string
  checks: EvidenceCheck[]
  observations: Observations
  limits: string[]
}

/** An anchor output as evidence: the script, where it sits, and the bytes it commits to when the caller has them. */
export interface AnchorEvidence {
  lockingScript: LockingScript | string
  txid?: string
  outputIndex?: number
  /** The complete secured representation, as bytes or as the exact UTF-8 string. */
  securedBytes?: number[] | string
}

/** A credential in a non-native representation, as the exact bytes that were issued. */
export interface ExternalCredentialEvidence {
  representation: string
  mediaType?: string
  bytes: number[] | string
}

export interface PassportEvidence {
  /** The token history, genesis first, as `chainFromBeef` orders it. */
  tokenHistory?: Transaction[]
  /**
   * Other histories supplied under the same passport identifier: a second
   * genesis is two candidates, not one winner (`spec/verification.md` §3).
   */
  alternativeHistories?: Transaction[][]
  nativeClaims?: unknown[]
  anchors?: AnchorEvidence[]
  externalCredentials?: ExternalCredentialEvidence[]
  /**
   * Managed acceptance records (`spec/managed-custody.md` §3) the custodian
   * retained for the version 2 TRANSFERs in the history. Each is bound to the
   * TRANSFER whose `authorisation_commitment` names it; a commitment with no
   * record supplied leaves `evidenceAvailability` unknown, never passed.
   */
  acceptanceRecords?: unknown[]
}

/** A token state's public payload with the profile it declares, as handed to `EvidencePolicy.payloadValidator`. */
export interface DeclaredPayload {
  /** The `profile` stamp of the payload. */
  profile: string
  /** The `profile_version` stamp of the payload. */
  profileVersion: number
  /** The exact `payload_public` string of the state. */
  payloadPublic: string
  /** The state's outpoint as `txid:outputIndex`. */
  ref: string
  /** The state's position in the supplied history, genesis first. */
  stateIndex: number
  /**
   * The `passport_id` field of the decoded state the payload sits in. The
   * verifier reads it from that state and from nowhere else: not from the
   * payload, the expected subject or the outpoint. A validator can therefore
   * check that a product document inside the payload belongs to the passport
   * that carries it; whether the state belongs to the passport asked about
   * stays `subjectBinding`'s question.
   */
  passportId: string
}

/** A check's answer from a pluggable verifier, before the report names and orders it. */
export interface PartialCheck {
  status: CheckStatus
  reasonCode?: string
  evidenceRefs?: string[]
  detail?: unknown
}

/** What a representation-specific verifier reports for one credential. */
export interface ExternalCredentialVerification {
  /** The credential's own identifier, when its representation defines one. */
  id?: string
  issuer?: string
  /** Every subject identifier the credential names; the anchor's `subject` must be one of them. */
  subjects?: string[]
  /** The type the anchor's `attestationType` must carry for this credential. */
  attestationType?: string
  proof: PartialCheck
  schema: PartialCheck
  time: PartialCheck
  status: PartialCheck
  authority: PartialCheck
  /** Whether every artefact the credential referenced (status list, DID document, predecessor) was available. */
  availability?: PartialCheck
}

export type ExternalCredentialVerifier = (input: {
  representation: string
  mediaType?: string
  bytes: number[]
  digest: string
  checkedAt: string
}) => Promise<ExternalCredentialVerification>

export interface AuthorityQuestion {
  role: 'genesis-issuer' | 'lifecycle-claimant' | 'anchoring-service' | 'acceptance-custodian'
  /** The identity as the evidence names it: a compressed key for native roles, a DID for claims. */
  identity: string
  /** For a verified native claim, the compressed signing root in hex. */
  issuerKey?: string
  at?: string
  ref: string
}

export type AuthorityPolicy =
  | { required: false; reason: string }
  | {
      required: true
      /** Identity keys (hex) or did:key strings permitted to write a genesis state. */
      genesisIssuers?: string[]
      /** Issuer DIDs permitted to sign native lifecycle claims. */
      claimIssuers?: string[]
      /** Anchoring service identity keys whose anchors this policy accepts. */
      anchoringServices?: string[]
      /** Custodian identity keys whose managed acceptance records this policy accepts. */
      acceptanceCustodians?: string[]
      /** Verifies unlisted roles and binds a did:bsv issuer to its signing root even when listed. */
      verify?: (question: AuthorityQuestion) => Promise<PartialCheck>
    }

export interface LatestStateObserver {
  id: string
  kind: ObservationKind
  observe: (input: { passportId: string; tip: Outpoint | null }) => Promise<{
    result: ObservationResult
    height?: number
    blockHash?: string
    spendingTxid?: string
    detail?: string
    candidateOutpoints?: Outpoint[]
  }>
}

export interface EvidencePolicy {
  policyId?: string
  /** Publisher identity keys any one of which may have countersigned a state. None, and no `publisherPolicy`, means the check is not selected. */
  publisherKeys?: string[]
  /**
   * A publisher key policy chain with the operator identity keys it is
   * verified against (the publisher key policy documented with
   * `@bsv/dpp-overlay`). The chain is verified first; if
   * it does not hold, `publisherSignatures` is unknown with
   * `publisher-policy-invalid` and no key from it is trusted. When it holds,
   * each state is checked against the keys active at its own timestamp, and a
   * countersignature by a policy key outside its window fails with
   * `publisher-not-authorised`.
   */
  publisherPolicy?: { chain: PublisherPolicy[]; operatorIdentityKeys: Record<string, string> }
  /** Control authorities for version 2 and 3 control proofs, empty by default (`VerifyChainOptions.controlAuthorities`). */
  controlAuthorities?: string[]
  /**
   * The managed-custody profile (`spec/managed-custody.md`). `required` makes
   * every version 2 TRANSFER carry an acceptance commitment; the check is
   * otherwise read but not demanded. Supplied acceptance records are verified
   * either way, and the custodian's authority is the `authority` policy's.
   */
  managedAcceptance?: { required?: boolean }
  chainTracker?: ChainTracker | 'scripts only'
  authority?: AuthorityPolicy
  credentialVerifier?: ExternalCredentialVerifier
  /** Validates a native claim's payload against its declared profile and version; absent means `schema` is unknown for native claims. */
  profileValidator?: (claim: SignedLifecycleClaim) => Promise<PartialCheck>
  /**
   * Validates a token state's `payload_public` against the schema the
   * profile and version it declares select (`spec/verification.md` §4,
   * `schema`; `spec/profiles.md` §3). The core is dependency-light and
   * holds no profile schema, so the caller supplies the validator, and
   * `profilePayloadValidator` in `@bsv/dpp-profiles` is one. Absent, every
   * state that declares a profile answers `unknown` with
   * `schema-unavailable`; a state whose payload declares no profile answers
   * `unknown` with `profile-undeclared` either way, because no schema is
   * selected for it. Each call names the passport through
   * `DeclaredPayload.passportId`, taken from the decoded state; a validator
   * that does not need it ignores it.
   */
  payloadValidator?: (payload: DeclaredPayload) => Promise<PartialCheck>
  observers?: LatestStateObserver[]
  /** The observation time, injected for reproducibility. Defaults to now. */
  checkedAt?: string
}

const outpointRef = (o: Outpoint): string => `${o.txid}:${o.outputIndex}`

/** The `profile` and `profile_version` stamps a public payload declares (`spec/profiles.md` §3), or null when it declares none or declares them malformed. */
function declaredProfile(payloadPublic: string): { profile: string; profileVersion: number } | null {
  let parsed: unknown
  try { parsed = JSON.parse(payloadPublic) } catch { return null }
  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const { profile, profile_version: version } = parsed as Record<string, unknown>
  if (typeof profile !== 'string' || profile.length === 0 || !Number.isSafeInteger(version) || (version as number) < 1) return null
  return { profile, profileVersion: version as number }
}
const digestRef = (hex: string): string => `sha256:${hex}`
const sameOutpoint = (a: Outpoint, b: Outpoint): boolean => a.txid === b.txid && a.outputIndex === b.outputIndex

function toBytes(value: number[] | string): number[] {
  return typeof value === 'string' ? Utils.toArray(value, 'utf8') : value
}

function check(name: EvidenceCheckName, status: CheckStatus, reasonCode?: string, evidenceRefs: string[] = [], extra: Partial<EvidenceCheck> = {}): EvidenceCheck {
  return { name, status, ...(reasonCode == null ? {} : { reasonCode }), evidenceRefs, ...extra }
}

/** Combine several partial answers into one: a failure outranks an unknown, an unknown outranks a pass. */
function combine(name: EvidenceCheckName, parts: PartialCheck[], empty: EvidenceCheck): EvidenceCheck {
  if (parts.length === 0) return empty
  const refs = [...new Set(parts.flatMap((p) => p.evidenceRefs ?? []))]
  const details = parts.map((p) => p.detail).filter((d) => d !== undefined)
  const pick = (status: CheckStatus): PartialCheck | undefined => parts.find((p) => p.status === status)
  const worst = pick('fail') ?? pick('unknown') ?? (parts.every((p) => p.status === 'not-applicable') ? pick('not-applicable') : undefined)
  if (worst != null) {
    return check(name, worst.status, worst.reasonCode ?? 'x-unspecified', refs, details.length > 0 ? { detail: details } : {})
  }
  return check(name, 'pass', undefined, refs, details.length > 0 ? { detail: details } : {})
}

interface TokenFindings {
  inspection?: ChainInspection
  tip: Outpoint | null
  genesis?: StateInspection
  checks: EvidenceCheck[]
}

function tokenChecks(txs: Transaction[] | undefined, inspection: ChainInspection | undefined, policy: EvidencePolicy): TokenFindings {
  const names: EvidenceCheckName[] = ['recordEncoding', 'actorSignatures', 'publisherSignatures', 'linkage', 'inclusion']
  const publisherSelected = (policy.publisherKeys ?? []).length > 0 || policy.publisherPolicy != null
  if (txs == null || txs.length === 0 || inspection == null) {
    return {
      tip: null,
      checks: names.map((n) =>
        n === 'publisherSignatures' && !publisherSelected
          ? check(n, 'not-applicable', 'publisher-not-selected')
          : check(n, 'unknown', 'no-evidence')
      ),
    }
  }
  const states = inspection.states
  const refs = states.map((s) => outpointRef({ txid: s.txid, outputIndex: s.outputIndex }))
  const perState = states.map((s) => ({
    index: s.index,
    txid: s.txid,
    version: s.version,
    op: s.op,
    userSignatureValid: s.userSignatureValid,
    serverSignatureValid: s.serverSignatureValid,
    linkageValid: s.linkageValid,
    controlValid: s.controlValid,
    spv: s.spv,
    ...(s.spvReason == null ? {} : { spvReason: s.spvReason }),
  }))
  const failure = inspection.failure
  // The inspection evaluates every check on a state before stopping at it, so
  // the states nobody looked at are the ones after the failing index; a
  // transaction that yielded no state was looked at and could not be checked.
  const inspectedCount = failure?.kind === 'encoding' ? failure.index + 1 : states.length
  const uninspected = inspectedCount < txs.length
  /** A check that held on every inspected state: pass when every supplied state was inspected, otherwise unknown. */
  const heldOrNotInspected = (name: EvidenceCheckName): EvidenceCheck =>
    failure?.kind === 'encoding'
      ? check(name, 'unknown', 'decode-failed', refs, { detail: perState, scope: { stateIndex: failure.index } })
      : uninspected
        ? check(name, 'unknown', 'not-inspected', refs, { detail: perState, scope: failure == null ? {} : { stateIndex: failure.index } })
        : check(name, 'pass', undefined, refs, { detail: perState })

  const encoding =
    failure?.kind === 'encoding'
      ? check('recordEncoding', 'fail', 'decode-failed', [...refs, failure.txid], { scope: { stateIndex: failure.index }, detail: failure.message })
      : heldOrNotInspected('recordEncoding')

  const actor =
    failure?.kind === 'userSignature'
      ? check('actorSignatures', 'fail', 'signature-invalid', refs, { scope: { stateIndex: failure.index }, detail: perState })
      : heldOrNotInspected('actorSignatures')

  const publisher = !publisherSelected
    ? check('publisherSignatures', 'not-applicable', 'publisher-not-selected', [])
    : failure?.kind === 'serverSignature'
      ? check('publisherSignatures', 'fail', states[failure.index]?.publisherOutsideWindow ? 'publisher-not-authorised' : 'signature-invalid', refs, { scope: { stateIndex: failure.index }, detail: perState })
      : heldOrNotInspected('publisherSignatures')

  const linkage =
    failure?.kind === 'linkage'
      ? check('linkage', 'fail', linkageReasonCode(failure.message), refs, { scope: { stateIndex: failure.index }, detail: failure.message })
      : failure?.kind === 'commitment'
        ? check('linkage', 'fail', 'acceptance-commitment-absent', refs, { scope: { stateIndex: failure.index }, detail: failure.message })
        : heldOrNotInspected('linkage')

  let inclusion: EvidenceCheck
  if (failure?.kind === 'inclusion') {
    inclusion = check('inclusion', 'fail', 'proof-refuted', refs, { scope: { stateIndex: failure.index }, detail: failure.message })
  } else if (failure?.kind === 'encoding') {
    inclusion = check('inclusion', 'unknown', 'decode-failed', refs, { scope: { stateIndex: failure.index }, detail: perState })
  } else if (uninspected) {
    inclusion = check('inclusion', 'unknown', 'not-inspected', refs, { detail: perState })
  } else if (states.some((s) => s.spvReason === 'header-source-unavailable')) {
    inclusion = check('inclusion', 'unknown', 'header-source-unavailable', refs, { detail: inspection.spvUnavailable ?? perState })
  } else if (states.some((s) => s.spvReason === 'no-proof')) {
    inclusion = check('inclusion', 'unknown', 'proof-absent', refs, { detail: perState })
  } else if (states.some((s) => s.spvReason === 'header-check-disabled')) {
    inclusion = check('inclusion', 'unknown', 'not-selected', refs, { detail: perState })
  } else {
    inclusion = check('inclusion', 'pass', undefined, refs, { detail: perState })
  }

  const last = states.at(-1)
  return {
    inspection,
    tip: last == null ? null : { txid: last.txid, outputIndex: last.outputIndex },
    genesis: states[0],
    checks: [encoding, actor, publisher, linkage, inclusion],
  }
}

/**
 * Which shared reason code a linkage failure carries. The message is the
 * verifier's own sentence (`transition.ts`, `owner.ts`); the code is the
 * contract's word for the rule it names, so a consumer branches on the code
 * and a person reads the sentence. Exported so an index refusing the same
 * link says the same word a verifier would.
 */
export function linkageReasonCode(message: string): 'lineage-retired' | 'control-not-proven' | 'version-transition-invalid' | 'link-broken' {
  if (message.includes('retired')) return 'lineage-retired'
  if (message.includes('control_linkage') || message.includes('not the controller')) return 'control-not-proven'
  if (message.includes('version 1') || message.includes('version 2') || message.includes('upgrade transition')) return 'version-transition-invalid'
  return 'link-broken'
}

interface NativeFindings {
  claims: Array<{ claim: SignedLifecycleClaim; digest: string; issuerKey?: string; ref: string }>
  invalid: Array<{ index: number; reason: string }>
}

function inspectNativeClaims(claims: unknown[] | undefined): NativeFindings {
  const findings: NativeFindings = { claims: [], invalid: [] }
  for (const [index, value] of (claims ?? []).entries()) {
    // Subject binding is its own check; the signature check must not fail a
    // claim for naming another product, so no expectation is passed here.
    const result = verifyLifecycleClaim(value)
    if (result.signature !== 'verified') {
      findings.invalid.push({ index, reason: result.reason ?? 'native claim signature does not verify' })
      continue
    }
    const claim = value as SignedLifecycleClaim
    const digest = lifecycleClaimDigest(claim)
    findings.claims.push({ claim, digest, issuerKey: result.issuerKey, ref: digestRef(digest) })
  }
  return findings
}

interface AnchorFinding {
  index: number
  ref: string
  metadata?: AnchorMetadata
  keyDerivationValid: boolean | null
  signatureValid: boolean | null
  failure?: string
  securedBytes?: number[]
}

function inspectAnchors(anchors: AnchorEvidence[] | undefined): AnchorFinding[] {
  return (anchors ?? []).map((anchor, index) => {
    // A script that is not even hex is evidence that fails, not an exception:
    // the finding carries the reason and the report stays a report.
    let script: LockingScript | undefined
    let parseFailure: string | undefined
    try {
      script = typeof anchor.lockingScript === 'string' ? LockingScript.fromHex(anchor.lockingScript) : anchor.lockingScript
    } catch {
      parseFailure = 'lockingScript is not hex'
    }
    const inspection = script == null
      ? { metadata: undefined, keyDerivationValid: null, signatureValid: null, failure: parseFailure }
      : inspectAttestationAnchor(script)
    const ref = anchor.txid != null && anchor.outputIndex != null ? outpointRef({ txid: anchor.txid, outputIndex: anchor.outputIndex }) : `anchor:${index}`
    return {
      index,
      ref,
      metadata: inspection.metadata,
      keyDerivationValid: inspection.keyDerivationValid,
      signatureValid: inspection.signatureValid,
      failure: inspection.failure,
      ...(anchor.securedBytes == null ? {} : { securedBytes: toBytes(anchor.securedBytes) }),
    }
  })
}

/** Compare complete histories for the expected passport by the outpoints they actually spend. */
function historyConflicts(histories: ChainInspection[]): { genesisRefs: Set<string>; hasFork: boolean } {
  const genesisRefs = new Set<string>()
  if (histories.length < 2) return { genesisRefs, hasFork: false }
  const successors = new Map<string, string>()
  let hasFork = false
  for (const history of histories) {
    let previous: string | undefined
    for (const state of history.states) {
      const current = outpointRef(state)
      if (previous == null) {
        genesisRefs.add(current)
      } else {
        const successor = successors.get(previous)
        if (successor != null && successor !== current) hasFork = true
        successors.set(previous, current)
      }
      previous = current
    }
  }
  return { genesisRefs, hasFork }
}

/** Without a primary state, trusted coordinates must be satisfied by the same complete alternative. */
function bindAlternativeHistories(histories: ChainInspection[], expected: ExpectedSubject) {
  const refs = new Set(histories.map(history => outpointRef(history.states[0])))
  let candidates = histories
  if (expected.expectedGenesisOutpoint != null) {
    const genesis = outpointRef(expected.expectedGenesisOutpoint)
    candidates = candidates.filter(history => outpointRef(history.states[0]) === genesis)
    if (candidates.length === 0) return { refs, problem: { reasonCode: 'genesis-mismatch', detail: `no supplied alternative starts at ${genesis}` } }
  }
  if (expected.expectedIssuer != null) {
    const issuer = expected.expectedIssuer
    candidates = candidates.filter(history => {
      const key = history.states[0].state.actorIdentityKey
      return issuer === key || issuer === didKeyFromIdentityKey(key)
    })
    if (candidates.length === 0) return { refs, problem: { reasonCode: 'issuer-mismatch', detail: `no selected alternative has genesis issuer ${issuer}` } }
  }
  if (expected.expectedStateOutpoint != null) {
    const state = outpointRef(expected.expectedStateOutpoint)
    const tips = candidates.map(history => outpointRef(history.states[history.states.length - 1]))
    for (const tip of tips) refs.add(tip)
    if (!tips.includes(state)) return { refs, problem: { reasonCode: 'state-mismatch', detail: `no selected alternative ends at ${state}` } }
  }
  return { refs }
}

function observe(policy: EvidencePolicy, passportId: string, tip: Outpoint | null, alternativeTips: Outpoint[], competingHistories: boolean, checkedAt: string): Promise<Observations> {
  const observers = policy.observers ?? []
  return Promise.all(
    observers.map(async (observer): Promise<ObservationSource & { candidateOutpoints: Outpoint[] }> => {
      try {
        const answer = await observer.observe({ passportId, tip })
        return {
          id: observer.id,
          kind: observer.kind,
          observedAt: checkedAt,
          result: answer.result,
          ...(answer.height == null ? {} : { height: answer.height }),
          ...(answer.blockHash == null ? {} : { blockHash: answer.blockHash }),
          ...(answer.spendingTxid == null ? {} : { spendingTxid: answer.spendingTxid }),
          ...(answer.detail == null ? {} : { detail: answer.detail }),
          candidateOutpoints: answer.candidateOutpoints ?? [],
        }
      } catch (cause) {
        return {
          id: observer.id,
          kind: observer.kind,
          observedAt: checkedAt,
          result: 'unavailable',
          detail: cause instanceof Error ? cause.message : String(cause),
          candidateOutpoints: [],
        }
      }
    })
  ).then((answers) => {
    const candidates: Outpoint[] = []
    const add = (o: Outpoint): void => {
      if (!candidates.some((c) => sameOutpoint(c, o))) candidates.push(o)
    }
    if (tip != null) add(tip)
    alternativeTips.forEach(add)
    answers.forEach((a) => a.candidateOutpoints.forEach(add))
    const results = new Set(answers.map((a) => a.result))
    const spendingTxids = new Set(answers.filter((a) => a.result === 'spent' && a.spendingTxid != null).map((a) => a.spendingTxid))
    const proposedTips = new Set(answers.flatMap((a) => a.candidateOutpoints.map(outpointRef)))
    if (tip != null && results.has('unspent')) proposedTips.add(outpointRef(tip))

    let latestState: Observations['latestState'] = 'unknown'
    if (competingHistories || proposedTips.size > 1 || results.has('conflicting')) {
      latestState = 'conflicting'
    } else if (tip != null) {
      if (results.has('spent')) {
        latestState = results.has('unspent') || spendingTxids.size > 1 ? 'conflicting' : 'superseded'
      } else if (results.size === 1 && results.has('unspent')) {
        latestState = 'observed'
      }
    }
    return {
      latestState,
      sources: answers.map(({ candidateOutpoints: _c, ...source }) => source),
      queryScope: observers.length === 0 ? 'no source asked' : `${observers.map((o) => `${o.kind} ${o.id}`).join(', ')} asked for ${passportId}`,
      observedAt: checkedAt,
      candidateOutpoints: candidates,
    }
  })
}

/**
 * Evaluate the evidence for one passport and report it as `spec/verification.md`
 * requires. Never throws for evidence that fails: every failure is a check with
 * a reason. It throws only for a caller error, such as a malformed policy key.
 */
export async function verifyPassportEvidence(
  evidence: PassportEvidence,
  expected: ExpectedSubject,
  policy: EvidencePolicy = {}
): Promise<EvidenceReport> {
  const checkedAt = policy.checkedAt ?? new Date().toISOString()
  const policyId = policy.policyId ?? 'none'
  const limits: string[] = [
    'Supplied-history validity does not establish current ownership, an authorised genesis or the absence of later states.',
    'An anchor establishes its anchoring service\'s commitment to bytes, not the truth of the claim those bytes carry.',
    'A credential status observation is only as fresh as its source.',
  ]

  // The publisher policy is verified before any key in it is trusted. A chain
  // that does not hold selects the check (the caller asked for it) and leaves
  // it unknown: no key is trusted, and none is called a stranger either.
  const policyChain = policy.publisherPolicy == null ? undefined : verifyPolicyChain(policy.publisherPolicy.chain, policy.publisherPolicy.operatorIdentityKeys)
  const verifiedPolicyChain = policyChain?.ok === true ? policy.publisherPolicy!.chain : undefined
  const policyFailure = policyChain != null && !policyChain.ok ? policyChain.failure : undefined

  // The token rail, and the alternative histories that make a genesis ambiguous.
  const txs = evidence.tokenHistory
  const chainOptions = {
    chainTracker: policy.chainTracker,
    publisherKeys: policy.publisherKeys,
    publisherPolicy: verifiedPolicyChain,
    ...(policy.controlAuthorities == null ? {} : { controlAuthorities: policy.controlAuthorities }),
    managedAcceptance: policy.managedAcceptance?.required === true,
  }
  const inspection = txs != null && txs.length > 0 ? await inspectChain(txs, chainOptions) : undefined
  const token = tokenChecks(txs, inspection, policy)
  if (policyFailure != null) {
    const at = token.checks.findIndex((c) => c.name === 'publisherSignatures')
    if (at >= 0) token.checks[at] = check('publisherSignatures', 'unknown', 'publisher-policy-invalid', [], { detail: `publisher policy version ${policyFailure.version}: ${policyFailure.reason}, ${policyFailure.detail}` })
  }
  const histories: ChainInspection[] = []
  const alternativeTips: Outpoint[] = []
  if (inspection?.complete && token.genesis?.state.passportId === expected.passportId) histories.push(inspection)
  for (const history of evidence.alternativeHistories ?? []) {
    if (history.length === 0) continue
    const alt = await inspectChain(history, chainOptions)
    if (!alt.complete || alt.states[0]?.state.passportId !== expected.passportId) continue
    histories.push(alt)
    const tip = alt.states[alt.states.length - 1]
    alternativeTips.push({ txid: tip.txid, outputIndex: tip.outputIndex })
  }
  const { genesisRefs, hasFork } = historyConflicts(histories)

  // The attestation and anchor rails.
  const native = inspectNativeClaims(evidence.nativeClaims)
  const anchors = inspectAnchors(evidence.anchors)
  const nativeRefs = native.claims.map((c) => c.ref)
  const nativeAttestationSignature =
    (evidence.nativeClaims ?? []).length === 0
      ? check('nativeAttestationSignature', 'unknown', 'no-evidence')
      : native.invalid.length > 0
        ? check('nativeAttestationSignature', 'fail', 'signature-invalid', nativeRefs, { detail: native.invalid })
        : check('nativeAttestationSignature', 'pass', undefined, nativeRefs)

  const anchorRefs = anchors.map((a) => a.ref)
  const anchorSignature =
    anchors.length === 0
      ? check('anchorSignature', 'unknown', 'no-evidence')
      : anchors.some((a) => a.metadata == null)
        ? check('anchorSignature', 'fail', 'decode-failed', anchorRefs, { detail: anchors.filter((a) => a.metadata == null).map((a) => ({ ref: a.ref, failure: a.failure })) })
        : anchors.some((a) => a.signatureValid !== true)
          ? check('anchorSignature', 'fail', 'signature-invalid', anchorRefs, { detail: anchors.filter((a) => a.signatureValid !== true).map((a) => a.ref) })
          : check('anchorSignature', 'pass', undefined, anchorRefs)
  const anchorKeyDerivation =
    anchors.length === 0
      ? check('anchorKeyDerivation', 'unknown', 'no-evidence')
      : anchors.some((a) => a.metadata == null)
        ? check('anchorKeyDerivation', 'unknown', 'decode-failed', anchorRefs)
        : anchors.some((a) => a.keyDerivationValid !== true)
          ? check('anchorKeyDerivation', 'fail', 'key-derivation-mismatch', anchorRefs, { detail: anchors.filter((a) => a.keyDerivationValid !== true).map((a) => a.ref) })
          : check('anchorKeyDerivation', 'pass', undefined, anchorRefs)

  // Secured representations: the bytes an anchor commits to, from the anchor
  // itself, from a supplied credential, or from a supplied native claim.
  const externals = (evidence.externalCredentials ?? []).map((c, index) => {
    const bytes = toBytes(c.bytes)
    return { index, representation: c.representation, mediaType: c.mediaType, bytes, digest: Utils.toHex(Hash.sha256(bytes)) }
  })
  const bytesByDigest = new Map<string, { bytes: number[]; representation?: string }>()
  for (const ext of externals) bytesByDigest.set(ext.digest, { bytes: ext.bytes, representation: ext.representation })
  for (const anchor of anchors) {
    if (anchor.securedBytes != null) bytesByDigest.set(Utils.toHex(Hash.sha256(anchor.securedBytes)), { bytes: anchor.securedBytes })
  }

  // Credential verification runs once per distinct byte string, and its answers
  // serve both the anchor binding and the credential checks.
  const verifications = new Map<string, ExternalCredentialVerification>()
  const credentialInputs = new Map<string, { representation: string; mediaType?: string; bytes: number[] }>()
  for (const ext of externals) credentialInputs.set(ext.digest, { representation: ext.representation, mediaType: ext.mediaType, bytes: ext.bytes })
  // An anchor that declares an external representation and arrives without
  // its bytes is a missing input: the proof check is unknown for it, never
  // not-applicable (spec/verification.md section 4).
  const proofExtras: PartialCheck[] = []
  for (const anchor of anchors) {
    if (anchor.metadata == null) continue
    if (anchor.metadata.representation === LIFECYCLE_REPRESENTATION) continue
    if (anchor.securedBytes == null) {
      proofExtras.push({ status: 'unknown', reasonCode: 'secured-bytes-absent', evidenceRefs: [anchor.ref, digestRef(anchor.metadata.digest)], detail: `anchor ${anchor.ref} declares ${anchor.metadata.representation} and its bytes were not supplied` })
      continue
    }
    const digest = Utils.toHex(Hash.sha256(anchor.securedBytes))
    if (!credentialInputs.has(digest)) credentialInputs.set(digest, { representation: anchor.metadata.representation, mediaType: anchor.metadata.mediaType, bytes: anchor.securedBytes })
  }
  if (policy.credentialVerifier != null) {
    for (const [digest, input] of credentialInputs) {
      try {
        verifications.set(digest, await policy.credentialVerifier({ ...input, digest, checkedAt }))
      } catch (cause) {
        const failed: PartialCheck = { status: 'unknown', reasonCode: 'verifier-not-supplied', detail: cause instanceof Error ? cause.message : String(cause) }
        verifications.set(digest, { proof: failed, schema: failed, time: failed, status: failed, authority: failed })
      }
    }
  }

  const bindingParts: PartialCheck[] = []
  const unavailableRefs: string[] = []
  for (const anchor of anchors) {
    const meta = anchor.metadata
    if (meta == null) continue
    const ref = anchor.ref
    const scopeRefs = [ref, digestRef(meta.digest)]
    if (meta.representation === LIFECYCLE_REPRESENTATION) {
      let bound = native.claims.find((c) => c.digest === meta.digest)
      const bytes = anchor.securedBytes ?? bytesByDigest.get(meta.digest)?.bytes
      if (bytes != null) {
        const digest = Utils.toHex(Hash.sha256(bytes))
        if (digest !== meta.digest) {
          bindingParts.push({ status: 'fail', reasonCode: 'digest-mismatch', evidenceRefs: [...scopeRefs, digestRef(digest)] })
          continue
        }
        let parsed: object
        try {
          parsed = parseCanonicalClaimBytes(bytes)
        } catch {
          bindingParts.push({ status: 'fail', reasonCode: 'decode-failed', evidenceRefs: scopeRefs, detail: 'the supplied bytes must be restricted canonical JSON for a native claim' })
          continue
        }
        if (bound == null) {
          const result = verifyLifecycleClaim(parsed)
          if (result.signature !== 'verified') {
            bindingParts.push({ status: 'fail', reasonCode: 'signature-invalid', evidenceRefs: scopeRefs, detail: result.reason })
            continue
          }
          bound = { claim: parsed as SignedLifecycleClaim, digest, issuerKey: result.issuerKey, ref: digestRef(digest) }
          native.claims.push(bound)
        }
      }
      if (bound == null) {
        unavailableRefs.push(digestRef(meta.digest))
        bindingParts.push({ status: 'unknown', reasonCode: 'secured-bytes-absent', evidenceRefs: scopeRefs })
        continue
      }
      const mismatches = nativeAnchorMetadataMismatches(meta, bound.claim, bound.digest)
      bindingParts.push(
        mismatches.length === 0
          ? { status: 'pass', evidenceRefs: scopeRefs }
          : { status: 'fail', reasonCode: 'metadata-mismatch', evidenceRefs: scopeRefs, detail: mismatches }
      )
      continue
    }
    const supplied = bytesByDigest.get(meta.digest)
    const bytes = anchor.securedBytes ?? supplied?.bytes
    if (bytes == null || bytes.length === 0) {
      unavailableRefs.push(digestRef(meta.digest))
      bindingParts.push({ status: 'unknown', reasonCode: 'secured-bytes-absent', evidenceRefs: scopeRefs })
      continue
    }
    const digest = Utils.toHex(Hash.sha256(bytes))
    if (digest !== meta.digest) {
      bindingParts.push({ status: 'fail', reasonCode: 'digest-mismatch', evidenceRefs: [...scopeRefs, digestRef(digest)] })
      continue
    }
    const verified = verifications.get(digest)
    if (verified == null) {
      bindingParts.push({ status: 'unknown', reasonCode: policy.credentialVerifier == null ? 'representation-unsupported' : 'verifier-not-supplied', evidenceRefs: scopeRefs, detail: meta.representation })
      continue
    }
    if (verified.proof.status !== 'pass') {
      bindingParts.push({ status: 'unknown', reasonCode: 'referenced-artefact-mismatch', evidenceRefs: scopeRefs, detail: 'the committed credential did not verify, so its metadata cannot be compared' })
      continue
    }
    const mismatches: string[] = []
    if (verified.issuer != null && meta.issuer !== verified.issuer) mismatches.push('issuer')
    if (verified.subjects != null && !verified.subjects.includes(meta.subject)) mismatches.push('subject')
    if (verified.attestationType != null && meta.attestationType !== verified.attestationType) mismatches.push('attestationType')
    if (verified.id != null && meta.attestationId !== verified.id) mismatches.push('attestationId')
    bindingParts.push(
      mismatches.length === 0
        ? { status: 'pass', evidenceRefs: scopeRefs }
        : { status: 'fail', reasonCode: 'metadata-mismatch', evidenceRefs: scopeRefs, detail: mismatches }
    )
  }
  const anchorDigestAndMetadataBinding =
    anchors.length === 0
      ? check('anchorDigestAndMetadataBinding', 'unknown', 'no-evidence')
      : combine('anchorDigestAndMetadataBinding', bindingParts, check('anchorDigestAndMetadataBinding', 'unknown', 'decode-failed', anchorRefs))

  // Credential checks: external credentials through the supplied verifier.
  const credentialParts = (key: keyof Pick<ExternalCredentialVerification, 'proof' | 'schema' | 'time' | 'status' | 'authority'>): PartialCheck[] =>
    [...credentialInputs.keys()].map((digest) => {
      const v = verifications.get(digest)
      if (v == null) return { status: 'unknown', reasonCode: 'verifier-not-supplied', evidenceRefs: [digestRef(digest)] }
      return { ...v[key], evidenceRefs: [digestRef(digest), ...(v[key].evidenceRefs ?? [])] }
    })
  const externalCredentialProof =
    credentialInputs.size === 0 && proofExtras.length === 0
      ? check('externalCredentialProof', 'not-applicable', 'no-external-credential')
      : combine('externalCredentialProof', [...credentialParts('proof'), ...proofExtras], check('externalCredentialProof', 'unknown', 'verifier-not-supplied'))

  // Subject binding, from an expectation the evidence did not supply.
  const subjectRefs: string[] = []
  let subjectBinding: EvidenceCheck
  if (expected.source === 'none') {
    subjectBinding = check('subjectBinding', 'unknown', 'subject-not-independent')
    limits.push('The subject was taken from the evidence itself, so no check can establish that the evidence concerns the passport the reader asked about.')
  } else {
    const problems: Array<{ reasonCode: string; detail: string }> = []
    for (const s of token.inspection?.states ?? []) {
      subjectRefs.push(outpointRef({ txid: s.txid, outputIndex: s.outputIndex }))
      if (s.state.passportId !== expected.passportId) problems.push({ reasonCode: 'subject-mismatch', detail: `state ${s.index} names ${s.state.passportId}` })
    }
    if (token.genesis != null) {
      const genesisOutpoint = { txid: token.genesis.txid, outputIndex: token.genesis.outputIndex }
      if (expected.expectedGenesisOutpoint != null && !sameOutpoint(expected.expectedGenesisOutpoint, genesisOutpoint)) {
        problems.push({ reasonCode: 'genesis-mismatch', detail: `genesis is ${outpointRef(genesisOutpoint)}, expected ${outpointRef(expected.expectedGenesisOutpoint)}` })
      }
      if (expected.expectedIssuer != null) {
        const actorKey = token.genesis.state.actorIdentityKey
        const names = [actorKey, didKeyFromIdentityKey(actorKey)]
        if (!names.includes(expected.expectedIssuer)) problems.push({ reasonCode: 'issuer-mismatch', detail: `genesis actor is ${names[1]}` })
      }
    }
    if (expected.expectedStateOutpoint != null && token.tip != null && !sameOutpoint(expected.expectedStateOutpoint, token.tip)) {
      problems.push({ reasonCode: 'state-mismatch', detail: `supplied tip is ${outpointRef(token.tip)}, expected ${outpointRef(expected.expectedStateOutpoint)}` })
    }
    if (token.genesis == null && histories.length > 0) {
      const alternative = bindAlternativeHistories(histories, expected)
      subjectRefs.push(...alternative.refs)
      if (alternative.problem != null) problems.push(alternative.problem)
    }
    const hasHistory = token.genesis != null || histories.length > 0
    if (!hasHistory && expected.expectedGenesisOutpoint != null) {
      problems.push({ reasonCode: 'no-evidence', detail: 'no eligible genesis was supplied for the expected outpoint' })
    }
    const state = expected.expectedStateOutpoint
    if (state != null && !hasHistory && native.claims.length === 0) {
      problems.push({ reasonCode: 'no-evidence', detail: 'no verified state reference was supplied for the expected outpoint' })
    }
    for (const { claim, ref } of native.claims) {
      subjectRefs.push(ref)
      if (claim.passportId !== expected.passportId) problems.push({ reasonCode: 'subject-mismatch', detail: `native claim ${ref} names ${claim.passportId}` })
      if (expected.expectedIssuer != null && claim.issuer !== expected.expectedIssuer && claim.issuerKeyDid !== expected.expectedIssuer) {
        problems.push({ reasonCode: 'issuer-mismatch', detail: `native claim ${ref} is issued by ${claim.issuer}` })
      }
      if (state != null) {
        if (claim.recordId === state.txid) {
          problems.push({ reasonCode: 'no-evidence', detail: `native claim ${ref} identifies the transaction without an output index` })
        } else if (claim.recordId !== outpointRef(state)) {
          problems.push({ reasonCode: 'state-mismatch', detail: `native claim ${ref} names state ${claim.recordId}, expected ${outpointRef(state)}` })
        }
      }
    }
    // A credential that names several subjects may be anchored once for each,
    // and a reader of one of them may hold all of those anchors
    // (spec/verification.md section 4). An anchor that commits to a verified
    // credential and names another of its subjects concerns that subject: it
    // is named in the detail and is no mismatch for the passport being read.
    const otherSubjects: string[] = []
    for (const a of anchors) {
      if (a.metadata == null) continue
      subjectRefs.push(a.ref)
      const accepted = [expected.passportId, ...(expected.productIdentifier == null ? [] : [expected.productIdentifier])]
      if (accepted.includes(a.metadata.subject)) continue
      const committed = verifications.get(a.metadata.digest)
      if (committed?.proof.status === 'pass' && committed.subjects?.includes(a.metadata.subject) === true) {
        if (!otherSubjects.includes(a.metadata.subject)) otherSubjects.push(a.metadata.subject)
      } else problems.push({ reasonCode: 'subject-mismatch', detail: `anchor ${a.ref} names ${a.metadata.subject}` })
    }
    if (policy.credentialVerifier == null) {
      for (const digest of new Set(externals.map(credential => credential.digest))) {
        const ref = digestRef(digest)
        subjectRefs.push(ref)
        problems.push({ reasonCode: 'no-evidence', detail: `credential ${ref} has no verified subject or issuer` })
      }
    }
    for (const [digest, v] of verifications) {
      const ref = digestRef(digest)
      subjectRefs.push(ref)
      if (v.proof.status !== 'pass') {
        problems.push({ reasonCode: 'no-evidence', detail: `credential ${ref} has no verified subject or issuer` })
        continue
      }
      const accepted = [expected.passportId, ...(expected.productIdentifier == null ? [] : [expected.productIdentifier])]
      if (v.subjects == null || v.subjects.length === 0) {
        problems.push({ reasonCode: 'no-evidence', detail: `credential ${ref} supplies no verified subject identifier` })
      } else if (!v.subjects.some((s) => accepted.includes(s))) {
        problems.push({ reasonCode: 'subject-mismatch', detail: `credential ${ref} names ${v.subjects.join(', ')}` })
      }
      if (expected.expectedIssuer != null) {
        if (!v.issuer) problems.push({ reasonCode: 'no-evidence', detail: `credential ${ref} supplies no verified issuer` })
        else if (v.issuer !== expected.expectedIssuer) problems.push({ reasonCode: 'issuer-mismatch', detail: `credential ${ref} is issued by ${v.issuer}` })
      }
    }
    if (expected.expectedIssuer != null && !hasHistory && native.claims.length === 0 && verifications.size === 0) {
      problems.push({ reasonCode: 'no-evidence', detail: 'no verified issuer was supplied for the expected identity' })
    }
    if (genesisRefs.size > 1 && expected.expectedGenesisOutpoint == null) {
      if (subjectRefs.length === 0) subjectRefs.push(...genesisRefs)
      problems.push({ reasonCode: 'genesis-ambiguous', detail: `${genesisRefs.size} valid genesis records carry this passport identifier` })
    }
    if (subjectRefs.length === 0) subjectBinding = check('subjectBinding', 'unknown', 'no-evidence')
    else if (problems.length === 0) subjectBinding = check('subjectBinding', 'pass', undefined, subjectRefs, otherSubjects.length === 0 ? {} : { detail: { otherSubjects } })
    else {
      const mismatch = problems.find((p) => p.reasonCode !== 'genesis-ambiguous' && p.reasonCode !== 'no-evidence')
      const decisive = mismatch ?? problems.find((p) => p.reasonCode === 'genesis-ambiguous') ?? problems[0]
      subjectBinding = check('subjectBinding', mismatch == null ? 'unknown' : 'fail', decisive.reasonCode, subjectRefs, { detail: problems })
    }
  }

  // Managed acceptance (`spec/managed-custody.md`): every version 2 TRANSFER
  // that commits to an acceptance record references an artefact. A supplied
  // record that binds to its TRANSFER makes the reference available; one that
  // does not is a mismatch; a commitment nobody supplied a record for is an
  // artefact the verifier could not fetch, never a pass.
  const acceptanceParts: PartialCheck[] = []
  const acceptanceCustodianQuestions: AuthorityQuestion[] = []
  const committedTransfers = (token.inspection?.states ?? []).filter(
    (s): s is StateInspection & { state: DppStateV2 } => s.state.version === '2' && s.state.op === 'TRANSFER' && s.state.authorisationCommitment !== ''
  )
  const suppliedAcceptances = (evidence.acceptanceRecords ?? []).map((value, index) => ({ index, value, inspection: inspectManagedAcceptance(value) }))
  for (const transfer of committedTransfers) {
    const ref = `acceptance:sha256:${transfer.state.authorisationCommitment}`
    const stateRef = outpointRef({ txid: transfer.txid, outputIndex: transfer.outputIndex })
    const supplied = suppliedAcceptances.find((a) => a.inspection.commitment === transfer.state.authorisationCommitment)
    if (supplied == null) {
      acceptanceParts.push({ status: 'unknown', reasonCode: 'referenced-artefact-unavailable', evidenceRefs: [stateRef, ref], detail: `the acceptance record ${stateRef} commits to was not supplied` })
      continue
    }
    const failures = [...supplied.inspection.failures]
    if (supplied.inspection.signatureValid === true) failures.push(...bindAcceptanceToState(supplied.value as ManagedAcceptanceRecord, transfer.state))
    if (failures.length > 0) {
      acceptanceParts.push({ status: 'fail', reasonCode: 'referenced-artefact-mismatch', evidenceRefs: [stateRef, ref], detail: failures.map((f) => f.detail) })
      continue
    }
    acceptanceParts.push({ status: 'pass', evidenceRefs: [stateRef, ref] })
    acceptanceCustodianQuestions.push({ role: 'acceptance-custodian', identity: (supplied.value as ManagedAcceptanceRecord).custodian, at: (supplied.value as ManagedAcceptanceRecord).acceptance.acceptedAt, ref })
  }
  for (const orphan of suppliedAcceptances) {
    if (committedTransfers.some((t) => t.state.authorisationCommitment === orphan.inspection.commitment)) continue
    acceptanceParts.push({ status: 'fail', reasonCode: 'referenced-artefact-mismatch', evidenceRefs: [`acceptance:${orphan.index}`], detail: orphan.inspection.commitment == null ? orphan.inspection.failures.map((f) => f.detail) : 'no supplied TRANSFER commits to this acceptance record' })
  }
  if (committedTransfers.length > 0) {
    limits.push('An acceptance commitment binds a transfer to acceptance evidence the custodian retained and signed; it is custody-dependent evidence, not a signature made with a key the recipient controls.')
  }

  // A commitment on any version 2 state but a TRANSFER (an ISSUE, UPDATE or
  // RETIRE) names a record no profile this verifier implements defines. The
  // record model accepts one on any operation, so the artefact is unavailable
  // and the state stays valid (`spec/record-model-v2.md` §8): the reference is
  // reported, never passed because it was not looked at.
  for (const s of token.inspection?.states ?? []) {
    if (s.state.version === '1' || s.state.op === 'TRANSFER' || s.state.authorisationCommitment === '') continue
    const stateRef = outpointRef({ txid: s.txid, outputIndex: s.outputIndex })
    acceptanceParts.push({ status: 'unknown', reasonCode: 'referenced-artefact-unavailable', evidenceRefs: [stateRef, `authorisation:sha256:${s.state.authorisationCommitment}`], detail: `no profile this verifier implements defines the record the ${s.state.op} at ${stateRef} commits to` })
  }
  // After a committed TRANSFER the holder may be a managed identity whose
  // keys the custodian keeps, so nothing on the chain shows that a later
  // UPDATE or RETIRE was asked for (`spec/managed-custody.md` §6).
  const firstCommitted = (token.inspection?.states ?? []).findIndex((s) => s.state.version === '2' && s.state.op === 'TRANSFER' && s.state.authorisationCommitment !== '')
  if (firstCommitted >= 0 && (token.inspection?.states ?? []).slice(firstCommitted + 1).some((s) => s.state.op === 'UPDATE' || s.state.op === 'RETIRE')) {
    limits.push('After a committed TRANSFER, an UPDATE or RETIRE the custodian writes for a managed holder depends on custody: the chain shows that the custodian acted, not that the holder asked.')
  }

  // Authority, role by role, on the policy's lists or verifier.
  let issuerAuthority: EvidenceCheck
  const authorityRefs = [...subjectRefs]
  if (policy.authority == null) {
    issuerAuthority = check('issuerAuthority', 'unknown', 'policy-missing')
  } else if (!policy.authority.required) {
    issuerAuthority = check('issuerAuthority', 'not-applicable', 'authority-not-required', [], { detail: policy.authority.reason })
  } else {
    const auth = policy.authority
    const questions: AuthorityQuestion[] = []
    if (token.genesis != null) {
      questions.push({ role: 'genesis-issuer', identity: token.genesis.state.actorIdentityKey, at: token.genesis.state.timestamp, ref: outpointRef({ txid: token.genesis.txid, outputIndex: token.genesis.outputIndex }) })
    }
    for (const c of native.claims) questions.push({ role: 'lifecycle-claimant', identity: c.claim.issuer, issuerKey: c.issuerKey, at: c.claim.timestamp, ref: c.ref })
    for (const a of anchors) if (a.metadata != null) questions.push({ role: 'anchoring-service', identity: a.metadata.anchoredBy, ref: a.ref })
    questions.push(...acceptanceCustodianQuestions)
    const parts: PartialCheck[] = []
    for (const q of questions) {
      const list = q.role === 'genesis-issuer' ? auth.genesisIssuers : q.role === 'lifecycle-claimant' ? auth.claimIssuers : q.role === 'anchoring-service' ? auth.anchoringServices : auth.acceptanceCustodians
      const needsBinding = q.role === 'lifecycle-claimant' && q.identity.startsWith('did:bsv:')
      if (list != null) {
        const names = q.role === 'genesis-issuer' ? [q.identity, didKeyFromIdentityKey(q.identity)] : [q.identity]
        if (!names.some((n) => list.includes(n))) {
          parts.push({ status: 'fail', reasonCode: 'authority-unconfirmed', evidenceRefs: [q.ref], detail: `${q.role} ${q.identity} is not permitted by ${policyId}` })
          continue
        }
        if (!needsBinding) {
          parts.push({ status: 'pass', evidenceRefs: [q.ref, policyId] })
          continue
        }
      }
      if (auth.verify != null) {
        try {
          const answer = await auth.verify(q)
          parts.push({ ...answer, evidenceRefs: [q.ref, ...(answer.evidenceRefs ?? [])] })
        } catch (cause) {
          parts.push({ status: 'unknown', reasonCode: 'authority-unavailable', evidenceRefs: [q.ref], detail: cause instanceof Error ? cause.message : String(cause) })
        }
      } else {
        parts.push({ status: 'unknown', reasonCode: 'authority-unconfirmed', evidenceRefs: [q.ref], detail: needsBinding
          ? `${policyId} supplies no evidence binding ${q.identity} to the signing root`
          : `${policyId} names no authority for ${q.role}` })
      }
    }
    parts.push(...credentialParts('authority'))
    issuerAuthority = combine('issuerAuthority', parts, check('issuerAuthority', 'unknown', 'no-evidence', authorityRefs))
  }

  // Schema, across token payloads, native claims and external credentials.
  // A state's payload selects its schema by the profile it declares; one
  // that declares none selects nothing, which is unknown and never a pass.
  const schemaParts: PartialCheck[] = []
  for (const s of token.inspection?.states ?? []) {
    const ref = outpointRef({ txid: s.txid, outputIndex: s.outputIndex })
    const declared = declaredProfile(s.state.payloadPublic)
    if (declared == null) {
      schemaParts.push({ status: 'unknown', reasonCode: 'profile-undeclared', evidenceRefs: [ref], detail: `state ${s.index} declares no profile in its public payload` })
      continue
    }
    // The identity comes from the decoded state under examination, so a
    // payload cannot name the passport it is checked against.
    const payload: DeclaredPayload = { ...declared, payloadPublic: s.state.payloadPublic, ref, stateIndex: s.index, passportId: s.state.passportId }
    if (policy.payloadValidator == null) {
      schemaParts.push({ status: 'unknown', reasonCode: 'schema-unavailable', evidenceRefs: [ref], detail: `${declared.profile}@${declared.profileVersion}` })
      continue
    }
    try { schemaParts.push({ ...(await policy.payloadValidator(payload)), evidenceRefs: [ref] }) } catch (cause) { schemaParts.push({ status: 'unknown', reasonCode: 'schema-unavailable', evidenceRefs: [ref], detail: cause instanceof Error ? cause.message : String(cause) }) }
  }
  for (const c of native.claims) {
    if (policy.profileValidator == null) schemaParts.push({ status: 'unknown', reasonCode: 'schema-unavailable', evidenceRefs: [c.ref], detail: `${c.claim.profile}@${c.claim.profile_version}` })
    else {
      try { schemaParts.push({ ...(await policy.profileValidator(c.claim)), evidenceRefs: [c.ref] }) } catch (cause) { schemaParts.push({ status: 'unknown', reasonCode: 'schema-unavailable', evidenceRefs: [c.ref], detail: cause instanceof Error ? cause.message : String(cause) }) }
    }
  }
  schemaParts.push(...credentialParts('schema'))
  const schema = combine('schema', schemaParts, check('schema', 'unknown', 'no-evidence'))

  const timeParts: PartialCheck[] = native.claims.map((c) => ({ status: 'pass', evidenceRefs: [c.ref], detail: c.claim.timestamp }))
  timeParts.push(...credentialParts('time'))
  const credentialTime = combine('credentialTime', timeParts, check('credentialTime', 'unknown', 'no-evidence'))

  const statusParts: PartialCheck[] = native.claims.map((c) => ({ status: 'not-applicable', reasonCode: 'format-defines-no-status', evidenceRefs: [c.ref] }))
  statusParts.push(...credentialParts('status'))
  const credentialStatus = combine('credentialStatus', statusParts, check('credentialStatus', 'unknown', 'no-evidence'))

  // Availability of everything the evidence pointed at.
  const availabilityParts: PartialCheck[] = unavailableRefs.map((ref) => ({ status: 'unknown', reasonCode: 'referenced-artefact-unavailable', evidenceRefs: [ref] }))
  for (const binding of bindingParts) {
    if (binding.reasonCode === 'digest-mismatch') {
      availabilityParts.push({ status: 'fail', reasonCode: 'referenced-artefact-mismatch', evidenceRefs: binding.evidenceRefs })
    }
  }
  availabilityParts.push(...acceptanceParts)
  for (const [digest, v] of verifications) if (v.availability != null) availabilityParts.push({ ...v.availability, evidenceRefs: [digestRef(digest), ...(v.availability.evidenceRefs ?? [])] })
  const referenced = [...(token.inspection?.states.map((s) => outpointRef({ txid: s.txid, outputIndex: s.outputIndex })) ?? []), ...anchorRefs, ...nativeRefs]
  const evidenceAvailability =
    referenced.length === 0 && availabilityParts.length === 0
      ? check('evidenceAvailability', 'unknown', 'no-evidence')
      : combine('evidenceAvailability', availabilityParts.length === 0 ? [{ status: 'pass', evidenceRefs: referenced }] : availabilityParts, check('evidenceAvailability', 'pass', undefined, referenced))

  const observations = await observe(policy, expected.passportId, token.tip, alternativeTips, hasFork || genesisRefs.size > 1, checkedAt)
  if (observations.latestState !== 'unknown') {
    limits.push('The latest-state observation is as fresh and as complete as the sources asked; it is not a proof that no later spend exists.')
  }
  if (hasFork) {
    limits.push('Two valid successors of one state were supplied; which continuation is recognised is decided by accepted-chain spending evidence, never by this report or by counting sources.')
  }
  if ((token.inspection?.states ?? []).some((s) => s.version === '1')) {
    limits.push('Version 1 states sign an unframed preimage: their field boundaries are established by field validation and the chain rules, not by the signature alone, and a version 1 state proves no control of the state it spends; control is proven from the version 2 upgrade on.')
  }

  const checks: EvidenceCheck[] = [
    ...token.checks,
    nativeAttestationSignature,
    anchorSignature,
    anchorKeyDerivation,
    anchorDigestAndMetadataBinding,
    externalCredentialProof,
    subjectBinding,
    issuerAuthority,
    schema,
    credentialTime,
    credentialStatus,
    evidenceAvailability,
  ]
  for (const c of checks) {
    if (c.status === 'unknown') limits.push(`${c.name} was not established: ${c.reasonCode ?? 'no reason recorded'}.`)
  }

  return {
    reportVersion: REPORT_VERSION,
    checkedAt,
    expectedSubject: expected,
    suppliedTip: token.tip,
    policyId,
    checks,
    observations,
    limits,
  }
}

/** The short label a surface may show beside a check; the technical name stays in the report. */
export const EVIDENCE_CHECK_LABELS: Record<EvidenceCheckName, string> = {
  recordEncoding: 'Every entry is a well-formed record',
  actorSignatures: 'Every entry was signed by whoever wrote it',
  publisherSignatures: 'Every entry was countersigned by the named publisher',
  linkage: 'No step is missing from the middle',
  inclusion: 'Every entry is in a block',
  nativeAttestationSignature: 'Every lifecycle claim was signed by its issuer',
  anchorSignature: 'Every anchor was signed by its anchoring service',
  anchorKeyDerivation: 'Every anchor is locked to the key its service derives',
  anchorDigestAndMetadataBinding: 'Every anchor commits to the exact bytes and names what they say',
  externalCredentialProof: 'Every credential verifies under its own proof suite',
  subjectBinding: 'Everything concerns the passport that was asked about',
  issuerAuthority: 'Every issuer held the authority the policy requires',
  schema: 'Every payload matches its declared profile',
  credentialTime: 'Every credential is within its validity period',
  credentialStatus: 'No credential is revoked or suspended',
  evidenceAvailability: 'Everything the evidence points at was available',
}
