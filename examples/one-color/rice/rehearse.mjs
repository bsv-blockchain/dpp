import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { read } from './field.mjs'
import { replay } from './replay.mjs'

const { values } = parseArgs({ options: { out: { type: 'string' }, offline: { type: 'boolean' } } })
const work = mkdtempSync(join(tmpdir(), 'rice-source-'))
const out = values.out ? resolve(values.out) : join(work, 'results')
const run = (...args) => execFileSync(process.execPath, args, { stdio: 'inherit' })
try {
  run(join(import.meta.dirname, '../wallet/handover/assemble.mjs'), '--out=' + work)
  run(join(import.meta.dirname, 'assemble.mjs'), '--out=' + work)
  execFileSync('tar', ['-xzf', join(work, 'dpp-1color-rice-1.0.0-preview.1.tgz'), '-C', work])
  run(join(work, 'package/run.mjs'), '--out=' + out, '--wallet=' + join(work, 'dpp-1color-wallet-1.0.0-preview.1.tgz'),
    ...(values.offline ? ['--offline'] : []))
  const assessment = JSON.parse(execFileSync(process.execPath,
    [join(work, 'package/pilot.mjs'), 'replay', '--trial=' + out]))
  assert.deepEqual(assessment, read(join(out, 'assessment.json')))
  assert.equal(assessment.status, 'rehearsal-only')
  const observations = read(join(out, 'observations.json'))
  const changes = [
    r => { r.pack.next = r.pack.entitledBuyer.tip },
    r => { r.pack.publicProfile = 'pass' },
    r => { r.pack.publicIndexes[1].settlement = 'verified' },
    r => { r.pack.namedRecipient.inspection = 'verified' },
    r => { r.pack.audienceFiles['named-abroad'].push('lot.bin') },
    r => { r.pack.audienceFiles['public-one'].push('receipt.bin') },
    r => { r.pack.entitledBuyer.acceptance = 'undisclosed' },
    r => { r.pack.controls.revoked = 'allowed' },
    r => { r.lots.resumed.unshift('X1') },
    r => { r.lots.firstSignatures++ },
    r => { r.lots.readings[2].availableGrams = 1200000 },
    r => { r.lots.availableByLot.M = 3000000 },
    r => { r.lots.readings.pop() },
    r => { r.lots.unit = 'KGM' },
  ]
  for (const edit of changes) {
    const copy = structuredClone(observations)
    edit(copy)
    assert.throws(() => replay(copy))
  }
  console.log('Rejected %d inconsistent reports.', changes.length)
  if (!values.out) console.log('Temporary reports discarded. Use --out to retain the private rehearsal.')
} finally { rmSync(work, { recursive: true, force: true }) }
