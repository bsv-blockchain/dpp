// Entry point inside the private, extracted shutdown kit. Verify both
// input kits and work only in disposable copies.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { hash, inventory, verify } from './integrity.mjs'
import { assessRehearsal } from './assessment.mjs'
import { fresh, makePlan, read, same, save, walletDigest } from './protocol.mjs'

const { values } = parseArgs({ options: {
  out: { type: 'string' }, wallet: { type: 'string' }, recipient: { type: 'string' }, offline: { type: 'boolean' },
} })
assert(values.wallet && values.recipient && values.out, 'Supply --wallet, --recipient and --out')
const root = realpathSync(import.meta.dirname)
const out = resolve(values.out), parent = realpathSync(dirname(out))
assert(parent !== root && !parent.startsWith(root + sep) && !existsSync(out), 'Use a fresh directory outside the kit')
const manifest = read(join(root, 'manifest.json'))
assert(manifest.format === 'dpp-shutdown-kit@1' && manifest.walletDigest === walletDigest)
same({ ...inventory(root) }, manifest.files, 'Unexpected shutdown kit contents')
const wallet = resolve(values.wallet), grant = resolve(values.recipient)
assert(lstatSync(wallet).isFile() && hash(wallet) === walletDigest, 'Wrong wallet archive')
const scratch = mkdtempSync(join(tmpdir(), 'shutdown-trial-'))
const dir = join(scratch, 'package/reference')
const flags = values.offline ? ['--offline'] : []
const plan = makePlan()
let started = false
try {
  execFileSync('tar', ['-xzf', wallet, '-C', scratch])
  const checked = verify(join(scratch, 'package'), grant)
  const src = join(dir, 'conformance/one-color')
  // The reference already includes compiled peers and wire modules.
  // Use the verified source versions from the wallet's control installation.
  cpSync(join(scratch, 'package/control'), src, { recursive: true })
  renameSync(join(src, 'wallet/control-lock.json'), join(src, 'wallet/package-lock.json'))
  renameSync(join(dir, 'reference-lock.json'), join(dir, 'package-lock.json'))
  const to = join(dir, 'packages/dpp-protocol/test/oneColor/delivery/grant.json')
  cpSync(grant, to)
  assert.equal(hash(to), checked.recipientSha256)
  cpSync(join(root, 'overlay'), join(dir, 'packages/dpp-overlay/src'), { recursive: true, force: false, errorOnExist: true })
  cpSync(join(root, 'scenario'), join(dir, 'shutdown'), { recursive: true })
  cpSync(join(root, 'reader.mjs'), join(dir, 'shutdown/reader.mjs'))
  const env = { ...process.env, NODE_PATH: '', NODE_OPTIONS: '', npm_config_update_notifier: 'false' }
  delete env.DPP_WALLET_ENTRY
  if (env.DPP_GS1_ARTEFACTS_DIR) env.DPP_GS1_ARTEFACTS_DIR = resolve(env.DPP_GS1_ARTEFACTS_DIR)
  const options = { cwd: dir, env, stdio: 'inherit' }
  execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', ...flags], options)
  const cli = 'node_modules/@bsv/dpp-credentials/dist/gs1-artefacts-cli.js'
  env.DPP_GS1_ARTEFACTS_DIR = execFileSync(process.execPath, [cli, 'path'],
    { ...options, stdio: 'pipe', encoding: 'utf8' }).trim()
  execFileSync(process.execPath, [cli, 'fetch', ...flags], options)
  execFileSync(process.execPath, [cli, 'verify'], options)
  fresh(out)
  started = true
  save(join(out, 'plan.json'), plan)
  const raw = join(scratch, 'measured.json')
  execFileSync(process.execPath, ['shutdown/trial.mjs', scratch, raw, join(out, 'plan.json'),
    values.offline ? 'offline' : 'install'], options)
  const observations = { format: 'dpp-shutdown-observations@1', trial: plan.trial, runs: read(raw) }
  const result = assessRehearsal(plan, observations)
  save(join(out, 'observations.json'), observations)
  save(join(out, 'assessment.json'), result)
  console.log('Verified three shutdowns. Rehearsal only. Results in %s', out)
} catch (error) {
  if (started) save(join(out, 'failure.json'), { trial: plan.trial, when: new Date().toISOString() })
  throw error
} finally { rmSync(scratch, { recursive: true, force: true }) }
