// This compares public owner views already verified by each implementation.
// It cannot establish signatures, fresh provider responses or authority.
import assert from 'node:assert/strict'
import { sha256 } from '../handover/integrity.mjs'
import { hex, same, shape, steps, surfaces } from './field.mjs'

const profile = 'https://dpp.example/wallet'
const profileDigest = '70bbcaa8d145dd8928dcc61fc5e44343784c97d71783695e2b46cf91531b1c7d'
const keys = ['assetId', 'passportId', 'subject', 'profile', 'profileDigest', 'product', 'issuer',
  'publisher', 'recordId', 'asOf', 'status', 'controller', 'custody', 'heldBy', 'roles',
  'standing', 'continuity', 'settlement', 'holds', 'findings', 'actions', 'history']
const key = value => typeof value === 'string' && /^0[23][a-f0-9]{64}$/.test(value)
const point = value => typeof value === 'string' && /^[a-f0-9]{64}:0$/.test(value)
const sorted = value => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ?
  Object.fromEntries(Object.keys(value).sort().map(k => [k, sorted(value[k])])) : value
const fingerprint = (trial, data) => sha256(trial + '\n' + JSON.stringify(sorted(data)))

export function capture(config, surface, step, view) {
  assert(surfaces.includes(surface) && steps.includes(step), 'Unknown surface or step')
  shape(view, Object.fromEntries(keys.map(k => [k, null])), 'owner view')
  const { history, issuer, publisher, passportId, assetId, subject } = view
  assert(Array.isArray(history) && history.length === steps.indexOf(step) + 1, 'Wrong history length')
  const direct = history[0].body.controller
  assert(key(issuer) && key(publisher) && key(direct) && issuer !== direct, 'Wrong participant roles')
  assert(typeof passportId === 'string' && passportId.startsWith('https://') && subject === 'item:CITY-01/BIKE-12' &&
    view.profile === 'general@2' && view.profileDigest === profileDigest, 'Wrong product or edition')
  const ids = new Set(), digests = new Set()
  const records = history.map((item, i) => {
    const { body: b, recordDigest, recordId, holds, findings } = item
    shape(item, { body: null, recordDigest, recordId, holds, findings }, 'history entry')
    assert(point(recordId) && !ids.has(recordId) && hex(recordDigest) && !digests.has(recordDigest),
      'Bad record identifier or digest')
    digests.add(recordDigest)
    ids.add(recordId)
    assert(assetId === history[0].recordId.replace(':', '_') && b.assetId === (i ? assetId : undefined) &&
      b.previous === history[i - 1]?.recordId && b.previousDigest === history[i - 1]?.recordDigest,
    'Wrong genesis or predecessor')
    assert(b.network === 'test' && b.format === 'dpp-1color@8' && b.profile === view.profile &&
      b.profileDigest === profileDigest && b.profileUri === profile && b.passportId === passportId &&
      b.subject === subject && b.issuer === issuer && b.publisher === publisher, 'Wrong deployment or network')
    same(b.req, { [profile]: { version: 8, params: null } }, 'Wrong processing requirements')
    assert(b.outputIndex === 0 && b.units === (i === 4 ? 0 : 1) && b.carrierSatoshis === b.units &&
      b.op === ['ISSUE', 'UPDATE', 'UPDATE', 'TRANSFER', 'RETIRE'][i] &&
      b.status === ['active', 'inactive', 'active', 'active', 'archived'][i], 'Unexpected transition')
    const changeReason = [undefined, 'hold', 'release', undefined, 'profile:voluntary-closure'][i]
    const event = changeReason ? { eventFormat: 'dpp-event@1', changeReason } : undefined
    if (i === 2) event.references = [{ purpose: 'target', recordId: history[1].recordId }]
    same(b.event, event, 'Wrong event or release target')
    assert(typeof b.timestamp === 'string' && new Date(b.timestamp).toISOString() === b.timestamp &&
      (!i || b.timestamp > history[i - 1].body.timestamp), 'Unexpected record time')
    assert(b.custodian === undefined && b.controller === (i < 3 ? direct : issuer) &&
      b.actor === (i === 0 || i === 4 ? issuer : direct), 'Wrong controller or actor')
    same(holds, i === 1 ? [recordId] : [], 'Unexpected restriction')
    same(findings, [], 'Unexpected finding')
    return fingerprint(config.trial, item)
  })
  const last = history.at(-1), b = last.body
  const retired = step === 'retire', recipient = history.length >= 4
  assert(view.recordId === last.recordId && view.asOf === b.timestamp && view.status === b.status &&
    view.custody === null && view.controller === (retired ? null : b.controller) && view.heldBy === view.controller &&
    view.continuity === 'verified' && view.settlement === 'unknown' &&
    view.standing === (retired ? 'retired' : 'current'), 'Wrong owner or stale, disputed or incomplete view')
  same(view.holds, last.holds, 'Wrong current holds')
  same(view.findings, [], 'Wrong current findings')
  same(view.product, JSON.parse(b.publicJSON), 'Displayed product differs from the record')
  assert(view.product.modelIdentifier === 'CITY-01' && view.product.serialNumber === 'BIKE-12' &&
    view.product.profile === 'general' && view.product.profile_version === 2, 'Unexpected product')
  same(view.roles, { controller: !retired, spender: !retired, issuer: recipient }, 'Wrong wallet role')
  same(view.actions, { hold: !retired, release: last.holds, transfer: !retired && step !== 'hold',
    exit: false, retire: recipient && !retired }, 'Wrong available actions')
  return { format: 'dpp-device-view@1', trial: config.trial, surface, step,
    records, view: fingerprint(config.trial, view) }
}

export function compareViews(config, captures) {
  const chain = [], views = new Map(), missing = []
  for (const step of steps) for (const surface of surfaces) {
    const id = surface + '-' + step
    if (!captures.has(id)) { missing.push(id); continue }
    const item = captures.get(id)
    same(item, { format: 'dpp-device-view@1', trial: config.trial, surface, step,
      records: item.records, view: item.view }, 'Mismatched view at ' + id)
    assert(Array.isArray(item.records) && item.records.length === steps.indexOf(step) + 1 &&
      item.records.every(hex) && new Set(item.records).size === item.records.length && hex(item.view),
    'Invalid fingerprints at ' + id)
    for (const [i, digest] of item.records.entries()) {
      chain[i] ??= digest
      same(chain[i], digest, 'Divergent history at ' + id)
    }
    if (views.has(step)) same(views.get(step), item.view, 'Different owner views at ' + id)
    else views.set(step, item.view)
  }
  assert(captures.size + missing.length === steps.length * surfaces.length, 'Unexpected view files')
  return missing
}
