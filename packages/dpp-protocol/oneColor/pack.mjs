// Modified for the DPP app General Mainnet pilot.
// Build a private local preview without changing the published set or its dist/.
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { previewVersions, setArchiveModes } from '../../../scripts/lib/one-color-archive.mjs'
import { checkConsumer } from './check-consumer.mjs'

const here = import.meta.dirname
const protocol = resolve(here, '..')
const root = resolve(protocol, '../..')
const manifest = dir => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
const pkg = manifest(protocol)
const { devDependencies } = manifest(root)
const pilot = process.argv.includes('--admin-mainnet')
const preview = {
  name: pkg.name,
  version: pilot ? '0.0.0-1color.12.admin.6.general.3' : '0.0.0-1color.11',
  private: true,
  description: pilot ? 'Private DPP 1Color preview with an admin-only issuance and transfer pilot'
    : 'Local DPP protocol preview with offline General and lot 1Color readers',
  license: pkg.license,
  engines: pkg.engines,
  type: 'module',
  main: './dist/src/index.js',
  types: './dist/src/index.d.ts',
  exports: {
    '.': { types: './dist/src/index.d.ts', default: './dist/src/index.js' },
    './schemas/*': './schemas/*',
    './one-color': { types: './dist/oneColor/index.d.ts', default: './dist/oneColor/index.js' },
    './one-color/lot': { types: './dist/oneColor/lot.d.ts', default: './dist/oneColor/lot.js' },
    './one-color/portable': { types: './dist/oneColor/portable.d.ts', default: './dist/oneColor/portable.js' },
    './one-color/succession': { types: './dist/oneColor/succession.d.ts', default: './dist/oneColor/succession.js' },
    ...(pilot && { './one-color/direct': {
      types: './dist/oneColor/direct.d.ts', default: './dist/oneColor/direct.js',
    }, './one-color/wallet-policy': {
      types: './dist/oneColor/walletPolicy.d.ts', default: './dist/oneColor/walletPolicy.js',
    }, './one-color/issuer-authority': {
      types: './dist/oneColor/issuerAuthority.d.ts', node: './dist/oneColor/issuerAuthority.js',
    }, './one-color/direct-evidence': {
      types: './dist/oneColor/directEvidence.d.ts', node: './dist/oneColor/directEvidence.js',
    }, './one-color/repair': {
      types: './dist/oneColor/publicRepair.d.ts', node: './dist/oneColor/publicRepair.js',
    }, './one-color/sector': {
      types: './dist/oneColor/sector.d.ts', node: './dist/oneColor/sector.js',
    }, './one-color/mainnet-sample': {
      types: './dist/oneColor/mainnetSample.d.ts', default: './dist/oneColor/mainnetSample.js',
    }, './one-color/admin-mainnet': {
      types: './dist/oneColor/adminMainnet.d.ts', node: './dist/oneColor/adminMainnet.js',
    }, './one-color/admin-transfers': {
      types: './dist/oneColor/adminTransfers.d.ts', node: './dist/oneColor/adminTransfers.js',
    } }),
    './one-color/*.schema.json': './dist/oneColor/*.schema.json',
  },
  dependencies: {
    ...pkg.dependencies,
    ...(pilot && {
      '@bsv/color-permission-module': pkg.devDependencies['@bsv/color-permission-module'],
      '@bsv/wallet-toolbox-client': pkg.devDependencies['@bsv/wallet-toolbox-client'],
    }),
    '@bsv/templates': pkg.devDependencies['@bsv/templates'],
    '@bsv/dpp-profiles': previewVersions.get('@bsv/dpp-profiles'),
    '@bsv/dpp-credentials': previewVersions.get('@bsv/dpp-credentials'),
    ajv: devDependencies.ajv,
    'ajv-formats': devDependencies['ajv-formats'],
  },
}

const stage = mkdtempSync(join(tmpdir(), 'dpp-general-package-'))
const destination = join(here, 'dist')
const copy = (from, to, names) => {
  mkdirSync(to, { recursive: true })
  for (const name of names) copyFileSync(join(from, name), join(to, name))
}
try {
  const config = pilot ? join(here, 'tsconfig.admin-mainnet.json') : here
  execFileSync('tsc', ['-p', config, '--outDir', join(stage, 'dist')], { stdio: 'inherit' })
  writeFileSync(join(stage, 'package.json'), JSON.stringify(preview, null, 2) + '\n')
  copy(root, stage, ['LICENSE', 'NOTICE', 'PATENTS'])
  copy(here, stage, ['README.md'])
  if (pilot) copy(here, stage, ['ADMIN_MAINNET.md'])
  const dist = join(stage, 'dist/oneColor')
  copy(here, dist, ['general-report.schema.json', 'expectations.schema.json', 'lot-binding.schema.json',
    'inspection-report.schema.json', 'handover-report.schema.json'])
  const { lotReport, lotExpectations, lotApproval, allocationBinding, allocationExpectations } =
    await import(pathToFileURL(join(dist, 'lotSchemas.js')).href)
  const { allocationReport, componentReport } = await import(pathToFileURL(join(dist, 'successionSchemas.js')).href)
  for (const [name, contract] of Object.entries({
    'allocation-report': allocationReport, 'component-report': componentReport,
    'allocation-binding': allocationBinding, 'allocation-expectations': allocationExpectations,
  })) writeFileSync(join(dist, name + '.schema.json'), JSON.stringify(contract, null, 2) + '\n')
  writeFileSync(join(dist, 'lot-approval.schema.json'), JSON.stringify(lotApproval, null, 2) + '\n')
  writeFileSync(join(dist, 'lot-report.schema.json'), JSON.stringify(lotReport, null, 2) + '\n')
  writeFileSync(join(dist, 'lot-expectations.schema.json'), JSON.stringify(lotExpectations, null, 2) + '\n')
  const contracts = join(root, 'contracts')
  copy(contracts, join(stage, 'schemas'), readdirSync(contracts).filter(name => name.endsWith('.schema.json')))
  const example = join(stage, 'example')
  copy(here, example, ['bicycle.mjs', 'lot.mjs', 'handover.mjs', 'succession.mjs'])
  const allocation = join(protocol, 'test/oneColor/allocation')
  const bundle = join(example, 'allocation')
  copy(allocation, bundle, ['approval.json', 'assembly.json', 'sequence.json', 'combined.json', 'partial.json'])
  copy(join(allocation, 'profiles'), join(bundle, 'profiles'), ['profile-bundle.json'])
  const rice = join(bundle, 'profiles/example-rice-lot@2')
  copy(join(allocation, 'profiles/example-rice-lot@2'), rice, ['binding.json'])
  copy(join(protocol, 'test/oneColor/lot/profiles/example-rice-lot@1'), rice,
    ['mass.schema.json', 'product.schema.json', 'vectors.json'])
  // Only the public example and simulated trust inputs. Keep the recipient's
  // grant, private document and test wallet out of the archive.
  const delivery = join(protocol, 'test/oneColor/delivery')
  const output = join(example, 'delivery')
  copy(delivery, output, ['expectations.json', 'NOTICE'])
  for (const [dir, names] of [
    ['public', ['manifest.json', 'history.json', 'proofs.json']],
    ['public/profiles', ['general.json', 'public.schema.json']],
    ['public/inspection', ['anchor.hex', 'anchor.proof', 'claim.json', 'source.json']],
    ['public/images', ['product-v1.webp', 'promotion.webp']],
  ]) copy(join(delivery, dir), join(output, dir), names)
  cpSync(join(protocol, 'test/oneColor/lot'), join(example, 'lot'), { recursive: true })
  copy(join(protocol, 'test/oneColor'), example, [
    'trust.json', 'transactions.json', 'branches.json', 'acceptance.json', 'correction.json', 'findings.json', 'direct.json',
    'managed.json', 'delegated.json', 'exceptional-transfer.json', 'funded.json', 'model.json', 'lot.json', 'lot-approval.json',
    'replacement-trust.json', 'replacement-evidence.json',
  ])
  mkdirSync(destination, { recursive: true })
  setArchiveModes(stage)
  const [packed] = JSON.parse(execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', destination],
    { cwd: stage, encoding: 'utf8' }))
  const archive = join(destination, packed.filename)
  console.log(archive)
  if (process.argv.includes('--check')) checkConsumer(archive, root, pilot)
} finally {
  rmSync(stage, { recursive: true, force: true })
}
