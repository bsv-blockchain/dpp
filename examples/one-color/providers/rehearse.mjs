// Single-administrator rehearsal. Only this test driver can start or stop
// both installations. It never appears in either operator's distribution.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { json } from './integrity.mjs'
import { checkRefusals } from './refusals.mjs'
import { needsPacket, other, sites, steps } from './schedule.mjs'

const { values } = parseArgs({ options: { out: { type: 'string' }, offline: { type: 'boolean' } } })
const output = values.out && resolve(values.out)
if (output) mkdirSync(output, { mode: 0o700 })
const work = mkdtempSync(join(tmpdir(), 'provider-practice-'))
const at = (...parts) => join(work, ...parts)
const trial = (...parts) => at('trial', ...parts)
const run = (script, ...args) => execFileSync(process.execPath, [script, ...args], { cwd: work, stdio: 'inherit' })
const data = (file, object) => writeFileSync(file, JSON.stringify(object) + '\n', { mode: 0o600 })
const children = [], hosts = {}, endpoints = {}
const routes = {}
const node = process.execPath
if (process.env.DPP_GS1_ARTEFACTS_DIR) process.env.DPP_GS1_ARTEFACTS_DIR = resolve(process.env.DPP_GS1_ARTEFACTS_DIR)

function install(role, names) {
  const to = at(role)
  mkdirSync(to)
  execFileSync('tar', ['-xzf', at('dpp-1color-' + role + '-1.0.0-preview.1.tgz'), '-C', to])
  for (const name of names) run(join(to, 'package/setup.mjs'), '--out=' + at(name), ...(values.offline ? ['--offline'] : []))
}

async function start(name, script, ...args) {
  const child = spawn(node, [script, ...args], { cwd: work, stdio: ['pipe', 'pipe', 'inherit'],
    env: { PATH: process.env.PATH, DPP_GS1_ARTEFACTS_DIR: process.env.DPP_GS1_ARTEFACTS_DIR } })
  const exited = once(child, 'exit')
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  children.push({ child, exited })
  async function wait(prefix) {
    let timer
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('No response from ' + name + ' at ' + prefix)), 30000)
    })
    try {
      for (;;) {
        const { value, done } = await Promise.race([lines.next(), timeout])
        if (done) throw new Error(name + ' stopped while waiting for ' + prefix)
        if (value.startsWith(prefix)) return
      }
    } finally { clearTimeout(timer) }
  }
  await wait('READY ' + name + ' ')
  return async id => {
    child.stdin.write(id + '\n')
    await wait(id === 'finish' ? 'FINISHED ' + name : 'OK ' + id)
    if (id === 'finish') assert.equal((await exited)[0], 0)
  }
}

async function startFiles(site) {
  const root = at(site + '-files')
  const { fileHost } = await import(pathToFileURL(at(site, 'files.mjs')))
  const server = hosts[site] = await fileHost(root)
  return server.address().port
}

async function stopFiles(site) {
  const server = hosts[site]
  delete hosts[site]
  if (server) await new Promise(resolve => server.close(resolve))
}

const logDir = site => at('log-' + site)
async function connect(site, label) {
  endpoints[site] = json(join(logDir(site), label + '.json'))
  routes[site] = { ...endpoints[site], files: await startFiles(site) }
}

async function exercise() {
  const send = {}
  for (const site of sites) {
    mkdirSync(at(site + '-files'))
    cpSync(trial('public/NOTICE'), at(site + '-files/NOTICE'))
    send[site] = await start(site, at(site, 'operator.mjs'), '--site=' + site, '--plan=' + trial('plan.json'),
      '--out=' + logDir(site))
    await connect(site, 'open')
  }
  const observe = await start('observer', at('observer-app/observe.mjs'), '--trial=' + trial())
  for (const step of steps) {
    const { id, site, action } = step
    console.log('Checking', id)
    if (site === 'both') {
      await Promise.all([send.A(id), send.B(id), observe(id)])
      continue
    }
    if (site) {
      if (needsPacket(step) && action !== 'retry') {
        cpSync(trial('inbox', site, id + '.json'), join(logDir(site), 'inbox', id + '.json'))
      }
      if (action === 'resume') await delay(600)
      data(join(logDir(site), 'peer.json'), endpoints[other(site)])
      await send[site](id)
      // Files move to separate custodians only after the corresponding write or pull.
      const bundle = { claim: 'inspection', 'copy-claim': 'inspection', exit: 'exit', 'copy-exit': 'exit',
        'colour-proof': 'onward', interrupt: 'onward' }[id]
      if (bundle) cpSync(trial('public', bundle), at(site + '-files', bundle), { recursive: true })
      if (action === 'down') await stopFiles(site)
      if (['resume', 'blank'].includes(action)) await connect(site, id)
    }
    data(trial('routes.json'), routes)
    await observe(id)
  }
  await Promise.all([send.A('finish'), send.B('finish'), observe('finish')])
  for (const site of sites) cpSync(join(logDir(site), site + '.json'), trial(site + '.json'))
}

try {
  run(join(import.meta.dirname, 'assemble.mjs'), '--out=' + work)
  install('operator', sites)
  install('observer', ['observer-app'])
  run(at('observer-app/prepare.mjs'), '--out=' + trial())
  await exercise()
  const check = spawnSync(node, [at('observer-app/check.mjs'), '--trial=' + trial()], { encoding: 'utf8' })
  assert.equal(check.status, 2, check.stderr)
  const report = JSON.parse(check.stdout)
  assert.equal(report.mode, 'rehearsal')
  assert.equal(report.status, 'incomplete')
  assert(report.gaps.every(g => g.state === 'pending'))
  assert.equal(report.gaps.length, 56)
  await checkRefusals(at('observer-app'), trial())
  if (output) {
    for (const name of ['A', 'B', 'observer', 'witness', 'plan']) cpSync(trial(name + '.json'), join(output, name + '.json'))
    writeFileSync(join(output, 'assessment.json'), check.stdout, { mode: 0o600, flag: 'wx' })
  }
  console.log('Matched %d checkpoints. All independent observations remain pending.', report.checkpoints)
} finally {
  for (const { child, exited } of children) {
    if (child.exitCode === null) child.kill()
    await exited
  }
  await Promise.all(sites.map(stopFiles))
  rmSync(work, { recursive: true, force: true })
}
