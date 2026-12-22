// Built-ins only. The driver checks real signatures and transactions before
// writing reports. This second check compares their observable behaviour.
import assert from 'node:assert/strict'
import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { hash, json, sha256 } from './integrity.mjs'

export const suites = ['interop', 'editions', 'relationships', 'evidence']
const root = import.meta.dirname
const hex = /^[a-f0-9]{64}$/
const point = /^[a-f0-9]{64}:0$/
const formats = { interop: 'dpp-wallet-interoperability@1', editions: 'dpp-wallet-editions@1',
  relationships: 'dpp-wallet-relationships@1', evidence: 'dpp-wallet-evidence@1' }
const positive = n => Number.isSafeInteger(n) && n > 0
const timestamp = date => assert.equal(new Date(date).toISOString(), date)
const ordered = value => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object' ?
  Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])])) : value
const digest = value => sha256(JSON.stringify(ordered(value)))

function payment(p, carrier) {
  assert(positive(p.draftBytes) && positive(p.signedBytes) && p.signedBytes <= p.draftBytes)
  assert.equal(p.feeSatoshis, Math.ceil(p.draftBytes / 1000))
  assert(positive(p.inputSatoshis) && (p.changeSatoshis === 0 || positive(p.changeSatoshis)))
  assert.equal(p.inputSatoshis, carrier + p.feeSatoshis + p.changeSatoshis)
  delete p.draftBytes
  delete p.signedBytes
}

function exchange(suite, run, fresh) {
  const { states, timeline, observations, reviews, consent, refusals, ...result } = run
  const id = suite === 'interop' ? 'managed' : suite === 'editions' ? run.version + '-' + run.role :
    run.disposition ?? run.role
  const points = new Map(), digests = new Set()
  const remember = key => {
    assert(!fresh.has(key), 'Reused transaction in ' + id)
    fresh.add(key)
  }
  for (const [i, state] of states.entries()) {
    const { recordId, recordDigest } = state
    assert(point.test(recordId) && !points.has(recordId) && hex.test(recordDigest) && !digests.has(recordDigest))
    // The first three original issues precede every fresh wallet.
    const fixed = i === 0 && suite === 'editions' && run.version <= 3
    points.set(recordId, fixed ? recordId : i)
    digests.add(recordDigest)
    if (!fixed) {
      remember(recordId)
      delete state.recordDigest
    }
    if (state.payment) payment(state.payment, state.satoshis)
  }
  if ('assetId' in result) {
    const asset = points.keys().next().value.replace(':', '_')
    assert.equal(result.assetId, asset)
    if (result.discovery) {
      assert.equal(result.discovery.at(-1), 'ls_color_' + asset)
      result.discovery.pop()
    }
    delete result.assetId
  }
  if (suite === 'interop') {
    assert.equal(result.maxPullMs, Math.max(...timeline.map(p => p.ms)))
    assert(result.stableMs >= 1000)
    delete result.maxPullMs
    delete result.stableMs
    for (const recovery of result.recovery) {
      assert(positive(recovery.ms) && recovery.ms <= 30000)
      delete recovery.ms
    }
  }
  for (const pull of timeline) {
    assert(positive(pull.ms) && pull.ms <= 15000)
    timestamp(pull.at)
    delete pull.at
    delete pull.ms
  }
  // Concurrent reads may finish in either order. Preserve the entire
  // sequence at each service and the separate order of requested pulls.
  const providers = Object.groupBy(observations ?? [], o => o.site)
  let anchor
  for (const o of observations ?? []) {
    if (o.anchor === null) continue
    assert(hex.test(o.anchor))
    anchor ??= o.anchor
    assert.equal(o.anchor, anchor)
    o.anchor = true
  }
  if (anchor) remember(anchor + ':0')
  if (suite === 'evidence') {
    const inspection = result.inspection
    assert.equal(inspection.anchor, anchor + ':0')
    inspection.anchor = true
    payment(inspection.funding, 1)
    assert(positive(inspection.claimBytes) && positive(result.publicBytes))
    delete inspection.claimBytes
    delete result.publicBytes
    assert(hex.test(inspection.sourceDigest) && hex.test(result.manifestDigest))
    delete inspection.sourceDigest
    delete result.manifestDigest
  }
  // Replace references only after proving they point to an observed state.
  const claim = result.inspection?.verified.claimDigest
  const normal = value => JSON.parse(JSON.stringify(value, (key, v) => {
    if (key === 'claimDigest') {
      assert(hex.test(v) && v === claim)
      return true
    }
    if (['recordId', 'previous', 'spendable', 'last', 'retainedHold'].includes(key) && v !== null) {
      assert(typeof v === 'string' && point.test(v), 'Expected an outpoint in ' + id)
    }
    if (typeof v === 'string' && point.test(v)) {
      assert(points.has(v), 'Unknown state in ' + id)
      return points.get(v)
    }
    return v
  }))
  if (suite === 'interop') {
    // The driver permits multiple precise reasons in three refusal cases.
    for (const f of refusals) {
      assert(f.expected.split('|').includes(f.observed), 'Wrong refusal in ' + id)
      delete f.observed
    }
  }
  const decisions = consent?.independent ?? reviews
  return { id, steps: states.map(s => (s.code ? s.code + '/' : '') + (s.operation ?? s.reason ?? s.op)),
    reviews: decisions.length, pulls: timeline.length,
    refusals: refusals.map(f => [f.scenario, f.reason ?? f.expected]),
    checks: { states: digest(normal(states)), consent: digest(normal(consent ?? reviews)),
      providers: digest(normal({ providers, timeline })), refusals: digest(refusals), result: digest(normal(result)) } }
}

export function catalogue(suite, report, fresh = new Set()) {
  const { format, startedAt, finishedAt, mode, node, reference, independent, locks, ...body } = structuredClone(report)
  assert.equal(format, formats[suite])
  timestamp(startedAt)
  timestamp(finishedAt)
  assert(finishedAt >= startedAt)
  const runs = suite === 'interop' ? [body] : body.runs
  if (suite !== 'interop') {
    assert.deepEqual(Object.keys(body).sort(), ['records', 'refusals', 'runs'])
    assert.equal(body.records, runs.reduce((sum, r) => sum + r.states.length, 0))
    assert.equal(body.refusals, runs.reduce((sum, r) => sum + r.refusals.length, 0))
  }
  return runs.map(run => exchange(suite, run, fresh))
}

function compareSuite(name, expected, actual) {
  assert.equal(actual.length, expected.length, 'Wrong exchange count in ' + name)
  for (const [i, item] of expected.entries()) {
    const { checks, ...details } = item
    const { checks: observed, ...review } = actual[i]
    for (const k of Object.keys(details)) {
      assert(isDeepStrictEqual(details[k], review[k]), 'Unexpected ' + k + ' in ' + name + '/' + item.id)
    }
    for (const k of Object.keys(checks)) {
      assert.equal(observed[k], checks[k], 'Changed ' + k + ' in ' + name + '/' + item.id)
    }
  }
  const sum = fn => expected.reduce((total, r) => total + fn(r), 0)
  return { exchanges: expected.length, states: sum(r => r.steps.length), reviews: sum(r => r.reviews),
    refusals: sum(r => r.refusals.length), pulls: sum(r => r.pulls) }
}

export function compare(directory, selected, wallet, fresh = new Set()) {
  const expected = json(join(root, 'expected.json'))
  const supplied = json(join(root, 'control/wallet/package.json')).dependencies
  const ref = json(join(root, 'reference/package.json')).dependencies
  const results = {}
  for (const name of selected) {
    assert(suites.includes(name))
    const path = join(directory, name + '.json')
    assert(lstatSync(path).isFile())
    const report = json(path)
    for (const key of ['sdk', 'templates', 'color-permission-module', 'wallet-toolbox-client', 'overlay']) {
      assert.equal(report.reference['@bsv/' + key], ref['@bsv/' + key])
    }
    if (wallet !== 'supplied') assert(hex.test(wallet))
    assert.deepEqual(report.independent, wallet === 'supplied' ? supplied : { adapterSha256: wallet })
    if (name === 'interop') assert.deepEqual(report.locks, {
      reference: hash(join(root, 'reference/reference-lock.json')),
      wallet: wallet === 'supplied' ? hash(join(root, 'control/wallet/control-lock.json')) : null,
    })
    results[name] = compareSuite(name, expected[name], catalogue(name, report, fresh))
  }
  return { format: 'dpp-wallet-results@1', manifestSha256: hash(join(root, 'manifest.json')),
    wallet, complete: selected.length === suites.length, results }
}
