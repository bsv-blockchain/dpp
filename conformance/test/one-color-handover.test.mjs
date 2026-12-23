import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { compare, hash, inventory, verify } from '../../examples/one-color/compare.mjs'
import { exercise } from '../../examples/one-color/run.mjs'

function setup(t) {
  const temp = mkdtempSync(join(tmpdir(), 'handover-test-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const root = join(temp, 'kit'), reports = join(root, 'reports'), observed = join(temp, 'observed')
  const grant = join(temp, 'grant.json'), sample = join(reports, 'history.json')
  for (const dir of [root, reports, observed]) mkdirSync(dir)
  writeFileSync(grant, 'synthetic')
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version: 'trial' }))
  writeFileSync(sample, JSON.stringify({ ids: [1, 2], current: 'unknown' }))
  writeFileSync(join(reports, 'recipient-allowed.json'), '{}')
  writeFileSync(join(root, 'expected.json'), JSON.stringify({
    history: { sha256: hash(sample) }, 'recipient-allowed': { sha256: hash(join(reports, 'recipient-allowed.json')) },
  }))
  writeFileSync(join(root, 'manifest.json'), JSON.stringify({
    format: 'dpp-1color-handover@1', version: 'trial', recipientSha256: hash(grant), files: inventory(root),
  }))
  const candidate = join(observed, 'history.json')
  copyFileSync(sample, candidate)
  return { root, sample, observed, candidate, grant }
}

test('the handover refuses changed, missing and undeclared files before installing', t => {
  const { root, sample, grant } = setup(t)
  verify(root)
  verify(root, grant)
  writeFileSync(grant, 'wrong grant')
  assert.throws(() => verify(root, grant), /separate synthetic grant/)
  copyFileSync(grant, join(root, 'grant.json'))
  assert.throws(() => verify(root), /grant.json/)
  unlinkSync(join(root, 'grant.json'))
  writeFileSync(sample, 'different')
  assert.throws(() => verify(root), /reports\/history/)
  unlinkSync(sample)
  assert.throws(() => verify(root), /reports\/history/)
})

test('symlinks cannot replace inputs or observed reports', t => {
  const { root, sample, observed, candidate } = setup(t)
  unlinkSync(candidate)
  symlinkSync(sample, candidate)
  assert.throws(() => compare(root, observed, false), /invalid file/)
  symlinkSync(observed, join(root, 'outside'))
  assert.throws(() => verify(root), /regular file/)
})

test('a different JSON writer can change whitespace and member order, preserving ordered histories', t => {
  const { root, observed, candidate } = setup(t)
  writeFileSync(candidate, '{ "current": "unknown", "ids": [1, 2] }')
  assert.equal(compare(root, observed, false), 1)
  assert.throws(() => compare(root, observed, false, true), /pinned reference/)
  writeFileSync(candidate, '{"current":"unknown","ids":[2,1]}')
  assert.throws(() => compare(root, observed, false), /history differs/)
  writeFileSync(candidate, '{"ids":[1,2],"current":"verified"}')
  assert.throws(() => compare(root, observed, false), /history differs/)
})

test('the two comparison modes each require their complete set of reports', t => {
  const { root, observed, candidate } = setup(t)
  assert.throws(() => compare(root, observed, true), /recipient-allowed missing/)
  writeFileSync(join(observed, 'recipient-allowed.json'), '{}')
  assert.equal(compare(root, observed, true), 2)
  assert.throws(() => compare(root, observed, false), /unexpected file/)
  writeFileSync(candidate, 'invalid JSON')
  assert.throws(() => compare(root, observed, true), /history invalid JSON/)
  unlinkSync(candidate)
  assert.throws(() => compare(root, observed, true), /history missing/)
})

test('changing both copies of a result cannot bless a new reference', t => {
  const { root, observed, candidate, sample } = setup(t)
  for (const file of [candidate, sample]) writeFileSync(file, '{}')
  assert.throws(() => compare(root, observed, false), /Changed reference report/)
})

test('a replay cannot overwrite an earlier result or write into the extracted kit', t => {
  const { root, observed } = setup(t)
  for (const out of [observed, join(root, 'new')]) assert.throws(() => exercise(root, { out }), /new output directory/)
})
