/** The release guide's generated section. Reading it must work in a shallow checkout, offline. */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { releaseSetPath, sha256 } from './candidates.mjs'
import { SOURCE_REPOSITORY, UNPUBLISHED, pinnedReference, registryImage, thirdPartyReference } from './images.mjs'

const code = value => '`' + value + '`'
const coordinate = pkg => `${pkg.name}@${pkg.version}`
const pins = packages => packages.map(coordinate).sort().join(' ')
const components = {
  '@bsv/dpp-protocol': 'Protocol library',
  '@bsv/dpp-overlay': 'DPP Index',
  '@bsv/dpp-profiles': 'DPP Validator and profile library',
  '@bsv/dpp-credentials': 'Credentials library',
}

function executables({ name, bin }) {
  const commands = typeof bin === 'string' ? [name.split('/').at(-1)] : Object.keys(bin ?? {})
  return commands.sort().map(code).join(', ') || 'None'
}

// The npm plan describes the declaration at publication. Its digest can predate
// the operator image pins. Compare the package pins and selection independently.
function publication(root, set) {
  const dir = join(root, 'docs/reference/publication-history')
  const matching = readdirSync(dir).filter(name => name.endsWith('-publication-plan.json'))
    .map(name => ({ name, plan: JSON.parse(readFileSync(join(dir, name), 'utf8')) }))
    .filter(({ plan }) => plan.releaseSet === set.releaseSet)
  if (matching.length === 0) return 'No archived publication plan for this set.'
  if (matching.length !== 1) throw new Error(`Multiple publication plans for ${set.releaseSet}`)
  const [{ name, plan }] = matching
  if (plan.sourceState !== 'committed' || !/^[0-9a-f]{40}$/.test(plan.sourceRevision)) throw new Error(`${name} needs a committed source revision`)
  if (pins(plan.candidates) !== pins(set.packages)) throw new Error(`${name} packages differ from ${set.releaseSet}`)
  if (plan.selection !== set.selection || plan.selectionSha256 !== sha256(readFileSync(join(root, set.selection)))) {
    throw new Error(`${name} selection differs from ${set.releaseSet}`)
  }
  const source = `${SOURCE_REPOSITORY}/tree/${plan.sourceRevision}/spec`
  return `[${code(plan.sourceRevision)}](${source}) in the [approved npm plan](publication-history/${name}). Declaration SHA-256 ${code(plan.releaseSetSha256)}`
}

// The registry consumes a reviewed release. Its dependency pins can
// stay on an earlier set while the standard and npm packages move ahead.
function registryPreview(root, current) {
  const directory = 'services/dpp-registry'
  const read = file => JSON.parse(readFileSync(join(root, file), 'utf8'))
  const pkg = read(`${directory}/package.json`)
  const lock = read(`${directory}/package-lock.json`)
  const release = id => {
    const file = /^dpp-release-\d{4}-\d{2}(-[a-z0-9]+)?$/.test(id) && releaseSetPath(root, id)
    if (!file) throw new Error('Unknown registry release set')
    const set = id === current.releaseSet ? current : read(file)
    if (set.releaseSet !== id) throw new Error(`Registry release set identifier differs from ${file}`)
    return set
  }
  const id = pkg.dpp?.releaseSet
  const target = release(id)
  if (pkg.name !== 'dpp-registry' || pkg.private !== true ||
      [current, target].some(set => set.packages.some(p => p.name === pkg.name || p.directory === directory))) {
    throw new Error('The registry must be a private application outside the npm release packages')
  }
  const local = lock.packages?.['']
  if (!pkg.version || local?.name !== pkg.name || local.version !== pkg.version) {
    throw new Error('Registry name or version differs from its lockfile')
  }
  const pins = new Map([...target.packages, ...target.runtime.dependencies].map(p => [p.name, p.version]))
  for (const name of ['@bsv/dpp-protocol', '@bsv/dpp-profiles', '@bsv/dpp-credentials', '@bsv/sdk', 'mongodb']) {
    const version = pins.get(name)
    if (!version || pkg.dependencies?.[name] !== version || local.dependencies?.[name] !== version ||
        lock.packages[`node_modules/${name}`]?.version !== version) {
      throw new Error(`Registry must pin ${name} to the version in ${id}`)
    }
  }

  // A checkout can already target the next version while operators still
  // pull the previous release. Only the publication record describes that image.
  const image = registryImage(root)
  if (image.releaseSet !== id) {
    if (image.version === pkg.version) throw new Error('Registry dependency set changed without a new version')
    release(image.releaseSet)
  }
  const inputs = image.releaseSet === current.releaseSet
    ? code(image.releaseSet)
    : `the earlier set ${code(image.releaseSet)}. Verify compatibility before combining it with the current set`
  const platforms = Object.keys(image.platforms).sort().map(arch => code('linux/' + arch))
  const source = `${SOURCE_REPOSITORY}/tree/${image.sourceRevision}/${directory}`
  return {
    row: `| DPP Registry ${code(image.version)} (developer preview) | None | None | ${code('registry')} | ${code(image.reference)} |`,
    note: `DPP Registry uses the libraries from ${inputs}. The image was [tested](${SOURCE_REPOSITORY}/actions/runs/${image.rehearsalRun}) and [published](${SOURCE_REPOSITORY}/actions/runs/${image.publicationRun}) from [${code(image.sourceRevision)}](${source}). It has no npm distribution. [Run the preview](../operate/README.md#local-registry-demo) or [build from source](../operate/README.md#build-from-source).`,
    runtime: `| ${code(pkg.name)} | ${code(directory + '/Dockerfile')} | ${code(image.node)} | ${platforms.join(', ')} |`,
  }
}

export function compatibilityMatrix(root, { path, set }) {
  const read = file => readFileSync(join(root, file), 'utf8')
  const pinned = file => {
    const bytes = read(file)
    if (sha256(bytes) !== set.artefacts.find(entry => entry.path === file)?.sha256) {
      throw new Error(`${file} does not match its pin in ${path}`)
    }
    return bytes
  }
  const preview = registryPreview(root, set)
  const starter = JSON.parse(read('packages/create-dpp-app/package.json'))
  const api = JSON.parse(read('packages/create-dpp-app/template/apps/api/package.json'))
  if (starter.dpp.releaseSet !== set.releaseSet) throw new Error(`The starter targets another release set`)
  for (const { name, version } of set.packages) {
    if (starter.dpp.packages[name] !== version || api.dependencies[name] !== version) {
      throw new Error(`The starter must pin ${name}@${version}`)
    }
  }
  const { wire, images, runtime } = set
  const version = text => /^  version:\s*['"]?([\w.-]+)/m.exec(text)?.[1]
  const overlay = pinned('contracts/overlay.yaml')
  const core = /^x-dpp-core-version:\s*['"]?(\d+)/m.exec(overlay)?.[1]
  const registry = pinned('contracts/registry.yaml')
  const protocol = JSON.parse(pinned('contracts/registry-capabilities.schema.json')).allOf[1].properties.protocols.contains.properties
  const registryId = `${protocol.id.const}/${protocol.version.const}`
  const validatorId = JSON.parse(pinned('contracts/validator.schema.json')).$defs.contract.const
  if (!core || !version(overlay) || version(overlay) !== wire.overlayContract) throw new Error('Check the index contract and release set')
  if (!version(registry) || !registry.includes(`contract: { const: ${registryId} }`)) throw new Error('Check the registry contract and capability schema')
  if (!validatorId) throw new Error('The validator schema has no contract identifier')

  const lines = [
    '| Compatibility target | Value |',
    '|---|---|',
    `| Current declaration | ${code(path)} (${set.status}). SHA-256 ${code(sha256(read(path)))} |`,
    `| Standard at npm publication | ${publication(root, set)} |`,
    `| Conformance | ${code(set.baseline)} under ${code(set.selection)} |`,
    `| Wire formats | Record versions ${wire.records.map(r => code(r.version)).join(', ')}, report version ${code(wire.verificationReport)}, ${code(wire.nativeClaim)}, ${code(wire.anchor)}, ${code(wire.acceptanceRecord)} |`,
    `| Index | HTTP ${code(wire.overlayContract)}, core ${code(core)} |`,
    `| Validation service | ${code(validatorId)} |`,
    `| Registry contract | HTTP ${code(version(registry))}, ${code(registryId)} |`,
    `| Runtime | Node ${code(runtime.node)}. ${runtime.dependencies.map(dep => code(coordinate(dep))).join(', ')} |`,
    '',
    'Each row describes one component. When you run an image with Docker Compose, it already includes the code it needs. The npm columns are for developers using the code directly.',
    '',
    '| Component | npm package | npm executable | Compose service | Container image |',
    '|---|---|---|---|---|',
  ]
  for (const pkg of set.packages) {
    const manifest = JSON.parse(read(`${pkg.directory}/package.json`))
    if (coordinate(manifest) !== coordinate(pkg)) throw new Error(`Check the manifest for ${coordinate(pkg)}`)
    const image = images.own.find(entry => entry.package === pkg.name)
    const reference = image && image.digest !== UNPUBLISHED ? code(pinnedReference(images.registry, image.name, image.digest)) : UNPUBLISHED
    lines.push(`| ${components[pkg.name] ?? pkg.name} | ${code(coordinate(pkg))} | ${executables(manifest)} | ${image ? code(image.service) : 'None'} | ${image ? reference : 'None'} |`)
  }
  lines.push(`| App starter | ${code(coordinate(starter))} | ${executables(starter)} | None | None |`)
  lines.push(preview.row)
  for (const entry of images.thirdParty) {
    lines.push(`| ${entry.repository === 'mongo' ? 'MongoDB' : code(entry.repository)} (${entry.licence}) | None | None | ${code(entry.service)} | ${code(thirdPartyReference(entry))} |`)
  }
  lines.push('', preview.note, '', '| DPP image | Dockerfile | Node | Platforms |', '|---|---|---|---|')
  for (const image of images.own) {
    if (!set.packages.some(pkg => pkg.name === image.package)) throw new Error(`${image.name} names an unknown package`)
    lines.push(`| ${code(image.name)} | ${code(image.dockerfile)} | ${code(image.runtime.node)} | ${image.platforms.map(code).join(', ')} |`)
  }
  lines.push(preview.runtime)
  return lines.join('\n')
}

// Refuse ambiguous delimiters before touching the surrounding hand-written guide.
export function replaceMatrix(page, matrix) {
  const start = '<!-- compatibility:start -->'
  const end = '<!-- compatibility:end -->'
  const from = page.indexOf(start)
  const to = page.indexOf(end)
  if (from < 0 || to < from || page.lastIndexOf(start) !== from || page.lastIndexOf(end) !== to) {
    throw new Error('Expected a single ordered pair of compatibility markers in the release guide')
  }
  return page.slice(0, from + start.length) + '\n\n' + matrix + '\n\n' + page.slice(to)
}
