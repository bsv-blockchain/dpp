// Run from a standalone copy of this directory or from the workspace.
// The launcher authenticates the inputs and compares results after the reader exits.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'

const { values } = parseArgs({ options: {
  archive: { type: 'string' }, recipient: { type: 'string' }, out: { type: 'string' }, offline: { type: 'boolean' },
} })
const source = import.meta.dirname
const archive = values.archive ?? join(source, '../../examples/one-color/dist/dpp-1color-handover-1.0.0-preview.1.tgz')
const archiveHash = '50a9816957b808959dd09f4f4831ce758850a3b1668143c9734ab936691240c3'
const grantHash = '5afa11e96c4b2e67a7bc046ea4376856cdaf2e8b8773e00fec6091c21d31d4c5'
const sha = data => createHash('sha256').update(data).digest('hex')
const json = path => JSON.parse(readFileSync(path))
function pinned(path, hash) {
  const raw = readFileSync(path)
  assert.equal(sha(raw), hash, 'Unexpected fixture digest for ' + path)
  return raw
}
const bytes = pinned(archive, archiveHash)
const grant = values.recipient === undefined ? undefined : pinned(values.recipient, grantHash)
const offline = values.offline ? ['--offline'] : []
const root = mkdtempSync(join(tmpdir(), 'dpp-interop-'))
const kit = join(root, 'package'), client = join(root, 'consumer'), hosts = join(root, 'hosts')
const inputs = join(root, 'data'), out = join(root, 'result'), observed = join(out, 'reports')
const node = process.execPath
const env = { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' }
if (env.DPP_GS1_ARTEFACTS_DIR) env.DPP_GS1_ARTEFACTS_DIR = resolve(env.DPP_GS1_ARTEFACTS_DIR)
if (env.XDG_CACHE_HOME) env.XDG_CACHE_HOME = resolve(env.XDG_CACHE_HOME)
const run = (cwd, command, args) => execFileSync(command, args, { cwd, env, stdio: 'inherit' })
const ci = cwd => run(cwd, 'npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', ...offline])

function provision() {
  writeFileSync(join(root, 'kit.tgz'), bytes)
  run(root, 'tar', ['-xzf', 'kit.tgz'])
  for (const name of readdirSync(source)) {
    if ((name.endsWith('.mjs') && name !== 'run.mjs') || ['package.json', 'package-lock.json'].includes(name)) {
      cpSync(join(source, name), join(client, name))
    }
  }
  ci(client)
  for (const name of ['package.json', 'packs', 'example/allocation/profiles']) {
    cpSync(join(kit, name), join(hosts, name), { recursive: true })
  }
  cpSync(join(kit, 'consumer-lock.json'), join(hosts, 'package-lock.json'))
  cpSync(join(source, 'adapter/provider.mjs'), join(hosts, 'provider.mjs'))
  ci(hosts)
  const cli = 'node_modules/@bsv/dpp-credentials/dist/gs1-artefacts-cli.js'
  run(hosts, node, [cli, 'fetch', ...offline])
  run(hosts, node, [cli, 'verify'])
  const cache = execFileSync(node, [cli, 'path'], { cwd: hosts, env, encoding: 'utf8' }).trim()
  for (const name of ['epcis-json-schema-2.0.1.json', 'epcis-context-2.0.1.jsonld']) {
    cpSync(join(cache, name), join(inputs, 'gs1', name))
  }
  cpSync(join(kit, 'example'), join(inputs, 'example'), { recursive: true, filter: name => !name.endsWith('.mjs') })
  for (const name of ['contracts/one-color/overlay.schema', 'contracts/paginated-history.schema',
    'fixtures/signed-alternatives', 'fixtures/replacement-spend', 'fixtures/synthetic-proofs', 'fixtures/synthetic-headers']) {
    cpSync(join(kit, name + '.json'), join(inputs, name + '.json'))
  }
  if (grant) writeFileSync(join(inputs, 'recipient.json'), grant, { mode: 0o600 })
  mkdirSync(observed, { recursive: true })
}

function compare() {
  const require = createRequire(join(client, 'package.json'))
  const Ajv = require('ajv/dist/2020.js')
  const ajv = new Ajv({ strict: true, ownProperties: true })
  require('ajv-formats')(ajv)
  const catalogue = json(join(kit, 'expected.json'))
  const excluded = ['historical-v1', 'historical-v2', 'replay']
  const ids = Object.keys(catalogue).filter(id => !excluded.includes(id) && (grant || !id.startsWith('recipient-')))
  assert.equal(ids.length, grant ? 57 : 53)
  assert.deepEqual(readdirSync(observed).sort(), ids.map(id => id + '.json').sort(), 'Unexpected report set')
  for (const schema of new Set(ids.map(id => catalogue[id].schema))) {
    ajv.addSchema(json(join(kit, 'schemas', schema + '.schema.json')), schema)
  }
  const reports = {}, errors = []
  for (const id of ids) {
    const path = join(observed, id + '.json')
    const value = json(path)
    const schema = catalogue[id].schema
    const valid = ajv.validate(schema, value)
    const match = isDeepStrictEqual(value, json(join(kit, 'reports', id + '.json')))
    reports[id] = { schema, valid, match, sha256: sha(readFileSync(path)) }
    if (!valid || !match) errors.push(id + (valid ? ' differs' : ' fails ' + schema + ' ' + ajv.errorsText()))
  }
  const control = json(join(kit, 'reports/replay.json')), network = json(join(out, 'network.json'))
  const comparisons = { recovered: network.observations.recovered, allocation: network.observations.allocation,
    appliedProofs: network.late, repeatedProofs: network.repeated }
  for (const [id, value] of Object.entries(comparisons)) {
    if (!isDeepStrictEqual(value, control[id])) errors.push('replay.' + id + ' differs')
  }
  const summary = { version: 1, node: process.version, archiveSha256: archiveHash,
    recipientSha256: grant ? grantHash : null, offline: !!values.offline,
    consumerLockSha256: sha(readFileSync(join(client, 'package-lock.json'))),
    dependencies: json(join(client, 'package.json')).dependencies, provider: 'reference-preview.1',
    excluded, reports, comparedReplayFields: Object.keys(comparisons), errors }
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
  if (values.out !== undefined) {
    mkdirSync(resolve(values.out))
    cpSync(out, resolve(values.out), { recursive: true, force: false, errorOnExist: true })
  }
  assert.deepEqual(errors, [], 'Interoperability failures')
  console.log(ids.length + ' independent reports matched. Four replay fields matched across both rebuilds.')
}

try {
  provision()
  run(client, node, ['--test', 'checks.test.mjs'])
  run(client, node, ['worker.mjs'])
  compare()
} finally {
  rmSync(root, { recursive: true, force: true })
}
