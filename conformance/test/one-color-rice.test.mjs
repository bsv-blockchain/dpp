import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { assess, discovery, freeze, read, review, routes, save, topics, witness } from '../../examples/one-color/rice/field.mjs'
import { allowed, canIssue, publicFiles, restricted, source, statement } from '../../examples/one-color/rice/routes.mjs'
import { replay, sha256 } from '../../examples/one-color/rice/replay.mjs'

const directory = resolve(import.meta.dirname, '../../examples/one-color/rice')
const fill = (object, value) => {
  for (const key of Object.keys(object)) object[key] = typeof value === 'function' ? value(key) : value
}
const decision = id => ({ state: 'confirmed', owner: 'R01', decidedOn: '2026-12-19',
  source: sha256('private source ' + id), record: sha256('decision ' + id) })

// These fictional decisions exist only in isolated tests. The workshop
// always starts without any partner, jurisdiction or target values.
function scope() {
  const data = discovery()
  fill(data.topics, decision)
  fill(data.commitments, key => sha256('record ' + key))
  data.choices = { subject: 'item', workflow: 'handover', custody: 'holder', recipient: 'domestic', inspection: 'included' }
  data.targets = { cases: 2, maxHandoverMs: 60000, maxRecoveryMs: 120000, maxCostMinor: 20 }
  for (const row of data.evidence) {
    row.decision = decision('evidence-' + row.kind)
    fill(row.routes, 'deny')
    if (row.kind === 'image') {
      row.decision.state = 'excluded'
      continue
    }
    row.use = 'required'
    row.scope = ['transaction', 'anchor'].includes(row.kind) ? 'public' : 'domestic'
    row.routes.domesticRecipient = row.routes.domesticBackup = 'allow'
    if (row.scope === 'public') row.routes.ledger = 'allow'
  }
  return data
}
const when = ms => new Date(Date.UTC(2026, 11, 20) + ms).toISOString()
function observations(plan) {
  const record = witness(plan)
  record.mandate = sha256('signed ' + plan.trial)
  for (const [index, sample] of record.samples.entries()) {
    sample.label = sha256('sample ' + index)
    sample.costMinor = 20
    Object.assign(sample, { startedAt: when(0), handedOverAt: when(60000), lossAt: when(75000), recoveredAt: when(195000) })
    fill(sample.records, key => sha256(plan.trial + index + key))
    fill(sample.checks, 'observed')
    for (const [i, item] of sample.evidence.entries()) {
      item.delivery = plan.scope.evidence[i].decision.state === 'excluded' ? 'absent' : 'recovered'
      item.boundaries = 'observed'
    }
    if (sample.mass) sample.mass = { inputGrams: 3000000, remainingGrams: 400000, outputGrams: 2300000, lossGrams: 300000 }
  }
  return record
}
function blocked(edit, reason) {
  const input = scope()
  edit(input)
  const result = review(input)
  assert.equal(result.status, 'blocked')
  assert(result.gaps.some(item => item.reason === reason), reason)
  assert.throws(() => freeze(input))
}

test('rice discovery keeps all twelve topics, commitments and permissions open until reviewed', () => {
  const blank = discovery()
  assert.equal(topics.length, 12)
  assert.deepEqual(Object.keys(blank.topics), topics)
  assert(Object.values(blank.topics).every(v => v.owner === null && v.state === 'open'))
  assert(Object.values(blank.commitments).every(v => v === null))
  assert(blank.evidence.every(e => routes.every(k => e.routes[k] === 'undecided')))
  assert.equal(review(blank).status, 'incomplete')
  assert.throws(() => freeze(blank))
  const edited = scope()
  for (const name of topics) {
    const copy = structuredClone(edited)
    copy.topics[name].record = null
    assert.equal(review(copy).status, 'incomplete')
  }
  assert.equal(review(edited).status, 'awaiting-scope-review')
  blocked(v => { v.topics.access.state = 'conflict' }, 'conflicting-rules')
  blocked(v => { v.topics.control.state = 'excluded' }, 'required-decision')
})

test('a decision needs provenance and a date, with no extra fields or embedded identifiers', () => {
  for (const edit of [s => { s.topics.project.decidedOn = '2026-02-30' }, s => { s.choices.country = 'A' },
    s => { s.topics.project.record = s.topics.project.source }, s => { s.evidence[0].decision.source = s.evidence[0].decision.record },
    s => { s.topics.control.owner = 'a name' }, s => { s.commitments.edition = 'https://example.org' },
    s => { s.evidence[1].decision.record = s.topics.project.record }, s => { s.commitments.handover = s.commitments.edition },
    s => { delete s.evidence[1].routes.logs }, s => { s.targets.cases = 0 }, s => { s.targets.maxCostMinor = 0.5 }]) {
    const draft = scope()
    edit(draft)
    assert.throws(() => review(draft))
  }
})

test('disclosure decisions cover public transaction bytes, foreign recovery, support and travelling wallets', () => {
  blocked(s => { s.evidence[0].routes.ledger = 'deny' }, 'public-bytes-unapproved')
  blocked(s => { s.evidence[1].scope = 'named' }, 'restricted-publication')
  blocked(s => { s.evidence[3].scope = 'public' }, 'private-receipt')
  blocked(s => { s.evidence[4].routes.domesticBackup = 'deny' }, 'no-recovery')
  blocked(s => { s.evidence[5].routes.publicIndex = 'allow' }, 'excluded-material')
  for (const name of ['foreignPeer', 'foreignBackup', 'foreignRecipient', 'remoteSupport', 'walletAbroad']) {
    blocked(s => { s.evidence[4].routes[name] = 'allow' }, 'domestic-boundary')
  }
  for (const name of ['ledger', 'publicIndex', 'associationIndex']) {
    blocked(s => { s.evidence[4].routes[name] = 'allow' }, 'restricted-publication')
  }
})

test('a signed result abroad cannot substitute for a required domestic document', () => {
  const data = scope()
  data.choices.recipient = 'abroad'
  for (const row of data.evidence.slice(0, 4)) {
    if (row.scope === 'domestic') row.scope = 'named'
    row.routes.foreignRecipient = 'allow'
  }
  const gap = review(data)
  assert.deepEqual(gap.gaps, [{ path: 'evidence/4', reason: 'recipient-cannot-obtain' }])
  data.evidence[4].use = 'retain'
  const plan = freeze(data)
  const record = observations(plan)
  assert.equal(assess(plan, witness(plan)).status, 'incomplete')
  for (const sample of record.samples) {
    assert.equal(sample.checks['destination-grant'], 'observed')
    sample.evidence[4].delivery = 'retained'
  }
  assert.equal(assess(plan, record).status, 'awaiting-partner-review')
})

test('unsupported commodity and workflow choices stop before a 1Color trial', () => {
  blocked(s => { s.choices.subject = 'commodity-balance' }, 'design-review')
  blocked(s => { s.choices.workflow = 'transformation' }, 'lot-required')
  blocked(s => { s.evidence = s.evidence.filter(e => e.kind !== 'receipt') }, 'required-class')
  blocked(s => { s.choices.inspection = 'excluded' }, 'inspection-excluded')
  blocked(s => {
    s.choices.workflow = 'transformation'
    s.choices.subject = 'lot'
    s.topics.quantities.state = 'excluded'
  }, 'mass-rules-required')
})

test('managed observation has its own recovery checks and does not require a personal wallet', () => {
  const data = scope()
  Object.assign(data.choices, { workflow: 'observe', custody: 'managed', inspection: 'excluded' })
  data.evidence = data.evidence.filter(e => ['transaction', 'document'].includes(e.kind))
  const plan = freeze(data)
  const row = witness(plan).samples[0]
  assert.equal(row.checks['custodian-mandate'], 'pending')
  assert.equal(row.checks['operator-loss'], 'pending')
  for (const key of ['buyer-acceptance', 'fresh-wallet', 'independent-claim']) assert(!Object.hasOwn(row.checks, key))
  assert.equal(assess(plan, observations(plan)).status, 'awaiting-partner-review')
})

test('the plan commits to exact scope, routes, targets, decision records and trial identity', () => {
  const plan = freeze(scope()), other = freeze(scope())
  assert.notEqual(plan.trial, other.trial)
  const record = observations(plan)
  assert.throws(() => assess(other, record))
  for (const change of [s => { s.choices.custody = 'managed' }, s => { s.evidence[0].routes.logs = 'allow' },
    s => { s.targets.maxCostMinor++ }, s => { s.topics.project.record = sha256('changed') }]) {
    const copy = structuredClone(plan)
    change(copy.scope)
    assert.throws(() => assess(copy, record))
  }
  assert.throws(() => replay(record))
  assert.throws(() => assess(plan, { mode: 'rehearsal', status: 'rehearsal-only' }))
})

test('each sample requires distinct evidence, witnessed authorisation and all controls', () => {
  const plan = freeze(scope())
  const record = observations(plan)
  const second = record.samples[1]
  second.records.observer = record.samples[0].records.observer
  assert.throws(() => assess(plan, record))
  for (const edit of [r => { r.samples.pop() }, r => { r.samples[0].evidence.pop() },
    r => { delete r.samples[0].checks['no-unapproved-copies'] }, r => { r.mandate = plan.scope.commitments.pilotMandate }]) {
    const copy = observations(plan)
    edit(copy)
    assert.throws(() => assess(plan, copy))
  }
  for (const [key, expected] of [['pending', 'incomplete'], ['unsupported', 'blocked'], ['blocked', 'blocked'], ['failed', 'failed']]) {
    const copy = observations(plan)
    copy.samples[1].evidence[1].boundaries = key
    assert.equal(assess(plan, copy).status, expected)
  }
  const missing = observations(plan)
  missing.mandate = null
  assert.equal(assess(plan, missing).status, 'incomplete')
})

test('inclusive time and cost limits apply to each sample and unobserved times remain pending', () => {
  const plan = freeze(scope())
  assert.equal(assess(plan, observations(plan)).status, 'awaiting-partner-review')
  for (const change of [{ costMinor: 21 }, { handedOverAt: when(60001) }, { recoveredAt: when(195001) },
    { lossAt: when(-1) }, { handedOverAt: when(-1) }, { recoveredAt: when(40000) }]) {
    const record = observations(plan)
    Object.assign(record.samples[1], change)
    assert.equal(assess(plan, record).status, 'failed')
  }
  const pending = observations(plan)
  pending.samples[0].recoveredAt = null
  assert.equal(assess(plan, pending).status, 'incomplete')
})

test('mass reconciliation includes remainder and loss, with safe integer grams and explicit tolerance', () => {
  const settings = scope()
  Object.assign(settings.choices, { subject: 'lot', workflow: 'transformation' })
  settings.toleranceGrams = 1
  const plan = freeze(settings)
  const record = observations(plan)
  const row = record.samples[0]
  assert.equal(row.checks['no-double-counting'], 'observed')
  row.mass.inputGrams++
  assert.equal(assess(plan, record).status, 'awaiting-partner-review')
  row.mass.lossGrams = 0
  assert.equal(assess(plan, record).status, 'failed')
  row.mass.outputGrams = 3000000
  assert.equal(assess(plan, record).status, 'failed')
  row.mass.outputGrams = Number.MAX_SAFE_INTEGER
  assert.throws(() => assess(plan, record))
  row.mass.outputGrams = 0.01
  assert.throws(() => assess(plan, record))
  row.mass.outputGrams = null
  assert.equal(assess(plan, record).status, 'incomplete')
})

test('the rehearsal permits only the agreed bytes before and after a withdrawal', () => {
  const permission = { publicProfile: 'allowed', transaction: 'allowed', anchor: 'allowed', links: 'allowed',
    signedResult: 'allowed', destination: 'B', purpose: 'inspect', recipient: 'verifier', current: true }
  assert(canIssue(permission))
  assert.deepEqual(allowed('public-two', permission), publicFiles)
  const abroad = allowed('named-abroad', permission)
  assert.deepEqual(abroad, [...publicFiles, statement])
  for (const k of [source, ...restricted]) assert(!abroad.includes(k))
  assert.deepEqual(allowed('domestic-recovery', permission), [])
  assert.deepEqual(allowed('unknown', permission), [])
  assert.deepEqual(allowed('named-abroad', { ...permission, current: false }), [])
  for (const key of ['publicProfile', 'transaction', 'anchor', 'links']) {
    assert.deepEqual(allowed('public-one', { ...permission, [key]: 'unknown' }), [])
  }
})

test('standalone field commands create blank forms, protect earlier records and separate rehearsals', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'rice-forms-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const run = (...args) => spawnSync(process.execPath, [join(directory, 'pilot.mjs'), ...args], { cwd, encoding: 'utf8' })
  assert.equal(run('init', '--out=form.json').status, 0)
  assert.deepEqual(read(join(cwd, 'form.json')), discovery())
  assert.equal(run('init', '--out=form.json').status, 1)
  assert.equal(run('review', '--file=form.json').status, 2)
  assert.equal(run('freeze', '--file=form.json', '--out=trial').status, 1)
  assert(!existsSync(join(cwd, 'trial')))
  save(join(cwd, 'test.json'), scope())
  assert.equal(run('freeze', '--file=test.json', '--out=trial').status, 0)
  assert.equal(run('freeze', '--file=test.json', '--out=trial').status, 1)
  assert.equal(run('check', '--trial=trial').status, 2)
  assert.equal(run('replay', '--trial=trial').status, 1)
  save(join(cwd, 'trial/observations.json'), {})
  assert.equal(run('check', '--trial=trial').status, 1)
})
