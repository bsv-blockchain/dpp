import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { colorTopic } from '@bsv/color-permission-module'
import Ajv2020 from 'ajv/dist/2020.js'
import { catalogue } from '../../examples/one-color/volume/catalogue.mjs'
import { count, distribution, providerFiles, summarise, walletDigest } from '../../examples/one-color/volume/report.mjs'

const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const scope = ids => sha([...ids].sort())
const temp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'dpp-volume-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('the volume trial keeps signed histories and synthetic routes bounded separately', () => {
  for (const value of ['0', '-1', '1.5', '64e1', '1001', '001', '', '1 ', '1\n', 1]) {
    assert.throws(() => count(value, 1000))
  }
  assert.equal(count('1000', 1000), 1000)
  assert.equal(count('100000', 100000), 100000)
  assert.throws(() => count('100001', 100000))
})

test('nearest-rank latency statistics include the slowest observation and reject invalid durations', () => {
  const times = Array.from({ length: 100 }, (_, i) => 100 - i)
  assert.deepEqual(distribution(times), { count: 100, total: 5050, p50: 50, p95: 95, p99: 99, max: 100 })
  assert.equal(times[0], 100)
  for (const sample of [[], [-1], [Infinity], [NaN], ['10']]) assert.throws(() => distribution(sample))
})

test('the catalogue reopens both sides of the 64-asset boundary and rolls back a conflicting registration', t => {
  const dir = temp(t)
  const schema = JSON.parse(readFileSync(new URL('../../contracts/one-color/overlay.schema.json', import.meta.url)))
  const valid = new Ajv2020({ strict: true }).addSchema(schema).getSchema(schema.$id + '#/$defs/capabilities')
  const docs = []
  const api = { validCapabilities: doc => { docs.push(doc); return valid(doc) },
    wireVersion: 'dpp-1color-overlay@1', colorTopic, serviceFor: id => 'ls_color_' + id,
    colourScope: scope, discovery: 'tm_color' }
  const result = catalogue(65, api, dir)
  assert.equal(result.queriesMs.count, 65)
  assert(result.databaseBytes > 0)
  assert.equal(result.conflictingBatch, 'rolled-back')
  assert.deepEqual(docs.map(d => d.services.length), [64, 1])
  assert.equal(new Set(docs.flatMap(d => d.services)).size, 65)
  for (const doc of docs) {
    const ids = doc.services.map(name => name.slice('ls_color_'.length))
    assert.equal(doc.coverage, scope(ids))
    assert.deepEqual(doc.topics, ['tm_color', ...ids.map(id => 'tm_color_' + id)])
  }
  assert.throws(() => catalogue(65, api, dir), /reuse/)
  assert.throws(() => catalogue(1, { ...api, validCapabilities: () => false }, dir), /Invalid synthetic/)
})

// Deliberately synthetic unit inputs. These test the report arithmetic and
// consistency checks. Only the full exercise signs and replays the histories.
function observation() {
  const cases = [5, 1].map((length, i) => {
    const records = Array.from({ length }, (_, k) => ({ txid: sha([i, k]), height: 890000 + i * 5 + k,
      header: k === 4 ? 'none' : 'admitted', signedBytes: 1950, proofBytes: 75, beefBytes: 2033,
      passportMs: 2, colourMs: 3 }))
    const assetId = records[0].txid + '_0'
    const admitted = records.slice(0, 4).map(r => r.txid + ':0')
    return { records, assetId, readMs: 1, recovered: { assetId, records: records.map(r => r.txid),
      heights: records.map(r => r.height), admitted, spendable: i === 0 ? [] : [...admitted], fees: records.map(() => 2) } }
  })
  return { format: 'dpp-volume@1', walletDigest, node: process.version, assets: 2, routes: 1,
    cohorts: [{ scope: scope(cases.map(c => c.assetId)), cases, repaired: 0, retainedBytes: 21000,
      documentBytes: 597, signingMs: 5, retentionMs: 1, startupMs: 1, coldMs: 1, discoveryMs: 1, readyMs: 1,
      passportPullMs: 4, colourPullMs: 2, rebuildMs: 7, repeatPassportMs: 2, repeatColourMs: 1,
      independentReadMs: 2, controls: { missingService: 'unavailable', foreignPoint: 'absent',
        mismatchedService: 'rejected', duplicateGenesis: 'still-spent', withdrawnRoot: 'unverified',
        duplicatePull: 'unchanged', originalHosts: 'offline' } }],
    catalogues: [{ syntheticIds: 1, documents: 1, documentBytes: 441, largestBytes: 441, databaseBytes: 4096,
      buildMs: 1, reopenMs: 1, scanMs: 1, queriesMs: distribution([0.1]), conflictingBatch: 'rolled-back' }] }
}

test('the report separates paired submissions, deployment, terminal consumption and unsigned lookups', () => {
  const report = summarise(observation())
  const { signed } = report
  assert.equal(report.status, 'local-rehearsal')
  assert.equal(signed.pairedSubmissionsPerSecond, 200)
  assert.equal(signed.colourDeploymentMs.count, 2)
  assert.equal(signed.transactions, 6)
  assert.equal(signed.fixtureFeeSatoshis, 12)
  assert.equal(signed.retired, 1)
  assert.equal(signed.localUnspent, 1)
  assert.equal(signed.terminalHeadersReportingNone, 1)
  assert.equal(report.operatorCost, 'unmeasured')
  assert.equal(report.globalSpendability, 'unknown')
})

test('current reports require recorded consumption and exact replays before and after recovery', () => {
  const data = observation()
  data.format = 'dpp-volume@2'
  data.providerFiles = { ...providerFiles }
  const group = data.cohorts[0]
  const terminal = group.cases[0].records[4]
  Object.assign(group.controls, { duplicateRetirement: 'duplicate', recoveredRetirement: 'duplicate' })
  assert.throws(() => summarise(data))
  terminal.header = 'admitted'
  const report = summarise(data)
  assert.equal(report.format, 'dpp-volume-report@2')
  assert.deepEqual(report.providerFiles, providerFiles)
  assert.equal(report.signed.terminalHeadersReportingNone, 0)
  assert.equal(report.transactionDigest, summarise(observation()).transactionDigest)
  for (const field of ['duplicateRetirement', 'recoveredRetirement']) {
    group.controls[field] = 'admitted'
    assert.throws(() => summarise(data))
    group.controls[field] = 'duplicate'
  }
  data.providerFiles['packages/dpp-overlay/src/index.js'] = sha('changed')
  assert.throws(() => summarise(data))
  data.format = 'dpp-volume@1'
  terminal.header = 'none'
  delete group.controls.duplicateRetirement
  delete group.controls.recoveredRetirement
  assert.throws(() => summarise(data))
})

test('replay accepts both pinned provider builds and rejects mixed files', () => {
  const data = observation()
  const group = data.cohorts[0]
  data.format = 'dpp-volume@2'
  group.cases[0].records[4].header = 'admitted'
  Object.assign(group.controls, { duplicateRetirement: 'duplicate', recoveredRetirement: 'duplicate' })
  const previous = {
    'packages/dpp-overlay/src/index.js': '546ca741714143fa18a830292531779e7d845fdc47223676306007475e5720e3',
    'packages/dpp-overlay/experimental/oneColor/colour.js': 'a17d18c9bd7092b9e33ecdcdd02e54b888ad33088f4954fd2da5cdbf8a55022c',
  }
  data.providerFiles = { ...previous }
  assert.deepEqual(summarise(data).providerFiles, previous)
  data.providerFiles = { ...providerFiles, ...previous }
  assert.throws(() => summarise(data))
  data.providerFiles = { ...providerFiles }
  delete data.providerFiles['packages/dpp-overlay/src/sync.js']
  assert.throws(() => summarise(data))
})

test('replay rejects lost or substituted history, revived stock, false coverage and inconsistent measurements', () => {
  for (const edit of [
    (v, g) => { v.assets++ }, (v, g) => { g.scope = sha('different') },
    (v, g, a) => { a.records.pop() }, (v, g, a) => { a.recovered.records.reverse() },
    (v, g, a) => { a.recovered.spendable.push(a.assetId.replace('_', ':')) },
    (v, g, a) => { a.recovered.admitted.pop() }, (v, g, a) => { a.recovered.heights[0]++ },
    (v, g, a) => { a.records[4].header = 'admitted' }, (v, g, a) => { a.recovered.fees[0] = 1 },
    (v, g) => { g.controls.withdrawnRoot = 'verified' }, (v, g) => { g.controls.originalHosts = 'online' },
    (v, g) => { g.rebuildMs = 1 }, (v, g, a) => { a.records[0].colourMs = -1 },
    v => { v.catalogues[0].queriesMs.count++ }, v => { v.catalogues[0].conflictingBatch = 'committed' },
    v => { v.catalogues[0].documents++ }, v => { v.walletDigest = sha('other') },
  ]) {
    const report = observation()
    edit(report, report.cohorts[0], report.cohorts[0].cases[0])
    assert.throws(() => summarise(report))
  }
})

test('standalone replay checks the retained summary, refuses mixed options and protects previous runs', t => {
  const dir = temp(t)
  const run = (...args) => spawnSync(process.execPath, ['examples/one-color/volume/run.mjs', ...args], { encoding: 'utf8' })
  const write = (name, value) => writeFileSync(join(dir, name + '.json'), JSON.stringify(value))
  const data = observation()
  write('observations', data)
  write('summary', summarise(data))
  const replay = '--replay=' + dir
  assert.equal(run(replay).status, 0)
  assert.equal(run(replay, '--assets=2').status, 1)
  assert.equal(run('--out=' + dir).status, 1)
  data.cohorts[0].startupMs++
  write('observations', data)
  assert.equal(run(replay).status, 1)
})
