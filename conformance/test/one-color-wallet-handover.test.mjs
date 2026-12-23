import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { previewVersions } from '../../scripts/lib/one-color-archive.mjs'
import { consumer } from '../../examples/one-color/packages.mjs'
import { catalogue, suites } from '../../examples/one-color/wallet/handover/results.mjs'
import { hash, inventory, json, verify } from '../../examples/one-color/wallet/handover/integrity.mjs'
import { serve } from '../../examples/one-color/wallet/handover/transport.mjs'

const source = join(import.meta.dirname, '../../examples/one-color/wallet/handover')
function temp(t) {
  const directory = mkdtempSync(join(tmpdir(), 'wallet-handover-'))
  t.after(() => rmSync(directory, { force: true, recursive: true }))
  return directory
}

test('the first handover keeps the DPP versions in both archived installations', () => {
  const wallet = json(join(source, 'reference-lock.json')).packages[''].dependencies
  const reader = json(join(source, '../../consumer-lock.json')).packages[''].dependencies
  assert.deepEqual(consumer.dependencies, reader)
  for (const name of ['@bsv/dpp-protocol', '@bsv/dpp-credentials', '@bsv/dpp-profiles']) {
    assert.equal(previewVersions.get(name), wallet[name])
  }
  assert.equal(previewVersions.get('@bsv/dpp-overlay'), '0.4.0-beta.14')
  assert.equal(reader['@bsv/dpp-protocol'], 'file:packs/reader.tgz')
})

test('the wallet baseline covers every exchange, including operator loss and both observations', () => {
  const expected = json(join(source, 'expected.json'))
  assert.deepEqual(Object.keys(expected), suites)
  assert.deepEqual(expected.editions.map(e => e.id), [
    '1-holder', '2-holder', '3-holder', '4-holder', '4-operator', '5-custodian', '6-holder', '7-holder', '8-holder',
  ])
  assert.deepEqual(expected.relationships.map(e => e.id), [
    'model', 'lot', 'replacement', 'sequence', 'combined', 'partial', 'components',
  ])
  assert.deepEqual(expected.evidence.map(e => e.id), ['conformant', 'non_conformant'])
  const all = Object.values(expected).flat()
  const sum = fn => all.reduce((n, e) => n + fn(e), 0)
  assert.deepEqual([all.length, sum(e => e.steps.length), sum(e => e.reviews), sum(e => e.refusals.length),
    sum(e => e.pulls)], [19, 110, 472, 610, 45])
})

test('the wallet inventory excludes the recipient and rejects changes, additions and links', t => {
  const directory = temp(t)
  const root = join(directory, 'kit'), file = join(root, 'package.json'), grant = join(directory, 'grant.json')
  mkdirSync(root)
  const sample = JSON.stringify({ version: 'trial' })
  writeFileSync(file, sample)
  writeFileSync(grant, 'sealed')
  writeFileSync(join(root, 'manifest.json'), JSON.stringify({ format: 'dpp-wallet-handover@1',
    version: 'trial', files: inventory(root), recipientSha256: hash(grant) }))
  verify(root)
  verify(root, grant)
  writeFileSync(grant, 'changed')
  assert.throws(() => verify(root, grant), /recipient grant/)
  const extra = join(root, 'extra')
  writeFileSync(extra, '')
  assert.throws(() => verify(root), /extra/)
  unlinkSync(extra)
  writeFileSync(file, '{}')
  assert.throws(() => verify(root), /package.json/)
  unlinkSync(file)
  assert.throws(() => verify(root), /package.json/)
  writeFileSync(grant, sample)
  symlinkSync(grant, file)
  assert.throws(() => verify(root), /regular file/)
})

function sample(letter = 'a') {
  const recordId = letter.repeat(64) + ':0'
  const at = '2026-12-20T12:00:00.000Z'
  return { format: 'dpp-wallet-editions@1', startedAt: at, finishedAt: at, records: 1, refusals: 1, runs: [{
    version: 8, role: 'holder', assetId: recordId.replace(':', '_'),
    states: [{ recordId, recordDigest: letter.repeat(64), op: 'ISSUE', satoshis: 1, holds: 0,
      payment: { inputSatoshis: 1000, feeSatoshis: 2, changeSatoshis: 997, draftBytes: 1900, signedBytes: 1899 } }],
    timeline: [{ at, from: 'A', to: 'B', ms: 10, records: 1 }],
    observations: ['A', 'B'].map(site => ({ site, records: 1, last: recordId, spendable: recordId, anchor: null })),
    reviews: [{ recordId, operation: 'restore', dataAccess: 'public-only', answer: 'approve' }],
    refusals: [{ scenario: 'old backup', reason: 'stale-history' }],
  }] }
}

test('comparison follows fresh records, checks repeat freshness and allows concurrent reads', () => {
  const fresh = new Set(), first = sample(), second = sample('b')
  second.runs[0].observations.reverse()
  second.runs[0].timeline[0].ms++
  second.runs[0].states[0].payment.signedBytes--
  assert.deepEqual(catalogue('editions', first, fresh), catalogue('editions', second, fresh))
  assert.throws(() => catalogue('editions', first, fresh), /Reused transaction/)
  first.runs[0].version = 2
  second.runs[0].version = 2
  assert.notDeepEqual(catalogue('editions', first), catalogue('editions', second))
})

test('comparison distinguishes consent, fees, links, provider direction and refusal reasons', () => {
  const base = catalogue('editions', sample())
  for (const change of [
    r => { r.reviews[0].answer = 'decline' }, r => { r.reviews[0].dataAccess = 'workshop-document' },
    r => { r.states[0].holds++ }, r => { r.timeline[0].from = 'B' },
    r => { r.refusals[0].reason = 'anything' }, r => { r.observations[0].spendable = null },
  ]) {
    const report = sample()
    change(report.runs[0])
    assert.notDeepEqual(catalogue('editions', report), base)
  }
  for (const change of [
    r => { r.timeline[0].ms = 15001 }, r => { r.reviews[0].recordId = 'c'.repeat(64) + ':0' },
    r => { r.states[0].payment.changeSatoshis++ }, r => { r.states[0].payment.signedBytes = 1901 },
    r => { r.states[0].payment.feeSatoshis++ }, r => { r.assetId = 'wrong' },
  ]) {
    const report = sample()
    change(report.runs[0])
    assert.throws(() => catalogue('editions', report))
  }
})

test('the optional transport preserves typed bytes and passes decisions to the wallet unchanged', async () => {
  const channel = new EventEmitter()
  channel.send = data => channel.emit('reply', data)
  const request = async (op, data) => {
    const response = once(channel, 'reply')
    channel.emit('message', { op, data })
    return (await response)[0]
  }
  serve(async (op, data, review) => {
    if (op === 'fail') throw new Error('private details')
    if (op === 'read') return data
    const decision = await review({ challenge: 'fresh', digest: 'terms' })
    if (decision.digest !== 'terms') throw Object.assign(new Error(), { reason: 'review-changed' })
    return decision
  }, channel)
  const payload = Uint8Array.of(1, 2)
  assert.deepEqual(await request('read', payload), { result: payload })
  assert.deepEqual(await request('sign'), { prompt: { challenge: 'fresh', digest: 'terms' } })
  assert.deepEqual(await request('read'), { error: 'busy' })
  assert.deepEqual(await request('decision', { digest: 'changed' }), { error: 'review-changed' })
  assert.deepEqual(await request('decision'), { error: 'unexpected-decision' })
  assert.deepEqual(await request('fail'), { error: 'wallet-error' })
})

test('a path alias cannot silently skip wallet result checks', t => {
  const alias = join(temp(t), 'link')
  symlinkSync(source, alias, 'dir')
  const result = spawnSync(process.execPath, [join(alias, 'compare.mjs'), '--results='],
    { encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /non-empty path/)
})

test('the launcher refuses invalid selections and unsafe outputs before installing', t => {
  const directory = temp(t)
  for (const [args, pattern] of [
    [['--suite=missing', '--out=new'], /Choose interop/],
    [['--suite=evidence', '--out=new'], /Supply --recipient/],
    [['--suite=editions', '--out=.'], /fresh --out/],
    [['--suite=relationships', '--out=new', '--wallet=.'], /external .mjs/],
  ]) {
    const result = spawnSync(process.execPath, [join(source, 'run.mjs'), '--offline', ...args],
      { cwd: directory, encoding: 'utf8' })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, pattern)
  }
  assert.deepEqual(Object.keys(inventory(directory)), [])
})
