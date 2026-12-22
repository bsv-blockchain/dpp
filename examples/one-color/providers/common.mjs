import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { lstatSync, mkdirSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { json, sha256 } from './integrity.mjs'
import { sites, steps } from './schedule.mjs'

export const fixture = '4fc6cd56694e9c91c75c1aa8de6353558523fd8abc199e64e1e963635bbe5124'
export const hashOf = value => sha256(JSON.stringify(value))
export const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
export const same = (a, b, message) => assert(isDeepStrictEqual(a, b), message)
export const fields = (value, keys) => {
  assert(value && typeof value === 'object' && !Array.isArray(value), 'Object required')
  same(Object.keys(value).sort(), [...keys].sort(), 'Missing or unexpected fields')
}
export function read(path) {
  const file = lstatSync(path)
  assert(file.isFile() && file.size <= 1048576, 'Expected a bounded regular file')
  try { return json(path) } catch { throw new Error('Invalid trial JSON') }
}
export const fresh = dir => mkdirSync(dir, { mode: 0o700 })
export const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
export const milliseconds = ['agreementMs', 'outageMs', 'recoveryMs', 'observationMs', 'pullMs', 'clockErrorMs']

export function trialId({ format, mode, nonce, limits, operators }) {
  return hashOf([format, fixture, hashOf(steps), nonce, mode, operators?.A, operators?.B, ...milliseconds.map(k => limits[k])])
}

// Extend all three sampling windows to allow for independent clock errors.
export const periods = limits => Math.ceil((limits.observationMs + 2 * limits.clockErrorMs) / limits.pullMs)

export function validatePlan(plan) {
  fields(plan, ['format', 'fixture', 'nonce', 'mode', 'limits', 'operators', 'trial'])
  const { format, mode, nonce, limits, operators } = plan
  if (mode === 'field') {
    fields(operators, sites)
    assert(sites.every(site => hex(operators[site])) && operators.A !== operators.B, 'Distinct operator declarations required')
  } else assert(operators === null, 'Unexpected rehearsal declarations')
  assert(format === 'dpp-two-providers@1' && plan.fixture === fixture && hex(nonce) &&
    ['field', 'rehearsal'].includes(mode), 'Wrong exercise')
  fields(limits, milliseconds)
  const ordered = milliseconds.map(k => limits[k])
  assert(ordered.every(n => Number.isSafeInteger(n) && n > 0 && n <= 604800000), 'Use positive whole milliseconds up to seven days')
  assert(limits.pullMs <= limits.agreementMs && limits.observationMs >= limits.pullMs &&
    periods(limits) <= 1000 &&
    limits.clockErrorMs * 2 < Math.min(limits.agreementMs, limits.recoveryMs), 'Inconsistent timing limits')
  assert(plan.trial === trialId(plan), 'Plan changed after preparation')
  return plan
}

// Forward endpoints locally using an authenticated connection maintained
// by the operator. No URLs, credentials or redirects come from a peer.
export function ports(input, withFiles = false) {
  const names = ['passport', 'colour', ...(withFiles ? ['files'] : [])]
  fields(input, names)
  const numbers = Object.values(input)
  assert(numbers.every(n => Number.isInteger(n) && n >= 1024 && n <= 65535) &&
    new Set(numbers).size === names.length, 'Use distinct local ports')
  return Object.fromEntries(names.map(k => [k, { url: 'http://127.0.0.1:' + input[k] }]))
}
export function routes(input) {
  fields(input, sites)
  const pair = Object.fromEntries(sites.map(s => [s, ports(input[s], true)]))
  assert(new Set(Object.values(input).flatMap(Object.values)).size === 6, 'Duplicate route')
  return pair
}
// Bound the number of reads and use a monotonic clock to avoid shortening
// an observation when a host corrects its wall clock.
export async function interval(limits, verify) {
  const start = performance.now(), samples = []
  const count = periods(limits)
  for (let i = 0; i <= count; i++) {
    const due = i * limits.pullMs
    while (performance.now() - start < due) await delay(Math.max(1, due - (performance.now() - start)))
    const at = Date.now()
    await verify()
    samples.push([at, Date.now()])
  }
  return samples
}

export function nextStep(list, previous, requested) {
  const step = list[previous.length]
  assert(step && step.id === requested, 'Expected ' + (step?.id ?? 'end of exercise'))
  return step
}
