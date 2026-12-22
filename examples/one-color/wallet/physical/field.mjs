// Match the reviewed wallet exercise without packaging a wallet or any keys.
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { outcomes, routes } from './site/probe.mjs'

export const handover = {
  archiveSha256: '97ea2b255401aa34ef804b9150906f5c824f1f6fbcb629ac1b044a86b7dc6689',
  manifestSha256: 'a07f3f09c961c95a5383818666b159ba7ae166bfe60ff02653e3d3b9a4e3b8ec',
  expectedSha256: '758d75d4849ce1431c77466e55c37f95a853a8e23d5ea62a1e98670d494b9d16',
}
export const surfaces = ['web', 'desktop', 'mobile']
export const steps = ['issue', 'hold', 'release', 'transfer', 'retire']
export const devices = Object.keys(routes)
export const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
export const same = (actual, expected, message) => assert(isDeepStrictEqual(actual, expected), message)
export const shape = (item, example, name) => {
  assert(item && typeof item === 'object' && !Array.isArray(item), 'Expected an object for ' + name)
  same(Object.keys(item).sort(), Object.keys(example).sort(), 'Unexpected or missing fields in ' + name)
}

const controls = [
  'disposable-testnet-only', 'broadcast-disabled', 'review-in-wallet', 'original-requirements',
  'unsupported-profile-refused', 'account-switch', 'decline-cancel', 'changed-review',
  'ordinary-funding-only', 'wrong-network', 'public-read-without-authority', 'selected-disclosure',
  'historical-images', 'private-permission-withdrawn', 'no-duplicate-credit',
  'role-inventory', 'managed-exit', 'missing-required-file', 'changed-file', 'stale-file',
  'access-denied', 'optional-file-gap', 'file-repair-without-spend',
]
const joint = [
  'independent-wallet-build', 'separate-operators', 'independent-discovery', 'retention-checked',
  'web-hold', 'stale-desktop-refused', 'lost-reply-no-resign', 'offline-stops',
  'desktop-release', 'mobile-transfer-without-platform', 'independent-receipt', 'former-owner-refused',
  'restore-on-b', 'onward-action-on-b', 'disagreement-and-restart', 'a-rebuilt-from-b', 'archive-only',
  'empty-cache-delivery', 'operator-roles-reversed', 'restore-on-a', 'onward-action-on-a', 'b-rebuilt-from-a',
]
const statuses = ['pending', 'observed', 'blocked', 'unsupported', 'failed']
const checks = keys => Object.fromEntries(keys.map(name => [name, 'pending']))

export function worksheet(config, cases) {
  const record = { format: 'dpp-device-worksheet@1', trial: config.trial, mode: config.mode,
    walletEntrySha256: null, surfaces: {}, joint: checks(joint), outageSeconds: null, recoverySeconds: null,
    reverseOutageSeconds: null, reverseRecoverySeconds: null,
    direct: { signedSpends: null, submissions: null, recipientCredits: null }, jointEvidenceSha256: null }
  for (const surface of surfaces) {
    record.surfaces[surface] = {
      platform: null, osVersion: null, applicationVersion: null, walletSdkVersion: null, colourModuleVersion: null,
      evidenceSha256: null, checks: checks([...controls, surface === 'web' ? 'paired-wallet' : 'native-start']),
      exchanges: checks(cases.map(c => c.id)),
    }
  }
  return record
}

export function assessWorksheet(config, cases, record) {
  const template = worksheet(config, cases)
  shape(record, template, 'worksheet')
  for (const k of ['format', 'trial', 'mode']) same(record[k], template[k], 'Wrong worksheet ' + k)
  shape(record.surfaces, template.surfaces, 'surfaces')
  const gaps = []
  if (record.walletEntrySha256 === null) gaps.push({ check: 'wallet-entry', state: 'pending' })
  else assert(hex(record.walletEntrySha256), 'Invalid wallet entry digest')
  function review(name, values, expected) {
    shape(values, expected, name)
    let observed = 0
    for (const k of Object.keys(expected)) {
      const state = values[k]
      assert(statuses.includes(state), 'Invalid status for ' + name + '/' + k)
      if (state === 'observed') observed++
      else gaps.push({ check: name + '/' + k, state })
    }
    return observed
  }
  const evidence = new Set()
  function trace(name, digest) {
    if (digest === null) gaps.push({ check: name + '/evidence', state: 'pending' })
    else {
      assert(hex(digest) && !evidence.has(digest), 'Expected distinct evidence digests')
      evidence.add(digest)
    }
  }
  const counts = {}
  for (const surface of surfaces) {
    const actual = record.surfaces[surface], expected = template.surfaces[surface]
    shape(actual, expected, surface)
    const platforms = { desktop: ['macos', 'windows', 'linux'], mobile: ['android', 'ios'] }
    if (actual.platform === null) gaps.push({ check: surface + '/platform', state: 'pending' })
    else assert((platforms[surface] ?? [...platforms.desktop, ...platforms.mobile]).includes(actual.platform),
      'Unknown platform for ' + surface)
    for (const key of ['osVersion', 'applicationVersion', 'walletSdkVersion', 'colourModuleVersion']) {
      const version = actual[key]
      if (version === null) gaps.push({ check: surface + '/' + key, state: 'pending' })
      else assert(typeof version === 'string' && (/^\d{1,6}(\.\d{1,6}){0,3}$/.test(version) ||
        ['walletSdkVersion', 'colourModuleVersion'].includes(key) && version === 'integrated'),
      'Use a release number for ' + surface + '/' + key)
    }
    trace(surface, actual.evidenceSha256)
    counts[surface] = {
      checks: review(surface, actual.checks, expected.checks),
      exchanges: review(surface, actual.exchanges, expected.exchanges),
    }
  }
  trace('joint', record.jointEvidenceSha256)
  const jointObserved = review('joint', record.joint, template.joint)
  shape(record.direct, template.direct, 'direct journey')
  for (const [name, expected] of Object.entries({ signedSpends: 4, submissions: 4, recipientCredits: 1 })) {
    const count = record.direct[name]
    if (count === null) gaps.push({ check: name, state: 'pending' })
    else {
      assert(Number.isSafeInteger(count) && count >= 0, 'Expected a count for ' + name)
      if (count !== expected) gaps.push({ check: name, state: 'failed' })
    }
  }
  function interval(name, limit, sufficient) {
    const n = record[name]
    if (n !== null) assert(Number.isSafeInteger(n) && n > 0, 'Expected positive seconds for ' + name)
    if (n === null || limit === null) gaps.push({ check: name, state: 'pending' })
    else if (!sufficient(n, limit)) gaps.push({ check: name, state: 'failed' })
  }
  for (const name of ['outageSeconds', 'reverseOutageSeconds']) interval(name, config.minimumOutage, (n, min) => n >= min)
  for (const name of ['recoverySeconds', 'reverseRecoverySeconds']) interval(name, config.maximumRecovery, (n, max) => n <= max)
  return { counts, jointObserved, gaps }
}

export function connection(config, device, report) {
  assert(devices.includes(device) && typeof report?.outcome === 'string' && Object.hasOwn(outcomes, report.outcome), 'Unexpected device or outcome')
  assert(['revision-4', 'unconfirmed'].includes(report.colour), 'Invalid advertisement result')
  same(report, {
    format: 'dpp-device-check@1', trial: config.trial, mode: config.mode, device, transport: routes[device],
    outcome: report.outcome, colour: report.outcome === 'ready' ? report.colour : 'unconfirmed', dpp: 'untested',
  }, 'Invalid or mismatched device check for ' + device)
  return { outcome: report.outcome, colour: report.colour }
}
