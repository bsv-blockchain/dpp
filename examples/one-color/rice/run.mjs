// Verify both kits and install into a disposable copy. The field worksheet
// and any locally recorded answers are never input to the rehearsal.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { hash, inventory, verify } from './integrity.mjs'
import { fresh, read, save } from './field.mjs'
import { replay, walletDigest } from './replay.mjs'

const { values } = parseArgs({ options: {
  wallet: { type: 'string' }, out: { type: 'string' }, offline: { type: 'boolean' },
} })
assert(values.wallet && values.out, 'Supply --wallet and --out')
const root = realpathSync(import.meta.dirname)
const target = resolve(values.out), parent = realpathSync(dirname(target))
assert(parent !== root && !parent.startsWith(root + sep) && !existsSync(target), 'Choose a new directory outside the kit')
const manifest = read(join(root, 'manifest.json'))
assert(manifest.format === 'dpp-rice-kit@1' && manifest.walletDigest === walletDigest)
assert.deepEqual({ ...inventory(root) }, manifest.files, 'Changed rice kit')
const wallet = resolve(values.wallet)
assert(lstatSync(wallet).isFile() && hash(wallet) === walletDigest, 'Wrong wallet archive')
const work = mkdtempSync(join(tmpdir(), 'rice-rehearsal-'))
let started = false
try {
  const archive = join(work, 'wallet.tgz'), kit = join(work, 'package'), dir = join(kit, 'reference')
  cpSync(wallet, archive)
  assert.equal(hash(archive), walletDigest)
  execFileSync('tar', ['-xzf', archive, '-C', work])
  verify(kit)
  const client = join(dir, 'conformance/one-color')
  cpSync(join(kit, 'control'), client, { recursive: true })
  renameSync(join(client, 'wallet/control-lock.json'), join(client, 'wallet/package-lock.json'))
  renameSync(join(dir, 'reference-lock.json'), join(dir, 'package-lock.json'))
  for (const name of ['scenario', 'profile', 'routes.mjs']) cpSync(join(root, name), join(dir, 'rice', name), { recursive: true })
  const env = { ...process.env, NODE_OPTIONS: '', NODE_PATH: '', npm_config_update_notifier: 'false' }
  delete env.DPP_WALLET_ENTRY
  if (env.DPP_GS1_ARTEFACTS_DIR) env.DPP_GS1_ARTEFACTS_DIR = resolve(env.DPP_GS1_ARTEFACTS_DIR)
  const options = { cwd: dir, stdio: 'inherit', env }
  const flags = values.offline ? ['--offline'] : []
  execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', ...flags], options)
  const cli = 'node_modules/@bsv/dpp-credentials/dist/gs1-artefacts-cli.js'
  env.DPP_GS1_ARTEFACTS_DIR = execFileSync(process.execPath, [cli, 'path'],
    { ...options, stdio: 'pipe', encoding: 'utf8' }).trim()
  execFileSync(process.execPath, [cli, 'fetch', ...flags], options)
  execFileSync(process.execPath, [cli, 'verify'], options)
  fresh(target)
  started = true
  const file = join(work, 'observations.json')
  execFileSync(process.execPath, ['rice/scenario/trial.mjs', work, values.offline ? 'offline' : 'install', file], options)
  const report = read(file)
  const assessment = replay(report)
  save(join(target, 'observations.json'), report)
  save(join(target, 'assessment.json'), assessment)
  console.log('Both fictional histories checked. Rehearsal only. Results in %s', target)
} catch (error) {
  if (started) save(join(target, 'failure.json'), { when: new Date().toISOString() })
  throw error
} finally { rmSync(work, { recursive: true, force: true }) }
