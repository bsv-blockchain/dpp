// Package a standalone, read-only device check. Never copy a trial directory.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { setArchiveModes } from '../../../../scripts/lib/one-color-archive.mjs'
import { hash, inventory, json, sha256 } from '../handover/integrity.mjs'
import { handover } from './field.mjs'
import { save } from './kit.mjs'

const here = import.meta.dirname
const root = resolve(here, '../../../..')
const sdk = join(root, 'node_modules/@bsv/sdk')
const { values } = parseArgs({ options: { out: { type: 'string' } } })
const output = resolve(values.out ?? join(here, 'dist'))
const work = mkdtempSync(join(tmpdir(), 'dpp-device-'))
const kit = join(work, 'kit')
const site = join(kit, 'physical/site')

function emit(name, bytes) {
  const path = join(output, name)
  if (existsSync(path)) assert.equal(hash(path), sha256(bytes), 'Use a new --out directory for a different kit')
  else writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' })
  console.log(sha256(bytes), path)
}

try {
  const expected = join(here, '../handover/expected.json')
  assert.equal(hash(expected), handover.expectedSha256, 'Review the new wallet handover first')
  const cases = Object.entries(json(expected)).flatMap(([suite, rows]) =>
    rows.map(({ id, steps, reviews, refusals, pulls }) => ({ suite, id, steps, reviews, refusals: refusals.length, pulls })))
  assert(cases.length === 19 && new Set(cases.map(c => c.id)).size === 19)
  const bundle = join(sdk, 'dist/umd/bundle.js')
  assert.equal(json(join(sdk, 'package.json')).version, '4.1.2')
  assert.equal(hash(bundle), '6b26e96ed237772136fdf9c8ff897adaf47fe0e71f8c29d22ffae4392bc97a82')
  mkdirSync(kit)
  save(join(kit, 'package.json'), { name: 'dpp-1color-physical', version: '1.0.0-preview.1', private: true,
    type: 'module', license: 'Apache-2.0', engines: { node: '>=22.19.0' } })
  save(join(kit, 'cases.json'), cases)
  for (const name of ['LICENSE', 'NOTICE', 'PATENTS']) cpSync(join(root, name), join(kit, name))
  cpSync(join(here, 'README.md'), join(kit, 'README.md'))
  cpSync(join(here, '../handover/integrity.mjs'), join(kit, 'handover/integrity.mjs'))
  for (const name of ['kit.mjs', 'field.mjs', 'views.mjs', 'prepare.mjs', 'capture.mjs', 'check.mjs',
    'site/index.html', 'site/style.css', 'site/manifest.json', 'site/app.mjs', 'site/probe.mjs']) {
    cpSync(join(here, name), join(kit, 'physical', name))
  }
  cpSync(bundle, join(site, 'sdk/bundle.js'))
  for (const file of ['LICENSE', 'NOTICE', 'PATENTS', 'THIRD_PARTY_NOTICES.md', 'LICENSES']) {
    cpSync(join(sdk, file), join(site, 'sdk', file), { recursive: true })
  }

  const files = inventory(kit)
  for (const name of Object.keys(files).filter(n => n.startsWith('physical/site/sdk/LICENSES/'))) {
    assert.match(name, /^physical\/site\/sdk\/LICENSES\/[^/]+\.txt$/)
  }
  save(join(kit, 'manifest.json'), { format: 'dpp-physical-kit@1', handover, files })
  setArchiveModes(kit, ['package.json', 'manifest.json', 'cases.json'])
  const [pack] = JSON.parse(execFileSync('npm', ['pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', work],
    { cwd: kit, encoding: 'utf8' }))
  const archive = join(work, pack.filename)
  execFileSync('tar', ['-xzf', archive, '-C', work])
  assert.deepEqual(inventory(join(work, 'package')), files)
  assert.equal(hash(join(work, 'package/manifest.json')), hash(join(kit, 'manifest.json')))
  mkdirSync(output, { recursive: true })
  emit(pack.filename, readFileSync(archive))
  emit(pack.filename + '.sha256', hash(archive) + '  ' + pack.filename + '\n')
} finally {
  rmSync(work, { recursive: true, force: true })
}
