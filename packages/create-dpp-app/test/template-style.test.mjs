// The web app of a generated project draws text, links, selects and folds one
// way each, so every screen looks like the same product and a developer has
// one place to change it. Each rule is a line someone could cross without
// noticing, so it is checked here.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const web = fileURLToPath(new URL('../template/apps/web/src/', import.meta.url))
const files = readdirSync(web, { recursive: true }).map((name) => name.replaceAll('\\', '/'))
const read = (pattern) => files.filter((name) => pattern.test(name)).map((name) => ({ name, text: readFileSync(join(web, name), 'utf8') }))
const code = read(/\.tsx$/)
const styles = read(/\.css$/)
/** What a page is written with. The controls under components/ui are where the one look of each is set. */
const pages = code.filter(({ name }) => !name.startsWith('components/ui/'))

/** Every match, with its file and line, so a failure says where to look. */
const uses = (pattern, from) => from.flatMap(({ name, text }) => [...text.matchAll(pattern)].map((match) => `${name}:${text.slice(0, match.index).split('\n').length} ${match[0].replace(/\s+/g, ' ').slice(0, 90)}`))

test('text sizes and weights come from the scale in index.css', () => {
  assert.deepEqual(uses(/\btext-\[[\d.]+(?:rem|px|em)\]/g, code), [], 'use text-xs, text-sm, text-base, text-lg or text-xl')
  assert.deepEqual(uses(/\btext-[2-9]xl\b/g, code), [], 'use type-title or type-display for a title')
  // The titles are set in index.css. An illustration that grows with its box may size its own words by it.
  const sizes = styles.flatMap(({ name, text }) => uses(/font(?:-size)?:[^;]*?[\d.]+(?:rem|px)[^;]*;/g, [{ name, text }]).filter((use) => !/cqw|clamp\(/.test(use) && !(name === 'index.css' && /font-size: (?:1\.875|2\.375)rem/.test(use))))
  assert.deepEqual(sizes, [], 'use var(--text-sm) and its kin')
  assert.deepEqual(uses(/font-weight: ?\d+/g, styles.filter(({ name }) => name !== 'brand.css')), [], 'use var(--font-weight-medium) and its kin')
})

test('a label is written as a sentence is, never in spaced capitals', () => {
  assert.deepEqual([...uses(/\buppercase\b/g, code), ...uses(/text-transform: ?uppercase/g, styles)], [])
})

test('a link in text has the one look of a link', () => {
  assert.deepEqual(uses(/\bunderline\b/g, pages.filter(({ name }) => name !== 'components/term-hint.tsx')), [], 'use the class "link"')
  // A link that is drawn as a button, or as a crumb, takes its look from what wraps it.
  const bare = pages.flatMap(({ name, text }) =>
    [...text.matchAll(/<(?:a|Link)\s(?:=>|[^>])*>/g)]
      .filter((match) => !/className=/.test(match[0]) && !/asChild[^>]*>\s*(?:\{\/\*.*?\*\/\}\s*)?$/.test(text.slice(0, match.index)))
      .map((match) => `${name}:${text.slice(0, match.index).split('\n').length}`)
  )
  // The jump links of the review and the rows of the small-screen menu are styled by what holds them.
  assert.deepEqual(bare.filter((at) => !/^components\/(?:review|layout)\.tsx/.test(at)), [], 'give the link the class "link", or wrap it in a Button')
})

test('a select and a fold come from the shared components', () => {
  assert.deepEqual(uses(/<select\b/g, pages), [], 'use NativeSelect, or Select')
  assert.deepEqual(uses(/<(?:details|summary)\b/g, code), [], 'use Fold, or FoldText')
})

test('a button under way keeps its name and shows that it is busy', () => {
  assert.deepEqual(uses(/\? ?['"](?:Working|Saving|Sending|Loading|Uploading|Running)[^'"]*['"] ?:[^}]*\}\s*<\/Button>/g, pages), [], 'give the Button `loading`')
})
