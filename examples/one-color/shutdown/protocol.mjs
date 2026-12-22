import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

export const walletDigest = '97ea2b255401aa34ef804b9150906f5c824f1f6fbcb629ac1b044a86b7dc6689'
export const cuts = ['acknowledged', 'pending', 'exited']
export const classes = ['anchors', 'attachments', 'authority', 'claims', 'policies', 'profiles', 'proofs',
  'protected', 'receipts', 'states', 'status', 'transactions']
export const publicClasses = classes.filter(k => !['protected', 'receipts'].includes(k))
export const commonChecks = [
  'no-final-export', 'independent-readback', 'fresh-installation', 'independent-discovery', 'original-identity',
  'ordered-history', 'separate-claim-and-anchor', 'trusted-headers', 'admission-and-live-output',
  'authorised-document', 'public-and-wrong-recipient-denied', 'expired-or-revoked-denied',
  'missing-claim', 'altered-product-image', 'optional-image-only', 'stale-or-conflicting-peer',
  'blank-successor', 'survivor-removed', 'web-view-agrees', 'new-retention-receipt',
]
export const checks = name => [...commonChecks, ...(name === 'exited' ? [
  'prior-receipt-and-control', 'empty-wallet-restore', 'fresh-authority', 'wallet-initiated-transfer',
  'recipient-acceptance', 'single-credit-and-retry', 'buyer-next-action', 'former-holder-and-stale-copy-refused',
] : ['sole-custodian-unavailable', 'no-signature-or-reissue', name === 'pending' ? 'uncovered-update' : 'last-acknowledgement'])]
export const blockedServices = ['application', 'domain', 'account', 'database', 'registry', 'issuer', 'custodian',
  'keyService', 'passportIndex', 'colourIndex', 'fileHost', 'caches']
export const actors = ['origin', 'survivingProvider', 'successor', 'retentionService', 'wallet', 'observer']
const declarations = [...actors, 'scopeAndCosts', 'trustAndHeaders', 'clockAndAccess', 'rehearsalDigest']
const checkpoints = ['asset', 'tip', 'readerReceipt', 'holderReceipt', 'inventory', 'acknowledgedAt', 'recheckBy']
const timestamps = ['declaredAt', 'isolatedAt', 'readerAt', 'holderAt', 'rebuiltAt', 'endAt']
const additionalTimes = name => name === 'exited' ? ['controlAt', 'transferAt', 'buyerActionAt'] :
  name === 'pending' ? ['pendingAt'] : []
const points = ['archiveTip', 'liveTip', 'successorTip']
export const entries = (keys, value) => Object.fromEntries(keys.map(k => [k, typeof value === 'function' ? value(k) : value]))
export const same = (a, b, reason) => assert(isDeepStrictEqual(a, b), reason)
export function fields(value, keys) {
  assert(value && typeof value === 'object' && !Array.isArray(value))
  same(Object.keys(value).sort(), [...keys].sort(), 'Missing or extra fields')
}
export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
export function utc(value) {
  const at = Date.parse(value)
  assert(typeof value === 'string' && Number.isSafeInteger(at) && new Date(at).toISOString() === value, 'Invalid UTC time')
  return at
}
export function read(path) {
  const entry = lstatSync(path)
  assert(entry.isFile() && entry.size <= 1048576, 'Use a bounded regular file')
  try { return JSON.parse(readFileSync(path)) } catch { throw new Error('Expected valid JSON') }
}
export const fresh = folder => mkdirSync(folder, { mode: 0o700 })
export const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' })

export const template = () => ({ provenance: entries(declarations, null), cuts: entries(cuts, () => entries(checkpoints, null)) })
export const fieldLimits = { maximumRestoreMs: 86400000, maximumRebuildMs: 86400000, minimumIsolationMs: 600000 }
export const localLimits = { maximumRestoreMs: 30000, maximumRebuildMs: 90000, minimumIsolationMs: 1 }
const distinct = (value, used) => {
  assert(digest(value) && !used.has(value), 'Missing or reused SHA-256 commitment')
  used.add(value)
}
const format = 'dpp-shutdown-plan@1'
const agreement = data => hash([format, walletDigest, data.mode, data.nonce, data.limits, data.declarations,
  blockedServices, classes, cuts.map(checks)])

export function validate(plan) {
  fields(plan, ['format', 'nonce', 'mode', 'limits', 'declarations', 'trial'])
  assert(plan.format === format && digest(plan.nonce) && ['field', 'rehearsal'].includes(plan.mode))
  fields(plan.limits, Object.keys(fieldLimits))
  const { maximumRestoreMs, maximumRebuildMs, minimumIsolationMs } = plan.limits
  assert(Object.values(plan.limits).every(n => Number.isSafeInteger(n) && n > 0) &&
    maximumRestoreMs <= 86400000 && maximumRebuildMs <= 604800000 &&
    minimumIsolationMs <= 604800000, 'Invalid trial limits')
  if (plan.mode === 'field') {
    const d = plan.declarations
    fields(d, ['provenance', 'cuts'])
    fields(d.provenance, declarations)
    fields(d.cuts, cuts)
    const used = new Set()
    for (const k of declarations) distinct(d.provenance[k], used)
    for (const name of cuts) {
      const item = d.cuts[name]
      fields(item, checkpoints)
      for (const k of checkpoints.slice(0, 5)) distinct(item[k], used)
      assert(utc(item.acknowledgedAt) < utc(item.recheckBy), 'Invalid inspection window')
    }
  } else {
    assert.equal(plan.declarations, null)
    same(plan.limits, localLimits, 'Changed rehearsal limits')
  }
  assert(plan.trial === agreement(plan), 'Trial agreement changed')
  return plan
}

export function makePlan(declarations = null, limits = localLimits) {
  const plan = { format, nonce: randomBytes(32).toString('hex'), mode: declarations ? 'field' : 'rehearsal', limits, declarations }
  return validate({ ...plan, trial: agreement(plan) })
}

export function worksheet(plan) {
  assert.equal(plan.mode, 'field')
  return { format: 'dpp-shutdown-witness@1', trial: plan.trial, cuts: entries(cuts, name => ({
    times: entries([...timestamps, ...additionalTimes(name)], null), traces: entries(actors, null),
    recovered: entries(checkpoints.slice(0, 5), null),
    points: entries([...points, ...(name === 'exited' ? ['transfer', 'buyerAction'] : [])], null),
    isolation: entries(blockedServices, 'pending'), reader: entries(publicClasses, 'pending'),
    holder: entries(classes, 'pending'), checks: entries(checks(name), 'pending'),
  })) }
}

export function assessField(plan, record) {
  const expected = worksheet(validate(plan))
  fields(record, Object.keys(expected))
  assert(record.format === expected.format && record.trial === expected.trial, 'Wrong witness trial')
  fields(record.cuts, cuts)
  const gaps = [], measurements = {}
  const used = new Set(Object.values(plan.declarations.provenance))
  for (const pin of Object.values(plan.declarations.cuts)) for (const k of checkpoints.slice(0, 5)) used.add(pin[k])
  for (const name of cuts) {
    const result = record.cuts[name], pin = plan.declarations.cuts[name]
    const gap = (check, state = 'failed') => gaps.push({ name, check, state })
    const shape = expected.cuts[name]
    fields(result, Object.keys(shape))
    for (const [group, members] of Object.entries(shape)) {
      fields(result[group], Object.keys(members))
      for (const [key, empty] of Object.entries(members)) {
        const value = result[group][key]
        if (empty === null) {
          if (value === null) gap(group + '/' + key, 'pending')
          else if (group === 'times') utc(value)
          else if (group === 'traces') distinct(value, used)
          else assert(digest(value), 'Use a point commitment')
        } else {
          assert(['observed', 'pending', 'blocked', 'failed', 'unsupported'].includes(value), 'Invalid observation')
          if (value !== 'observed') gap(group + '/' + key, value)
        }
      }
    }
    for (const [k, id] of Object.entries(result.recovered)) {
      if (id && id !== pin[k]) gap('recovered/' + k)
    }
    const p = result.points
    if (p.archiveTip && p.archiveTip !== pin.tip) gap('archive-tip')
    const changed = p.liveTip !== pin.tip
    if (p.liveTip && changed !== (name === 'pending')) gap('uncovered-interval')
    const end = name === 'exited' ? p.buyerAction : p.liveTip
    if (p.successorTip && end && p.successorTip !== end) gap('rebuilt-tip')
    const newPoints = name === 'exited' ? ['transfer', 'buyerAction'] : name === 'pending' && changed ? ['liveTip'] : []
    for (const key of newPoints) if (p[key]) distinct(p[key], used)
    const times = result.times
    const time = key => times[key] === null ? undefined : utc(times[key])
    const [start, isolated, reader, holder, rebuilt, finish] = timestamps.map(time)
    if (start < utc(pin.acknowledgedAt)) gap('receipt-after-loss')
    if (name === 'pending') {
      const pending = time('pendingAt')
      if (pending <= utc(pin.acknowledgedAt) || pending > start) gap('update-outside-interval')
    }
    if (name === 'exited') {
      const [control, transfer, action] = additionalTimes(name).map(time)
      if (control < holder || transfer < control || action < transfer || rebuilt < action) gap('custody-order')
    }
    if (isolated < start || reader < isolated || holder < isolated || rebuilt < holder || rebuilt < reader ||
      finish < rebuilt) gap('order')
    if ([start, reader, holder, rebuilt].some(t => t >= utc(pin.recheckBy))) gap('access-or-renewal')
    const metrics = measurements[name] = {}
    for (const [key, stamp, bound] of [['reader', reader, plan.limits.maximumRestoreMs],
      ['holder', holder, plan.limits.maximumRestoreMs], ['rebuild', rebuilt, plan.limits.maximumRebuildMs]]) {
      if (stamp === undefined || start === undefined) continue
      metrics[key + 'Ms'] = stamp - start
      if (stamp - start > bound) gap(key + '-deadline')
    }
    if (name === 'exited' && start !== undefined) {
      for (const k of additionalTimes(name)) if (time(k) !== undefined) metrics[k.slice(0, -2) + 'Ms'] = time(k) - start
    }
    if (isolated !== undefined && finish !== undefined) {
      metrics.isolationMs = finish - isolated
      if (metrics.isolationMs < plan.limits.minimumIsolationMs) gap('outage')
    }
  }
  const status = gaps.some(g => g.state === 'failed') ? 'failed' :
    gaps.some(g => ['blocked', 'unsupported'].includes(g.state)) ? 'blocked' :
      gaps.length ? 'incomplete' : 'awaiting-independent-review'
  return { mode: plan.mode, trial: plan.trial, status, measurements, gaps }
}
