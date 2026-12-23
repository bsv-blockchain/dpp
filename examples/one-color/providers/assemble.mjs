// Build two different installations. The public indexes get enrolment and
// synthetic header roots only. Only the observer receives the signed branch.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { previewVersions, setArchiveModes } from '../../../scripts/lib/one-color-archive.mjs'
import { readerFiles } from '../wallet/interop/sources.mjs'
import { hash, inventory, json, sha256 } from './integrity.mjs'
import { fixture, save } from './common.mjs'
import { template } from './assessment.mjs'
import { enrolment } from './packets.mjs'
import { restorePreviewProvider } from '../preview-1/provider.mjs'

const here = import.meta.dirname, root = resolve(here, '../../..')
const { values } = parseArgs({ options: { out: { type: 'string' } } })
const out = resolve(values.out ?? join(here, 'dist'))
const work = mkdtempSync(join(tmpdir(), 'provider-kits-'))
const reader = join(root, 'conformance/one-color')
const exercise = join(here, 'exchange.json')
const common = ['common.mjs', 'schedule.mjs', 'setup.mjs', 'README.md']
const metadata = ['LICENSE', 'NOTICE', 'PATENTS']
const copy = (from, to, files) => {
  for (const name of files) cpSync(join(from, name), join(to, name))
}
function pack(role) {
  const dir = join(work, role), kit = join(dir, 'kit')
  mkdirSync(kit, { recursive: true })
  copy(here, kit, common)
  copy(root, kit, metadata)
  copy(join(here, '../wallet/handover'), kit, ['integrity.mjs'])
  const operator = role === 'operator'
  const lock = json(operator ? join(here, '../wallet/handover/reference-lock.json') : join(reader, 'package-lock.json'))
  for (const [id, item] of Object.entries(lock.packages)) {
    if (id) assert(item.resolved?.startsWith('https://registry.npmjs.org/') && item.integrity?.startsWith('sha512-'), id)
  }
  const pkg = { name: 'dpp-1color-' + role, version: '1.0.0-preview.1', license: 'Apache-2.0',
    private: true, type: 'module', engines: { node: '>=22.19.0' }, dependencies: lock.packages[''].dependencies }
  for (const [id, version] of Object.entries(pkg.dependencies)) {
    const expected = previewVersions.get(id) ?? json(join(root, 'node_modules', id, 'package.json')).version
    assert.equal(expected, version, 'Review pins for ' + id)
  }
  lock.name = pkg.name
  lock.version = pkg.version
  lock.packages[''] = pkg
  save(join(kit, 'package.json'), pkg)
  save(join(kit, 'dependencies.json'), lock)
  save(join(kit, 'enrolment.json'), enrolment(json(exercise)))
  copy(root, kit, ['contracts/one-color/overlay.schema.json', 'contracts/one-color/overlay.yaml',
      'contracts/overlay.yaml', 'contracts/paginated-history.schema.json', 'contracts/publisher-policy.schema.json',
      'contracts/capabilities.schema.json', 'contracts/index-registration.schema.json', 'contracts/evidence-package.schema.json'])
  if (operator) {
    execFileSync('tsc', ['-p', here, '--outDir', kit], { cwd: root, stdio: 'inherit' })
    restorePreviewProvider(kit)
    copy(here, kit, ['operator.mjs', 'files.mjs'])
    const { name } = json(join(root, 'packages/dpp-overlay/package.json'))
    const version = previewVersions.get(name)
    save(join(kit, 'packages/dpp-overlay/package.json'), { name, version, type: 'module', private: true })
    copy(root, kit, ['packages/dpp-protocol/oneColor/expectations.schema.json'])
  } else {
    save(join(kit, 'declarations.example.json'), template())
    copy(here, kit, ['exchange.json', 'packets.mjs', 'prepare.mjs', 'observe.mjs', 'inspect.mjs',
      'check.mjs', 'assessment.mjs', 'policy.example.json'])
    copy(reader, join(kit, 'reader'), readerFiles.filter(name => !['peers.mjs', 'allocation.mjs'].includes(name)))
    // This preview shares the original wallet observer.
    cpSync(join(here, '../preview-1/allocation.mjs.txt'), join(kit, 'reader/allocation.mjs'))
    cpSync(join(here, 'transport.mjs'), join(kit, 'reader/peers.mjs'))
    copy(join(root, 'packages/dpp-protocol/test/oneColor/delivery'), kit, [
      'public/images/product-v1.webp', 'public/images/promotion.webp',
      'public/profiles/general.json', 'public/profiles/public.schema.json',
    ])
    cpSync(join(root, 'packages/dpp-protocol/test/oneColor/delivery/NOTICE'), join(kit, 'public/NOTICE'))
  }
  const files = inventory(kit)
  for (const name of Object.keys(files)) {
    assert(!/(^|\/)(node_modules|test|planning|\.git)\/|\.map$|\.sqlite|grant\.json|wheelset|epcis-(context|json-schema)-/.test(name), name)
    if (operator) assert(!/exchange\.json|^public\/|^reader\/|\.webp$/.test(name), name)
  }
  save(join(kit, 'manifest.json'), { format: 'dpp-provider-kit@1', role, fixture, files })
  setArchiveModes(kit, ['package.json', 'manifest.json', 'dependencies.json', 'enrolment.json',
    ...(operator ? ['packages/dpp-overlay/package.json'] : ['declarations.example.json', 'exchange.json'])])
  const [packed] = JSON.parse(execFileSync('npm', ['pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', dir],
    { cwd: kit, encoding: 'utf8' }))
  const archive = join(dir, packed.filename)
  execFileSync('tar', ['-xzf', archive, '-C', dir])
  assert.deepEqual(inventory(join(dir, 'package')), files)
  assert.equal(hash(join(dir, 'package/manifest.json')), hash(join(kit, 'manifest.json')))
  return [[packed.filename, readFileSync(archive)], [packed.filename + '.sha256', hash(archive) + '  ' + packed.filename + '\n']]
}

try {
  assert.equal(hash(exercise), fixture, 'Review the new signed fixture')
  const outputs = ['operator', 'observer'].flatMap(pack)
  mkdirSync(out, { recursive: true })
  for (const [name, bytes] of outputs) {
    const path = join(out, name)
    if (existsSync(path)) assert.equal(hash(path), sha256(bytes), 'Choose a fresh output directory')
  }
  for (const [name, bytes] of outputs) {
    const path = join(out, name)
    if (!existsSync(path)) writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' })
    console.log(sha256(bytes), path)
  }
} finally {
  rmSync(work, { force: true, recursive: true })
}
