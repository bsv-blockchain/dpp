// The web app of a generated project points its developer at files, README
// sections, commands and settings. Opening a file that is not there fails
// without a word, so each pointer is checked against the template here.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const template = fileURLToPath(new URL('../template/', import.meta.url))
const web = join(template, 'apps/web/src')
const sources = readdirSync(web, { recursive: true })
  .filter((name) => /\.tsx?$/.test(name))
  .map((name) => ({ name, text: readFileSync(join(web, name), 'utf8') }))
const pages = sources.filter(({ name }) => /^pages[\\/]/.test(name))

/** Every match of a pattern's first group, with the file it is in. */
const found = (pattern, from = sources) => from.flatMap(({ name, text }) => [...text.matchAll(pattern)].map((match) => ({ in: name, value: match[1] })))

test('every file the app names is in the template', () => {
  const named = [...found(/['"]((?:apps|deploy)\/[^'"$\s]+)['"]/g), ...found(/\bfile: '([^']+)'/g), ...found(/<Row [^>]*file="([^"]+)"/g).map((entry) => ({ ...entry, value: `apps/web/src/pages/${entry.value}` }))]
  assert.ok(named.length > 40, `only ${named.length} files were found: has the way they are written changed?`)
  assert.deepEqual(
    named.filter(({ value }) => !existsSync(join(template, value))),
    []
  )
})

test('every page says which file it is, and says it rightly', () => {
  for (const { name, text } of pages) {
    const said = [...text.matchAll(/<DevNote\s+page="([^"]+)"/g)].map((match) => match[1])
    assert.ok(said.length > 0, `${name} has no DevNote`)
    for (const page of said) assert.equal(page, `apps/web/src/pages/${basename(name)}`)
  }
})

test('every section the app links to is a heading of its document', () => {
  const { text } = sources.find(({ name }) => basename(name) === 'references.ts')
  const links = [...text.matchAll(/\bfile: '([^']+)', section: '([^']+)'/g)]
  assert.ok(links.length > 10)
  for (const [, file, section] of links) assert.ok(readFileSync(join(template, file), 'utf8').includes(`\n## ${section}\n`), `${file} has no section "${section}"`)
})

test('every command and setting the app names exists', () => {
  const { scripts } = JSON.parse(readFileSync(join(template, 'package.json'), 'utf8'))
  for (const { value } of found(/npm run ([a-z-]+)/g)) assert.ok(scripts[value], `npm run ${value} is not a script`)
  const settings = readFileSync(join(template, '_env.example'), 'utf8')
  const named = found(/settings=\{\[([^\]]+)\]\}/g).flatMap(({ value }) => [...value.matchAll(/'([A-Z0-9_]+)'/g)].map((match) => match[1]))
  assert.ok(named.length > 5)
  for (const setting of named) assert.match(settings, new RegExp(`^#? ?${setting}=`, 'm'), `${setting} is not in .env`)
})
