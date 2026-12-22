// Always execute the CLI, including when invoked through a directory alias.
import assert from 'node:assert/strict'
import { lstatSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { json, verify } from './integrity.mjs'
import { compare, suites } from './results.mjs'

function check(folder, fresh) {
  const path = resolve(folder)
  assert(lstatSync(path).isDirectory() && lstatSync(join(path, 'summary.json')).isFile())
  const summary = json(join(path, 'summary.json'))
  const selected = suites.filter(name => Object.hasOwn(summary.results, name))
  assert(selected.length === 1 || selected.length === suites.length, 'Choose one suite or all four')
  assert.deepEqual(readdirSync(path).sort(), ['summary.json', ...selected.map(name => name + '.json')].sort())
  const checked = compare(path, selected, summary.wallet, fresh)
  assert(isDeepStrictEqual(checked, summary), 'Results do not match the summary')
  return checked
}

const { values } = parseArgs({ options: { results: { type: 'string' }, repeat: { type: 'string' },
  recipient: { type: 'string' } } })
for (const value of Object.values(values)) assert(value.trim(), 'Expected a non-empty path')
verify(import.meta.dirname, values.recipient)
if (values.results) {
  const fresh = new Set()
  const summary = check(values.results, fresh)
  if (values.repeat) assert.deepEqual(check(values.repeat, fresh), summary)
  console.log(JSON.stringify(summary, null, 2))
} else {
  assert(!values.repeat, 'Supply --results with --repeat')
  console.log('Verified the wallet kit inventory' + (values.recipient ? ' and recipient grant.' : '.'))
}
