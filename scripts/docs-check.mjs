#!/usr/bin/env node
/**
 * The documentation check: the site under docs/ as GitBook will read it.
 *
 *   node scripts/docs-check.mjs
 *
 * One sentence per finding, exit 1 when any does not hold. It checks that
 * every page SUMMARY.md names exists and every page under docs/ is named
 * (excluding docs/private/), that every relative link and fragment in
 * every page resolves inside the documentation root (a link that leaves the
 * root is a defect, because GitBook serves docs/ alone), that every pinned
 * repository source URL uses a full commit hash and each DPP source path
 * exists in the checkout, that every example
 * command a page shows names an example that exists, that the release set,
 * package versions, contract versions and baseline a page names are the
 * current set's, that no page contains a private planning path, and that
 * the generated support page matches its source. This is an offline check;
 * it does not establish access to remote repositories.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { markdownHeadings as headings, markdownTargets } from './lib/markdown-links.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const docs = join(root, 'docs')
const REPO_SOURCE = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(blob|tree)\/([^/]+)\/(.*)$/
let failures = 0
const say = (ok, sentence) => { if (!ok) failures += 1; console.log(`${ok ? 'ok' : 'FAIL'}: ${sentence}`) }

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const p = join(dir, name)
  if (p === join(docs, 'private')) return []
  return statSync(p).isDirectory() ? walk(p) : p.endsWith('.md') ? [p] : []
})
const pages = walk(docs).map((p) => relative(docs, p)).sort()

// 1. Navigation.
const summary = readFileSync(join(docs, 'SUMMARY.md'), 'utf8')
// GitBook uses an optional link title as the sidebar label, separate from the path.
const listed = markdownTargets(summary)
for (const l of listed) say(existsSync(join(docs, l)), `SUMMARY.md names ${l}, which exists.`)
const unlisted = pages.filter((p) => p !== 'SUMMARY.md' && !listed.includes(p))
say(unlisted.length === 0, `every page under docs/ is in the navigation${unlisted.length ? `: unlisted ${unlisted.join(', ')}` : ''}.`)
const duplicates = listed.filter((l, i) => listed.indexOf(l) !== i)
say(duplicates.length === 0, `no page is listed twice${duplicates.length ? `: ${duplicates.join(', ')}` : ''}.`)

// 2. Links, fragments, pinned repository links, example commands, private paths.
const exampleFiles = readdirSync(join(root, 'examples'))
// The current set under release/ and every superseded set under release/archive/.
const releaseSets = ['release', 'release/archive'].flatMap((dir) => readdirSync(join(root, dir)).filter((f) => /^dpp-release-.*\.json$/.test(f)).map((f) => JSON.parse(readFileSync(join(root, dir, f), 'utf8'))))
const current = releaseSets.filter((s) => s.status !== 'superseded').sort((a, b) => a.releaseSet.localeCompare(b.releaseSet)).at(-1)
const superseded = releaseSets.filter((s) => s.status === 'superseded').map((s) => s.releaseSet)
const overlayVersion = /^\s*version:\s*(\S+)/m.exec(readFileSync(join(root, 'contracts/overlay.yaml'), 'utf8'))[1]
const registryVersion = /^\s*version:\s*(\S+)/m.exec(readFileSync(join(root, 'contracts/registry.yaml'), 'utf8'))[1]
// Record version 3 was parked with its fixtures; pinned URLs keep their old paths.
const PARKED_TOKEN_CARRIER = {
  'spec/token-carrier.md': 'docs/reference/parked/token-carrier/token-carrier.md',
  'fixtures/record-v3.json': 'docs/reference/parked/token-carrier/record-v3.json',
  'fixtures/chain-v3.json': 'docs/reference/parked/token-carrier/chain-v3.json',
  'fixtures/evidence-v3.json': 'docs/reference/parked/token-carrier/evidence-v3.json',
  'fixtures/vectors/dpp/record/v3.json': 'docs/reference/parked/token-carrier/vectors-record-v3.json',
  'fixtures/vectors/dpp/chain/v3.json': 'docs/reference/parked/token-carrier/vectors-chain-v3.json',
  'conformance/baseline-native-3.json': 'docs/reference/parked/token-carrier/baseline-native-3.json',
  'examples/lifecycle-v3.mjs': 'docs/reference/parked/token-carrier/lifecycle-v3.mjs',
}
// The complete export's part schema left contracts/ for the overlay package on
// 12 November 2026, when the export became a reference feature of that package,
// and the projection schemas left for the profiles package the same day, when
// passport projections did.
const MOVED_TO_PACKAGES = {
  'contracts/evidence-export.schema.json': 'packages/dpp-overlay/schemas/evidence-export.schema.json',
  'contracts/passport-source.schema.json': 'packages/dpp-profiles/schemas/passport-source.schema.json',
  'contracts/passport-projection.schema.json': 'packages/dpp-profiles/schemas/passport-projection.schema.json',
}
// The passport projection specification was parked on 12 November 2026.
const PARKED_PROJECTIONS = {
  'spec/passport-projections.md': 'docs/reference/parked/passport-projections/passport-projections.md',
}
// The Python reader was parked on 12 November 2026, its README folded into
// the parked page beside it.
const PARKED_PYTHON_READER = {
  'conformance/independent/python': 'docs/reference/parked/python-reader',
  'conformance/independent/python/dpp_verify.py': 'docs/reference/parked/python-reader/dpp_verify.py',
  'conformance/independent/python/README.md': 'docs/reference/parked/python-reader/README.md',
}
// The interoperability trial's guide was parked on 12 November 2026 with its plan.
const PARKED_TRIAL = {
  'docs/implement/demonstration.md': 'docs/reference/parked/interoperability-trial/README.md',
}
// The superseded release sets and their selections moved to release/archive/,
// and the publication receipts and approved plans to
// docs/reference/publication-history/, on 12 November 2026.
const ARCHIVED = [
  [/^release\/(dpp-release-[^/]+\.json)$/, 'release/archive/$1'],
  [/^conformance\/selections\/(dpp-release-[^/]+\.json)$/, 'release/archive/selections/$1'],
  [/^docs\/reference\/(beta-\d+-publication(?:\.md|-plan\.json))$/, 'docs/reference/publication-history/$1'],
]
const archivedPath = (path) => { const hit = ARCHIVED.find(([from]) => from.test(path)); return hit && path.replace(hit[0], hit[1]) }
let linkFailures = 0, links = 0, pinned = 0, commands = 0
for (const page of pages) {
  const text = readFileSync(join(docs, page), 'utf8')
  const own = headings(text)
  for (const target of markdownTargets(text)) {
    if (/^(https?:|mailto:)/.test(target)) {
      const source = REPO_SOURCE.exec(target)
      if (source) {
        pinned += 1
        const [, repo, kind, revision, rest] = source
        if (!/^[a-f0-9]{40}$/.test(revision)) { linkFailures += 1; say(false, `${page} references ${repo} at ${revision}; use a full commit hash.`) }
        if (repo === 'bsv-blockchain/dpp') {
          const [path, fragment] = decodeURIComponent(rest).split('#')
          // Historical source URLs keep the paths at their recorded revision.
          // Follow moved files for the offline checkout check without rewriting
          // those URLs to paths that did not exist at the pinned commit.
          const movedPath = path.startsWith('packages/dpp-core/')
            ? path.replace(/^packages\/dpp-core\//, 'packages/dpp-protocol/')
            : path === 'docs/packages/dpp-core.md' ? 'docs/packages/dpp-protocol.md'
              : path.startsWith('conformance/demonstrations/') ? path.replace(/^conformance\/demonstrations\//, 'docs/reference/parked/')
                : PARKED_TOKEN_CARRIER[path] ?? PARKED_PROJECTIONS[path] ?? PARKED_PYTHON_READER[path] ?? PARKED_TRIAL[path] ?? MOVED_TO_PACKAGES[path] ?? archivedPath(path) ?? path
          const local = resolve(root, existsSync(resolve(root, movedPath)) ? movedPath : path)
          if (!local.startsWith(resolve(root) + '/') || !existsSync(local)) { linkFailures += 1; say(false, `${page} pins ${path}, which does not exist inside the repository.`); continue }
          const directory = statSync(local).isDirectory()
          if (directory !== (kind === 'tree')) { linkFailures += 1; say(false, `${page} pins ${path} with ${kind}; use ${directory ? 'tree' : 'blob'}.`) }
          if (fragment && !directory) {
            const content = readFileSync(local, 'utf8')
            const line = /^L([1-9]\d*)(?:-L([1-9]\d*))?$/.exec(fragment)
            const valid = line ? Number(line[1]) <= Number(line[2] ?? line[1]) && Number(line[2] ?? line[1]) <= content.trimEnd().split('\n').length : path.endsWith('.md') && headings(content).includes(fragment.toLowerCase())
            if (!valid) { linkFailures += 1; say(false, `${page} pins ${path}#${fragment}, whose fragment does not resolve in the checkout.`) }
          }
        }
      }
      continue
    }
    links += 1
    const [file, fragment] = target.split('#')
    const resolved = file === '' ? join(docs, page) : resolve(dirname(join(docs, page)), file)
    if (!resolved.startsWith(docs + '/') && resolved !== docs) { linkFailures += 1; say(false, `${page} links ${target}, which leaves the documentation root; use the pinned repository URL.`); continue }
    if (!existsSync(resolved)) { linkFailures += 1; say(false, `${page} links ${target}, which does not exist.`); continue }
    if (fragment != null && resolved.endsWith('.md')) {
      const targetHeadings = file === '' ? own : headings(readFileSync(resolved, 'utf8'))
      if (!targetHeadings.includes(fragment.toLowerCase())) { linkFailures += 1; say(false, `${page} links ${target}, whose fragment names no heading.`) }
    }
  }
  for (const m of text.matchAll(/node examples\/([a-z0-9-]+\.mjs)/g)) {
    commands += 1
    if (!exampleFiles.includes(m[1])) { linkFailures += 1; say(false, `${page} runs examples/${m[1]}, which does not exist.`) }
  }
  // A publication receipt records its archived plan's set. Keep that evidence
  // intact when a later candidate supersedes the set in the working tree.
  const receiptPlanPath = join(docs, page.replace(/\.md$/, '-plan.json'))
  const receiptPlan = /^reference\/publication-history\/beta-\d+-publication\.md$/.test(page) && existsSync(receiptPlanPath)
    ? JSON.parse(readFileSync(receiptPlanPath, 'utf8')) : null
  for (const s of superseded) {
    const mentions = [...text.matchAll(new RegExp(`${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!-)`, 'g'))].length
    const explained = /superseded|history|earlier|second candidate set|first candidate set|first set|second set/.test(text) || receiptPlan?.releaseSet === s
    if (mentions > 0 && !explained) { linkFailures += 1; say(false, `${page} names the superseded set ${s} without saying it is superseded.`) }
  }
  if (/planning\/|AGENTS\.md|docs\/private\//.test(text)) { linkFailures += 1; say(false, `${page} names a private working path.`) }
  // Published changelog entries retain the versions shipped at the time.
  const currentText = page === 'changelog.md' ? text.split(/^## (?!Unreleased$)/m, 1)[0] : text
  for (const m of currentText.matchAll(/`@bsv\/(dpp-protocol|dpp-overlay|dpp-profiles|dpp-credentials)`\s+(\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)/g)) {
    const pkg = current.packages.find((p) => p.name === `@bsv/${m[1]}`)
    if (pkg.version !== m[2]) { linkFailures += 1; say(false, `${page} names @bsv/${m[1]} ${m[2]}; the current set names ${pkg.version}.`) }
  }
  for (const m of currentText.matchAll(/overlay(?: contract)?[^.|\n]{0,40}?`?(\d+\.\d+\.\d+-draft)`?/gi)) {
    if (m[1] !== overlayVersion && m[1] !== '0.1.0-draft') { /* historical sets are named in release-sets.md */ if (!/release-sets|migration/.test(page)) { linkFailures += 1; say(false, `${page} names overlay contract ${m[1]}; contracts/overlay.yaml is ${overlayVersion}.`) } }
  }
  if (/registry contract[^.|\n]{0,30}`?0\.\d\.\d`?/i.test(currentText)) {
    for (const m of currentText.matchAll(/registry contract[^.|\n]{0,30}?`?(0\.\d\.\d)`?/gi)) if (m[1] !== registryVersion) { linkFailures += 1; say(false, `${page} names registry contract ${m[1]}; contracts/registry.yaml is ${registryVersion}.`) }
  }
}
say(linkFailures === 0, `${links} relative links, ${pinned} commit-pinned source URLs and ${commands} example commands across ${pages.length} public pages pass offline checks; release and contract versions match their declarations.`)

// 3. The generated pages.
for (const script of ['scripts/render-support-table.mjs', 'scripts/render-changelog.mjs']) {
  try { execFileSync('node', [join(root, script), '--check'], { stdio: 'pipe' }); say(true, `${script} --check holds.`) } catch (e) { say(false, `${script} --check: ${String(e.stderr ?? e.message).trim()}`) }
}

// 4. GitBook configuration: the site file maps docs/ onto one default space,
// and the space file inside docs/ names the entry page and the navigation.
const site = readFileSync(join(root, 'gitbook-docs.yaml'), 'utf8')
say(/^\s*directory:\s*\.\/docs\s*$/m.test(site) && /^\s*default:\s*true\s*$/m.test(site) && (site.match(/^\s*-\s*type:\s*space\s*$/mg) ?? []).length === 1, 'gitbook-docs.yaml maps docs/ onto the site\'s one default space.')
const space = readFileSync(join(docs, '.gitbook.yaml'), 'utf8')
say(/^root:\s*\.\/$/m.test(space) && /readme:\s*README\.md/.test(space) && /summary:\s*SUMMARY\.md/.test(space), 'docs/.gitbook.yaml roots the space at docs/ with README.md and SUMMARY.md.')

console.log(failures === 0 ? 'Every sentence above holds.' : 'At least one sentence above does not hold.')
process.exit(failures === 0 ? 0 : 1)
