// Build or verify the reviewed public samples. Runtime and trust inputs are
// independent of the apps' existing v2 releases. This never calls a broadcaster.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { MerklePath } from '@bsv/sdk'
import { provisionGs1Artefacts } from '@bsv/dpp-credentials'
import { checkpoints } from '../../../packages/create-dpp-app/template/apps/api/src/one-color/snapshot.ts'

const { values } = parseArgs({ options: {
  offline: { type: 'boolean' }, out: { type: 'string' }, verify: { type: 'string' }, archive: { type: 'string' },
} })
assert(!(values.out && values.verify), 'Use --out or --verify separately')
if (values.out !== undefined) assert(values.out && !existsSync(values.out), 'Choose a new result directory')
const here = import.meta.dirname
const root = resolve(here, '../../..')
const reader = join(root, 'conformance/one-color')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const archive = readFileSync(values.archive ?? join(here, '../dist/dpp-1color-handover-1.0.0-preview.1.tgz'))
assert.equal(sha(archive), '50a9816957b808959dd09f4f4831ce758850a3b1668143c9734ab936691240c3',
  'Unexpected handover archive')
const source = values.verify === undefined ? undefined : resolve(values.verify)
const gs1 = await provisionGs1Artefacts({ offline: values.offline })
assert(gs1.ok, 'The pinned GS1 files are required')
const temp = mkdtempSync(join(tmpdir(), 'dpp-apps-'))
const data = join(temp, 'submission'), client = join(temp, 'reader'), result = join(temp, 'result')
const run = (cwd, command, args, extra = {}) => execFileSync(command, args, { cwd, stdio: 'inherit',
  env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '', DPP_GS1_ARTEFACTS_DIR: gs1.dir, ...extra } })

// Reconstruct a public submission from a retained publication and check
// everything again without either provider, writer or recipient wallet.
function restore(source) {
  mkdirSync(data)
  for (const [cut, pin] of Object.entries(checkpoints)) {
    const bytes = readFileSync(join(source, cut + '.json'))
    assert.equal(sha(bytes), pin, 'Changed ' + cut + ' snapshot')
    const { passports, handover, roots } = JSON.parse(bytes)
    const branches = passports.map(({ id, localUnit, evidence }) => ({ id, localUnit, ...evidence }))
    const retained = name => Buffer.from(handover.files['inspection/anchor.' + name], 'base64').toString()
    const anchorProof = retained('proof')
    const height = MerklePath.fromHex(anchorProof).blockHeight
    const policy = JSON.parse(readFileSync(join(temp, 'package/example/delivery/expectations.json')))
    roots[height] = policy.roots[height]
    writeFileSync(join(data, cut + '.json'), JSON.stringify({ branches, roots, anchor: retained('hex'), anchorProof }))
  }
}

try {
  writeFileSync(join(temp, 'approved.tgz'), archive)
  run(temp, 'tar', ['-xzf', 'approved.tgz', 'package/example'])
  for (const name of ['epcis-context-2.0.1.jsonld', 'epcis-json-schema-2.0.1.json']) {
    cpSync(join(gs1.dir, name), join(temp, 'package/gs1', name))
  }
  for (const name of readdirSync(reader)) {
    if (name.endsWith('.mjs') || ['package.json', 'package-lock.json'].includes(name)) {
      cpSync(join(reader, name), join(client, name))
    }
  }
  cpSync(join(here, 'publish.mjs'), join(client, 'publish.mjs'))
  run(client, 'npm', ['ci', '--ignore-scripts', '--no-fund', '--no-audit', ...(values.offline ? ['--offline'] : [])])
  mkdirSync(result)
  if (source) restore(source)
  else {
    run(root, 'npm', ['run', 'test', '-w', '@bsv/dpp-overlay', '--', 'test/oneColor/ecosystem.test.ts'],
      { DPP_1COLOR_OUTPUT: data })
    cpSync(join(data, 'exercise.json'), join(result, 'exercise.json'))
  }
  run(client, process.execPath, ['publish.mjs', data, result])
  for (const [name, pin] of Object.entries(checkpoints)) {
    assert.equal(sha(readFileSync(join(result, name + '.json'))), pin, 'Changed public export')
  }
  if (values.out) {
    mkdirSync(resolve(values.out))
    cpSync(result, resolve(values.out), { recursive: true, errorOnExist: true, force: false })
  }
  console.log('Both reviewed snapshots verified. Settlement and current spendability remain unknown.')
} finally {
  rmSync(temp, { recursive: true, force: true })
}
