import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { setArchiveModes } from '../../../scripts/lib/one-color-archive.mjs'
import { hash, inventory, sha256 } from '../wallet/handover/integrity.mjs'
import { discovery, save } from './field.mjs'
import { walletDigest } from './replay.mjs'

const { values } = parseArgs({ options: { out: { type: 'string' } } })
const here = import.meta.dirname, root = resolve(here, '../../..')
const out = resolve(values.out ?? join(here, 'dist'))
const work = mkdtempSync(join(tmpdir(), 'rice-kit-')), dir = join(work, 'rice')
const copy = (from, names) => {
  for (const name of names) cpSync(join(from, name), join(dir, name))
}
try {
  mkdirSync(dir)
  save(join(dir, 'package.json'), { name: 'dpp-1color-rice', version: '1.0.0-preview.1',
    private: true, type: 'module', license: 'Apache-2.0', engines: { node: '>=22.19.0' } })
  copy(root, ['LICENSE', 'NOTICE', 'PATENTS'])
  copy(here, ['README.md', 'WORKSHOP.md', 'pilot.mjs', 'field.mjs', 'run.mjs', 'replay.mjs', 'routes.mjs',
    ...['trial', 'observer', 'history', 'pack', 'lots', 'profile'].map(n => 'scenario/' + n + '.mjs'),
    'profile/binding.json', 'profile/product.schema.json',
    ...['item', 'lot-as-item', 'missing-lot', 'other-pack', 'zero-mass'].map(n => 'profile/vectors/' + n + '.json')])
  copy(join(here, '../wallet/handover'), ['integrity.mjs'])
  cpSync(join(root, 'conformance/one-color/allocation.mjs'), join(dir, 'scenario/allocation.mjs'))
  save(join(dir, 'discovery.example.json'), discovery())
  const files = inventory(dir)
  save(join(dir, 'manifest.json'), { format: 'dpp-rice-kit@1', walletDigest, files })
  setArchiveModes(dir, ['package.json', 'manifest.json', 'discovery.example.json'])
  const [packed] = JSON.parse(execFileSync('npm', ['pack', '--json', '--offline', '--ignore-scripts',
    '--pack-destination', work], { cwd: dir, encoding: 'utf8' }))
  const archive = join(work, packed.filename)
  execFileSync('tar', ['-xzf', archive, '-C', work])
  assert.deepEqual(inventory(join(work, 'package')), files)
  assert.equal(hash(join(work, 'package/manifest.json')), hash(join(dir, 'manifest.json')))
  mkdirSync(out, { recursive: true, mode: 0o700 })
  for (const [name, contents] of [[packed.filename, readFileSync(archive)],
    [packed.filename + '.sha256', hash(archive) + '  ' + packed.filename + '\n']]) {
    const path = join(out, name)
    if (existsSync(path)) assert.equal(hash(path), sha256(contents), 'Use a fresh output directory')
    else writeFileSync(path, contents, { flag: 'wx', mode: 0o600 })
    console.log(sha256(contents), path)
  }
} finally { rmSync(work, { recursive: true, force: true }) }
