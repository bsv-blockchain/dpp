import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { assessRehearsal } from './assessment.mjs'
import { read, same } from './protocol.mjs'

const { values } = parseArgs({ options: { out: { type: 'string' }, offline: { type: 'boolean' } } })
const dir = mkdtempSync(join(tmpdir(), 'shutdown-source-'))
const out = values.out ? resolve(values.out) : join(dir, 'results')
const run = (...args) => execFileSync(process.execPath, args, { stdio: 'inherit' })
try {
  const base = 'dpp-1color-wallet-1.0.0-preview.1'
  run(join(import.meta.dirname, '../wallet/handover/assemble.mjs'), '--out=' + dir)
  run(join(import.meta.dirname, 'assemble.mjs'), '--out=' + dir)
  execFileSync('tar', ['-xzf', join(dir, 'dpp-1color-shutdown-1.0.0-preview.1.tgz'), '-C', dir])
  run(join(dir, 'package/run.mjs'), '--out=' + out, '--wallet=' + join(dir, base + '.tgz'),
    '--recipient=' + join(dir, base + '-recipient.json'), ...(values.offline ? ['--offline'] : []))
  const rerun = JSON.parse(execFileSync(process.execPath, [join(dir, 'package/check.mjs'), '--trial=' + out]))
  same(rerun, read(join(out, 'assessment.json')), 'Replayed assessment differs')
  assert.equal(rerun.status, 'rehearsal-only')
  const plan = read(join(out, 'plan.json'))
  const observations = read(join(out, 'observations.json'))
  const changes = [
    r => { r.trial = plan.nonce },
    r => { r.runs.pop() },
    r => { r.runs[0].originalEndpoints = 'online' },
    r => { r.runs[0].signing = 'continued' },
    r => { r.runs[0].offline.freshness = 'current' },
    r => { r.runs[1].receipts.reader = r.runs[0].receipts.reader },
    r => { r.runs[1].reading.uncovered = [] },
    r => { r.runs[1].history[2].previous = r.runs[1].history[0].point },
    r => { r.runs[1].privateRead = 'denied' },
    r => { r.runs[1].tests.missingClasses.pop() },
    r => { r.runs[2].controlAt = r.runs[2].startedAt },
    r => { r.runs[2].beneficiary.elapsedMs++ },
    r => { r.runs[2].classes.anchors = 'missing' },
    r => { r.runs[2].continuation.transferSignatures++ },
    r => { r.runs[2].replacement.point = r.runs[2].tip },
    r => { r.runs[2].reviews.pop() },
  ]
  for (const edit of changes) {
    const copy = structuredClone(observations)
    edit(copy)
    assert.throws(() => assessRehearsal(plan, copy), assert.AssertionError)
  }
  console.log('Rejected %d inconsistent rehearsal records.', changes.length)
  if (!values.out) console.log('Temporary rehearsal reports discarded. Use --out to retain a private copy.')
} finally { rmSync(dir, { recursive: true, force: true }) }
