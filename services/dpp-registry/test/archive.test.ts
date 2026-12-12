import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { evidencePackageSigner, evidencePackageSigningKey, inspectEvidencePackage, inventoryEntry, signEvidenceManifest } from '@bsv/dpp-protocol'
import { LockingScript, MerklePath, PrivateKey, ProtoWallet, Transaction, UnlockingScript } from '@bsv/sdk'
import { buildScripts, readAnchor } from '../src/anchor.js'
import { createArchive, deriveClaim, epcis, type Archive } from '../src/archive.js'
import { checkArchive } from '../src/check.js'
import { MAX_RECORDS, sha256 } from '../src/util.js'
import { loadSchema } from '../src/verify.js'
import { key, record, scope, vector } from './archive-vector.js'

const bytes = (archive: Archive) => Buffer.from(JSON.stringify(archive))
const published = readFileSync(new URL('../fixtures/registry-archive-v1.json', import.meta.url))
const events = JSON.parse(readFileSync(new URL('../../../fixtures/vectors/dpp/epcis-lifecycle/v1.json', import.meta.url), 'utf8'))
const example = (): Archive => JSON.parse(published.toString())
const check = (archive: Archive) => checkArchive(bytes(archive), scope)
const entryAt = (archive: Archive, pattern: string) => archive.manifest.inventory.find(item => item.path.includes(pattern))!
const file = (archive: Archive, pattern: string) => Buffer.from(archive.files[entryAt(archive, pattern).path]!, 'base64')

function replace(archive: Archive, pattern: string, data: Buffer, newPath?: string, represents?: string) {
  const entry = entryAt(archive, pattern)
  delete archive.files[entry.path]
  Object.assign(entry, inventoryEntry(newPath ?? entry.path, entry.category, entry.mediaType, [...data]))
  if (represents) entry.represents = represents
  archive.files[entry.path] = data.toString('base64')
}

// The exporter may sign inaccurate claims or declarations. Re-signing separates
// semantic checks from detecting a corrupt download.
async function signed(archive: Archive) {
  const child = evidencePackageSigningKey(key, archive.manifest.passportId)
  archive.manifest = await signEvidenceManifest(archive.manifest, { sign: data => child.sign(data).toDER() as number[] })
  return archive
}

test('reproducible public vector, BRC-42 identity and exact files verify independently', async () => {
  const archive = await vector()
  assert.deepEqual(archive, example())
  const signer = evidencePackageSigner(scope.exporter, scope.subject)
  assert.notEqual(signer, scope.exporter)
  const files = new Map(Object.entries(archive.files).map(([path, data]) => [path, [...Buffer.from(data, 'base64')]]))
  const inspected = inspectEvidencePackage(archive.manifest, files, { expectedPassportId: scope.subject, expectedSigner: signer })
  assert.deepEqual(inspected.failures, [])
  assert.equal(file(archive, 'native-claims/').toString(), record().securedBytes)
  assert.deepEqual(JSON.parse(file(archive, 'authority/').toString()), { policyId: scope.policyId })
  const combined = [...files.values()].map(data => Buffer.from(data).toString()).join('\n')
  assert.doesNotMatch(combined, /private-submitter|private-intake|2026-09-06T00:00:00Z/)
  assert.ok(!combined.includes(key.toHex()))
  const report = JSON.parse(file(archive, 'reports/').toString())
  assert.equal(report.checkedAt, scope.now)
  assert.equal(report.policyId, scope.policyId)
  const now = '2026-12-13T00:00:00Z'
  const outcome = await checkArchive(published, { ...scope, now })
  assert.equal(outcome.checkedAt, now)
  assert.equal(outcome.signatureValid && outcome.inventoryVerified && outcome.structureValid, true)
  assert.equal(outcome.policyReferenceMatched, true)
  assert.equal(outcome.completeness.exporterDeclaration.completeForSnapshot, true)
  assert.equal(outcome.completeness.independentlyVerified, false)
  const row = outcome.claims[0]!
  assert.equal(row.claimVerification, 'verified')
  assert.equal(row.checks.nativeAttestationSignature?.status, 'pass')
  assert.equal(row.checks.anchorSignature?.status, 'pass')
  assert.equal(row.checks.anchorKeyDerivation?.status, 'pass')
  assert.equal(row.checks.anchorDigestAndMetadataBinding?.status, 'pass')
  assert.equal(row.checks.issuerAuthority?.status, 'unknown')
  assert.equal(row.checks.linkage?.status, 'unknown')
  assert.equal(row.anchor?.commitment, 'pass')
  assert.deepEqual(row.anchor?.outputIndices, [1])
  assert.equal(row.anchor?.inclusion.status, 'unknown')
})

test('unanchored evidence stays explicitly absent and cannot be presented as anchored', async () => {
  const archive = await createArchive([record()], 'seq-1', scope, key)
  const result = await checkArchive(bytes(archive), { ...scope, policyId: undefined })
  assert.equal(result.claims[0]?.anchor?.commitment, 'unknown')
  assert.equal(result.policyReferenceMatched, null)
  assert.ok(result.completeness.absent.some(item => item.includes(record().attestationId)))
  archive.manifest.completeness.absent = []
  await assert.rejects(check(await signed(archive)), /absent anchor/)
})

test('export refuses corrupted stored identities, projections, sequences and anchors', async () => {
  const row = record()
  for (const change of [
    { digest: 'f'.repeat(64) }, { attestationId: 'other' }, { subjects: ['other'] }, { sequence: 2 },
    { timestamp: scope.now }, { issuer: scope.exporter }, { tokenRecordId: undefined }, { securedBytes: row.securedBytes + ' ' },
  ]) {
    await assert.rejects(createArchive([{ ...row, ...change }], 'seq-1', scope, key))
  }
  await assert.rejects(createArchive([row], 'seq-1', { ...scope, subject: 'other' }, key), /native claim/)
  await assert.rejects(createArchive([row, row], 'seq-2', scope, key), /duplicate/)
  await assert.rejects(createArchive([row, { ...row, sequence: 2 }], 'seq-2', scope, key), /Duplicate/)
  await assert.rejects(createArchive(Array(MAX_RECORDS + 1).fill(row), 'seq-1000', scope, key), /too-large/)
  const anchored = record(true)
  anchored.anchor!.outputs[0]!.outputIndex = 0
  await assert.rejects(createArchive([anchored], 'seq-2', scope, key), /differs/)
})

test('the trusted key, passport, child signing key and policy have distinct checks', async () => {
  await assert.rejects(checkArchive(published, { ...scope, exporter: PrivateKey.fromRandom().toPublicKey().toString() }), /exporter/)
  await assert.rejects(checkArchive(published, { ...scope, subject: 'another-passport' }), /passport/)
  await assert.rejects(checkArchive(published, { ...scope, policyId: 'sha256:' + '0'.repeat(64) }), /policy/)
  await assert.rejects(checkArchive(published, { ...scope, now: '2026-02-30T12:00:00Z' }), /time-invalid/)
  const archive = example()
  archive.manifest.signature.signer = scope.exporter
  archive.manifest = await signEvidenceManifest(archive.manifest, { sign: data => key.sign(data).toDER() as number[] })
  await assert.rejects(check(archive), /signer-unexpected/)
  const changed = example()
  changed.manifest.completeness.withheld = []
  await assert.rejects(check(changed), /signature-invalid/)
})

test('unsafe, ambiguous, missing, duplicate and corrupt files fail before checking content', async () => {
  const dirty = example()
  const path = entryAt(dirty, 'native-claims/').path
  dirty.files[path] += '\n'
  await assert.rejects(check(dirty), /base64/)
  for (const unsafe of ['manifest.json', 'a/../b', '/root', 'c:\\test']) {
    const archive = example()
    archive.files[unsafe] = ''
    await assert.rejects(check(archive), /Unsafe/)
  }
  const duplicate = example()
  duplicate.manifest.inventory.push(entryAt(duplicate, 'reports/'))
  await assert.rejects(check(await signed(duplicate)), /Duplicate inventory/)
  const missing = example()
  delete missing.files[path]
  await assert.rejects(check(missing), /file-missing/)
  const unlisted = example()
  unlisted.files.extra = ''
  await assert.rejects(check(unlisted), /file-unlisted/)
  const corrupt = example()
  corrupt.files[path] = 'AA=='
  await assert.rejects(check(corrupt), /digest-mismatch/)
  const ambiguous = Buffer.from(published.toString().replace('"files":', '"files": {}, "files":'))
  await assert.rejects(checkArchive(ambiguous, scope))
  const version = example()
  Object.assign(version.manifest, { version: '2' })
  await assert.rejects(check(version), /manifest/)
})

test('a valid package signature cannot stand in for a claim signature or its metadata', async () => {
  const archive = example()
  const body = file(archive, 'native-claims/').toString().replace('fixture-issuer-key', 'another-issuer-key')
  const digest = sha256(body)
  replace(archive, 'native-claims/', Buffer.from(body), `native-claims/${digest}.json`, 'urn:sha256:' + digest)
  await assert.rejects(check(await signed(archive)), /native claim/)
  const altered = example()
  entryAt(altered, 'native-claims/').representation = epcis
  await assert.rejects(check(await signed(altered)), /metadata/)
  const wrongId = example()
  entryAt(wrongId, 'native-claims/').represents = 'urn:sha256:' + 'a'.repeat(64)
  await assert.rejects(check(await signed(wrongId)), /metadata/)
})

test('reports are checked for scope and recomputed independently of signed assertions', async () => {
  const archive = example()
  const report = JSON.parse(file(archive, 'reports/').toString())
  const authority = report.checks.find((c: { name: string }) => c.name === 'issuerAuthority')
  authority.status = 'pass'
  delete authority.reasonCode
  replace(archive, 'reports/', Buffer.from(JSON.stringify(report)))
  const checked = await check(await signed(archive))
  assert.equal(checked.claims[0]?.checks.issuerAuthority?.status, 'unknown')
  report.expectedSubject.passportId = 'another-passport'
  replace(archive, 'reports/', Buffer.from(JSON.stringify(report)))
  await assert.rejects(check(await signed(archive)), /verification report/)
})

test('re-signed false anchor metadata, altered transactions and script substitution fail', async () => {
  const script = example()
  replace(script, '.script', Buffer.from('51', 'hex'))
  await assert.rejects(check(await signed(script)), /differs/)
  const tx = example()
  const raw = file(tx, '.bin')
  raw[raw.length - 1] = raw.at(-1)! ^ 1
  replace(tx, '.bin', raw)
  await assert.rejects(check(await signed(tx)), /transaction identifier/)
  const index = example()
  entryAt(index, '.script').represents = record(true).anchor!.recordId + ':0'
  await assert.rejects(check(await signed(index)), /metadata/)
})

test('inclusion needs an actual txid path and the corresponding independently trusted block root', async () => {
  const txid = record(true).anchor!.recordId
  const path = new MerklePath(800000, [[{ offset: 0, hash: 'ab'.repeat(32) }, { offset: 1, hash: txid, txid: true }]])
  const roots = { '800000': path.computeRoot(txid) }
  const proofs = { [txid]: path.toHex() }
  const status = async (extra: object) => (await checkArchive(published, { ...scope, ...extra })).claims[0]?.anchor?.inclusion
  assert.equal((await status({ roots }))?.status, 'unknown')
  assert.equal((await status({ proofs }))?.status, 'unknown')
  assert.equal((await status({ proofs, roots: { '800001': roots['800000'] } }))?.status, 'unknown')
  assert.deepEqual(await status({ proofs, roots }), { status: 'pass', blockHeight: 800000 })
  await assert.rejects(status({ proofs, roots: { '800000': '00'.repeat(32) } }), /trusted root/)
  await assert.rejects(status({ proofs: { [txid]: path.toHex() + '00' }, roots }), /proof/)
  await assert.rejects(status({ proofs: { ['ab'.repeat(32)]: path.toHex() }, roots }), /Unrelated proof/)
  const unrelated = MerklePath.fromCoinbaseTxidAndHeight('ab'.repeat(32), 800000)
  await assert.rejects(status({ proofs: { [txid]: unrelated.toHex() }, roots }), /unrelated/)
})

test('EPCIS corrections are evaluated in scope and offline schema and authority gaps stay visible', async () => {
  const { input } = events.vectors.find((v: { id: string }) => v.id === 'error-declaration-applies')
  const texts: string[] = [input.claim, ...input.options.related.claims]
  const subject: string = JSON.parse(input.claim).bindings[0].passportId
  const rows = await Promise.all(texts.map(async (text, i) => ({
    ...await deriveClaim(Buffer.from(text), epcis, subject), sequence: i + 1, admission: record().admission,
  })))
  // A positive schema test double isolates correction handling from the licensed documents.
  const local = { ...scope, subject, schemaCheck: () => ({ status: 'pass' as const }) }
  const archive = await createArchive(rows, 'seq-3', local, key)
  const report = JSON.parse(file(archive, 'reports/' + rows[0]!.digest).toString())
  assert.equal(report.checks.find((c: { name: string }) => c.name === 'credentialStatus').status, 'fail')
  for (const row of rows) assert.equal(file(archive, 'external-credentials/' + row.digest).toString(), row.securedBytes)
  const result = await checkArchive(bytes(archive), local)
  assert.equal(result.claims[0]?.checks.credentialStatus?.reasonCode, 'x-declared-in-error')
  assert.deepEqual((result.claims[0]?.correction as { detail: { correctiveClaims: string[] } }).detail.correctiveClaims, [rows[2]!.attestationId])
  assert.equal(result.claims[2]?.checks.credentialStatus?.status, 'unknown')
  assert.equal(result.claims[0]?.checks.issuerAuthority?.status, 'unknown')
  const noSchema = await checkArchive(bytes(archive), { ...scope, subject })
  assert.equal(noSchema.claims[0]?.claimVerification, 'indeterminate')
  assert.equal(noSchema.claims[0]?.checks.schema?.status, 'unknown')
  await assert.rejects(createArchive(rows, 'seq-3', scope, key), /EPCIS claim/)
})

test('EPCIS completeness identifies absent source documents and distinguishes missing and withheld GS1 files', async () => {
  const { input } = events.vectors.find((v: { id: string }) => v.id === 'importer-signing-as-observer')
  const { bindings, source } = JSON.parse(input.claim)
  const subject: string = bindings[0].passportId
  const claim = await deriveClaim(Buffer.from(input.claim), epcis, subject)
  const row = { ...claim, sequence: 1, admission: record().admission }
  const missing = await createArchive([row], 'seq-1', { ...scope, subject }, key)
  const present = await createArchive([row], 'seq-1', { ...scope, subject, schemaCheck: () => ({ status: 'pass' }) }, key)
  assert.ok(missing.manifest.completeness.absent.includes('Original EPCIS document sha256:' + source.sourceDigest))
  assert.equal(missing.manifest.completeness.absent.filter(v => v.startsWith('GS1 ')).length, 2)
  assert.equal(present.manifest.completeness.withheld.filter(v => v.startsWith('GS1 ')).length, 2)
})

test('one EPCIS event carries all bound anchor outputs and checks offline for the second passport', async t => {
  const { input, expected } = events.vectors.find((v: { id: string }) => v.id === 'association-event-component-removed')
  const subject: string = expected.bound_passports[1]
  const claim = await deriveClaim(Buffer.from(input.claim), epcis, subject)
  const scripts = await buildScripts(claim, scope.exporter, new ProtoWallet(key))
  const tx = new Transaction()
  tx.addInput({ sourceTXID: 'f1'.repeat(32), sourceOutputIndex: 7, unlockingScript: new UnlockingScript() })
  for (const script of scripts) tx.addOutput({ satoshis: 1, lockingScript: LockingScript.fromHex(script.lockingScript) })
  const anchor = readAnchor(claim, tx.toHex(), scope.exporter, scope.now)
  const dir = process.env.DPP_GS1_ARTEFACTS_DIR
  const schemaCheck = dir ? await loadSchema(dir) : () => ({ status: 'pass' as const })
  const context = { ...scope, subject, schemaCheck }
  const archive = await createArchive([{ ...record(), tokenRecordId: undefined, ...claim, anchor }], 'seq-2', context, key)
  const { claims } = await checkArchive(bytes(archive), context)
  assert.deepEqual(claims[0]?.anchor?.outputIndices, [0, 1])
  assert.deepEqual(claims[0]?.subjects, expected.bound_passports)
  assert.equal(claims[0]?.checks.anchorDigestAndMetadataBinding?.status, 'pass')
  assert.equal(claims[0]?.checks.subjectBinding?.status, 'pass')
  assert.equal(claims[0]?.checks.schema?.status, 'pass')
  assert.equal(claims[0]?.checks.credentialStatus?.status, 'unknown')
  const tmp = mkdtempSync(join(tmpdir(), 'registry-check-'))
  t.after(() => rmSync(tmp, { force: true, recursive: true }))
  const path = join(tmp, 'event.json')
  writeFileSync(path, bytes(archive))
  const cli = spawnSync(process.execPath, [
    '--import', 'tsx', 'src/check.ts', path, '--passport', subject, '--exporter', scope.exporter,
  ], { encoding: 'utf8', env: { ...process.env, DPP_GS1_ARTEFACTS_DIR: '' } })
  assert.equal(cli.status, 2, cli.stderr)
  assert.equal(JSON.parse(cli.stdout).claims[0].checks.schema.status, 'unknown')
})

test('the standalone CLI needs independent trust inputs and no running registry', () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [
    '--import', 'tsx', 'src/check.ts', 'fixtures/registry-archive-v1.json', '--passport', scope.subject, ...args,
  ], { encoding: 'utf8', env: { ...process.env, DPP_GS1_ARTEFACTS_DIR: '' } })
  const checked = run('--exporter', scope.exporter, '--at', scope.now, '--policy', scope.policyId)
  assert.equal(checked.status, 0, checked.stderr)
  assert.equal(JSON.parse(checked.stdout).claims[0].anchor.commitment, 'pass')
  const missing = run()
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /Usage/)
})
