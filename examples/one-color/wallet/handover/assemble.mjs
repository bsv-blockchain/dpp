// Assemble from the current checkout, including uncommitted sources. Only
// the compiler's dependency closure and the listed data files enter the kit.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { previewVersions, setArchiveModes } from '../../../../scripts/lib/one-color-archive.mjs'
import { hash, inventory, json, sha256, verify } from './integrity.mjs'
import { pins, readerFiles, walletFiles } from '../interop/sources.mjs'
import { restorePreviewProvider } from '../../preview-1/provider.mjs'

const here = import.meta.dirname
const root = resolve(here, '../../../..')
const { values } = parseArgs({ options: {
  out: { type: 'string' }, check: { type: 'boolean' }, offline: { type: 'boolean' },
} })
const output = resolve(values.out ?? join(here, '../dist'))
const work = mkdtempSync(join(tmpdir(), 'wallet-pack-'))
const kit = join(work, 'kit')
const reference = join(kit, 'reference')
const control = join(kit, 'control')
const src = join(root, 'conformance/one-color')
const examples = 'packages/dpp-protocol/test/oneColor'
const grant = join(root, examples, 'delivery/grant.json')
const read = path => json(join(root, path, 'package.json'))
const save = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
const copy = (from, to, names) => {
  for (const name of new Set(names)) cpSync(join(from, name), join(to, name))
}

function checkLock(path) {
  const { packages } = json(path)
  for (const [id, item] of Object.entries(packages)) {
    if (!id) continue
    assert(item.resolved?.startsWith('https://registry.npmjs.org/') && item.integrity?.startsWith('sha512-'), id)
  }
  return packages['']
}

function emit(name, bytes) {
  const path = join(output, name)
  if (existsSync(path)) assert.equal(hash(path), sha256(bytes), 'Choose a fresh --out directory for a changed kit')
  else writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' })
  console.log(sha256(bytes), path)
}

try {
  const metadata = checkLock(join(here, 'reference-lock.json'))
  for (const [name, version] of Object.entries(metadata.dependencies)) {
    const expected = previewVersions.get(name) ?? read('node_modules/' + name).version
    assert.equal(expected, version, 'Review reference lock for ' + name)
  }
  const holder = checkLock(join(src, 'wallet/package-lock.json'))
  assert.deepEqual(holder.dependencies, json(join(src, 'wallet/package.json')).dependencies)
  mkdirSync(kit)
  save(join(kit, 'package.json'), { name: metadata.name, version: metadata.version,
    type: 'module', private: true, license: metadata.license, engines: metadata.engines })
  copy(root, kit, ['LICENSE', 'NOTICE', 'PATENTS'])
  copy(here, kit, ['README.md', 'DEVICE.md', 'transport.mjs', 'run.mjs', 'integrity.mjs', 'compare.mjs', 'results.mjs', 'expected.json'])
  execFileSync('tsc', ['-p', here, '--outDir', reference], { cwd: root, stdio: 'inherit' })
  restorePreviewProvider(reference, ['provider', 'writer', 'allocation'])
  const interop = join(reference, 'examples/one-color/wallet/interop')
  renameSync(join(interop, 'services.mjs'), join(interop, 'provider.mjs'))
  save(join(reference, 'package.json'), { ...metadata, private: true, type: 'module' })
  copy(here, reference, ['reference-lock.json'])
  const { name } = read('packages/dpp-overlay')
  const version = previewVersions.get(name)
  save(join(reference, 'packages/dpp-overlay/package.json'), { name, version, private: true, type: 'module' })
  copy(root, reference, [...Object.values(pins), 'contracts/overlay.yaml', 'contracts/one-color/overlay.yaml',
    ...['expectations', 'general-report', 'lot-binding', 'inspection-report', 'handover-report']
      .map(name => 'packages/dpp-protocol/oneColor/' + name + '.schema.json')])
  copy(join(root, examples), join(reference, examples), [
    'funded.json', 'allocation/sequence.json', 'allocation/profiles/profile-bundle.json',
    'allocation/profiles/example-rice-lot@2/binding.json', 'lot/profiles/profile-bundle.json',
    ...['binding', 'mass.schema', 'product.schema', 'vectors'].map(name => 'lot/profiles/example-rice-lot@1/' + name + '.json'),
    'delivery/NOTICE', 'delivery/expectations.json',
    ...['manifest.json', 'history.json', 'proofs.json', 'inspection/claim.json', 'inspection/source.json',
      'inspection/anchor.hex', 'inspection/anchor.proof', 'images/product-v1.webp', 'images/promotion.webp']
      .map(path => 'delivery/public/' + path),
  ])
  copy(src, control, [...readerFiles.filter(name => name !== 'allocation.mjs'), ...walletFiles, 'wallet/package.json'])
  // Keep the reviewed preview archive byte-identical across reader revisions.
  cpSync(join(here, '../../preview-1/allocation.mjs.txt'), join(control, 'allocation.mjs'))
  cpSync(join(src, 'wallet/package-lock.json'), join(control, 'wallet/control-lock.json'))

  const files = inventory(kit)
  const recipientSha256 = hash(grant)
  const restricted = hash(join(root, examples, 'photos/wheelset.webp'))
  for (const [path, item] of Object.entries(files)) {
    assert(!/(^|\/)(node_modules|planning|\.git|dist)\/|\.(sqlite|map)$|epcis-(context|json-schema)-/.test(path), path)
    assert(![recipientSha256, restricted].includes(item.sha256), path)
  }
  save(join(kit, 'manifest.json'), { format: 'dpp-wallet-handover@1', version: metadata.version, recipientSha256, files })
  setArchiveModes(kit)
  const [pack] = JSON.parse(execFileSync('npm', ['pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', work],
    { cwd: kit, encoding: 'utf8' }))
  const archive = join(work, pack.filename)
  execFileSync('tar', ['-xzf', archive, '-C', work])
  verify(join(work, 'package'), grant)
  if (values.check) {
    execFileSync(process.execPath, ['package/run.mjs', '--recipient=' + grant, '--out=results',
      ...(values.offline ? ['--offline'] : [])], { cwd: work, stdio: 'inherit' })
  }
  mkdirSync(output, { recursive: true })
  emit(pack.filename, readFileSync(archive))
  emit(pack.filename + '.sha256', hash(archive) + '  ' + pack.filename + '\n')
  emit(pack.filename.replace(/\.tgz$/, '-recipient.json'), readFileSync(grant))
} finally {
  rmSync(work, { recursive: true, force: true })
}
