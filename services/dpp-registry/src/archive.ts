import { readFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'
import type { PrivateKey } from '@bsv/sdk'
import {
  assertSignedLifecycleClaim, EVIDENCE_CHECK_NAMES, EVIDENCE_PACKAGE_FORMAT, EVIDENCE_PACKAGE_VERSION,
  evidencePackageSigningKey, inventoryEntry, LIFECYCLE_REPRESENTATION, lifecycleClaimBytes, RECORD_ID_PATTERN, signEvidenceManifest,
  verifyLifecycleClaim, type EvidencePackageManifest, type EvidenceReport, type InventoryEntry,
} from '@bsv/dpp-protocol'
import {
  EPCIS_LIFECYCLE_CONTEXT, EPCIS_LIFECYCLE_EVENT_SCHEMA, EPCIS_LIFECYCLE_REPRESENTATION, verifyEpcisLifecycleClaim,
} from '@bsv/dpp-credentials/epcis-lifecycle'
import { checkAnchor } from './anchor.js'
import type { Anchoring, SecuredClaim, StoredRecord, VerificationContext } from './model.js'
import { instant, MAX_BODY, MAX_RECORDS, MAX_RESULT, MAX_SUBJECTS, object, Problem, readObject, sha256 } from './util.js'
import { verify } from './verify.js'

export interface Archive {
  manifest: EvidencePackageManifest
  files: Record<string, string>
}

const ajv = new Ajv2020({ strict: false })
const contract = (name: string) => JSON.parse(readFileSync(new URL(`../../../contracts/${name}.schema.json`, import.meta.url), 'utf8'))
export const validManifest = ajv.compile<EvidencePackageManifest>(contract('evidence-package'))
const validReport = ajv.compile<EvidenceReport>(contract('verification-report'))
export const policyPattern = /^sha256:[0-9a-f]{64}$/
export const snapshotPattern = /^seq-(0|[1-9][0-9]*)$/
export const snapshotScope = 'Public attestations and retained anchors for this passport'
export const native = LIFECYCLE_REPRESENTATION
export const epcis = EPCIS_LIFECYCLE_REPRESENTATION

export function checkReport(
  value: unknown, claim: SecuredClaim, subject: string, checkedAt: string, policyId?: string,
): asserts value is EvidenceReport {
  const signature = claim.representation === native ? 'nativeAttestationSignature' : 'externalCredentialProof'
  if (!validReport(value) || value.checkedAt !== checkedAt || value.expectedSubject.passportId !== subject ||
      value.expectedSubject.source !== 'request-context' || (policyId && value.policyId !== policyId) ||
      !value.checks.some(c => c.name === signature && c.status === 'pass' && c.evidenceRefs.includes('sha256:' + claim.digest)) ||
      value.checks.length !== EVIDENCE_CHECK_NAMES.length || value.checks.some((c, i) => c.name !== EVIDENCE_CHECK_NAMES[i])) {
    throw new Error('Invalid verification report or mismatched report scope')
  }
}

// Reconstruct the commitment and its metadata even when an offline reader lacks
// the policy, authority evidence or schema needed for a full admission decision.
export async function deriveClaim(bytes: Buffer, representation: string, subject: string): Promise<SecuredClaim> {
  if (bytes.length > MAX_BODY) throw new Error('Oversized secured representation')
  const securedBytes = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  const digest = sha256(securedBytes)
  const base = { digest, securedBytes, attestationId: 'urn:sha256:' + digest, mediaType: 'application/json' as const }
  if (representation === native) {
    const claim = readObject(bytes, MAX_BODY)
    assertSignedLifecycleClaim(claim)
    if (!Buffer.from(lifecycleClaimBytes(claim)).equals(bytes) || !RECORD_ID_PATTERN.test(claim.recordId) ||
        Number(claim.recordId.slice(65)) > 0xffff_ffff ||
        claim.passportId !== subject || verifyLifecycleClaim(claim).signature !== 'verified') {
      throw new Error('Invalid native claim bytes, subject, outpoint or signature')
    }
    return {
      ...base, representation, issuer: claim.issuer, subjects: [claim.passportId],
      attestationType: claim.eventType, timestamp: claim.timestamp, tokenRecordId: claim.recordId,
    }
  }
  if (representation !== epcis) throw new Error('Unsupported claim representation')
  const inspected = await verifyEpcisLifecycleClaim(securedBytes)
  if (!inspected.claim || !inspected.eventType || inspected.attestationId !== base.attestationId ||
      inspected.boundPassports.length > MAX_SUBJECTS ||
      !inspected.boundPassports.includes(subject) || inspected.findings.signature.status !== 'pass') {
    throw new Error('Invalid EPCIS claim bytes, subject or signature')
  }
  return {
    ...base, representation, issuer: inspected.claim.issuer, subjects: inspected.boundPassports,
    attestationType: inspected.eventType, timestamp: inspected.claim.issuedAt,
  }
}

// Only equal event IDs can establish declarations or conflicts. Also supply
// each event a declaration points to. Avoid re-verifying the whole passport
// for every unrelated event in a long history.
export function relatedClaims(claims: SecuredClaim[]) {
  const byEvent = new Map<string, SecuredClaim[]>()
  const corrections = new Map<string, Set<string>>()
  for (const claim of claims) {
    if (claim.representation !== epcis) continue
    const { event } = JSON.parse(claim.securedBytes)
    const id = event.eventID
    if (typeof id !== 'string') continue
    const rows = byEvent.get(id) ?? []
    rows.push(claim)
    byEvent.set(id, rows)
    const targets = object(event.errorDeclaration) && event.errorDeclaration.correctiveEventIDs
    if (Array.isArray(targets)) {
      const ids = corrections.get(id) ?? new Set<string>()
      for (const target of targets) if (typeof target === 'string') ids.add(target)
      corrections.set(id, ids)
    }
  }
  const related = new Map<string, string[]>()
  for (const [id, rows] of byEvent) {
    const candidates = new Set(rows)
    for (const target of corrections.get(id) ?? []) {
      for (const claim of byEvent.get(target) ?? []) candidates.add(claim)
    }
    for (const row of rows) {
      related.set(row.digest, [...candidates].filter(c => c !== row).map(c => c.securedBytes))
    }
  }
  return related
}

export async function reassess(
  claim: SecuredClaim, context: VerificationContext & { subject: string }, relatives: Map<string, string[]>, complete: boolean,
  anchor?: Anchoring,
) {
  const { representation, securedBytes } = claim
  const related = representation === epcis ? relatives.get(claim.digest) ?? [] : undefined
  const body = representation === native
    ? readObject(Buffer.from(securedBytes), MAX_BODY)
    : { representation, claim: securedBytes, subject: context.subject }
  const anchors = anchor?.outputs.map(({ lockingScript, outputIndex }) => ({
    txid: anchor.recordId, outputIndex, lockingScript, securedBytes,
  }))
  const { result } = await verify(body, { ...context, anchors, related, relatedComplete: complete && claim.subjects.length === 1 })
  checkReport(result.report, claim, context.subject, context.now, context.policyId)
  return { ...result, report: result.report }
}

export async function createArchive(
  records: StoredRecord[], snapshotId: string,
  context: VerificationContext & { subject: string, policyId: string, anchorKeys?: string[] }, key: PrivateKey,
): Promise<Archive> {
  const { subject, policyId, now } = context
  instant(now)
  const snapshot = Number(snapshotId.slice(4))
  if (!subject || !policyPattern.test(policyId) || !snapshotPattern.test(snapshotId) || !Number.isSafeInteger(snapshot)) {
    throw new Error('Invalid public export context')
  }
  if (records.length > MAX_RECORDS) throw new Problem(413, 'archive-too-large')
  if (!records.length || new Set(records.map(row => row.sequence)).size !== records.length) {
    throw new Error('Empty snapshot or duplicate record sequence')
  }
  const identity = key.toPublicKey().toString()
  const inventory: InventoryEntry[] = []
  const files: Record<string, string> = {}
  const absent = ['Token history and independent block headers']
  const withheld = ['Operator verification bundle and private policy settings', 'Intake results superseded by current reports']
  let size = 0
  function add(
    path: string, category: InventoryEntry['category'], bytes: Buffer, represents: string, representation?: string,
  ) {
    if (Object.hasOwn(files, path)) throw new Error('Duplicate inventory entry')
    size += Math.ceil(bytes.length / 3) * 4
    if (size > MAX_RESULT) throw new Problem(413, 'archive-too-large')
    const mediaType = category === 'transactions' ? 'application/octet-stream' : 'application/json'
    inventory.push(inventoryEntry(path, category, mediaType, [...bytes], { represents, ...(representation && { representation }) }))
    files[path] = bytes.toString('base64')
  }

  add('authority/policy.json', 'authority', Buffer.from(JSON.stringify({ policyId })), policyId)
  const claims: SecuredClaim[] = []
  for (const record of records) {
    const bytes = Buffer.from(record.securedBytes)
    const claim = await deriveClaim(bytes, record.representation, subject)
    const { attestationId, digest, representation } = claim
    if (attestationId !== record.attestationId || digest !== record.digest || record.mediaType !== claim.mediaType ||
        claim.issuer !== record.issuer || claim.timestamp !== record.timestamp || claim.attestationType !== record.attestationType ||
        claim.tokenRecordId !== record.tokenRecordId || JSON.stringify(claim.subjects) !== JSON.stringify(record.subjects) ||
        !Number.isSafeInteger(record.sequence) || record.sequence < 1 || record.sequence > snapshot) {
      throw new Error('Stored record disagrees with the signed claim or requested snapshot')
    }
    claims.push(claim)
    const category = representation === native ? 'native-claims' : 'external-credentials'
    add(`${category}/${digest}.json`, category, bytes, attestationId, representation)
    const { anchor } = record
    if (!anchor) {
      absent.push(`Anchor transaction for ${attestationId}`)
      continue
    }
    checkAnchor(claim, anchor, [identity, ...(context.anchorKeys ?? [])])
    const txid = anchor.recordId
    add(`transactions/${digest}/${txid}.bin`, 'transactions', Buffer.from(anchor.rawTransaction, 'hex'), txid)
    for (const { outputIndex, lockingScript } of anchor.outputs) {
      add(`transactions/${digest}/${outputIndex}.script`, 'transactions', Buffer.from(lockingScript, 'hex'), `${txid}:${outputIndex}`)
    }
    absent.push(`Merkle proof for ${txid}`)
  }

  const events = claims.filter(c => c.representation === epcis)
  if (events.length) {
    const materials = context.schemaCheck ? withheld : absent
    materials.push('GS1 schema sha256:' + EPCIS_LIFECYCLE_EVENT_SCHEMA.sha256, 'GS1 context sha256:' + EPCIS_LIFECYCLE_CONTEXT.sha256)
    const originals = new Set(events.map(c => JSON.parse(c.securedBytes).source?.sourceDigest))
    for (const digest of originals) if (digest) absent.push('Original EPCIS document sha256:' + digest)
  }
  const relatives = relatedClaims(claims)
  for (const [index, claim] of claims.entries()) {
    const { report } = await reassess(claim, context, relatives, true, records[index]!.anchor)
    add(`reports/${claim.digest}.json`, 'reports', Buffer.from(JSON.stringify(report)), claim.attestationId)
  }

  const signingKey = evidencePackageSigningKey(key, subject)
  const manifest = await signEvidenceManifest({
    format: EVIDENCE_PACKAGE_FORMAT, version: EVIDENCE_PACKAGE_VERSION, passportId: subject,
    exportedAt: now, exporter: { id: identity, role: 'registry' }, policyId,
    disclosure: { scope: 'public', recoveryBackup: false },
    completeness: {
      snapshots: [{ source: identity, snapshotId, completeForSnapshot: true, scope: snapshotScope }],
      absent, withheld,
    },
    sources: [], inventory, signature: { suite: 'bsv-ecdsa-der', signer: signingKey.toPublicKey().toString() },
  }, { sign: preimage => signingKey.sign(preimage).toDER() as number[] })
  if (!validManifest(manifest)) throw new Error('Failed to assemble a conforming evidence package')
  const archive = { manifest, files }
  if (Buffer.byteLength(JSON.stringify(archive)) > MAX_RESULT) throw new Problem(413, 'archive-too-large')
  return archive
}
