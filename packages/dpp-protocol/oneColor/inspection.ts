/** A separate EPCIS observation about one accepted General item state. */
import { MerklePath, type ChainTracker, type Transaction } from '@bsv/sdk'
import {
  EPCIS_LIFECYCLE_CONTEXT, jcsBytes, verifyEpcisLifecycleClaim, type EpcisLifecycleIssuanceOptions,
} from '@bsv/dpp-credentials/epcis-lifecycle'
import { validateEpcisDocument } from '@bsv/dpp-credentials/epcis-source'
import { decodeAttestationAnchor } from '../src/anchor.js'
import { didKeyFromIdentityKey } from '../src/did.js'
import { readGeneralPassport, type FundingTransactions, type GeneralExpectations, type RecipientAcceptance } from './index.js'
import { digest, utc } from './record.js'
import { parseTransaction } from './transaction.js'
import type { State } from './reader.js'

export type Branch = {
  transactions: readonly string[]
  acceptances?: Readonly<Record<string, RecipientAcceptance>>
  fundingTransactions?: FundingTransactions
}
export type InspectionPolicy = {
  recordId: string
  eventId: string
  observer?: { identityKey: string, validFrom: string, validUntil: string }
  anchorPoint: string
  anchoredBy: string
}
export type InspectionEvidence = {
  claim?: Uint8Array
  source?: Uint8Array
  anchor?: string
  proof?: string
}
export type Verifier = { headers?: ChainTracker, artefactsDir?: string }
export type Finding = 'verified' | 'unknown' | 'failed'
export type InspectionReport = {
  reportVersion: 'dpp-1color-inspection@1'
  outcome: Finding
  checks: Record<'state' | 'source' | 'event' | 'schema' | 'subject' | 'signature' | 'authority' |
    'anchor' | 'commitment' | 'inclusion', Finding>
  claimDigest?: string
  issuedAt?: string
  recordId?: string
  disposition?: 'conformant' | 'non_conformant'
}

const result = (ok: boolean): Finding => ok ? 'verified' : 'failed'
function finding(status: string): Finding {
  if (status === 'pass' || status === 'supported') return 'verified'
  if (status === 'fail' || status === 'refused') return 'failed'
  return 'unknown'
}

// The captured source is an exact JCS document. The signed claim authenticates
// its digest and the pointer to the unmodified EPCIS event inside it.
export function capture(state: State, assetId: string, event: Record<string, unknown>) {
  const { passportId, subject, profile, profileDigest, network } = state.body
  return jcsBytes({
    format: 'dpp-inspection-source@1', network, passportId, assetId, subject, profile, profileDigest,
    recordId: state.recordId, recordDigest: state.recordDigest, event,
  })
}

export function inspectionRules(
  expected: Pick<GeneralExpectations, 'passportId' | 'subject'>, policy: Pick<InspectionPolicy, 'eventId' | 'observer'>,
  artefactsDir?: string,
): EpcisLifecycleIssuanceOptions {
  const { passportId, subject } = expected
  const { eventId, observer } = policy
  return {
    expected: { passportId, eventId },
    eventSchemaValidator(event) {
      const document = {
        '@context': [EPCIS_LIFECYCLE_CONTEXT.iri], type: 'EPCISDocument', schemaVersion: '2.0',
        creationDate: event.eventTime, epcisBody: { eventList: [event] },
      }
      try {
        return { status: validateEpcisDocument(document, { artefactsDir }).schema }
      } catch {
        return { status: 'unknown', reasonCode: 'schema-unavailable' }
      }
    },
    compareProduct: b => ({
      status: b.level === 'instance' && b.field === 'epcList' && b.identifier === subject &&
        b.passportId === passportId && subject.startsWith('item:') ? 'pass' : 'fail',
    }),
    authorityResolver(q) {
      if (!observer) return { status: 'unavailable' }
      const authorised = q.purpose === 'claim' && q.issuerKey === observer.identityKey &&
        q.issuer === didKeyFromIdentityKey(observer.identityKey) && q.role === 'observer' &&
        q.passportId === passportId && q.eventId === eventId && q.eventType === 'ObjectEvent' &&
        utc(observer.validFrom) && utc(observer.validUntil) && utc(q.eventTime) && utc(q.issuedAt) &&
        observer.validFrom <= q.eventTime && q.issuedAt < observer.validUntil
      return { status: authorised ? 'supported' : 'unsupported' }
    },
  }
}

export function attachProof(tx: Transaction, hex: string) {
  if (typeof hex !== 'string' || hex.length > 131072 || hex.length % 2 || !/^[a-f0-9]+$/.test(hex)) {
    throw new Error('invalid-proof')
  }
  const proof = MerklePath.fromHex(hex)
  if (proof.toHex() !== hex || !proof.path[0].some(leaf => leaf.hash === tx.id('hex'))) throw new Error('wrong-proof')
  tx.merklePath = proof
}

/** The caller supplies independent pins and headers. Never accept a caller's
 * decoded state or infer the inspector's authority from the anchor service. */
export async function verifyInspection(
  branch: Branch, trust: GeneralExpectations, policy: InspectionPolicy,
  evidence: InspectionEvidence, verifier: Verifier = {},
): Promise<InspectionReport> {
  const { history, continuity } = readGeneralPassport(
    branch.transactions, trust, branch.acceptances, undefined, branch.fundingTransactions)
  const index = history.findIndex(s => s.recordId === policy.recordId)
  const target = history[index]
  const checks: InspectionReport['checks'] = {
    state: target || continuity === 'incomplete' ? 'unknown' : 'failed',
    source: 'unknown', event: 'unknown', schema: 'unknown', subject: 'unknown', signature: 'unknown',
    authority: 'unknown', anchor: 'unknown', commitment: 'unknown', inclusion: 'unknown',
  }
  const report: InspectionReport = { reportVersion: 'dpp-1color-inspection@1', outcome: 'unknown', checks }
  if (target) report.recordId = target.recordId
  function finish() {
    const statuses = Object.values(checks)
    report.outcome = statuses.includes('failed') ? 'failed' : statuses.includes('unknown') ? 'unknown' : 'verified'
    return report
  }

  let transaction: Transaction | undefined
  if (evidence.anchor !== undefined) {
    try {
      const tx = parseTransaction(evidence.anchor)
      const anchor = decodeAttestationAnchor(tx.outputs[0].lockingScript)
      checks.anchor = result(policy.anchorPoint === tx.id('hex') + ':0' && anchor != null &&
        anchor.anchoredBy === policy.anchoredBy && anchor.subject === trust.passportId)
      if (checks.anchor === 'verified') transaction = tx
    } catch { checks.anchor = 'failed' }
  }
  if (transaction && evidence.proof !== undefined) {
    try { attachProof(transaction, evidence.proof) } catch { checks.inclusion = 'failed' }
  }
  if (evidence.claim === undefined) return finish()
  if (!(evidence.claim instanceof Uint8Array) || evidence.claim.length > 65536) {
    checks.signature = 'failed'
    return finish()
  }
  const raw = Array.from(evidence.claim)
  let sourceDigest: string | undefined
  if (evidence.source !== undefined) {
    if (!(evidence.source instanceof Uint8Array) || evidence.source.length > 65536) checks.source = 'failed'
    else sourceDigest = digest(Array.from(evidence.source))
  }
  // Distinguish an unavailable header service from a root it actually refutes.
  const headers = verifier.headers
  let unavailable = false
  const checked = await verifyEpcisLifecycleClaim(raw, {
    ...inspectionRules(trust, policy, verifier.artefactsDir),
    anchors: transaction ? [{ transaction, outputIndex: 0 }] : [],
    chainTracker: headers && {
      currentHeight: () => headers.currentHeight(),
      async isValidRootForHeight(root, height) {
        try { return await headers.isValidRootForHeight(root, height) }
        catch { unavailable = true; return false }
      },
    },
  })
  const { findings, claim } = checked
  checks.signature = finding(findings.signature.status)
  checks.schema = finding(findings.eventStructure.status)
  checks.subject = finding(findings.productBinding.status)
  checks.authority = finding(findings.authority.status)
  checks.commitment = finding(findings.anchorCommitment.status)
  if (checks.inclusion !== 'failed' && !unavailable) checks.inclusion = finding(findings.inclusion.status)
  if (!claim) {
    checks.event = 'failed'
    return finish()
  }
  report.claimDigest = checked.digest
  const { event } = claim
  const { eventTime, disposition } = event
  const next = history[index + 1]
  const inScope = utc(eventTime) && utc(claim.issuedAt) && eventTime <= claim.issuedAt &&
    (!target || (target.body.timestamp <= eventTime && (!next || eventTime < next.body.timestamp)))
  checks.event = result(inScope && event.eventID === policy.eventId && event.type === 'ObjectEvent' &&
    event.action === 'OBSERVE' && event.bizStep === 'inspecting' && Object.keys(event).length === 8 &&
    event.eventTimeZoneOffset === '+00:00' && (disposition === 'conformant' || disposition === 'non_conformant') &&
    Array.isArray(event.epcList) && event.epcList.length === 1 && claim.eventContext.length === 1 &&
    !claim.issuerParty && !claim.issuerKeyDid && !claim.requiredExtensions &&
    findings.eventSemantics.status === 'pass')
  if (checks.signature === 'verified' && checks.event === 'verified') report.issuedAt = claim.issuedAt
  if (claim.bindings.length !== 1 || checked.itemParticipants[0] !== trust.passportId) checks.subject = 'failed'
  if (claim.assertedRole !== 'observer' || claim.authorityScope.length !== 1 ||
    claim.authorityScope[0] !== trust.passportId || [trust.issuer, trust.publisher, target?.body.controller].includes(checked.issuerKey ?? '')) {
    checks.authority = 'failed'
  }
  const ref = claim.source
  if (!ref || Object.keys(ref).length !== 4 || ref.relation !== 'captured' ||
    ref.eventPointer !== '/event' || ref.mediaType !== 'application/json') {
    checks.source = 'failed'
  } else {
    if (target && checks.signature === 'verified') {
      checks.state = result(digest(capture(target, trust.assetId, event)) === ref.sourceDigest)
    }
    if (sourceDigest !== undefined) checks.source = result(sourceDigest === ref.sourceDigest)
  }
  finish()
  if (report.outcome === 'verified' && (disposition === 'conformant' || disposition === 'non_conformant')) {
    report.disposition = disposition
  }
  return report
}
