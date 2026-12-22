import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { compare, suites } from './results.mjs'
import { hash, verify } from './integrity.mjs'

const { values } = parseArgs({ options: { offline: { type: 'boolean' }, out: { type: 'string' },
  suite: { type: 'string' }, recipient: { type: 'string' }, wallet: { type: 'string' } } })
const [major, minor] = process.versions.node.split('.').map(Number)
assert(major > 22 || major === 22 && minor >= 19, 'Use Node 22.19 or newer')
const root = realpathSync(import.meta.dirname)
const outside = path => path !== root && !path.startsWith(root + sep)
const selected = values.suite === undefined ? suites : [values.suite]
assert(selected.every(s => suites.includes(s)), 'Choose interop, editions, relationships or evidence')
const needsGrant = selected.some(s => s === 'interop' || s === 'evidence')
assert(!needsGrant || values.recipient, 'Supply --recipient for managed transfers and portable evidence')
assert(values.out, 'Choose a fresh --out directory')
const out = resolve(values.out)
assert(!existsSync(out) && outside(realpathSync(dirname(out))), 'Choose a fresh --out outside the kit')
let entry
if (values.wallet !== undefined) {
  entry = realpathSync(values.wallet)
  assert(outside(entry) && entry.endsWith('.mjs') && lstatSync(entry).isFile(), 'Use an external .mjs wallet entry')
}
const grant = values.recipient === undefined ? undefined : resolve(values.recipient)
const manifest = verify(root, grant)
const wallet = entry ? hash(entry) : 'supplied'
const work = mkdtempSync(join(tmpdir(), 'wallet-trial-'))
try {
  const dir = join(work, 'reference')
  cpSync(join(root, 'reference'), dir, { recursive: true })
  renameSync(join(dir, 'reference-lock.json'), join(dir, 'package-lock.json'))
  const env = { ...process.env, NODE_OPTIONS: '', NODE_PATH: '', npm_config_update_notifier: 'false' }
  delete env.DPP_WALLET_ENTRY
  if (entry) env.DPP_WALLET_ENTRY = entry
  else {
    const target = join(dir, 'conformance/one-color')
    cpSync(join(root, 'control'), target, { recursive: true })
    renameSync(join(target, 'wallet/control-lock.json'), join(target, 'wallet/package-lock.json'))
  }
  if (needsGrant) {
    const path = join(dir, 'packages/dpp-protocol/test/oneColor/delivery/grant.json')
    cpSync(grant, path)
    assert.equal(hash(path), manifest.recipientSha256)
  }
  const options = { cwd: dir, env, stdio: 'inherit' }
  if (env.DPP_GS1_ARTEFACTS_DIR) env.DPP_GS1_ARTEFACTS_DIR = resolve(env.DPP_GS1_ARTEFACTS_DIR)
  const flags = values.offline ? ['--offline'] : []
  execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', ...flags], options)
  const cli = 'node_modules/@bsv/dpp-credentials/dist/gs1-artefacts-cli.js'
  env.DPP_GS1_ARTEFACTS_DIR = execFileSync(process.execPath, [cli, 'path'],
    { ...options, stdio: 'pipe', encoding: 'utf8' }).trim()
  execFileSync(process.execPath, [cli, 'fetch', ...flags], options)
  execFileSync(process.execPath, [cli, 'verify'], options)

  for (const name of selected) {
    console.log('Starting %s with %s', name, entry ? 'the external adapter' : 'the supplied wallet')
    const script = name === 'interop' ? 'run' : 'editions'
    const args = ['relationships', 'evidence'].includes(name) ? ['--' + name] : []
    execFileSync(process.execPath, ['examples/one-color/wallet/interop/' + script + '.mjs',
      ...args, ...flags, '--out=' + join(work, name + '.json')], options)
  }
  const summary = compare(work, selected, wallet)
  mkdirSync(out, { mode: 0o700 })
  const save = (path, data) => writeFileSync(join(out, path), data, { flag: 'wx', mode: 0o600 })
  for (const name of selected) save(name + '.json', readFileSync(join(work, name + '.json')))
  save('summary.json', JSON.stringify(summary, null, 2) + '\n')
  console.log('Matched %d of %d suites. Local results in %s', selected.length, suites.length, out)
} finally {
  rmSync(work, { recursive: true, force: true })
}
