// Build from selected release inputs only. No Git state, workspace links,
// registry publication, test imports or credentials are needed by the recipient.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { setArchiveModes } from '../../scripts/lib/one-color-archive.mjs'
import { hash, inventory, read, verify } from './compare.mjs'
import { buildReplay, consumer, root } from './packages.mjs'
import { exercise } from './run.mjs'

const { values } = parseArgs({ options: { offline: { type: 'boolean' } } })
const here = import.meta.dirname
const work = mkdtempSync(join(tmpdir(), '1color-build-'))
const kit = join(work, 'kit')
const packs = join(kit, 'packs')
const protocol = join(root, 'packages/dpp-protocol')
const grant = join(protocol, 'test/oneColor/delivery/grant.json')
const output = join(here, 'dist')
const lock = read(join(here, 'consumer-lock.json')).packages

function copy(from, path, destination = path) {
  const target = join(kit, destination)
  mkdirSync(dirname(target), { recursive: true })
  cpSync(join(from, path), target, { recursive: true })
}
function save(name, body) {
  writeFileSync(join(kit, name), JSON.stringify(body, null, 2) + '\n')
}
function unpack(file, cwd) {
  execFileSync('tar', ['-xzf', file, '-C', cwd])
  return join(cwd, 'package')
}

try {
  mkdirSync(packs, { recursive: true })
  assert.deepEqual(lock[''].dependencies, consumer.dependencies)
  assert.equal(lock[''].version, consumer.version)
  const version = lock['node_modules/@bsv/dpp-protocol'].version
  const reader = join(packs, 'reader.tgz')
  copyFileSync(join(protocol, 'oneColor/dist/bsv-dpp-protocol-' + version + '.tgz'), reader)
  renameSync(buildReplay(join(work, 'replay'), packs), join(packs, 'replay.tgz'))
  for (const [id, { resolved, integrity }] of Object.entries(lock)) {
    if (!id) continue
    assert(integrity?.startsWith('sha512-'), 'Missing integrity for ' + id)
    if (resolved.startsWith('https://registry.npmjs.org/')) continue
    assert(['file:packs/reader.tgz', 'file:packs/replay.tgz'].includes(resolved), id)
    const bytes = readFileSync(join(kit, resolved.slice(5)))
    assert.equal('sha512-' + createHash('sha512').update(bytes).digest('base64'), integrity,
      id + ' changed. Review the package and lock before issuing another handover.')
  }

  const source = unpack(reader, work)
  save('package.json', consumer)
  for (const name of ['README.md', 'RELEASE-NOTES.md', 'consumer-lock.json', 'expected.json',
    'run.mjs', 'compare.mjs', 'exercise.mjs', 'inputs.mjs', 'recovery.mjs', 'schemas']) copy(here, name)
  for (const name of ['signed-alternatives', 'replacement-spend', 'synthetic-headers', 'synthetic-proofs']) {
    copy(here, name + '.json', 'fixtures/' + name + '.json')
  }
  for (const name of ['LICENSE', 'NOTICE', 'PATENTS', 'examples/verify-passport.mjs',
    'contracts/overlay.yaml', 'contracts/one-color/overlay.yaml', 'contracts/one-color/overlay.schema.json',
    'fixtures/chain-v1.json', 'fixtures/chain-v2.json', 'fixtures/evidence-v1.json', 'fixtures/evidence-v2.json']) {
    copy(root, name)
  }
  copy(source, 'README.md', 'RULES.md')
  copy(source, 'example')
  copy(source, 'schemas/evidence-package.schema.json')
  for (const name of readdirSync(join(source, 'schemas'))) copy(source, 'schemas/' + name, 'contracts/' + name)
  for (const name of readdirSync(join(source, 'dist/oneColor'))) {
    if (name.endsWith('.schema.json')) copy(source, 'dist/oneColor/' + name, 'schemas/' + name)
  }
  // Expected reports are pinned by the reviewed catalogue. Refuse drift
  // before packaging, including differences in the synthetic recipient run.
  const reports = join(work, 'reports')
  const count = exercise(kit, { recipient: grant, offline: values.offline, out: reports })
  renameSync(reports, join(kit, 'reports'))
  const files = inventory(kit)
  const recipientSha256 = hash(grant)
  for (const [path, info] of Object.entries(files)) {
    assert(!/(^|\/)(planning|test|node_modules)\/|\.sqlite$|grant\.json$/.test(path), path)
    assert.notEqual(info.sha256, recipientSha256, path)
  }
  save('manifest.json', { format: 'dpp-1color-handover@1', version: consumer.version, recipientSha256, files })
  setArchiveModes(kit)
  const [packed] = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', work],
    { cwd: kit, encoding: 'utf8' }))
  const archive = join(work, packed.filename)
  const extracted = join(work, 'extracted')
  mkdirSync(extracted)
  verify(unpack(archive, extracted), grant)

  mkdirSync(output, { recursive: true })
  const name = packed.filename.replace(/\.tgz$/, '-recipient.json')
  const digest = hash(archive)
  copyFileSync(archive, join(output, packed.filename))
  writeFileSync(join(output, name), readFileSync(grant), { mode: 0o600 })
  writeFileSync(join(output, packed.filename + '.sha256'), digest + '  ' + packed.filename + '\n')
  console.log(count + ' pinned reports reproduced. Verified ' + Object.keys(files).length + ' files.')
  console.log(join(output, packed.filename), digest)
  console.log('Separate synthetic grant', join(output, name), recipientSha256)
} finally {
  rmSync(work, { recursive: true, force: true })
}
