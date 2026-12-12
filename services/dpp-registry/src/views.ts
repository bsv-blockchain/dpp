import { LIFECYCLE_REPRESENTATION } from '@bsv/dpp-protocol'
import {
  EPCIS_LIFECYCLE_CONTEXT, EPCIS_LIFECYCLE_EVENT_SCHEMA, EPCIS_LIFECYCLE_REPRESENTATION,
} from '@bsv/dpp-credentials/epcis-lifecycle'
import { checkAnchor } from './anchor.js'
import { verify } from './verify.js'
import type { StoredRecord, VerificationContext } from './model.js'
import type { Policy } from './policy.js'
import {
  CURSOR_AGE_MS, DEFAULT_PAGE, MAX_ACTIVE, MAX_BODY, MAX_HISTORY_BYTES, MAX_HISTORY_ITEMS,
  MAX_PAGE, MAX_RECORDS, MAX_REQUESTS_PER_MINUTE, MAX_RESULT, MAX_SUBJECTS, MAX_UNPAGED,
} from './util.js'
import type { Store } from './store.js'
import pkg from '../package.json' with { type: 'json' }

export function capabilities(policy: Policy, epcis: boolean) {
  const identity = policy.signer?.toPublicKey().toString()
  const supported = [LIFECYCLE_REPRESENTATION, ...(epcis ? [EPCIS_LIFECYCLE_REPRESENTATION] : [])]
  return {
    capabilitiesVersion: '1', implementation: { name: pkg.name, version: pkg.version },
    roles: ['registry'],
    protocols: [
      { id: 'attestation-registry', version: '1' }, { id: 'registry-http', version: '0.6.0' },
      { id: 'verification-report', version: '2' }, { id: 'dpp-lifecycle', version: '1' },
      ...(policy.anchorKeys.length ? [{ id: 'bsv-attestation-anchor', version: '1' }] : []),
    ],
    profiles: epcis ? [{
      id: 'dpp-epcis-lifecycle', version: '1', kind: 'exchange',
      artefactDigests: {
        [EPCIS_LIFECYCLE_EVENT_SCHEMA.uri]: EPCIS_LIFECYCLE_EVENT_SCHEMA.sha256,
        [EPCIS_LIFECYCLE_CONTEXT.iri]: EPCIS_LIFECYCLE_CONTEXT.sha256,
      },
    }] : [],
    proofSuites: [],
    representations: supported.map(id => ({ id, mediaType: 'application/json', verification: 'content' })),
    topics: ['tm_attestation'], services: ['ls_attestation'],
    anchorFormats: policy.anchorKeys.length
      ? [{ prefix: 'bsv-attestation-anchor-v1', status: identity ? 'current' : 'historical' }] : [],
    ...(identity && { exporterIdentityKey: identity }),
    publisherPolicy: { anchoringServices: policy.anchorKeys },
    interoperability: {
      discovery: 'not-configured', externalCredential: 'vc-di-ecdsa-rdfc-2019@1',
      externalCredentialPolicy: 'not-configured',
    },
    limits: {
      maxBodyBytes: MAX_BODY, maxPageSize: MAX_PAGE, defaultPageSize: DEFAULT_PAGE, maxSubjects: MAX_SUBJECTS,
      maxArchiveRecords: MAX_RECORDS, maxResultBytes: MAX_RESULT, tokenHistoryBytes: MAX_HISTORY_BYTES,
      maxHistoryTransactions: MAX_HISTORY_ITEMS, maxHistoryProofs: MAX_HISTORY_ITEMS, maxUnpagedRecords: MAX_UNPAGED,
      maxActiveRequests: MAX_ACTIVE, maxRequestsPerMinutePerAddress: MAX_REQUESTS_PER_MINUTE, cursorAgeMs: CURSOR_AGE_MS,
    },
    unsupported: [
      { id: 'en18223-serialisation', reason: 'No EN 18223 serialisation.' },
      { id: 'eu-dpp-registry-adapter', reason: 'No Union registry submission or lookup.' },
      { id: 'vc-di-ecdsa-rdfc-2019@1', reason: 'No external credential trust policy.' },
      { id: 'epcis-event-vc@1', reason: 'Parked representation.' },
      { id: 'vsc-seal-json-v1', reason: 'Parked representation.' },
      { id: 'legacy-uora-json', reason: 'No historical intake.' },
      { id: 'live-publication', reason: 'This service never spends, broadcasts or asserts chain inclusion.' },
      ...(epcis ? [] : [{ id: EPCIS_LIFECYCLE_REPRESENTATION, reason: 'Intake disabled. Without pinned GS1 artefacts, schema verification is indeterminate.' }]),
      ...(identity ? [] : [{ id: 'signed-export', reason: 'Export signing disabled.' }]),
    ],
  }
}

function anchorOf(row: StoredRecord, policy: Policy, subject?: string) {
  if (!row.anchor) return { anchored: false, note: 'Stored without a supplied anchor transaction.' }
  checkAnchor(row, row.anchor, policy.anchorKeys)
  const selected = row.anchor.outputs.find(output => output.subject === (subject ?? row.subjects[0]))
  if (!selected) throw new Error('No commitment for the requested passport')
  const { recordId, broadcastAt, anchoredBy } = row.anchor
  return {
    anchored: true, anchor: { recordId, broadcastAt, anchoredBy, ...selected, format: 'bsv-attestation-anchor-v1' },
    inclusion: 'not-evaluated',
  }
}

export function summary(row: StoredRecord, policy: Policy, subject?: string) {
  const { attestationId, representation, issuer, attestationType, timestamp, admission, digest, sequence } = row
  return { attestationId, representation, issuer, attestationType, timestamp, receivedAt: admission.receivedAt,
    digest, sequence, passportId: subject ?? row.subjects[0], ...anchorOf(row, policy, subject) }
}

function assurance(row: StoredRecord) {
  const { policyId, receivedAt, reports, checks } = row.admission
  return { outcome: 'verified', policyId, receivedAt, reports, checks }
}

export function chainRecord(row: StoredRecord, policy: Policy, subject?: string) {
  return { attestationId: row.attestationId, representation: row.representation, envelope: row.securedBytes,
    tokenRecordId: row.tokenRecordId, assurance: assurance(row), ...anchorOf(row, policy, subject) }
}

export async function proof(row: StoredRecord, store: Store, policy: Policy, context: VerificationContext) {
  const { representation, attestationId, digest, securedBytes, mediaType, subjects } = row
  const epcis = representation === EPCIS_LIFECYCLE_REPRESENTATION
  const subject = subjects[0]!
  const conflicts = []
  let current
  let complete = true
  if (epcis || row.attestationType === 'Transfer') {
    const snapshot = await store.head()
    // Keep only what relation checks need. A single related row can also
    // carry a large transaction and multiple admission reports.
    const relatives: Pick<StoredRecord, 'attestationId' | 'digest' | 'issuer' | 'timestamp' | 'securedBytes'>[] = []
    let bytes = 0
    const query = { subject, representation, ...(epcis ? {} : { type: 'Transfer' }) }
    for await (const candidate of store.scan(query, snapshot)) {
      if (!epcis && row.tokenRecordId !== candidate.tokenRecordId) continue
      bytes += Buffer.byteLength(candidate.securedBytes)
      if (relatives.length >= MAX_RECORDS || bytes > MAX_RESULT) {
        complete = false
        break
      }
      const { attestationId, issuer, timestamp, digest, securedBytes } = candidate
      relatives.push({ attestationId, issuer, timestamp, digest, securedBytes })
    }
    if (epcis) {
      current = (await verify({ representation, claim: securedBytes }, {
        ...context, subject, subjectSource: 'none',
        related: relatives.filter(r => r.digest !== row.digest).map(r => r.securedBytes),
        relatedComplete: complete && subjects.length === 1,
      })).result
    } else if (new Set(relatives.map(r => r.issuer)).size > 1) {
      conflicts.push({
        kind: 'custody', over: 'token-state:' + row.tokenRecordId,
        candidates: relatives.map(({ attestationId, issuer, timestamp }) => ({ attestationId, issuer, timestamp })),
        resolution: 'unresolved', rule: 'no-shared-authority', reason: 'Different issuers claim transfer of the same token state.',
      })
    }
  }
  return {
    attestationId, representation, mediaType, attestation: JSON.parse(securedBytes), securedBytes,
    canonical: securedBytes, digest, algorithm: epcis ? 'RFC 8785 then SHA-256' : 'DPP canonical JSON then SHA-256',
    assurance: assurance(row), ...anchorOf(row, policy),
    ...(row.anchor && { anchorOutputs: row.anchor.outputs }),
    claimRelations: {
      relations: [], derived: [], conflicts, evaluatedAt: context.now,
      notProduced: ['supersedes', 'revokes', 'suspends', 'expires', 'disputes'],
    },
    relationScope: { subject, completeForSubject: complete, ...(epcis && { findings: current?.checks }) },
    howToCheck: 'Hash the UTF-8 securedBytes, verify issuer and subject independently and check any supplied commitment against its transaction.',
  }
}
