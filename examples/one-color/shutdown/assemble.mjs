import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { setArchiveModes } from '../../../scripts/lib/one-color-archive.mjs'
import { hash, inventory, sha256 } from '../wallet/handover/integrity.mjs'
import { fieldLimits, same, save, template, walletDigest } from './protocol.mjs'

const { values } = parseArgs({ options: { out: { type: 'string' } } })
const here = import.meta.dirname, root = resolve(here, '../../..')
const out = resolve(values.out ?? join(here, 'dist'))
const scratch = mkdtempSync(join(tmpdir(), 'shutdown-build-'))
const dir = join(scratch, 'kit')
const copy = (from, names) => {
  for (const name of names) cpSync(join(from, name), join(dir, name))
}
try {
  mkdirSync(dir)
  save(join(dir, 'package.json'), { name: 'dpp-1color-shutdown', version: '1.0.0-preview.1',
    private: true, license: 'Apache-2.0', type: 'module', engines: { node: '>=22.19.0' } })
  copy(root, ['LICENSE', 'NOTICE', 'PATENTS'])
  copy(here, ['README.md', 'protocol.mjs', 'assessment.mjs', 'run.mjs', 'prepare.mjs', 'check.mjs',
    'reader.mjs', ...['trial', 'faults', 'origin', 'onward', 'platform', 'retention', 'readback'].map(n => 'scenario/' + n + '.mjs')])
  copy(join(here, '../wallet/handover'), ['integrity.mjs'])
  cpSync(join(here, '../providers/transport.mjs'), join(dir, 'scenario/transport.mjs'))
  const compiled = join(scratch, 'compiled')
  execFileSync('tsc', ['-p', here, '--outDir', compiled], { cwd: root, stdio: 'inherit' })
  for (const name of ['retention.js', 'retainedStates.js']) cpSync(join(compiled, name), join(dir, 'overlay', name))
  save(join(dir, 'declarations.example.json'), template())
  save(join(dir, 'limits.example.json'), fieldLimits)
  const files = inventory(dir)
  save(join(dir, 'manifest.json'), { format: 'dpp-shutdown-kit@1', walletDigest, files })
  setArchiveModes(dir, ['package.json', 'manifest.json', 'declarations.example.json', 'limits.example.json'])
  const [packed] = JSON.parse(execFileSync('npm', ['pack', '--offline', '--json', '--ignore-scripts',
    '--pack-destination', scratch], { cwd: dir, encoding: 'utf8' }))
  const archive = join(scratch, packed.filename)
  execFileSync('tar', ['-xzf', archive, '-C', scratch])
  same(inventory(join(scratch, 'package')), files, 'Archive contents changed')
  assert.equal(hash(join(scratch, 'package/manifest.json')), hash(join(dir, 'manifest.json')))
  mkdirSync(out, { recursive: true, mode: 0o700 })
  for (const [file, data] of [[packed.filename, readFileSync(archive)],
    [packed.filename + '.sha256', hash(archive) + '  ' + packed.filename + '\n']]) {
    const path = join(out, file)
    if (existsSync(path)) assert.equal(hash(path), sha256(data), 'Choose a fresh output directory')
    else writeFileSync(path, data, { flag: 'wx', mode: 0o600 })
    console.log(sha256(data), path)
  }
} finally { rmSync(scratch, { recursive: true, force: true }) }
