import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { PrivateKey } from '@bsv/sdk'
import {
  evidencePackageSigningKey, inspectEvidencePackage, manifestSigningPreimage, signEvidenceManifest,
  type EvidencePackageManifest, type PackageInspectionOptions,
} from '@bsv/dpp-protocol'
import { checkInventory } from '../src/check.js'
import { MAX_RESULT } from '../src/util.js'

interface Vector {
  id: string
  input: { manifest: EvidencePackageManifest, files_base64: Record<string, string>, options: PackageInspectionOptions }
  expected: {
    structure_valid: boolean, inventory_verified: boolean, signature_valid: boolean,
    failure_reasons: string[], preimage_hex: string,
  }
}

const file = new URL('../../../fixtures/vectors/dpp/evidence-package/v1.json', import.meta.url)
const vectors: Vector[] = JSON.parse(readFileSync(file, 'utf8')).vectors
const trust = {
  exporter: '025cbdf0646e5db4eaa398f365f2ea7a0e3d419b7e0330e39ce92bddedcac4f9bc',
  subject: 'urn:example:passport:1',
}
const envelope = ({ manifest, files_base64 }: Vector['input']) => Buffer.from(JSON.stringify({ manifest, files: files_base64 }))
const valid = vectors.find(v => v.id === 'valid-package')!.input
const cli = (path: string, ...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', 'src/check.ts', path, ...args], {
  encoding: 'utf8', env: { ...process.env, DPP_GS1_ARTEFACTS_DIR: '' },
})

for (const { id, input, expected } of vectors) {
  test('public evidence package vector ' + id, () => {
    const { manifest, files_base64: files, options } = input
    const contents = new Map(Object.entries(files).map(([path, value]) => [path, [...Buffer.from(value, 'base64')]]))
    const result = inspectEvidencePackage(manifest, contents, options)
    assert.equal(Buffer.from(manifestSigningPreimage(manifest)).toString('hex'), expected.preimage_hex)
    assert.equal(result.structureValid, expected.structure_valid)
    assert.equal(result.inventoryVerified, expected.inventory_verified)
    assert.equal(result.signatureValid, expected.signature_valid)
    assert.deepEqual(result.failures.map(f => f.reason), expected.failure_reasons)

    // The vector's trust inputs stay outside the archive. Its explicit signer
    // pin can narrow the independent exporter check, never replace it.
    const run = () => checkInventory(envelope(input), {
      ...trust, subject: options.expectedPassportId ?? trust.subject, expectedSigner: options.expectedSigner,
    })
    if (expected.failure_reasons.length) assert.throws(run)
    else assert.equal(run().signer, options.expectedSigner)
  })
}

test('inventory mode enforces independent trust, public scope and the same file bounds', () => {
  assert.equal(vectors.length, 8)
  const archive = envelope(valid)
  assert.throws(() => checkInventory(archive, { ...trust, exporter: valid.manifest.signature.signer }), /exporter/)
  assert.throws(() => checkInventory(Buffer.alloc(MAX_RESULT + 1), trust), /too large/)
  const extra = structuredClone(valid)
  extra.files_base64['manifest.json'] = ''
  assert.throws(() => checkInventory(envelope(extra), trust), /Unsafe path/)
  const malformed = structuredClone(valid)
  malformed.files_base64['reports/report.json'] += '\n'
  assert.throws(() => checkInventory(envelope(malformed), trust), /base64/)
  const restricted = structuredClone(valid)
  restricted.manifest.disclosure.scope = 'all-tiers'
  assert.throws(() => checkInventory(envelope(restricted), trust), /public package/)
})

test('the CLI requires explicit inventory mode and never falls back from registry verification', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dpp-inventory-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'archive.json')
  writeFileSync(path, envelope(valid))
  const run = (...args: string[]) => cli(path, ...args)
  const pins = ['--passport', trust.subject, '--exporter', trust.exporter]
  const strict = run(...pins)
  assert.equal(strict.status, 1)
  assert.match(strict.stderr, /Unsupported registry export/)
  const chosen = run(...pins, '--inventory-only')
  assert.equal(chosen.status, 0, chosen.stderr)
  const report = JSON.parse(chosen.stdout)
  assert.equal(report.mode, 'inventory-only')
  assert.equal(report.signatureValid && report.inventoryVerified && report.structureValid, true)
  assert.equal(report.fileCount, 2)
  assert.deepEqual(report.notChecked, ['claims', 'transactions', 'chain inclusion', 'issuer authority', 'completeness'])
  assert.equal(report.claims, undefined)
  assert.equal(run('--inventory-only', '--passport', trust.subject).status, 1)
  assert.equal(run('--inventory-only', '--exporter', trust.exporter).status, 1)
  assert.equal(run(...pins, '--inventory-only', '--roots', path).status, 1)
})

test('the CLI accepts separately trusted former anchor keys only for transaction signatures', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dpp-rotation-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'rotated.json')
  const keys = join(dir, 'keys.json')
  const archive = JSON.parse(readFileSync(new URL('../fixtures/registry-archive-v1.json', import.meta.url), 'utf8'))
  const manifest: EvidencePackageManifest = archive.manifest
  const previous = manifest.exporter.id
  const key = PrivateKey.fromRandom()
  const exporter = key.toPublicKey().toString()
  manifest.exporter.id = manifest.completeness.snapshots[0]!.source = exporter
  const signer = evidencePackageSigningKey(key, manifest.passportId)
  manifest.signature.signer = signer.toPublicKey().toString()
  archive.manifest = await signEvidenceManifest(manifest, { sign: data => signer.sign(data).toDER() as number[] })
  writeFileSync(path, JSON.stringify(archive))
  const run = (expected: string, ...args: string[]) => cli(path, '--passport', manifest.passportId, '--exporter', expected, ...args)
  assert.match(run(exporter).stderr, /Unexpected anchoring key/)
  writeFileSync(keys, JSON.stringify([previous]))
  const result = run(exporter, '--anchor-keys', keys)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).claims[0].anchor.anchoredBy, previous)
  writeFileSync(keys, JSON.stringify([exporter]))
  assert.match(run(previous, '--anchor-keys', keys).stderr, /Unexpected exporter/)
  writeFileSync(keys, JSON.stringify([previous, previous]))
  assert.match(run(exporter, '--anchor-keys', keys).stderr, /distinct historical anchor keys/)
})
