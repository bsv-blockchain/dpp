import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { currentReleaseSet, releaseSetPath, sha256 } from '../../scripts/lib/candidates.mjs'
import { compatibilityMatrix, replaceMatrix } from '../../scripts/lib/compatibility.mjs'

const root = resolve(import.meta.dirname, '../..')
const current = currentReleaseSet(root)
const guide = 'docs/reference/release-sets.md'
const history = 'docs/reference/publication-history'
const registryManifest = 'services/dpp-registry/package.json'
const registryImage = 'release/registry-image.json'
const registryLock = 'services/dpp-registry/package-lock.json'
const read = (dir, path) => readFileSync(join(dir, path), 'utf8')

test('the checked-in matrix covers every package, image, contract and the current declaration', () => {
  const matrix = compatibilityMatrix(root, current)
  const { set, path } = current
  const starter = JSON.parse(read(root, 'packages/create-dpp-app/package.json'))
  for (const pkg of [...set.packages, starter]) assert.ok(matrix.includes(`${pkg.name}@${pkg.version}`))
  for (const image of set.images.own) {
    const reference = image.digest === 'unpublished' ? 'unpublished' : `${set.images.registry}/${image.name}@${image.digest}`
    assert.ok(matrix.includes(reference), reference)
  }
  for (const image of set.images.thirdParty) assert.ok(matrix.includes(`${image.repository}:${image.tag}@${image.digest}`))
  for (const pin of [path, sha256(read(root, path)), set.baseline, set.wire.overlayContract, set.wire.nativeClaim, set.wire.anchor,
    'attestation-registry/1', 'dpp-validator/1']) assert.ok(matrix.includes(pin), pin)
  const rows = matrix.split('\n').filter(line => line.startsWith('|'))
  const header = rows.findIndex(row => row.startsWith('| Component |'))
  assert.ok(header >= 0)
  for (const row of rows.slice(header, header + 2 + set.packages.length + 2 + set.images.thirdParty.length)) {
    assert.equal(row.split('|').length, 7, row)
  }
  const page = read(root, guide)
  assert.equal(replaceMatrix(page, matrix), page, 'run npm run docs:render')
  const stale = page.replace(set.images.thirdParty[0].digest, 'sha256:' + 'a'.repeat(64))
  assert.notEqual(stale, page)
  assert.equal(replaceMatrix(stale, matrix), page)
})

test('the matrix includes the independently published registry outside the npm release', () => {
  const matrix = compatibilityMatrix(root, current)
  const pkg = JSON.parse(read(root, registryManifest))
  assert.equal(pkg.private, true)
  assert.equal(current.set.images.own.some(image => image.name === pkg.name), false)
  assert.equal(current.set.packages.some(entry => entry.name === pkg.name || entry.directory === 'services/dpp-registry'), false)
  assert.match(matrix, /ghcr\.io\/bsv-blockchain\/dpp-registry@sha256:[0-9a-f]{64}/)
  const image = JSON.parse(read(root, registryImage))
  for (const value of [image.releaseSet, 'services/dpp-registry/Dockerfile', image.digest,
    image.sourceRevision, `/actions/runs/${image.rehearsalRun}`, `/actions/runs/${image.publicationRun}`]) assert.ok(matrix.includes(value), value)
  assert.doesNotMatch(matrix, /\/dpp-registry:/)
  assert.ok(matrix.includes('DPP Registry `' + image.version + '` (developer preview) | None | None | `registry` |'))
})

test('the generator refuses to rewrite outside a single marked section', () => {
  const page = read(root, guide)
  assert.throws(() => replaceMatrix('no markers', ''), /markers/)
  assert.throws(() => replaceMatrix(page + page, ''), /markers/)
  const shortened = replaceMatrix(page, 'edited')
  assert.ok(shortened.startsWith('# Release sets'))
  assert.ok(shortened.includes('## Use the current set'))
  assert.ok(shortened.includes('## Earlier sets'))
})

// A disposable release with a fixed publication source. Its later image pins
// legitimately change the declaration without changing the published archives.
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dpp-matrix-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { set, path } = current
  const files = new Set([path, set.selection, ...set.artefacts.map(a => a.path),
    ...set.packages.map(p => `${p.directory}/package.json`),
    'packages/create-dpp-app/package.json', 'packages/create-dpp-app/template/apps/api/package.json',
    registryManifest, registryLock, registryImage,
    releaseSetPath(root, JSON.parse(read(root, registryManifest)).dpp.releaseSet),
    releaseSetPath(root, JSON.parse(read(root, registryImage)).releaseSet)])
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    cpSync(join(root, file), join(dir, file))
  }
  const write = (file, value) => writeFileSync(join(dir, file), JSON.stringify(value))
  const revision = '1'.repeat(40)
  const planPath = `${history}/test-publication-plan.json`
  const plan = {
    releaseSet: set.releaseSet, selection: set.selection, selectionSha256: sha256(read(dir, set.selection)),
    candidates: set.packages.map(({ name, version }) => ({ name, version })),
    sourceRevision: revision, sourceState: 'committed', releaseSetSha256: '2'.repeat(64),
  }
  mkdirSync(join(dir, history), { recursive: true })
  const render = () => compatibilityMatrix(dir, currentReleaseSet(dir))
  return { dir, planPath, plan, write, render }
}

test('unpublished images never get a pull reference and a candidate has no invented revision', (t) => {
  const { render, write } = fixture(t)
  const updated = structuredClone(current.set)
  updated.images.own[0].digest = 'unpublished'
  write(current.path, updated)
  const matrix = render()
  assert.match(matrix, /unpublished/)
  assert.ok(!matrix.includes(`${updated.images.own[0].name}@`))
  assert.match(matrix, /No archived publication plan/)
})

test('the approved source and later declaration are distinct, and a mismatched plan is refused', (t) => {
  const { render, write, plan, planPath } = fixture(t)
  write(planPath, plan)
  const matrix = render()
  assert.ok(matrix.includes(plan.sourceRevision))
  assert.ok(matrix.includes(plan.releaseSetSha256))
  assert.ok(matrix.includes(sha256(read(root, current.path))))
  write(planPath, { ...plan, sourceState: 'working-tree' })
  assert.throws(render, /committed/)
  write(planPath, { ...plan, selectionSha256: 'a'.repeat(64) })
  assert.throws(render, /selection/)
  write(planPath, { ...plan, candidates: plan.candidates.slice(1) })
  assert.throws(render, /packages/)
})

test('a starter pin or standard contract cannot drift from the release set', (t) => {
  const { dir, write, render } = fixture(t)
  const path = 'packages/create-dpp-app/template/apps/api/package.json'
  const pkg = JSON.parse(read(dir, path))
  write(path, { ...pkg, dependencies: { ...pkg.dependencies, [current.set.packages[0].name]: 'latest' } })
  assert.throws(render, /starter/)
  write(path, pkg)
  writeFileSync(join(dir, 'contracts/registry.yaml'), 'info:\n  version: 9.9.9\n')
  assert.throws(render, /registry.yaml/)
})

test('npm executables come from the manifest for the declared package version', t => {
  const { dir, write, render } = fixture(t)
  const matrix = render()
  assert.match(matrix, /DPP Index \| `@bsv\/dpp-overlay@[^|]+ \| `dpp-index` \| `overlay` \|/)
  assert.match(matrix, /DPP Validator and profile library \| `@bsv\/dpp-profiles@[^|]+ \| `dpp-validator` \| `validator` \|/)
  assert.match(matrix, /@bsv\/dpp-credentials@[^|]+ \| `dpp-gs1-artefacts` \| None \|/)
  assert.match(matrix, /@bsv\/create-dpp-app@[^|]+ \| `create-dpp-app` \| None \|/)
  assert.match(matrix, /@bsv\/dpp-protocol@[^|]+ \| None \| None \|/)
  const path = 'packages/dpp-overlay/package.json'
  const pkg = JSON.parse(read(dir, path))
  write(path, { ...pkg, bin: { renamed: './dist/cli.js' } })
  assert.match(render(), /@bsv\/dpp-overlay@[^|]+ \| `renamed` \| `overlay` \|/)
  write(path, { ...pkg, version: '9.9.9' })
  assert.throws(render, /dpp-overlay/)
})

test('the registry preview refuses npm publication, unknown sets and dependency drift', t => {
  const { dir, write, render } = fixture(t)
  const pkg = JSON.parse(read(dir, registryManifest))
  const lock = JSON.parse(read(dir, registryLock))
  write(registryManifest, { ...pkg, private: false })
  assert.throws(render, /private/)
  write(registryManifest, pkg)
  const candidate = structuredClone(current.set)
  candidate.packages.push({ name: '@bsv/dpp-registry', directory: 'services/dpp-registry', version: pkg.version })
  write(current.path, candidate)
  assert.throws(render, /npm release/)
  write(current.path, current.set)
  write(registryManifest, { ...pkg, dpp: { ...pkg.dpp, releaseSet: 'dpp-release-1900-01' } })
  assert.throws(render, /release set/)
  write(registryManifest, { ...pkg, dependencies: { ...pkg.dependencies, '@bsv/dpp-protocol': 'latest' } })
  assert.throws(render, /@bsv\/dpp-protocol/)
  write(registryManifest, { ...pkg, version: '1.0.0-incorrect' })
  assert.throws(render, /lockfile/)
  write(registryManifest, pkg)
  lock.packages['node_modules/@bsv/dpp-profiles'].version = '0.0.0'
  write(registryLock, lock)
  assert.throws(render, /@bsv\/dpp-profiles/)
})

test('the registry publication needs valid image metadata and a known dependency set', t => {
  const { dir, write, render } = fixture(t)
  const image = JSON.parse(read(dir, registryImage))
  for (const change of [{ digest: 'latest' }, { sourceRevision: 'main' }, { publicationRun: null },
    { version: 'latest' }, { node: '>=22' }, { releaseSet: 'dpp-release-1900-01' },
    { repository: 'ghcr.io/example/other-service' }, { platforms: { amd64: image.platforms.amd64 } }]) {
    write(registryImage, { ...image, ...change })
    assert.throws(render, /registry/i)
  }
})

test('preparing the next source version leaves the published registry version and runtime intact', t => {
  const { dir, write, render } = fixture(t)
  const image = JSON.parse(read(dir, registryImage))
  const pkg = JSON.parse(read(dir, registryManifest))
  const lock = JSON.parse(read(dir, registryLock))
  const version = '9.9.9-dev.1'
  write(registryManifest, { ...pkg, version })
  lock.version = lock.packages[''].version = version
  write(registryLock, lock)
  const matrix = render()
  const published = matrix.split('\n').find(line => line.startsWith('| DPP Registry '))
  assert.ok(published.includes(image.version) && published.includes(image.digest))
  assert.ok(!published.includes(version))
  assert.match(image.node, /^\d+\.\d+\.\d+$/)
  assert.ok(matrix.includes('`services/dpp-registry/Dockerfile` | `' + image.node + '`'))
})

test('a later release can advance while the registry stays on its declared set', t => {
  const { dir, write, render } = fixture(t)
  const pkg = JSON.parse(read(dir, registryManifest))
  const previous = JSON.parse(read(dir, releaseSetPath(dir, pkg.dpp.releaseSet)))
  const next = structuredClone(current.set)
  next.releaseSet = 'dpp-release-9999-12'
  const protocol = next.packages.find(p => p.name === '@bsv/dpp-protocol')
  protocol.version = '9.9.9'
  const protocolPath = `${protocol.directory}/package.json`
  write(protocolPath, { ...JSON.parse(read(dir, protocolPath)), version: protocol.version })
  write(`release/${next.releaseSet}.json`, next)
  mkdirSync(join(dir, 'release/archive'), { recursive: true })
  write(`release/archive/${previous.releaseSet}.json`, { ...previous, status: 'superseded' })
  rmSync(join(dir, `release/${previous.releaseSet}.json`), { force: true })
  const starterPath = 'packages/create-dpp-app/package.json'
  const apiPath = 'packages/create-dpp-app/template/apps/api/package.json'
  const starter = JSON.parse(read(dir, starterPath))
  const api = JSON.parse(read(dir, apiPath))
  starter.dpp.releaseSet = next.releaseSet
  starter.dpp.packages[protocol.name] = api.dependencies[protocol.name] = protocol.version
  write(starterPath, starter)
  write(apiPath, api)
  const matrix = render()
  assert.ok(matrix.includes(`@bsv/dpp-protocol@${protocol.version}`))
  assert.ok(matrix.includes('earlier set `' + JSON.parse(read(dir, registryImage)).releaseSet + '`'))
  assert.match(matrix, /Verify compatibility before combining it with the current set/)
})
