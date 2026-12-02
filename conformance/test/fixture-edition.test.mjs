import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { sha256 } from '../../scripts/lib/candidates.mjs'

test('the edition ZIP omits build metadata and detects a change to the pinned normative bytes', t => {
  const temp = mkdtempSync(join(tmpdir(), 'dpp-fixture-edition-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const bundle = join(temp, 'bundle')
  const editionPath = 'docs/implement/editions/v1-candidate/edition.json'
  const script = fileURLToPath(new URL('../../scripts/pack-fixture-edition.py', import.meta.url))
  mkdirSync(join(bundle, 'docs/implement/editions/v1-candidate'), { recursive: true })
  const governance = Buffer.from('Both independent implementations run every fixture.\n')
  const edition = Buffer.from(JSON.stringify({
    normativeSourceRevision: 'a'.repeat(40),
    normativeFilesSha256: sha256(Buffer.from(sha256(governance) + '  GOVERNANCE.md\n')),
    releaseSetSha256: 'b'.repeat(64),
  }))
  const entry = bytes => ({ bytes: bytes.length, sha256: sha256(bytes) })
  const manifest = {
    sourceState: 'committed', sourceRevision: '1'.repeat(40), assembledAt: '2026-12-01',
    releaseSetSha256: 'b'.repeat(64),
    files: { 'GOVERNANCE.md': entry(governance), [editionPath]: entry(edition) },
  }
  const save = () => writeFileSync(join(bundle, 'bundle-manifest.json'), JSON.stringify(manifest))
  const output = join(temp, 'edition.zip')
  const pack = () => execFileSync('python3', [script, bundle, output], { stdio: 'pipe' })
  writeFileSync(join(bundle, 'GOVERNANCE.md'), governance)
  writeFileSync(join(bundle, editionPath), edition)
  save()
  pack()
  const original = readFileSync(output)
  Object.assign(manifest, { sourceState: 'working-tree', sourceRevision: '2'.repeat(40), assembledAt: '2026-12-02' })
  save()
  pack()
  assert.deepEqual(readFileSync(output), original)

  const changed = Buffer.from('Different fixture scope.\n')
  writeFileSync(join(bundle, 'GOVERNANCE.md'), changed)
  assert.throws(pack, /differs from its recorded bytes/)
  manifest.files['GOVERNANCE.md'] = entry(changed)
  save()
  assert.throws(pack, /Normative files differ from the pinned edition/)
  assert.deepEqual(readFileSync(output), original)
})
