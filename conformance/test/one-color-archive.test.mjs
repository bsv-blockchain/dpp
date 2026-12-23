import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setArchiveModes } from '../../scripts/lib/one-color-archive.mjs'

test('normalise only staged files, preserving owner-only entries at any depth', { skip: process.platform === 'win32' }, t => {
  const work = mkdtempSync(join(tmpdir(), 'dpp-archive-'))
  t.after(() => rmSync(work, { recursive: true, force: true }))
  const stage = join(work, 'kit')
  mkdirSync(join(stage, 'compiled'), { recursive: true, mode: 0o700 })
  const file = name => join(stage, name)
  const mode = name => statSync(file(name)).mode & 0o777
  for (const name of ['package.json', 'compiled/package.json', 'compiled/index.js']) {
    writeFileSync(file(name), name)
    chmodSync(file(name), 0o600)
  }
  chmodSync(file('compiled/package.json'), 0o644)
  setArchiveModes(stage, ['compiled/package.json'])
  assert.equal(mode('compiled'), 0o700)
  assert.equal(mode('package.json'), 0o644)
  assert.equal(mode('compiled/package.json'), 0o600)
  assert.equal(mode('compiled/index.js'), 0o644)
  assert.throws(() => setArchiveModes(stage, ['missing.json']), /missing/i)
  writeFileSync(join(work, 'outside'), '', { mode: 0o600 })
  symlinkSync(join(work, 'outside'), file('link'))
  assert.throws(() => setArchiveModes(stage), /regular file/)
  assert.equal(mode('../outside'), 0o600)
})
