// The enrolment channel fixes the participants, first locks and products.
// Providers supply actual outputs. A newly announced asset cannot revise
// the funding, product or first destination agreed before its deployment.
import { associations } from '../relations.mjs'
import { readHistories } from '../remote.mjs'
import { canonical } from '../profiles.mjs'
import { digest, equal, keys, outpoint, parseTransaction, requireThat as check, time, uri } from '../wire.mjs'
import { replay } from './plans.mjs'

const initial = pin => pin.initialHolder?.destinationScript ?? pin.issueDestination ?? pin.destinations[pin.issuer]
const strip = ({ assetId, destinations, ...pin }) => pin

// Both the device checkpoint and a sealed copy are lower bounds on the
// history a provider may return. New evidence can extend either prefix.
function checkPrefix(prior, log) {
  for (const [id, history] of Object.entries(prior.histories)) {
    check(equal(log.histories[id]?.slice(0, history.length), history), 'stale-history')
    check(log.pins[id] === prior.pins[id], 'changed-participant')
  }
  for (const name of ['approvals', 'receipts', 'changes']) {
    check(equal(log[name].slice(0, prior[name].length), prior[name]), 'stale-decisions')
  }
}

export function portfolio(settings, rules, identity, store, validateEvent) {
  const { mine, entries, eventIds = [] } = settings
  const assembly = eventIds.length > 0
  const rice = rules.profile === 'example-rice-lot@2'
  const relationship = rice ? 'dpp-allocation@1' : 'dpp-replacement@1'
  check(rice || rules.profile === 'general@2', 'unsupported-edition')
  check(Array.isArray(entries) && entries.length > 0 && entries.length <= 64 &&
    new Set(entries.map(e => e.pin.passportId)).size === entries.length &&
    new Set(entries.map(e => e.pin.funding.outpoint)).size === entries.length, 'invalid-participants')
  const subjects = new Set(entries.map(e => e.pin.subject))
  if (assembly) check(!rice && Array.isArray(eventIds) && eventIds.length <= 256 &&
    new Set(eventIds).size === eventIds.length && entries.every(e => e.root && e.pin.subject.startsWith('item:')),
  'wrong-assembly')
  check(rice || assembly ? subjects.size === entries.length : subjects.size === 1 && entries.length === 2,
    'invalid-subjects')
  for (const { pin, publicJSON, protectedDigest, root } of entries) {
    const product = JSON.parse(publicJSON)
    rules.accept(product, pin)
    check(canonical(product) === publicJSON && /^[a-f0-9]{64}$/.test(protectedDigest) &&
      pin.assetId === '' && typeof root === 'boolean' && (!rice || !pin.initialHolder && pin.issueDestination),
    'invalid-participant')
  }
  const local = entries.find(e => e.pin.passportId === mine)
  check(local && (local.pin.initialHolder?.controller ?? local.pin.issuer) === identity, 'wrong-account')
  const enrolment = digest({ mine, entries, eventIds, identity, profile: rules.bindingDigest })
  const previous = store.snapshot()
  check(!previous || previous.enrolment === enrolment, 'changed-enrolment')

  async function read(data, now, chain, validate, backup) {
    check(data && data.routes && Array.isArray(data.approvals) && Array.isArray(data.receipts) &&
      data.approvals.length <= 64 && data.receipts.length <= 64, 'missing-inventory')
    const { routes, approvals, receipts, changes = [] } = data
    check(Array.isArray(changes) && changes.length <= eventIds.length && (!assembly || !approvals.length && !receipts.length), 'wrong-inventory')
    const checkpoints = [store.snapshot(), backup].filter(Boolean)
    for (const saved of checkpoints) {
      check(saved.enrolment === enrolment, 'changed-enrolment')
      check(now >= saved.now, 'wrong-clock')
    }
    check(Object.keys(routes).every(id => entries.some(e => e.pin.passportId === id)), 'unknown-participant')
    const log = { enrolment, now, changes: changes.map(digest), histories: {}, pins: {},
      approvals: approvals.map(digest), receipts: receipts.map(digest) }
    const spent = new Set(), nonces = new Set()
    const rows = await Promise.all(entries.map(async member => {
      const id = member.pin.passportId
      const route = routes[id]
      if (!route) return { ...member, history: [] }
      const { pin, sites, acceptances, confirmation } = route
      check(equal(strip(pin), strip(member.pin)) && initial(pin) === initial(member.pin) &&
        (!pin.initialHolder || confirmation) && sites.length > 0 && sites.length <= 2, 'wrong-enrolment')
      log.pins[id] = digest(pin)
      check(new Set(sites.map(p => p.passport.url + '|' + p.colour.url)).size === sites.length, 'duplicate-provider')
      const evidence = { relationship, acceptances, confirmation, fundingTransactions: pin.fundingTransactions }
      const results = await Promise.all(sites.map(p => readHistories(p, [pin], rules, chain, validate, evidence)))
      const { history } = results[0].readings[0]
      const raw = results[0].branches[0].transactions
      check(results.every(r => r.recovered[0].heights.every(Number.isSafeInteger) &&
        r.recovered[0].spendable.length === history.at(-1).body.units && equal(r.branches[0].transactions, raw)), 'provider-disagreement')
      for (const [i, { body }] of history.entries()) {
        check(body.format === 'dpp-1color@8' && body.publicJSON === member.publicJSON &&
          body.protectedDigest === member.protectedDigest && body.outputIndex === 0, 'wrong-product')
        check(!nonces.has(body.nonce), 'replayed-request')
        nonces.add(body.nonce)
        for (const input of parseTransaction(raw[i]).inputs) {
          const name = outpoint(input)
          check(!spent.has(name), 'reused-input')
          spent.add(name)
        }
      }
      log.histories[id] = history.map(s => s.recordId)
      return { ...member, pin, history, results }
    }))
    for (const prior of checkpoints) checkPrefix(prior, log)
    const joint = await replay(rows, data, rules, now)
    if (assembly) {
      const histories = new Map(rows.map(e => [e.pin.passportId, e.history]))
      check(changes.every((entry, i) => entry.change.event.eventID === eventIds[i] &&
        entry.change.event.eventTime <= now && keys(entry, 'change parentSignature componentSignature')), 'wrong-event-order')
      const { intervals } = await associations(histories, changes, validateEvent)
      const complete = changes.length === eventIds.length
      joint.report.assembly = { intervals, complete }
      if (!complete) {
        joint.report.status = 'incomplete'
        joint.report.reason = 'missing-events'
      }
      joint.associate = async (change, role) => {
        check(['component', 'parent'].includes(role) && change[role].passportId === mine &&
          change.event.eventTime === now && changes.length < eventIds.length &&
          change.event.eventID === eventIds[changes.length], 'wrong-association')
        await associations(histories, changes, validateEvent, change)
      }
    }
    const local = joint.members.get(mine)
    const stamp = digest(log)
    store.checkpoint(log)
    return { ...joint, stamp, local, relationship }
  }
  return { mine, local, read, relationship, first: initial(local.pin) }
}

export function linkedBody(view, request) {
  const { joint, last, now, trust, rules } = view
  const { publicJSON, protectedDigest } = joint.local
  const { passportId, issuer, publisher, subject, feeLimitSatoshis } = trust
  const { timestamp, expiresAt, requestId, nonce } = request
  check(keys(request, 'timestamp expiresAt requestId nonce') && time(timestamp) && time(expiresAt) &&
    timestamp <= now && now < expiresAt && (!last || last.body.timestamp < timestamp), 'outside-window')
  check(typeof requestId === 'string' && /^[a-z0-9-]{1,64}$/.test(requestId) &&
    typeof nonce === 'string' && /^[a-f0-9]{64}$/.test(nonce) && trust.feeTerms[requestId] &&
    ![...joint.members.values()].some(m => m.history.some(h => h.body.nonce === nonce ||
      m.pin.passportId === passportId && h.body.requestId === requestId)), 'replayed-request')
  const { op, event } = joint.expected(passportId, timestamp)
  const units = op === 'RETIRE' ? 0 : 1
  const controller = last?.body.controller ?? issuer
  return { ...request, format: 'dpp-1color@8', network: 'test', profileUri: uri, req: { [uri]: { version: 8, params: null } },
    passportId, subject, profile: rules.profile, profileDigest: rules.bindingDigest, publicJSON, protectedDigest,
    op, ...(event && { event }), issuer, controller, publisher, actor: op === 'UPDATE' ? controller : issuer,
    units, carrierSatoshis: units, outputIndex: 0, feeLimitSatoshis,
    destinationScript: !units ? '' : last ? trust.destinations[controller] : initial(trust),
    status: !units ? 'archived' : op === 'UPDATE' ? 'inactive' : 'active',
    ...(last && { assetId: trust.assetId, previous: last.recordId, previousDigest: last.recordDigest }) }
}

export function checkLinked(view, body) {
  const { timestamp, expiresAt, requestId, nonce } = body
  if (view.joint.local.work || body.op === 'ISSUE' || body.event?.references?.some(r => r.purpose === 'approval')) {
    check(equal(body, linkedBody(view, { timestamp, expiresAt, requestId, nonce })), 'wrong-links')
  } else {
    check(view.rules.profile !== 'example-rice-lot@2' || body.op !== 'RETIRE', 'allocation-decision-required')
    check(!view.joint.local.released || timestamp > view.joint.local.released, 'premature-continuation')
  }
}
