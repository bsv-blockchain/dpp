import { parseArgs } from 'node:util'
import { evidencePackageSigner, inspectEvidencePackage, pathProblem, type InventoryEntry } from '@bsv/dpp-protocol'
import { MerklePath, Signature } from '@bsv/sdk'
import { assertAnchorKeys, readTrustedAnchor } from './anchor.js'
import {
  checkReport, deriveClaim, epcis, native, policyPattern, reassess, relatedClaims, snapshotPattern, snapshotScope, validManifest,
} from './archive.js'
import type { SecuredClaim, VerificationContext } from './model.js'
import { instant, MAX_BODY, MAX_RECORDS, MAX_RESULT, MAX_SUBJECTS, now, object, readFile, readObject } from './util.js'
import { loadSchema } from './verify.js'

export interface CheckOptions extends VerificationContext {
  subject: string
  exporter: string
  anchorKeys?: string[]
  roots?: Record<string, string>
  proofs?: Record<string, string>
}

const maxFiles = MAX_RECORDS * (MAX_SUBJECTS + 3) + 1
const hash = /^[0-9a-f]{64}$/
const height = /^(0|[1-9][0-9]*)$/

type Trust = Pick<CheckOptions, 'exporter' | 'subject'>

function openPublicPackage(bytes: Buffer, { exporter, subject }: Trust) {
  if (!/^0[23][0-9a-f]{64}$/.test(exporter) || !subject || subject.length > 512 || /[\x00-\x1f\x7f]/.test(subject)) {
    throw new Error('Missing or invalid trust input')
  }
  const { manifest, files, ...extra } = readObject(bytes, MAX_RESULT)
  if (!validManifest(manifest) || !object(files) || Object.keys(extra).length ||
      manifest.inventory.length > maxFiles || Object.keys(files).length > maxFiles) {
    throw new Error('Invalid evidence package envelope, manifest or inventory limit')
  }
  instant(manifest.exportedAt)
  if (manifest.exporter.id !== exporter || manifest.passportId !== subject) {
    throw new Error('Unexpected exporter or passport')
  }
  if (manifest.disclosure.scope !== 'public' || manifest.disclosure.recoveryBackup || manifest.disclosure.recipient !== undefined ||
      manifest.inventory.some(entry => entry.encrypted)) {
    throw new Error('Expected a public package without restricted files or recovery data')
  }
  const signature = manifest.signature.value
  if (!/^(?:[0-9a-f]{2}){8,72}$/.test(signature) || Signature.fromDER(signature, 'hex').toDER('hex') !== signature) {
    throw new Error('Invalid manifest signature encoding')
  }
  const contents = new Map<string, number[]>()
  for (const [path, value] of Object.entries(files)) {
    if (path.length > 256 || /[\x00-\x1f\x7f]/.test(path) || pathProblem(path) || typeof value !== 'string') {
      throw new Error('Unsafe path or non-string file')
    }
    const file = Buffer.from(value, 'base64')
    if (file.length > MAX_BODY || file.toString('base64') !== value) throw new Error('Invalid base64 or oversized file')
    contents.set(path, [...file])
  }

  // A repeated path must not make the protocol inspector hash one large file
  // thousands of times. Also reject unrecognised paths before parsing any file.
  const entries = new Map(manifest.inventory.map(entry => [entry.path, entry]))
  if (entries.size !== manifest.inventory.length) throw new Error('Duplicate inventory path')
  const inspection = inspectEvidencePackage(manifest, contents, {
    expectedPassportId: subject, expectedSigner: evidencePackageSigner(exporter, subject),
  })
  if (!inspection.structureValid || !inspection.inventoryVerified || !inspection.signatureValid || inspection.failures.length) {
    throw new Error('Evidence package rejected for ' + [...new Set(inspection.failures.map(f => f.reason))].join(', '))
  }
  return { manifest, inspection, entries, contents }
}

/** The optional signer pin is additional to the child derived from the independent identity. */
export function checkInventory(bytes: Buffer, trust: Trust & { expectedSigner?: string }) {
  const { manifest, inspection } = openPublicPackage(bytes, trust)
  if (trust.expectedSigner !== undefined && trust.expectedSigner !== manifest.signature.signer) throw new Error('signer-unexpected')
  return {
    mode: 'inventory-only', passportId: trust.subject, exporter: trust.exporter, signer: manifest.signature.signer,
    structureValid: inspection.structureValid, inventoryVerified: inspection.inventoryVerified,
    signatureValid: inspection.signatureValid, fileCount: manifest.inventory.length,
    notChecked: ['claims', 'transactions', 'chain inclusion', 'issuer authority', 'completeness'],
  }
}

function inspect(bytes: Buffer, options: CheckOptions) {
  instant(options.now)
  const { manifest, inspection, entries, contents } = openPublicPackage(bytes, options)
  if (manifest.exporter.role !== 'registry' || manifest.profiles?.length || manifest.genesis || manifest.selectedTip || manifest.sources.length) {
    throw new Error('Unsupported registry export scope or evidence')
  }
  if (!manifest.policyId || !policyPattern.test(manifest.policyId) || (options.policyId !== undefined && manifest.policyId !== options.policyId)) {
    throw new Error('Missing or unexpected policy reference')
  }
  const snapshots = manifest.completeness.snapshots
  const snapshot = snapshots[0]
  if (!snapshot || snapshots.length !== 1 || snapshot.source !== options.exporter || snapshot.scope !== snapshotScope ||
      !snapshotPattern.test(snapshot.snapshotId) || !Number.isSafeInteger(Number(snapshot.snapshotId.slice(4)))) {
    throw new Error('Invalid public snapshot declaration')
  }
  function take(path: string, category: InventoryEntry['category'], represents: string, representation?: string) {
    const entry = entries.get(path)
    const mediaType = category === 'transactions' ? 'application/octet-stream' : 'application/json'
    if (!entry || entry.category !== category || entry.mediaType !== mediaType || entry.represents !== represents ||
        entry.representation !== representation || entry.encrypted) throw new Error('Missing or inconsistent inventory metadata')
    entries.delete(path)
    return Buffer.from(contents.get(path)!)
  }

  const ref = readObject(take('authority/policy.json', 'authority', manifest.policyId), 1024)
  if (Object.keys(ref).length !== 1 || ref.policyId !== manifest.policyId) throw new Error('Invalid public policy reference')
  return { manifest, inspection, entries, take, snapshot }
}

type Package = ReturnType<typeof inspect>

// A BUMP and a root independently obtained for the same height are both
// required. No roots, header sources or proof services are discovered online.
function inclusion(txid: string, options: CheckOptions) {
  const proof = options.proofs?.[txid]
  if (proof === undefined) return { status: 'unknown', reason: 'no-merkle-proof' }
  if (proof.length > 131072 || proof.length % 2 || !/^[0-9a-f]+$/.test(proof)) throw new Error('Invalid BUMP encoding')
  const path = MerklePath.fromHex(proof)
  if (path.toHex() !== proof || !path.path[0]?.some(leaf => leaf.txid && leaf.hash === txid && leaf.offset > 0)) {
    throw new Error('Invalid or unrelated Merkle proof')
  }
  const root = path.computeRoot(txid)
  const blockHeight = path.blockHeight
  const trusted = options.roots?.[String(blockHeight)]
  if (!trusted) return { status: 'unknown', blockHeight, reason: 'no-trusted-root' }
  if (trusted !== root) throw new Error('Merkle proof does not match the trusted root')
  return { status: 'pass', blockHeight }
}

function inspectAnchor(claim: SecuredClaim, pkg: Package, options: CheckOptions, txids: Set<string>) {
  const { entries, take, manifest } = pkg
  const prefix = `transactions/${claim.digest}/`
  const tx = [...entries.values()].find(entry => entry.path.startsWith(prefix) && entry.path.endsWith('.bin'))
  const absent = manifest.completeness.absent
  const declaredMissing = absent.includes(`Anchor transaction for ${claim.attestationId}`)
  if (!tx) {
    if (!declaredMissing) throw new Error('An absent anchor must be declared')
    return { commitment: 'unknown', inclusion: { status: 'unknown', reason: 'no-anchor-transaction' } }
  }
  const txid = tx.represents
  if (!txid || !hash.test(txid) || declaredMissing || !absent.includes(`Merkle proof for ${txid}`)) {
    throw new Error('Invalid anchor reference or contradictory completeness declaration')
  }
  const raw = take(prefix + txid + '.bin', 'transactions', txid)
  // Only the signed outputs are used. The export time supplies a parsing
  // timestamp and makes no assertion about when a transaction was broadcast.
  const anchor = readTrustedAnchor(claim, raw.toString('hex'), [options.exporter, ...(options.anchorKeys ?? [])], manifest.exportedAt)
  if (anchor.recordId !== txid || txids.has(txid)) throw new Error('Wrong or duplicate transaction identifier')
  txids.add(txid)
  for (const { outputIndex, lockingScript } of anchor.outputs) {
    const script = take(prefix + outputIndex + '.script', 'transactions', `${txid}:${outputIndex}`)
    if (script.toString('hex') !== lockingScript) throw new Error('Anchor script differs from transaction output')
  }
  return {
    anchor, commitment: 'pass', anchoredBy: anchor.anchoredBy, txid,
    outputIndices: anchor.outputs.map(o => o.outputIndex), inclusion: inclusion(txid, options),
  }
}

export async function checkArchive(bytes: Buffer, options: CheckOptions) {
  if (options.anchorKeys !== undefined) assertAnchorKeys(options.anchorKeys)
  for (const [key, root] of Object.entries(options.roots ?? {})) {
    if (!height.test(key) || !Number.isSafeInteger(Number(key)) || !hash.test(root)) throw new Error('Invalid trusted root')
  }
  const pkg = inspect(bytes, options)
  const { manifest, inspection, entries, take, snapshot } = pkg
  const claims: SecuredClaim[] = []
  for (const { category, sha256: digest } of manifest.inventory) {
    if (category !== 'native-claims' && category !== 'external-credentials') continue
    if (claims.length >= MAX_RECORDS) throw new Error('Too many claims')
    const representation = category === 'native-claims' ? native : epcis
    const attestationId = 'urn:sha256:' + digest
    const file = take(`${category}/${digest}.json`, category, attestationId, representation)
    const claim = await deriveClaim(file, representation, options.subject)
    if (claim.attestationId !== attestationId) throw new Error('Wrong claim identifier')
    const report = readObject(take(`reports/${digest}.json`, 'reports', attestationId), MAX_BODY)
    checkReport(report, claim, options.subject, manifest.exportedAt, manifest.policyId)
    claims.push(claim)
  }
  if (!claims.length || claims.length > Number(snapshot.snapshotId.slice(4))) throw new Error('Inconsistent snapshot size')
  const txids = new Set<string>()
  const anchors = claims.map(claim => inspectAnchor(claim, pkg, options, txids))
  if (entries.size) throw new Error('Unsupported or unbound inventory entry')
  if (Object.keys(options.proofs ?? {}).some(txid => !txids.has(txid))) throw new Error('Unrelated proof supplied')

  const findings = []
  const relatives = relatedClaims(claims)
  for (const [index, claim] of claims.entries()) {
    // Signed reports are observations. Check again with the reader's evidence.
    const { anchor, ...commitment } = anchors[index]!
    const result = await reassess(claim, options, relatives, false, anchor)
    const checks = Object.fromEntries(result.report.checks.map(({ name, status, reasonCode }) => [name, { status, reasonCode }]))
    const details = object(result.checks) ? result.checks : {}
    findings.push({
      attestationId: claim.attestationId, representation: claim.representation, subjects: claim.subjects,
      claimVerification: result.outcome, issues: result.issues, checks, issuerBinding: details.issuerBinding,
      correction: details.correction, possession: details.possession, ownership: details.ownership,
      productBinding: details.productBinding, itemParticipants: details.itemParticipants, relations: details.relations,
      anchor: commitment,
    })
  }
  return {
    structureValid: inspection.structureValid, inventoryVerified: inspection.inventoryVerified,
    signatureValid: inspection.signatureValid, exporter: options.exporter, passportId: options.subject,
    exportedAt: manifest.exportedAt, checkedAt: options.now, policyId: manifest.policyId,
    policyReferenceMatched: options.policyId === undefined ? null : true,
    completeness: {
      exporterDeclaration: snapshot, independentlyVerified: false,
      absent: inspection.declaredAbsent, withheld: inspection.declaredWithheld,
    },
    claims: findings,
  }
}

function mapping(path?: string): Record<string, string> | undefined {
  if (!path) return undefined
  const value = readObject(readFile(path), 1_048_576)
  if (Object.values(value).some(v => typeof v !== 'string' || !v)) throw new Error('Expected a map of non-empty strings')
  return value as Record<string, string>
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'inventory-only': { type: 'boolean' },
      'anchor-keys': { type: 'string' },
      passport: { type: 'string' }, exporter: { type: 'string' }, at: { type: 'string' }, policy: { type: 'string' },
      'issuer-keys': { type: 'string' }, roots: { type: 'string' }, proofs: { type: 'string' },
    },
  })
  if (positionals.length !== 1 || !values.passport || !values.exporter) {
    throw new Error('Usage: npm run check -- ARCHIVE.json --passport ID --exporter PUBLIC_KEY [--inventory-only]. See docs/offline.md for registry verification options.')
  }
  const trust = { subject: values.passport, exporter: values.exporter }
  const bytes = readFile(positionals[0]!, MAX_RESULT)
  if (values['inventory-only']) {
    if (Object.keys(values).some(name => !['passport', 'exporter', 'inventory-only'].includes(name))) {
      throw new Error('Inventory-only mode cannot evaluate claim or chain verification options')
    }
    process.stdout.write(JSON.stringify(checkInventory(bytes, trust), null, 2) + '\n')
    return
  }
  const dir = process.env.DPP_GS1_ARTEFACTS_DIR
  const result = await checkArchive(bytes, {
    ...trust, now: values.at ?? now(), policyId: values.policy,
    anchorKeys: values['anchor-keys'] === undefined ? undefined : JSON.parse(readFile(values['anchor-keys']).toString('utf8')),
    issuerKeys: mapping(values['issuer-keys']), roots: mapping(values.roots), proofs: mapping(values.proofs),
    schemaCheck: dir ? await loadSchema(dir) : undefined,
  })
  process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  if (result.claims.some(c => c.claimVerification === 'invalid' || c.claimVerification === 'unsupported' ||
      Object.values(c.checks).some(check => check.status === 'fail'))) process.exitCode = 1
  else if (result.claims.some(c => c.claimVerification === 'indeterminate')) process.exitCode = 2
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message.slice(0, 300) : 'Invalid evidence package'
    process.stderr.write(JSON.stringify({ error: message }) + '\n')
    process.exitCode = 1
  })
}
