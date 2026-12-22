import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const json = path => JSON.parse(readFileSync(path, 'utf8'))
export const sha256 = data => createHash('sha256').update(data).digest('hex')
export const hash = path => sha256(readFileSync(path))

export function inventory(root, prefix = '') {
  const files = Object.create(null)
  for (const name of readdirSync(join(root, prefix)).sort()) {
    const relative = prefix + name
    const path = join(root, relative)
    const stat = lstatSync(path)
    if (stat.isDirectory()) Object.assign(files, inventory(root, relative + '/'))
    else {
      assert(stat.isFile(), 'Expected a regular file at ' + relative)
      if (relative !== 'manifest.json') files[relative] = { bytes: stat.size, sha256: hash(path) }
    }
  }
  return files
}

export function verify(root, recipient) {
  const path = join(root, 'manifest.json')
  assert(lstatSync(path).isFile(), 'Expected a regular manifest')
  const manifest = json(path)
  assert.equal(manifest.format, 'dpp-wallet-handover@1')
  const actual = inventory(root)
  for (const name of new Set([...Object.keys(manifest.files), ...Object.keys(actual)])) {
    assert.deepEqual(actual[name], manifest.files[name], 'Missing, extra or changed file ' + name)
  }
  assert.equal(manifest.version, json(join(root, 'package.json')).version)
  if (recipient) {
    assert(lstatSync(recipient).isFile() && hash(recipient) === manifest.recipientSha256,
      'Expected the separate synthetic recipient grant for this kit')
  }
  return manifest
}
