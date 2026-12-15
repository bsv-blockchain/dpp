// From a built, lockfile-installed checkout, run npm run test:shutdown:editions.
// The parent holds the source snapshot. A fresh sibling reader gets one role's input on stdin.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { availableParallelism, tmpdir } from 'node:os'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { check, checkTrace, editions, losses, modes } from './check.mjs'
import { compile } from './compile.mjs'

process.umask(0o077)
const results = process.env.DPP_RESULTS ? resolve(process.env.DPP_RESULTS) : mkdtempSync(join(tmpdir(), 'dpp-editions-'))
const trace = join(results, 'transport.jsonl')
assert(!existsSync(trace))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const save = (name, data) => writeFileSync(join(results, name + '.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
const payloads = json('operator/payloads.json')
assert.deepEqual(Object.keys(payloads).sort(), [...editions].sort())
const stage = mkdtempSync(join(tmpdir(), 'dpp-deliveries-'))
const build = mkdtempSync('packages/dpp-overlay/.edition-')
const executable = join(build, 'shutdown', 'edition-reader.js')
const guard = new URL('./guard.mjs', import.meta.url).href
const env = { PATH: process.env.PATH, HOME: tmpdir(), TRACE: trace, TMPDIR: tmpdir(), CI: 'true' }
function launch(scope, args) {
  const cmd = [process.execPath, ...args]
  if (process.platform === 'darwin') {
    const rule = scope === 'reader' ? '(deny network*)' :
      '(deny network-outbound (remote ip "*:*"))(allow network-outbound (remote ip "localhost:*"))'
    cmd.unshift('/usr/bin/sandbox-exec', '-p', '(version 1)(allow default)' + rule)
  }
  return cmd
}
function baseline() {
  const [cmd, ...args] = launch('collect', ['node_modules/vitest/vitest.mjs', 'run', '--maxWorkers=1',
    '--pool=threads', '--no-cache', '--silent=true', ...['domain', 'shutdown', 'shutdown-links']
      .map(name => 'packages/dpp-overlay/test/' + name + '.test.ts')])
  const result = spawnSync(cmd, args, { timeout: 480_000, stdio: 'inherit', env: {
    ...env, SCOPE: 'collect', NODE_OPTIONS: '--import=' + guard,
    TRACE: join(results, 'base-transport.jsonl'), DPP_SHUTDOWN_REPORT: join(results, 'shutdown.json'),
    DPP_SHUTDOWN_LINKS_REPORT: join(results, 'links.json'),
  } })
  assert.equal(result.status, 0, 'Boundary, link or URL regression')
}
function collect() {
  const [cmd, ...args] = launch('collect', ['node_modules/vitest/vitest.mjs', 'run', '--maxWorkers=1',
    '--pool=threads', '--no-cache', '--silent=true', 'packages/dpp-overlay/test/editions.collect.test.ts'])
  const result = spawnSync(cmd, args, { timeout: 420_000, stdio: 'inherit', env: {
    ...env, SCOPE: 'collect', NODE_OPTIONS: '--import=' + guard, DPP_COLLECT: stage,
  } })
  assert.equal(result.status, 0, 'Collection failed')
}
function read(packet) {
  const [cmd, ...args] = launch('reader', ['--import', guard, executable])
  const bytes = JSON.stringify(packet)
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { timeout: 90_000, env: { ...env, SCOPE: 'reader' } })
    let out = '', err = ''
    proc.on('error', reject)
    proc.stdin.on('error', reject)
    proc.stderr.on('data', data => { err += data })
    proc.stdout.on('data', data => { out += data })
    proc.once('close', status => {
      try {
        assert.equal(status, 0, err.slice(0, 500))
        const response = JSON.parse(out)
        assert.equal(proc.pid, response.pid)
        resolve({ inputSha256: sha(bytes), ...response })
      } catch (error) { reject(error) }
    })
    proc.stdin.end(bytes)
  })
}

function delivery(s, edition, mode, loss) {
  const indexAvailable = loss !== 'index' && loss !== 'all'
  const { disposable, publisher, trust: pins, mandate } = s
  if (mode === 'wallet') return { mode, indexAvailable, input: {}, disposable }
  const roots = Object.fromEntries(Object.entries(s.roots).filter(([height]) => Number(height) <=
    (mode === 'publicPackage' ? 800003 : 800005)))
  if (mode === 'identifier') return { mode, input: s.replies[loss].identifier, ...(indexAvailable && { roots, pins }) }
  if (mode === 'publicPackage') return { mode, roots, pins, input: { envelope: s.envelope } }
  if (mode === 'replica') return { mode, roots, pins, input: s.copy }
  // A migration needs newly supplied facts. The historical declaration alone cannot supply them.
  const migrate = mode === 'replacement' && edition === 'general@1'
  return { mode, roots, pins, input: s.archive, disposable, mandate,
    ...(mode === 'replacement' && { publisher }), ...(migrate && { migration: payloads['general@2'] }) }
}

const scenarios = []
const controls = []
function faults(edition, snapshot) {
  const add = (name, mutate, rejected, decrypt = 0) => {
    const packet = structuredClone(delivery(snapshot, edition, 'replacement', 'all'))
    mutate(packet)
    controls.push({ edition, name, packet, rejected, decrypt })
  }
  add('missing-claim', p => { delete p.input.classes.claims }, 'Incomplete delivery')
  add('corrupt-profile', p => { p.input.classes.profiles = 'AA==' }, 'Changed retained class profiles')
  add('wrong-holder', p => { p.disposable = randomBytes(32).toString('hex') }, 'Wrong holder')
  add('unsigned-inventory', p => { p.input.manifest.receipts.at(-1).acknowledgedAt++ },
    'Untrusted recovery: inspection-3:digest, inspection-3:signature')
  add('wrong-headers', p => { p.roots = {} }, 'Untrusted state inclusion')
  add('missing-receipts', p => { delete p.input.classes.receipts }, 'Incomplete delivery')
  add('changed-headers', p => { p.roots[800003] = p.roots[800002] }, 'Untrusted state inclusion')
  add('unapproved-replica', p => {
    p.input.offeredReplica = p.mandate.checkpoints[0].policy.replica
    p.input.manifest.receipts[2] = p.input.manifest.receipts[1]
  }, 'Unapproved replica')
  add('bad-extension', p => { p.pins.extension.issuedAt = '2026-11-09T12:01:00Z' }, 'Invalid publisher extension')
  add('missing-mandate', p => { delete p.mandate.publisher }, 'Missing publisher mandate')
  add('conflicting-origin', p => {
    p.mandate.identifier = p.mandate.identifier.replace('id.gs1.org', 'other.example')
  }, 'Conflicting origin')
  add('omitted-tip', p => { p.proposedHistory = snapshot.expectedIds.slice(0, -1) }, 'Incomplete proposed history', 3)
  add('observed-spend', p => { p.observedSpend = 'ab'.repeat(32) }, 'Observed spent tip', 3)
  if (edition === 'general@1') {
    add('changed-carrier', p => {
      p.migration = JSON.stringify({ ...JSON.parse(p.migration), dataCarrier: 'BAT-0002' })
    }, 'Changed carrier', 3)
  }
}

async function run() {
  baseline()
  compile(build)
  collect()
  const snapshots = {}
  assert.deepEqual(readdirSync(stage).sort(), editions.flatMap(name => [name + '.json', name + '.pins']).sort())
  for (const edition of editions) {
    const credentials = json(join(stage, edition + '.pins'))
    const deliveryFile = json(join(stage, edition + '.json'))
    const snapshot = snapshots[edition] = { ...deliveryFile, ...credentials }
    const checkpoints = credentials.mandate.checkpoints
    assert.notEqual(checkpoints[0].policy.replica, checkpoints.at(-1).policy.replica)
    assert(snapshot.expectedIds.every(id => !Object.values(snapshot.roots).includes(id)))
    assert(!Object.hasOwn(snapshot.archive.manifest, 'checkpoints'))
    assert.equal(snapshot.expectedIds.length, 3)
    assert.deepEqual(snapshot.conflict, { exact: 3, fallback: 4, candidates: 2, selected: null })
    for (const loss of losses) for (const mode of modes) {
      scenarios.push({ edition, loss, mode, packet: delivery(snapshot, edition, mode, loss) })
    }
    faults(edition, snapshot)
  }
  rmSync(stage, { recursive: true })
  assert(!existsSync(stage))
  const pins = Object.fromEntries(Object.entries(snapshots).map(([edition, snapshot]) => {
    const { trust, roots, expectedIds, conflict, archive, mandate } = snapshot
    return [edition, { trust, roots, expectedIds, conflict, mandate, manifest: { ...archive.manifest, checkpoints: mandate.checkpoints }, payloadSha256: sha(payloads[edition]) }]
  }))
  assert.equal(new Set(Object.values(pins).map(p => p.expectedIds.at(-1))).size, editions.length)
  const tasks = [...scenarios, ...controls]
  const rows = []
  const failures = []
  let next = 0
  async function worker() {
    while (next < tasks.length && !failures.length) {
      const i = next++
      const { packet, edition, mode, loss, name, rejected, decrypt } = tasks[i]
      const label = [edition, mode, loss, name].filter(Boolean).join('/')
      try {
        const row = { edition, mode, loss, name, ...await read(packet) }
        if (name) {
          assert.equal(row.rejected, rejected)
          assert.deepEqual(row.method, { sign: 0, decrypt, fetch: 0 })
        } else check(row, snapshots[edition])
        rows[i] = row
        if ((i + 1) % 42 === 0) console.log('Read', i + 1, 'of', tasks.length)
      } catch (error) { failures.push(new Error(label, { cause: error })) }
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, availableParallelism()) }, worker))
  if (failures.length) throw new AggregateError(failures, 'Shutdown regression')
  assert.equal(rows.length, tasks.length)
  const events = readFileSync(trace, 'utf8').trim().split('\n').map(s => JSON.parse(s))
  const sockets = checkTrace(events, rows)
  const matrix = rows.slice(0, scenarios.length)
  assert.equal(matrix.length, 546)
  assert.equal(controls.length, 170)
  assert.equal(new Set(matrix.map(r => [r.edition, r.mode, r.loss].join('/'))).size, matrix.length)
  const summary = {
    format: 'dpp-shutdown-editions@1', node: process.version, platform: process.platform, arch: process.arch,
    lockSha256: sha(readFileSync('package-lock.json')), payloadsSha256: sha(readFileSync('operator/payloads.json')),
    sockets, editions, modes, losses, readers: matrix.length, distinctPackets: new Set(matrix.map(r => r.inputSha256)).size,
    controls: controls.length, snapshots: matrix.filter(r => r.snapshotComplete).length,
    continued: matrix.filter(r => r.report.continued).length, refused: matrix.filter(r => r.report.reason === 'profile-retired').length,
  }
  assert.equal(summary.continued, 42)
  assert.equal(summary.refused, 49)
  save('pins', pins)
  save('matrix', matrix)
  save('refusals', rows.slice(scenarios.length))
  save('summary', summary)
  console.log('Private local evidence written to', results)
}

try { await run() } finally {
  rmSync(stage, { recursive: true, force: true })
  rmSync(build, { recursive: true, force: true })
}
