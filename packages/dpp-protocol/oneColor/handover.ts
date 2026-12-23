/** Offline handover of a General item at one independently selected transfer. */
import { StorageUtils } from '@bsv/sdk'
import { jcsBytes, parseCanonicalJcs } from '@bsv/dpp-credentials/epcis-lifecycle'
import {
  evidencePackageSigner, inspectEvidencePackage, type EvidencePackageManifest, type InventoryCategory,
} from '../src/evidencePackage.js'
import { readGeneralPassport, type GeneralExpectations, type RecipientAcceptance } from './index.js'
import { generalItem, publicSchemaDigest } from './general.js'
import { openGrant, webPhoto, type Access, type Recipient, type RestrictedEvidence } from './evidenceGrant.js'
import {
  attachProof, verifyInspection, type Branch, type Finding, type InspectionPolicy, type InspectionReport, type Verifier,
} from './inspection.js'
import { digest, utc } from './record.js'
import { parseTransaction } from './transaction.js'

export type { EvidenceGrant, Recipient, RestrictedEvidence } from './evidenceGrant.js'
export type HandoverPolicy = {
  passport: GeneralExpectations
  inspection: InspectionPolicy
  transfer: string
  exporter: string
  grantor: string
  manifestDigest: string
  photoVersion: number
  cutoff: string
}
export type HandoverOptions = Verifier & {
  verifiedAt: string
  acceptances?: Readonly<Record<string, RecipientAcceptance>>
  recipient?: Recipient
}
export type HandoverReport = {
  reportVersion: 'dpp-1color-handover@1'
  cutoff: string
  verifiedAt: string
  delivery: 'complete' | 'incomplete'
  current: 'unknown'
  spendability: 'unknown'
  manifest: Finding
  requiredFiles: Finding
  profile: Finding
  history: Finding
  inclusion: Finding
  transfer: Finding
  photo: Finding
  optionalPhoto: Finding
  access: Access
  acceptedRecords: number
  inspection?: InspectionReport
  snapshot?: { recordId: string, status: string }
}
export type Handover = {
  report: HandoverReport
  photo?: { version: number, mediaType: 'image/webp', uhrp: string, bytes: Uint8Array }
  document?: RestrictedEvidence
}

export const photoPath = (version: number) => 'images/product-v' + version + '.webp'
export const optionalPhoto = 'images/promotion.webp'
export const policyId = 'general-inspected-transfer@1'
export function inventory(version: number): Record<string, [InventoryCategory, string]> {
  return {
    'history.json': ['transactions', 'application/json'],
    'proofs.json': ['proofs', 'application/json'],
    'profiles/general.json': ['schemas', 'application/json'],
    'profiles/public.schema.json': ['schemas', 'application/schema+json'],
    'inspection/claim.json': ['external-credentials', 'application/json'],
    'inspection/source.json': ['evidence', 'application/json'],
    'inspection/anchor.hex': ['transactions', 'text/plain'],
    'inspection/anchor.proof': ['proofs', 'text/plain'],
    [photoPath(version)]: ['evidence', 'image/webp'],
    [optionalPhoto]: ['evidence', 'image/webp'],
  }
}

const asResult = (test: boolean): Finding => test ? 'verified' : 'failed'
const match = (bytes: number[] | undefined, hash: string): Finding =>
  bytes === undefined ? 'unknown' : asResult(digest(bytes) === hash)
const same = (a: unknown, b: unknown) => Buffer.from(jcsBytes(a)).equals(Buffer.from(jcsBytes(b)))

function unpack(input: ReadonlyMap<string, Uint8Array>, policy: HandoverPolicy) {
  const expected = inventory(policy.photoVersion)
  const files = new Map<string, number[]>()
  let size = 0
  for (const [path, bytes] of input) {
    if (path !== 'manifest.json' && !Object.hasOwn(expected, path)) throw new Error('unlisted-file')
    if (!(bytes instanceof Uint8Array) || bytes.length > 524288 || (size += bytes.length) > 2097152) {
      throw new Error('package-limit')
    }
    files.set(path, Array.from(bytes))
  }
  const bytes = files.get('manifest.json')
  files.delete('manifest.json')
  if (!bytes) return { manifest: 'unknown' as const, files, rejected: new Set<string>() }
  const manifest = parseCanonicalJcs(bytes, { maxBytes: 65536, maxDepth: 10 }) as EvidencePackageManifest
  const { passport, exporter } = policy
  const checked = inspectEvidencePackage(manifest, files, {
    expectedPassportId: passport.passportId, expectedSigner: evidencePackageSigner(exporter, passport.passportId),
  })
  const rejected = new Set<string>()
  for (const failure of checked.failures) {
    if (failure.reason === 'file-missing') continue
    if (failure.path && (failure.reason === 'length-mismatch' || failure.reason === 'digest-mismatch')) {
      rejected.add(failure.path)
    } else throw new Error('bad-inventory')
  }
  const ok = checked.structureValid && checked.signatureValid === true && digest(bytes) === policy.manifestDigest &&
    manifest.exporter.id === exporter && manifest.policyId === policyId && manifest.exportedAt === policy.cutoff &&
    manifest.genesis?.txid + '_' + manifest.genesis?.outputIndex === passport.assetId &&
    manifest.selectedTip?.txid + ':' + manifest.selectedTip?.outputIndex === policy.transfer &&
    same(manifest.profiles, [generalItem.edition]) && same(manifest.disclosure, { scope: 'public', recoveryBackup: false }) &&
    manifest.inventory.length === Object.keys(expected).length && manifest.inventory.every(entry => {
      const type = expected[entry.path]
      return type && entry.category === type[0] && entry.mediaType === type[1] && !entry.encrypted
    })
  return { manifest: asResult(ok), files, rejected }
}

export function readBranch(raw: number[]): Branch {
  const data = parseCanonicalJcs(raw, { maxBytes: 524288, maxDepth: 6 }) as Branch
  if (!Array.isArray(data.transactions) || data.transactions.length > 64 ||
    Object.keys(data).some(k => !['transactions', 'fundingTransactions'].includes(k))) throw new Error('bad-history')
  if (data.fundingTransactions !== undefined) {
    const parents = data.fundingTransactions
    if (!parents || typeof parents !== 'object' || Array.isArray(parents)) throw new Error('bad-parents')
    const referenced = new Set(data.transactions.flatMap(hex =>
      parseTransaction(hex).inputs.slice(1).map(input => input.sourceTXID)))
    for (const [id, rawParent] of Object.entries(parents)) {
      if (!referenced.has(id) || parseTransaction(rawParent).id('hex') !== id) throw new Error('bad-parent')
    }
  }
  return data
}

export async function inclusion(history: readonly string[], bytes: number[] | undefined, headers: Verifier['headers']): Promise<Finding> {
  if (bytes === undefined) return 'unknown'
  try {
    const proofs = parseCanonicalJcs(bytes, { maxBytes: 524288, maxDepth: 3 })
    if (!Array.isArray(proofs) || proofs.length !== history.length) return 'failed'
    let status: Finding = 'verified'
    for (const [i, hex] of history.entries()) {
      if (proofs[i] === null) { status = 'unknown'; continue }
      const tx = parseTransaction(hex)
      attachProof(tx, proofs[i])
      if (!headers) status = 'unknown'
      else {
        try { if (!await tx.merklePath!.verify(tx.id('hex'), headers)) return 'failed' }
        catch { status = 'unknown' }
      }
    }
    return status
  } catch { return 'failed' }
}

export async function inspectFiles(
  branch: Branch, policy: Omit<HandoverPolicy, 'manifestDigest'>, files: ReadonlyMap<string, number[]>, verifier: Verifier,
) {
  const body = (name: string) => files.has(name) ? Uint8Array.from(files.get(name)!) : undefined
  const text = (name: string) => files.has(name) ? Buffer.from(files.get(name)!).toString('latin1') : undefined
  const report = await verifyInspection(branch, policy.passport, policy.inspection, {
    claim: body('inspection/claim.json'), source: body('inspection/source.json'),
    anchor: text('inspection/anchor.hex'), proof: text('inspection/anchor.proof'),
  }, verifier)
  if (report.issuedAt && report.issuedAt > policy.cutoff) {
    report.checks.event = 'failed'
    report.outcome = 'failed'
    delete report.disposition
  }
  return report
}

// Public signed records may be readable without the two recipient decisions.
// Transfer, delivery, fresh standing and permission to act are separate facts.
export async function recoverHandover(
  input: ReadonlyMap<string, Uint8Array>, expected: HandoverPolicy, options: HandoverOptions,
): Promise<Handover> {
  const policy = structuredClone(expected)
  const { passport, cutoff, transfer, photoVersion } = policy
  const { verifiedAt, headers, artefactsDir, recipient } = options
  if (!utc(verifiedAt) || !utc(cutoff) || verifiedAt < cutoff || !Number.isSafeInteger(photoVersion) ||
    photoVersion < 1 || !/^[a-f0-9]{64}:0$/.test(transfer)) throw new TypeError('invalid-handover-expectations')
  const report: HandoverReport = {
    reportVersion: 'dpp-1color-handover@1', cutoff, verifiedAt, delivery: 'incomplete', current: 'unknown',
    spendability: 'unknown', manifest: 'unknown', requiredFiles: 'unknown', profile: 'unknown', history: 'unknown', inclusion: 'unknown',
    transfer: 'unknown', photo: 'unknown', optionalPhoto: 'unknown', access: 'unavailable', acceptedRecords: 0,
  }
  const output: Handover = { report }
  let packet: ReturnType<typeof unpack>
  try { packet = unpack(input, policy) } catch { report.manifest = 'failed'; return output }
  const { files, rejected, manifest } = packet
  report.manifest = manifest
  const required = Object.keys(inventory(photoVersion)).filter(p => p !== optionalPhoto)
  if (manifest === 'verified') {
    report.requiredFiles = required.some(p => rejected.has(p)) ? 'failed' :
      required.every(p => files.has(p)) ? 'verified' : 'unknown'
  }
  const rules = [
    match(files.get('profiles/general.json'), generalItem.manifestDigest),
    match(files.get('profiles/public.schema.json'), publicSchemaDigest),
  ]
  report.profile = rules.includes('failed') ? 'failed' : rules.includes('unknown') ? 'unknown' : 'verified'
  const image = (path: string): Finding => {
    if (rejected.has(path)) return 'failed'
    const file = files.get(path)
    return !file || manifest !== 'verified' ? 'unknown' : asResult(webPhoto(Uint8Array.from(file)))
  }
  const path = photoPath(photoVersion)
  report.photo = image(path)
  report.optionalPhoto = image(optionalPhoto)
  if (report.photo === 'verified') {
    const bytes = Uint8Array.from(files.get(path)!)
    output.photo = { version: photoVersion, mediaType: 'image/webp', bytes, uhrp: StorageUtils.getURLForFile(bytes) }
  }

  const raw = files.get('history.json')
  if (!raw) return output
  let branch: Branch
  try { branch = readBranch(raw) } catch { report.history = 'failed'; return output }
  const { transactions, fundingTransactions } = branch
  const publicHistory = readGeneralPassport(transactions, passport, {}, undefined, fundingTransactions)
  const tip = publicHistory.history.at(-1)
  report.acceptedRecords = publicHistory.history.length
  report.history = publicHistory.refusal ? publicHistory.continuity === 'broken' ? 'failed' : 'unknown' : 'verified'
  if (report.history !== 'verified' || !tip) return output
  report.snapshot = { recordId: tip.recordId, status: tip.body.status }
  const confirmed = readGeneralPassport(transactions, passport, options.acceptances, undefined, fundingTransactions)
  const selected = tip.recordId === transfer && tip.body.op === 'TRANSFER' && tip.body.status === 'active' &&
    tip.body.timestamp <= cutoff
  report.transfer = !selected || confirmed.continuity === 'broken' ? 'failed' :
    confirmed.continuity === 'verified' ? 'verified' : 'unknown'
  report.inclusion = await inclusion(transactions, files.get('proofs.json'), headers)
  report.inspection = await inspectFiles(branch, policy, files, { headers, artefactsDir })
  if ([report.manifest, report.history, report.transfer, report.profile, report.inclusion, report.inspection.outcome]
    .some(f => f !== 'verified') || !recipient || !policy.grantor || !report.inspection.claimDigest ||
    required.some(p => p !== path && rejected.has(p))) return output
  const scope = {
    transfer, assetId: passport.assetId, claimDigest: report.inspection.claimDigest, recipient: tip.body.controller,
  }
  const opened = await openGrant(scope, policy.grantor, verifiedAt, recipient)
  report.access = opened.access
  if (opened.document) {
    output.document = opened.document
    if (report.requiredFiles === 'verified' && report.photo === 'verified') report.delivery = 'complete'
  }
  return output
}
