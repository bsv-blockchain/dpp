// This worksheet records references to privately held decisions. A complete
// record always needs human verification of the sources and the witnesses.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

export const topics = ['project', 'participants', 'subject', 'traceability', 'quantities', 'productRules',
  'access', 'control', 'field', 'integration', 'operations', 'pilot']
export const routes = ['ledger', 'publicIndex', 'domesticPeer', 'domesticBackup', 'domesticRecipient',
  'foreignPeer', 'foreignBackup', 'foreignRecipient', 'associationIndex', 'remoteSupport', 'logs', 'walletAbroad']
const foreign = ['foreignPeer', 'foreignBackup', 'foreignRecipient', 'walletAbroad']
const publicRoutes = ['ledger', 'publicIndex', 'associationIndex']
const choices = {
  subject: ['item', 'lot', 'other', 'commodity-balance'],
  workflow: ['observe', 'handover', 'transformation'],
  custody: ['holder', 'managed'],
  recipient: ['domestic', 'abroad'],
  inspection: ['included', 'excluded'],
}
const commitments = ['redactedLabel', 'handover', 'edition', 'authority', 'locations', 'operatingBudget', 'pilotMandate']
const targets = ['cases', 'maxHandoverMs', 'maxRecoveryMs', 'maxCostMinor']
const roles = ['sender', 'recipient', 'observer']
const evidenceKinds = ['transaction', 'anchor', 'result', 'receipt', 'document', 'image', 'other']
const controls = ['label-match', 'original-history', 'profile-and-status', 'authority', 'evidence-recovered',
  'unentitled-denied', 'lost-original', 'no-unapproved-copies', 'withdrawal', 'offline-and-resume',
  'field-usability', 'correction-and-support']
const keys = (list, value) => Object.fromEntries(list.map(k => [k, typeof value === 'function' ? value(k) : value]))
const lowerDigest = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const integer = value => Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0)
function fields(row, names) {
  assert(row && typeof row === 'object' && !Array.isArray(row))
  assert.deepEqual(Object.keys(row).sort(), [...names].sort(), 'Missing or extra fields')
}
function utc(when) {
  const date = Date.parse(when)
  assert(typeof when === 'string' && Number.isSafeInteger(date) && new Date(date).toISOString() === when, 'Expected a UTC time')
  return date
}
export function read(path) {
  const file = lstatSync(path)
  assert(file.isFile() && file.size <= 1048576, 'Use a bounded regular JSON file')
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { throw new Error('Invalid JSON input') }
}
export const fresh = path => mkdirSync(path, { mode: 0o700 })
export const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
const decision = () => ({ state: 'open', owner: null, decidedOn: null, source: null, record: null })
export const item = (kind = 'document') => ({ kind, decision: decision(), use: null, scope: null,
  routes: keys(routes, 'undecided') })
export function discovery() {
  return { format: 'dpp-rice-discovery@1', topics: keys(topics, decision), choices: keys(Object.keys(choices), null),
    commitments: keys(commitments, null), targets: keys(targets, null), toleranceGrams: null,
    evidence: ['transaction', 'anchor', 'result', 'receipt', 'document', 'image'].map(item) }
}

function findings() {
  const gaps = []
  function gap(path, reason = 'pending') { gaps.push({ path, reason }) }
  function requireValue(value, valid, path) {
    if (value === null) gap(path)
    else assert(valid(value), 'Invalid value at ' + path)
  }
  function result(complete) {
    const blocked = gaps.some(g => g.reason !== 'pending')
    return { status: blocked ? 'blocked' : gaps.length ? 'incomplete' : complete, gaps }
  }
  return { gap, requireValue, result }
}

export function review(input) {
  fields(input, Object.keys(discovery()))
  assert.equal(input.format, 'dpp-rice-discovery@1')
  const { gap, requireValue, result } = findings()
  const { topics: answers, choices: choice, evidence, commitments: pins, targets: limits } = input
  const records = new Set()
  function decisionRecord(row, path) {
    fields(row, Object.keys(decision()))
    requireValue(row.owner, v => typeof v === 'string' && /^R[0-9]{2,3}$/.test(v), path + '/owner')
    assert(['open', 'conflict', 'confirmed', 'excluded'].includes(row.state))
    if (row.state === 'open') gap(path)
    if (row.state === 'conflict') gap(path, 'conflicting-rules')
    if (row.decidedOn !== null) {
      assert(typeof row.decidedOn === 'string' && /^\d{4}-\d\d-\d\d$/.test(row.decidedOn))
      utc(row.decidedOn + 'T00:00:00.000Z')
    } else if (row.state !== 'open') gap(path + '/date')
    for (const name of ['source', 'record']) {
      if (row.state !== 'open' || row[name] !== null) requireValue(row[name], lowerDigest, path + '/' + name)
    }
    if (row.record) {
      assert.notEqual(row.record, row.source, 'A source cannot serve as its own decision record')
      assert(!records.has(row.record), 'Reused decision record')
      records.add(row.record)
    }
  }
  fields(answers, topics)
  for (const key of topics) {
    decisionRecord(answers[key], 'topics/' + key)
    if (answers[key].state === 'excluded' && !['quantities', 'integration'].includes(key)) gap(key, 'required-decision')
  }
  fields(choice, Object.keys(choices))
  for (const [key, values] of Object.entries(choices)) requireValue(choice[key], v => values.includes(v), 'choices/' + key)
  if (['other', 'commodity-balance'].includes(choice.subject)) gap('subject', 'design-review')
  fields(pins, commitments)
  for (const key of commitments) requireValue(pins[key], lowerDigest, 'commitments/' + key)
  const distinct = Object.values(pins).filter(Boolean)
  assert.equal(new Set(distinct).size, distinct.length, 'Reused commitment')
  fields(limits, targets)
  for (const key of targets) requireValue(limits[key], n => integer(n) && (key === 'maxCostMinor' || n > 0) &&
    (key !== 'cases' || n <= 64), 'targets/' + key)
  if (choice.workflow === 'transformation') {
    if (choice.subject !== 'lot') gap('subject', 'lot-required')
    if (answers.quantities.state === 'excluded') gap('quantities', 'mass-rules-required')
    requireValue(input.toleranceGrams, integer, 'toleranceGrams')
  } else assert.equal(input.toleranceGrams, null, 'Unexpected mass tolerance')

  assert(Array.isArray(evidence) && evidence.length >= 1 && evidence.length <= 32, 'Use 1 to 32 evidence rows')
  const required = new Set(['transaction'])
  if (choice.inspection === 'included') required.add('anchor').add('result')
  if (choice.workflow === 'handover') required.add('receipt')
  for (const [i, row] of evidence.entries()) {
    fields(row, Object.keys(item()))
    const path = 'evidence/' + i
    assert(evidenceKinds.includes(row.kind))
    decisionRecord(row.decision, path)
    fields(row.routes, routes)
    for (const route of routes) {
      const value = row.routes[route]
      assert(['undecided', 'allow', 'deny'].includes(value))
      if (value === 'undecided') gap(path + '/' + route)
    }
    const yes = key => row.routes[key] === 'allow'
    const allow = routes.filter(yes)
    if (row.decision.state === 'excluded') {
      if (allow.length || row.use !== null || row.scope !== null) gap(path, 'excluded-material')
      continue
    }
    requireValue(row.use, v => ['required', 'retain', 'optional'].includes(v), path + '/use')
    requireValue(row.scope, v => ['public', 'domestic', 'named'].includes(v), path + '/scope')
    if (row.use === 'required') required.delete(row.kind)
    if (row.decision.state === 'open' && row.use === null && row.scope === null && !allow.length) continue
    if (['result', 'anchor'].includes(row.kind) && choice.inspection === 'excluded') gap(path, 'inspection-excluded')
    if (['transaction', 'anchor'].includes(row.kind)) {
      if (row.scope !== 'public' || !yes('ledger')) gap(path, 'public-bytes-unapproved')
    }
    if (row.scope !== 'public' && publicRoutes.some(yes)) gap(path, 'restricted-publication')
    if (row.scope === 'domestic' && [...foreign, 'remoteSupport'].some(yes)) gap(path, 'domestic-boundary')
    if (row.kind === 'receipt' && row.scope === 'public') gap(path, 'private-receipt')
    if (['required', 'retain'].includes(row.use) && !yes('domesticBackup') && !yes('foreignBackup')) gap(path, 'no-recovery')
    if (row.use === 'required' && choice.recipient && !yes(choice.recipient === 'abroad' ? 'foreignRecipient' : 'domesticRecipient')) {
      gap(path, 'recipient-cannot-obtain')
    }
  }
  for (const name of required) {
    const undecided = evidence.some(row => row.kind === name && row.decision.state === 'open')
    if (!undecided) gap('evidence/' + name, 'required-class')
  }
  return { mode: 'discovery', ...result('awaiting-scope-review') }
}

const checksFor = ({ choices: c }) => [...controls,
  ...(c.inspection === 'included' ? ['independent-claim', 'source-and-anchor'] : []),
  ...(c.custody === 'managed' ? ['custodian-mandate', 'operator-loss', 'assisted-exit'] : ['wallet-control', 'fresh-wallet']),
  ...(c.workflow === 'handover' ? ['buyer-acceptance', 'former-holder-denied', 'next-action'] : []),
  ...(c.workflow === 'transformation' ? ['both-directions', 'interrupted-retry', 'no-double-counting'] : []),
  ...(c.recipient === 'abroad' ? ['destination-grant', 'restored-backups', 'remote-access'] : []),
]
const trialId = (scope, nonce) => digest(['dpp-rice-trial@1', nonce, scope, checksFor(scope), routes])
export function freeze(scope) {
  assert.equal(review(scope).status, 'awaiting-scope-review', 'Unresolved decisions')
  const nonce = randomBytes(32).toString('hex')
  return { format: 'dpp-rice-trial@1', nonce, scope: structuredClone(scope), trial: trialId(scope, nonce) }
}
function sample(scope) {
  return { label: null, startedAt: null, handedOverAt: null, lossAt: null, recoveredAt: null,
    costMinor: null, records: keys(roles, null), checks: keys(checksFor(scope), 'pending'),
    evidence: scope.evidence.map(() => ({ delivery: 'pending', boundaries: 'pending' })),
    mass: scope.choices.workflow === 'transformation' ?
      { inputGrams: null, outputGrams: null, remainingGrams: null, lossGrams: null } : null }
}
export function witness(plan) {
  fields(plan, ['format', 'nonce', 'scope', 'trial'])
  assert(plan.format === 'dpp-rice-trial@1' && lowerDigest(plan.nonce) &&
    review(plan.scope).status === 'awaiting-scope-review' && trialId(plan.scope, plan.nonce) === plan.trial, 'Changed plan')
  return { format: 'dpp-rice-witness@1', trial: plan.trial, mandate: null,
    samples: Array.from({ length: plan.scope.targets.cases }, () => sample(plan.scope)) }
}

export function assess(plan, record) {
  const expected = witness(plan)
  fields(record, Object.keys(expected))
  assert(record.format === expected.format && record.trial === plan.trial, 'Wrong field record')
  assert(Array.isArray(record.samples) && record.samples.length === expected.samples.length, 'Missing or extra samples')
  const { gap, requireValue, result } = findings()
  const limits = plan.scope.targets
  const decisions = [...Object.values(plan.scope.topics), ...plan.scope.evidence.map(row => row.decision)]
  const traces = new Set([...Object.values(plan.scope.commitments), ...decisions.flatMap(d => [d.source, d.record])])
  function distinct(value, path) {
    requireValue(value, lowerDigest, path)
    if (value === null) return
    assert(!traces.has(value), 'Reused evidence')
    traces.add(value)
  }
  distinct(record.mandate, 'mandate')
  const measures = []
  for (const [i, row] of record.samples.entries()) {
    const blank = expected.samples[i]
    fields(row, Object.keys(blank))
    const base = 'samples/' + i + '/'
    distinct(row.label, base + 'label')
    fields(row.records, roles)
    for (const name of roles) distinct(row.records[name], base + name)
    const timing = {}
    for (const name of ['startedAt', 'handedOverAt', 'lossAt', 'recoveredAt']) {
      if (row[name] === null) gap(base + name)
      else timing[name] = utc(row[name])
    }
    const { startedAt, handedOverAt, lossAt, recoveredAt } = timing
    const measured = {}
    if (lossAt < startedAt) gap(base + 'lossAt', 'order')
    for (const [key, start, end, limit] of [['handoverMs', startedAt, handedOverAt, limits.maxHandoverMs],
      ['recoveryMs', lossAt, recoveredAt, limits.maxRecoveryMs]]) {
      if (start !== undefined && end !== undefined) {
        measured[key] = end - start
        if (end < start || end - start > limit) gap(base + key, 'outside-objective')
      }
    }
    requireValue(row.costMinor, integer, base + 'costMinor')
    if (row.costMinor > limits.maxCostMinor) gap(base + 'costMinor', 'over-budget')
    measured.costMinor = row.costMinor
    function observe(value, path, success = 'observed') {
      assert([success, 'pending', 'failed', 'unsupported', 'blocked'].includes(value), 'Unexpected observation')
      if (value !== success) gap(base + path, value)
    }
    fields(row.checks, Object.keys(blank.checks))
    for (const [k, value] of Object.entries(row.checks)) observe(value, k)
    assert(Array.isArray(row.evidence) && row.evidence.length === blank.evidence.length, 'Evidence count changed')
    for (const [index, entry] of row.evidence.entries()) {
      fields(entry, ['delivery', 'boundaries'])
      const scope = plan.scope.evidence[index]
      const wanted = scope.decision.state === 'excluded' ? 'absent' :
        ({ required: 'recovered', retain: 'retained', optional: 'accounted' })[scope.use]
      observe(entry.delivery, 'delivery/' + index, wanted)
      observe(entry.boundaries, 'boundaries/' + index)
    }
    if (blank.mass) {
      fields(row.mass, Object.keys(blank.mass))
      for (const [k, v] of Object.entries(row.mass)) requireValue(v, n => integer(n) &&
        (k === 'remainingGrams' || k === 'lossGrams' || n > 0), base + k)
      if (Object.values(row.mass).every(integer)) {
        const { inputGrams, outputGrams, remainingGrams, lossGrams } = row.mass
        const used = outputGrams + remainingGrams + lossGrams
        assert(Number.isSafeInteger(used), 'Mass overflow')
        measured.differenceGrams = inputGrams - used
        if (Math.abs(measured.differenceGrams) > plan.scope.toleranceGrams) gap(base + 'mass', 'outside-tolerance')
      }
    } else assert.equal(row.mass, null)
    measures.push(measured)
  }
  const outcome = result('awaiting-partner-review')
  if (outcome.gaps.some(g => ['failed', 'outside-objective', 'over-budget', 'outside-tolerance', 'order'].includes(g.reason))) {
    outcome.status = 'failed'
  }
  return { mode: 'field', trial: plan.trial, ...outcome, measures }
}
