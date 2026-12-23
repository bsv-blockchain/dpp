import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstatSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { hash, verify } from '../handover/integrity.mjs'
import { assessWorksheet, connection, devices, handover, hex } from './field.mjs'
import { openTrial, read, saveReport } from './kit.mjs'
import { compareViews } from './views.mjs'

const { values } = parseArgs({ options: Object.fromEntries(
  ['trial', 'kit', 'first', 'repeat', 'out'].map(name => [name, { type: 'string' }])) })
assert(values.trial && Object.values(values).every(v => v.trim()), 'Supply --trial and non-empty paths')

function replays(walletEntry) {
  if (!values.kit && !values.first && !values.repeat) return false
  assert(values.kit && values.first && values.repeat, 'Supply --kit, --first and --repeat together')
  const path = resolve(values.kit)
  const manifest = join(path, 'manifest.json')
  assert(lstatSync(manifest).isFile() && hash(manifest) === handover.manifestSha256, 'Wrong wallet handover')
  verify(path)
  let summary
  try {
    const json = execFileSync(process.execPath, [join(path, 'compare.mjs'),
      '--results=' + resolve(values.first), '--repeat=' + resolve(values.repeat)],
    { timeout: 30000, env: { PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'] })
    summary = JSON.parse(json)
  } catch { throw new Error('Wallet handover comparison failed') }
  assert(summary.complete === true && summary.manifestSha256 === handover.manifestSha256 && hex(summary.wallet),
    'Two complete external wallet runs are required for this check')
  assert(summary.wallet === walletEntry, 'Wallet entry does not match the worksheet')
  return true
}

const dir = resolve(values.trial)
const { config, cases } = openTrial(dir)
const worksheet = read(join(dir, 'worksheet.json'))
const { counts, jointObserved, gaps } = assessWorksheet(config, cases, worksheet)
const files = readdirSync(dir)
assert(files.every(n => ['site', 'trial.json', 'views', 'worksheet.json', 'desktop.json', 'mobile.json'].includes(n)),
  'Keep other files outside the trial')
const connections = {}
for (const device of devices) {
  const name = device + '.json'
  if (files.includes(name)) connections[device] = connection(config, device, read(join(dir, name)))
  if (connections[device]?.outcome !== 'ready') gaps.push({ check: device + '/connection',
    state: connections[device] ? 'blocked' : 'pending' })
}
const views = join(dir, 'views')
const names = readdirSync(views)
assert(names.length <= 15 && names.every(n => n.endsWith('.json')), 'Unexpected view files')
const captures = new Map(names.map(n => [n.slice(0, -5), read(join(views, n))]))
const missing = compareViews(config, captures)
for (const id of missing) gaps.push({ check: 'view/' + id, state: 'pending' })
const pairedReplays = replays(worksheet.walletEntrySha256)
if (!pairedReplays) gaps.push({ check: 'external-wallet-replays', state: 'pending' })
const status = gaps.some(g => g.state === 'failed') ? 'failed' :
  gaps.some(g => ['blocked', 'unsupported'].includes(g.state)) ? 'blocked' :
    gaps.length ? 'incomplete' : config.mode === 'physical' ? 'awaiting-independent-review' : 'rehearsal-only'
const report = { format: 'dpp-device-assessment@1', mode: config.mode, kit: config.kit,
  status, connections, pairedReplays, counts, jointObserved, views: captures.size, gaps }
if (values.out) saveReport(resolve(values.out), dir, report)
console.log(JSON.stringify(report, null, 2))
if (gaps.length) process.exitCode = 2
