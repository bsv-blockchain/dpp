// Standalone comparison. An independent implementation needs only Node and
// the extracted files to compare its JSON reports with the reference.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'

export const read = file => JSON.parse(readFileSync(file, 'utf8'))
export const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')

export function inventory(root, prefix = '') {
  const files = Object.create(null)
  for (const name of readdirSync(join(root, prefix)).sort()) {
    if (!prefix && name === 'manifest.json') continue
    const relative = prefix + name, path = join(root, relative)
    const stat = lstatSync(path)
    if (stat.isDirectory()) Object.assign(files, inventory(root, relative + '/'))
    else {
      assert(stat.isFile(), 'Expected a regular file at ' + relative)
      files[relative] = { bytes: stat.size, sha256: hash(path) }
    }
  }
  return files
}

export function verify(root, recipient) {
  const path = join(root, 'manifest.json')
  assert(lstatSync(path).isFile(), 'Expected a regular manifest')
  const { format, version, files, recipientSha256 } = read(path)
  assert.equal(format, 'dpp-1color-handover@1')
  const actual = inventory(root)
  for (const key of new Set([...Object.keys(files), ...Object.keys(actual)])) {
    assert(isDeepStrictEqual(files[key], actual[key]), 'Missing, unexpected or changed file ' + key)
  }
  assert.equal(read(join(root, 'package.json')).version, version)
  if (recipient) {
    assert(lstatSync(recipient).isFile() && hash(recipient) === recipientSha256,
      'Expected the separate synthetic grant for this version')
  }
}

// Object property order and formatting may differ between implementations.
// All values, ordered arrays, case names and the presence of fields matter.
export function compare(root, directory, recipient, reference = false) {
  const entries = Object.entries(read(join(root, 'expected.json')))
    .filter(([id]) => recipient || !id.startsWith('recipient-'))
  assert(entries.length > 0 && lstatSync(directory).isDirectory(), 'Expected a directory of reports')
  const names = new Set(readdirSync(directory))
  const failures = []
  for (const [id, { sha256 }] of entries) {
    assert(/^[a-zA-Z0-9-]+$/.test(id), 'Invalid case name')
    const name = id + '.json', observed = join(directory, name)
    if (!names.delete(name)) { failures.push(id + ' missing'); continue }
    if (!lstatSync(observed).isFile()) { failures.push(id + ' invalid file'); continue }
    if (reference) {
      if (hash(observed) !== sha256) failures.push(id + ' differs from the pinned reference')
      continue
    }
    const expected = join(root, 'reports', name)
    assert(hash(expected) === sha256, 'Changed reference report ' + id)
    try {
      if (!isDeepStrictEqual(read(expected), read(observed))) failures.push(id + ' differs')
    } catch { failures.push(id + ' invalid JSON') }
  }
  if (names.size) failures.push(names.size + ' unexpected file(s)')
  if (failures.length) throw new Error(failures.join(', '))
  return entries.length
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { recipient: { type: 'boolean' } } })
  assert.equal(positionals.length, 1, 'Usage: node compare.mjs [--recipient] <reports-directory>')
  const root = import.meta.dirname
  verify(root)
  const count = compare(root, resolve(positionals[0]), values.recipient)
  console.log(count + ' reports match the reference.')
}
