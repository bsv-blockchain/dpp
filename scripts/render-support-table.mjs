#!/usr/bin/env node
/**
 * Render the supported entry points and the release guide's compatibility matrix.
 * Run with --check to check both without writing.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { currentReleaseSet } from './lib/candidates.mjs'
import { compatibilityMatrix, replaceMatrix } from './lib/compatibility.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const current = currentReleaseSet(root)
const { path, set } = current
const licences = JSON.parse(readFileSync(join(root, 'conformance', 'licences.json'), 'utf8'))
const deps = (pkg) => (licences.components.find((c) => c.name === pkg)?.dependencies ?? []).map((d) => `\`${d.name}\` ${d.range}`).join(', ') || 'none'
const browser = { unsupported: 'Unsupported', untested: 'Untested', supported: 'Plain data' }
const runtime = { node: `Node ${set.runtime.node}`, any: 'Any' }

const lines = []
lines.push('# Supported entry points')
lines.push('')
lines.push(`Generated from \`${path}\` in the documentation build for \`${set.releaseSet}\` (${set.status}). The [release guide](../reference/release-sets.md) explains how a consumer selects and verifies the matching artefacts.`)
lines.push('')
lines.push('| Package | Entry point | Kind | Runtime | Browser | Types | Side effects | Node built-ins | Carries |')
lines.push('|---|---|---|---|---|---|---|---|---|')
for (const pkg of set.packages) {
  for (const s of pkg.support ?? []) {
    const carries = s.kind === 'data' ? (s.carries ?? []).map((c) => `\`${c}\``).join(', ') : (pkg.carries ?? []).map((c) => `\`${c.includes('.') ? c : `${c}/`}\``).join(', ')
    lines.push(`| \`${pkg.name}\` ${pkg.version} | \`${s.entryPoint}\` | ${s.kind} | ${runtime[s.runtime]} | ${browser[s.browser]} | ${s.types ? 'Yes' : 'No'} | ${s.kind === 'module' ? (s.sideEffects ? 'Yes' : 'None') : 'None'} | ${s.kind === 'module' ? ((pkg.nodeBuiltins ?? []).map((b) => `\`${b}\``).join(', ') || 'none') : 'none'} | ${carries} |`)
  }
}
lines.push('')
// Not in the release set: a property of how one package reads its data, which a table row cannot say.
lines.push('`@bsv/dpp-profiles` reads its manifests and schemas from its own directory at run time, by a path computed from the profile identifier. A bundler or file tracer cannot see those reads, so a bundled deployment must include the data files, as [deploy it with a bundler](dpp-profiles.md#deploy-it-with-a-bundler) shows.')
lines.push('')
lines.push('## Runtime dependencies per package')
lines.push('')
lines.push('Source: `conformance/licences.json` in this checkout. For npm installations, use the [published versions](README.md#install-from-npm). See the [licence guide](../contribute/licence.md).')
lines.push('')
for (const pkg of set.packages) lines.push(`- \`${pkg.name}\` ${pkg.version}: ${deps(pkg.name)}`)
lines.push('')
lines.push('## Images')
lines.push('')
lines.push('The [compatibility matrix](../reference/release-sets.md#compatibility-matrix) lists the npm packages, service contracts and image digests for the [operator preset](../operate/README.md). See [package installation](README.md) for candidate checks.')
lines.push('')

const guide = 'docs/reference/release-sets.md'
const results = [
  ['docs/packages/support-table.md', lines.join('\n') + '\n'],
  [guide, replaceMatrix(readFileSync(join(root, guide), 'utf8'), compatibilityMatrix(root, current))],
]
for (const [file, rendered] of results) {
  const target = join(root, file)
  if (process.argv.includes('--check')) {
    if (readFileSync(target, 'utf8') !== rendered) {
      console.error(`${file} is out of date. Run npm run docs:render.`)
      process.exitCode = 1
    } else console.log(`${file} matches the release set.`)
  } else {
    writeFileSync(target, rendered)
    console.log(`Wrote ${file} from ${path}`)
  }
}
