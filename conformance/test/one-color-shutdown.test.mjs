import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { assessRehearsal } from '../../examples/one-color/shutdown/assessment.mjs'
import { assessField, classes, cuts, fieldLimits, hash, makePlan, publicClasses, read, save, template,
  validate, worksheet } from '../../examples/one-color/shutdown/protocol.mjs'

const instant = seconds => new Date(Date.UTC(2026, 11, 21) + seconds * 1000).toISOString()
const directory = join(import.meta.dirname, '../../examples/one-color/shutdown')
function fixture() {
  const declarations = template()
  for (const key of Object.keys(declarations.provenance)) declarations.provenance[key] = hash(key)
  for (const name of cuts) {
    const pin = declarations.cuts[name]
    for (const key of Object.keys(pin)) pin[key] = hash([name, key])
    pin.acknowledgedAt = instant(0)
    pin.recheckBy = instant(5000)
  }
  return makePlan(declarations, { ...fieldLimits, maximumRestoreMs: 600000, maximumRebuildMs: 1200000 })
}

// Private in-memory examples only. The packaged exercise always starts
// with an empty witness record, even after a successful rehearsal.
function observations(plan) {
  const record = worksheet(plan)
  for (const name of cuts) {
    const cut = record.cuts[name]
    for (const group of ['isolation', 'checks', 'reader', 'holder']) {
      for (const key of Object.keys(cut[group])) cut[group][key] = 'observed'
    }
    for (const key of Object.keys(cut.traces)) cut.traces[key] = hash(['trace', name, key])
    cut.times = { declaredAt: instant(10), isolatedAt: instant(20), readerAt: instant(30),
      holderAt: instant(40), rebuiltAt: instant(70), endAt: instant(630) }
    for (const k of Object.keys(cut.recovered)) cut.recovered[k] = plan.declarations.cuts[name][k]
    if (name === 'pending') cut.times.pendingAt = instant(5)
    if (name === 'exited') Object.assign(cut.times, { controlAt: instant(50), transferAt: instant(55), buyerActionAt: instant(60) })
    const p = cut.points
    p.archiveTip = plan.declarations.cuts[name].tip
    p.liveTip = name === 'pending' ? hash('release') : p.archiveTip
    if (name === 'exited') {
      p.transfer = hash('transfer')
      p.buyerAction = hash('next hold')
    }
    p.successorTip = p.buyerAction ?? p.liveTip
  }
  return record
}

test('the shutdown plan binds the trial, three independent checkpoints, parties and timing before loss', () => {
  const plan = fixture()
  assert.notEqual(plan.trial, fixture().trial)
  assert.throws(() => makePlan(template(), fieldLimits))
  for (const edit of [p => { p.nonce = hash('new') }, p => { p.limits.maximumRestoreMs++ },
    p => { p.declarations.cuts.pending.tip = hash('other') }, p => { p.mode = 'rehearsal' },
    p => { p.declarations.provenance.wallet = hash('replacement') }]) {
    const copy = structuredClone(plan)
    edit(copy)
    assert.throws(() => validate(copy))
  }
  const d = plan.declarations
  d.provenance.survivingProvider = d.provenance.origin
  assert.throws(() => makePlan(d, fieldLimits), /reused/)
  assert.throws(() => makePlan(fixture().declarations, { ...fieldLimits, maximumRestoreMs: 86400001 }))
})

test('no rehearsal or incomplete worksheet can establish independent shutdown', () => {
  const field = fixture(), rehearsal = makePlan()
  assert.throws(() => worksheet(rehearsal))
  assert.throws(() => assessRehearsal(field, { trial: field.trial }))
  assert.throws(() => assessField(field, observations(fixture())), /Wrong witness/)
  const report = assessField(field, worksheet(field))
  assert.equal(report.status, 'incomplete')
  assert(report.gaps.length > 150 && report.gaps.every(g => g.state === 'pending'))
  assert.equal(assessField(field, observations(field)).status, 'awaiting-independent-review')
})

test('each purpose must recover its own evidence and retain denial of protected access', () => {
  const plan = fixture()
  const record = observations(plan)
  assert.equal(classes.length, 12)
  assert.equal(publicClasses.length, 10)
  assert(!publicClasses.includes('receipts') && !publicClasses.includes('protected'))
  for (const name of cuts) for (const key of classes) {
    const copy = structuredClone(record)
    copy.cuts[name].holder[key] = 'failed'
    const failed = assessField(plan, copy)
    assert.equal(failed.status, 'failed')
    assert.deepEqual(failed.gaps, [{ name, check: 'holder/' + key, state: 'failed' }])
  }
  record.cuts.exited.checks['public-and-wrong-recipient-denied'] = 'unsupported'
  assert.equal(assessField(plan, record).status, 'blocked')
  record.cuts.exited.checks['former-holder-and-stale-copy-refused'] = 'failed'
  assert.equal(assessField(plan, record).status, 'failed')
})

test('an independent custodian must have signed before loss and access ends at the exclusive deadline', () => {
  const plan = fixture()
  for (const [key, seconds, failure] of [['declaredAt', -1, 'receipt-after-loss'], ['holderAt', 5000, 'access-or-renewal'],
    ['readerAt', 611, 'reader-deadline'], ['holderAt', 611, 'holder-deadline'], ['rebuiltAt', 1211, 'rebuild-deadline'],
    ['endAt', 619, 'outage'], ['isolatedAt', 41, 'order']]) {
    const record = observations(plan)
    record.cuts.pending.times[key] = instant(seconds)
    const report = assessField(plan, record)
    assert.equal(report.status, 'failed')
    assert(report.gaps.some(g => g.check === failure))
  }
  const exact = observations(plan)
  Object.assign(exact.cuts.exited.times, { holderAt: instant(610), controlAt: instant(640),
    transferAt: instant(660), buyerActionAt: instant(710), rebuiltAt: instant(1210), endAt: instant(1220) })
  assert.equal(assessField(plan, exact).status, 'awaiting-independent-review')
})

test('recovery must expose an unacknowledged interval and preserve the actual verified successor', () => {
  const plan = fixture()
  for (const [name, key, expected] of [['acknowledged', 'archiveTip', 'archive-tip'],
    ['acknowledged', 'liveTip', 'uncovered-interval'], ['pending', 'liveTip', 'uncovered-interval'],
    ['exited', 'successorTip', 'rebuilt-tip']]) {
    const record = observations(plan)
    const points = record.cuts[name].points
    if (name === 'pending') {
      points.liveTip = points.archiveTip
      points.successorTip = points.archiveTip
    } else points[key] = hash('substitution')
    assert(assessField(plan, record).gaps.some(g => g.check === expected))
  }
})

test('the pending update and subsequent custody actions must fall inside their own windows', () => {
  const plan = fixture()
  for (const [name, key, at, reason] of [['pending', 'pendingAt', 11, 'update-outside-interval'],
    ['pending', 'pendingAt', 0, 'update-outside-interval'], ['exited', 'controlAt', 35, 'custody-order'],
    ['exited', 'transferAt', 48, 'custody-order'], ['exited', 'buyerActionAt', 71, 'custody-order']]) {
    const copy = observations(plan)
    copy.cuts[name].times[key] = instant(at)
    assert(assessField(plan, copy).gaps.some(g => g.check === reason))
  }
  for (const key of ['asset', 'inventory', 'readerReceipt', 'holderReceipt', 'tip']) {
    const copy = observations(plan)
    copy.cuts.acknowledged.recovered[key] = hash('replacement')
    assert.equal(assessField(plan, copy).status, 'failed')
  }
})

test('a live dependency, missing role, reused trace or unauthorised extra fields cannot pass', () => {
  const plan = fixture()
  const record = observations(plan)
  record.cuts.acknowledged.isolation.keyService = 'failed'
  assert.equal(assessField(plan, record).status, 'failed')
  const lacking = observations(plan)
  lacking.cuts.pending.traces.wallet = null
  assert.equal(assessField(plan, lacking).status, 'incomplete')
  record.cuts.pending.traces.origin = record.cuts.exited.traces.observer
  assert.throws(() => assessField(plan, record), /reused/)
  const unexpected = observations(plan)
  unexpected.cuts.exited.secret = 'unexpected'
  assert.throws(() => assessField(plan, unexpected), /extra/)
  const skipped = observations(plan)
  delete skipped.cuts.acknowledged.reader.claims
  assert.throws(() => assessField(plan, skipped), /Missing/)
})

test('offline preparation and replay preserve incomplete evidence and refuse overwriting a trial', t => {
  const root = mkdtempSync(join(tmpdir(), 'local-shutdown-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const plan = fixture()
  save(join(root, 'actors.json'), plan.declarations)
  save(join(root, 'limits.json'), plan.limits)
  const run = (file, args) => spawnSync(process.execPath, [join(directory, file + '.mjs'), ...args],
    { cwd: root, encoding: 'utf8' })
  const prepare = () => run('prepare', ['--out=trial', '--declarations=actors.json', '--limits=limits.json'])
  assert.equal(prepare().status, 0)
  const pinned = read(join(root, 'trial/plan.json'))
  assert.equal(prepare().status, 1)
  assert.deepEqual(read(join(root, 'trial/plan.json')), pinned)
  const assess = () => run('check', ['--trial=trial'])
  const pending = assess()
  assert.equal(pending.status, 2)
  assert.equal(JSON.parse(pending.stdout).status, 'incomplete')
  save(join(root, 'trial/observations.json'), {})
  assert.equal(assess().status, 1)
})
