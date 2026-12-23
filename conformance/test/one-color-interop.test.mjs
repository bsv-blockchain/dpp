import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const source = join(import.meta.dirname, '../one-color')
const read = file => readFileSync(join(source, file), 'utf8')

test('the 1Color interoperability reader has its own lock and no reference implementation imports', () => {
  const allowed = ['@bsv/sdk', '@bsv/templates', 'ajv', 'ajv-formats']
  const { packages } = JSON.parse(read('package-lock.json'))
  assert.deepEqual(Object.keys(packages[''].dependencies).sort(), allowed)
  for (const [path, pkg] of Object.entries(packages)) {
    if (!path) continue
    assert.match(pkg.resolved, /^https:\/\/registry\.npmjs\.org\//)
    assert.match(pkg.integrity, /^sha512-/)
    assert.doesNotMatch(path, /dpp-|replay/)
  }
  const modules = readdirSync(source).filter(name => name.endsWith('.mjs') && name !== 'run.mjs')
  for (const name of modules) {
    const code = read(name)
    for (const [, id] of code.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
      assert(id.startsWith('node:') || allowed.includes(id) || id === 'ajv/dist/2020.js' ||
        id.startsWith('./') && modules.includes(id.slice(2)), name + ' imports ' + id)
    }
    assert.doesNotMatch(code, /\b(?:require|import)\s*\(/)
  }
})

test('the interoperability command authenticates the kit before extraction or installation', t => {
  const dir = mkdtempSync(join(tmpdir(), 'interop-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const bad = join(dir, 'bad.tgz')
  writeFileSync(bad, 'wrong handover')
  const result = spawnSync(process.execPath, [join(source, 'run.mjs'), '--archive', bad, '--offline'],
    { encoding: 'utf8', cwd: dir, env: { PATH: '', TMPDIR: dir } })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Unexpected fixture digest/)
  assert.deepEqual(readdirSync(dir), ['bad.tgz'])
})
