import assert from 'node:assert/strict'
import { fields, hashOf, hex, periods, same } from './common.mjs'
import { convergence, needsPacket, packetId, sites, steps, workFor } from './schedule.mjs'

const controls = [
  'different-administrators', 'separate-infrastructure', 'separate-credentials', 'separate-databases',
  'separate-backups', 'independent-header-sources', 'authenticated-discovery', 'independent-files',
  'policies-and-coverage', 'clock-bounds', 'retention', 'no-shared-cache-or-writes', 'platform-offline',
  'continuous-outages', 'independent-wallet', 'managed-exit-and-receipt', 'empty-holder-restore',
  'authorised-document', 'public-and-unauthorised-denied', 'missing-and-changed-images', 'fresh-recipient',
  'wallet-transfer-through-b', 'next-action-through-b', 'former-holder-refused', 'reverse-wallet-journey',
  'web-resynchronised', 'alternating-fresh-writes', 'no-duplicate-credit', 'authenticated-withdrawal',
  'external-spend', 'policy-disagreement', 'valid-continuation', 'cost-and-coverage',
]
const provenance = ['administration', 'infrastructure', 'database', 'credentials', 'backup', 'discovery',
  'headers', 'files', 'build', 'policy', 'trace']
const initial = (keys, value) => Object.fromEntries(keys.map(k => [k, value]))

const declared = provenance.filter(k => k !== 'trace')
export const template = () => ({ A: initial(declared, null), B: initial(declared, null) })

export function commitments(declarations) {
  fields(declarations, sites)
  return Object.fromEntries(sites.map(site => {
    fields(declarations[site], declared)
    const values = declared.map(key => declarations[site][key])
    assert(values.every(hex), 'Complete the operator declarations before a field run')
    return [site, hashOf(values)]
  }))
}

export function worksheet(plan, declarations) {
  return { format: 'dpp-provider-witness@1', trial: plan.trial,
    A: { ...initial(provenance, null), ...declarations?.A },
    B: { ...initial(provenance, null), ...declarations?.B }, observerTrace: null,
    checks: initial(controls, 'pending') }
}

export function witnesses(plan, record) {
  const blank = worksheet(plan)
  fields(record, Object.keys(blank))
  assert(record.format === blank.format && record.trial === plan.trial, 'Wrong witness trial')
  fields(record.checks, controls)
  const gaps = []
  for (const item of controls) {
    const state = record.checks[item]
    assert(['pending', 'observed', 'blocked', 'unsupported', 'failed'].includes(state), 'Unknown witness result')
    if (state !== 'observed') gaps.push({ check: item, state })
  }
  const used = new Set()
  function origin(label, digest, reusable = false) {
    if (digest === null) return gaps.push({ check: label, state: 'pending' })
    assert(hex(digest), 'Expected a SHA-256 digest for ' + label)
    if (!reusable) {
      assert(!used.has(digest), 'Reused provenance at ' + label)
      used.add(digest)
    }
  }
  for (const site of sites) {
    fields(record[site], provenance)
    for (const label of provenance) origin(site + '/' + label, record[site][label], ['policy', 'build'].includes(label))
  }
  origin('observerTrace', record.observerTrace)
  if (plan.mode === 'field') {
    for (const site of sites) {
      const values = declared.map(k => record[site][k])
      assert(values.every(hex) && hashOf(values) === plan.operators[site], 'Changed operator declaration')
    }
  }
  const builds = !record.A.build || !record.B.build ? 'unknown' :
    record.A.build === record.B.build ? 'same-build' : 'different-builds'
  return { builds, gaps }
}

function time(n) {
  assert(Number.isSafeInteger(n) && n > 0 && n < 8640000000000000, 'Invalid millisecond timestamp')
}
function windowOf(event, previous = 0) {
  time(event.started)
  time(event.finished)
  assert(event.started >= previous && event.finished >= event.started, 'Non-monotonic log')
}
function samples(event, list, limits) {
  assert(Array.isArray(list) && list.length === periods(limits) + 1,
    'Missing observation interval')
  let end = event.started
  for (const item of list) {
    assert(Array.isArray(item) && item.length === 2)
    const [started, finished] = item
    windowOf({ started, finished }, end)
    end = finished
  }
  assert(end <= event.finished, 'Observation outside interval')
  return { count: list.length, durationMs: end - list[0][0],
    maxGapMs: Math.max(...list.slice(1).map(([at], i) => at - list[i][0])) }
}

function operatorEvents(plan, report, site, pins) {
  const work = workFor(site)
  fields(report, ['format', 'site', 'trial', 'events'])
  assert(report.format === 'dpp-operator-log@1' && report.trial === plan.trial && report.site === site &&
    Array.isArray(report.events) && report.events.length === work.length, 'Wrong or incomplete operator log')
  const events = {}
  let end = 0
  for (const [i, event] of report.events.entries()) {
    const step = work[i]
    fields(event, ['id', 'started', 'finished', 'result'])
    assert(event.id === step.id, 'Wrong operator sequence')
    windowOf(event, end)
    end = event.finished
    const value = event.result
    if (needsPacket(step)) same(value, pins.packets[packetId(step)], 'Substituted write or proof')
    else if (step.action === 'scope') {
      same(value, { passport: 'scope-refused', colour: 'scope-refused' }, 'Expected incompatible scope')
    } else if (['passport', 'pull'].includes(step.action)) {
      const v = step.expect[site]
      const before = steps[steps.indexOf(step) - 1].expect[site]
      const records = v.passport + Number(!!v.secondary)
      const additions = records - before.passport - Number(!!before.secondary)
      if (step.action === 'passport') {
        same(value, { records, anchors: Number(v.anchor), colour: null }, 'Unexpected partial pull')
      } else {
        assert(Number.isSafeInteger(value.repairs) && value.repairs >= 0 && value.repairs <= additions +
          Number(v.anchor) - Number(before.anchor), 'Unexpected repair count')
        same(value, { records, anchors: Number(v.anchor),
          colour: v.colour - before.colour + (v.secondary ?? 0) - (before.secondary ?? 0),
          proofs: 0, repairs: value.repairs }, 'Unexpected pull result')
      }
    } else if (step.action !== 'steady') same(value, null, 'Unexpected operator result')
    events[step.id] = event
  }
  return events
}

// Observe both native indexes at every stop. Treat lag, outages and
// deliberately incomplete evidence as explicit states, never a quorum.
export function assess(plan, pins, logs, observer, witness, expectedView) {
  const { limits } = plan
  const { builds, gaps } = witnesses(plan, witness)
  const operators = Object.fromEntries(sites.map(site => [site, operatorEvents(plan, logs[site], site, pins)]))
  fields(observer, ['format', 'trial', 'events'])
  assert(observer.trial === plan.trial && observer.format === 'dpp-observer-log@1' &&
    Array.isArray(observer.events) && observer.events.length === steps.length, 'Wrong or incomplete observer log')
  const seen = {}, timing = {}, intervals = {}
  const slack = 2 * limits.clockErrorMs
  let previous = 0
  const fail = check => gaps.push({ check, state: 'failed' })
  for (const [i, step] of steps.entries()) {
    const e = observer.events[i]
    fields(e, ['id', 'started', 'finished', 'views', 'times', 'samples'])
    assert(e.id === step.id, 'Unexpected observer sequence')
    windowOf(e, previous)
    const expected = Object.fromEntries(sites.map(site => [site, expectedView(step.expect[site])]))
    same(e.views, expected, 'Observed history differs at ' + step.id)
    fields(e.times, sites)
    for (const site of sites) {
      const stamps = e.times[site]
      if (!step.expect[site]) same(stamps, {}, 'Unexpected results at offline endpoint')
      else {
        fields(stamps, ['passport', 'colour'])
        windowOf({ started: stamps.passport, finished: stamps.colour }, e.started)
        assert(stamps.colour <= e.finished, 'Observed after checkpoint')
      }
    }
    if (step.action === 'steady') intervals.observer = samples(e, e.samples, limits)
    else same(e.samples, null, 'Unexpected interval')
    for (const site of sites) {
      const action = operators[site][step.id]
      if (!action) continue
      assert(action.started + slack >= previous, 'Action preceded the previous observation')
      if (step.action === 'steady') {
        intervals[site] = samples(action, action.result, limits)
        assert(action.finished <= observer.events[i + 1].started + slack, 'Still sampling at the next checkpoint')
      } else assert(action.finished <= e.started + slack, 'Observed before the operator finished')
    }
    seen[e.id] = e
    previous = e.finished
  }
  for (const [role, value] of Object.entries(intervals)) {
    if (value.durationMs < limits.observationMs || value.maxGapMs > limits.pullMs + slack) fail(role + '/cadence')
  }
  const overlap = [seen.steady.samples, ...sites.map(site => operators[site].steady.result)]
  const overlapMs = Math.min(...overlap.map(v => v.at(-1)[1])) - Math.max(...overlap.map(v => v[0][0]))
  const overlapLowerMs = overlapMs - slack
  if (overlapLowerMs < limits.observationMs) fail('shared-observation')
  const laneMaxUpperMs = { passport: 0, colour: 0 }
  for (const [from, to] of convergence) {
    const action = operators[steps.find(s => s.id === from).site][from]
    timing[from] = Math.max(0, seen[to].finished - action.started + slack)
    if (timing[from] > limits.agreementMs) fail(from + '/lag')
    for (const role of Object.keys(laneMaxUpperMs)) {
      const last = Math.max(...sites.map(site => seen[to].times[site][role]))
      laneMaxUpperMs[role] = Math.max(laneMaxUpperMs[role], last - action.started + slack)
    }
  }
  const outages = {}
  for (const site of sites) {
    const n = site.toLowerCase()
    const returned = operators[site]['return-' + n]
    const outageMs = returned.started - seen['lose-' + n].finished - slack
    const recoveryMs = seen['recover-' + n].finished - returned.started + slack
    const rebuildMs = seen['rebuild-' + n].finished - operators[site]['blank-' + n].started + slack
    outages[site] = { outageMs, recoveryMs, rebuildMs }
    if (outageMs < limits.outageMs) fail(site + '/outage')
    if (recoveryMs > limits.recoveryMs) fail(site + '/recovery')
    if (rebuildMs > limits.recoveryMs) fail(site + '/rebuild')
  }
  const status = gaps.some(g => g.state === 'failed') ? 'failed' :
    gaps.some(g => ['blocked', 'unsupported'].includes(g.state)) ? 'blocked' :
      gaps.length ? 'incomplete' : plan.mode === 'field' ? 'awaiting-independent-review' : 'rehearsal-only'
  return { format: 'dpp-provider-assessment@1', mode: plan.mode, status, builds,
    trial: plan.trial, limits, fixture: plan.fixture, assets: [pins.trust.assetId, pins.secondary.assetId],
    checkpoints: steps.length, lagUpperMs: timing, maxLagUpperMs: Math.max(...Object.values(timing)),
    outages, intervals, overlapMs, overlapLowerMs, laneMaxUpperMs, proofDeliveryMs: seen['colour-proof'].finished - seen.transfer.finished,
    from: new Date(observer.events[0].started).toISOString(), to: new Date(previous).toISOString(),
    lateProof: 'both-indexes-checked', scopeMismatch: 'refused', missingRoot: 'refused-by-observer',
    externalSpend: 'consumed-without-successor', settlement: 'unknown', globalSpendability: 'unknown', gaps }
}
