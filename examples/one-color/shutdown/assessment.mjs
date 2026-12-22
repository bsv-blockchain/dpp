// Check only the public, synthetic observations selected for this trial.
// The raw submissions, private documents and wallet copies are disposable.
import assert from 'node:assert/strict'
import { classes, cuts, digest, entries, fields, hash, same, utc, validate } from './protocol.mjs'

const operations = ['ISSUE', 'hold', 'release', 'profile:managed-exit', 'TRANSFER', 'hold']
const expectedReviews = ['authorise-hold', 'authorise-release', 'authorise-exit', 'accept-exit', 'credit-exit',
  'open-document', 'open-document', 'restore', 'open-document', 'authorise-transfer', 'spend']
const answers = {
  missingClasses: classes, changedImage: 'rejected', optionalImage: 'unavailable', claimWithoutBody: 'unknown',
  changedClaimSource: 'failed', missingHeader: 'refused', alteredReceipt: 'refused', afterLossReceipt: 'refused',
  renewalDeadline: 'refused', accessDeadline: 'refused', lateComplete: 'missed', revokedAccess: 'denied',
}
const view = (tip, records, observed, uncovered) => ({ tip, records, observed, uncovered,
  anchor: observed ? 'verified' : 'offline', product: 'verified', optional: 'verified', publicHistory: 'verified',
  inclusion: 'verified', inspection: 'verified', privateAcceptance: 'undisclosed', access: 'unavailable',
  freshness: observed ? 'single-source' : 'unknown', settlement: 'unknown', globalSpendability: 'unknown' })

function recovery(report, limits) {
  const { declaredAt, finishedAt, elapsedMs } = report
  assert([declaredAt, finishedAt, elapsedMs].every(Number.isSafeInteger) && declaredAt > 0 &&
    elapsedMs >= 0 && finishedAt - declaredAt === elapsedMs && elapsedMs <= limits.maximumRestoreMs, 'Recovery time')
  same(report, { recovered: true, findings: [], declaredAt, finishedAt, elapsedMs,
    maximumRestoreMs: limits.maximumRestoreMs, recoveryTime: 'met', zeroLoss: 'observed' }, 'Recovery incomplete')
}

export function assessRehearsal(plan, result) {
  assert(validate(plan).mode === 'rehearsal' && result.trial === plan.trial, 'Wrong rehearsal')
  fields(result, ['format', 'trial', 'runs'])
  assert(result.format === 'dpp-shutdown-observations@1' && Array.isArray(result.runs) && result.runs.length === cuts.length)
  const seen = new Set()
  const once = id => {
    assert(digest(id) && !seen.has(id), 'Invalid or repeated identifier')
    seen.add(id)
  }
  const measures = []
  let last = 0
  for (const [index, name] of cuts.entries()) {
    const r = result.runs[index], exited = name === 'exited'
    fields(r, ['trial', 'name', 'startedAt', 'receiptAt', 'declaredAt', 'offlineAt', 'recoveredAt', 'controlAt', 'continuedAt',
      'rebuiltAt', 'finishedAt', 'assetId', 'history', 'tip', 'checkpoint', 'offline', 'originalProcess',
      'originalDatabase', 'originalEndpoints', 'receipts', 'reader', 'beneficiary', 'reading', 'privateRead',
      'classes', 'tests', 'continuation', 'signing', 'replacement', 'reviews'])
    assert(r.trial === plan.trial && r.name === name && r.originalProcess === 'stopped' && r.originalDatabase === 'removed' &&
      r.originalEndpoints === 'offline', 'Unconfirmed shutdown')
    for (const stamp of [r.startedAt, r.receiptAt, r.declaredAt, r.offlineAt, r.recoveredAt,
      ...(exited ? [r.controlAt, r.continuedAt] : []), r.rebuiltAt, r.finishedAt]) {
      const n = utc(stamp)
      assert(n >= last, 'Out-of-order observations')
      last = n
    }
    const elapsed = stamp => utc(stamp) - utc(r.declaredAt)
    const rebuildMs = elapsed(r.rebuiltAt)
    assert(rebuildMs <= plan.limits.maximumRebuildMs &&
      utc(r.finishedAt) - utc(r.offlineAt) >= plan.limits.minimumIsolationMs, 'Rebuild or isolation time')
    fields(r.receipts, ['reader', 'holder'])
    for (const id of [r.checkpoint, r.receipts.reader, r.receipts.holder]) once(id)
    recovery(r.reader, plan.limits)
    recovery(r.beneficiary, plan.limits)
    assert(r.reader.declaredAt === r.beneficiary.declaredAt && r.beneficiary.elapsedMs >= r.reader.elapsedMs &&
      Math.abs(elapsed(r.recoveredAt) - r.beneficiary.elapsedMs) <= 100, 'Inconsistent recovery measurement')
    const length = [2, 3, 6][index]
    assert(Array.isArray(r.history) && r.history.length === length)
    let previous = null
    for (const [i, row] of r.history.entries()) {
      const { point } = row
      assert(typeof point === 'string' && /^[0-9a-f]{64}:0$/.test(point))
      once(point.slice(0, 64))
      same(row, { point, previous, operation: operations[i] }, 'Wrong successor or predecessor')
      previous = point
    }
    const count = exited ? 4 : 2, points = r.history.map(row => row.point)
    assert(r.assetId === points[0].replace(':', '_') && r.tip === points[count - 1], 'Wrong retained history')
    const uncovered = name === 'pending' ? [points[2]] : []
    same(r.reading, view(r.tip, count, uncovered[0] ?? r.tip, uncovered), 'Wrong provider observation')
    same(r.offline, view(r.tip, count, null, []), 'Offline snapshot claimed current status')
    assert(r.privateRead === 'granted' && r.signing === (exited ? 'continued' : 'custodian-unavailable'))
    same(r.classes, entries(classes, 'verified'), 'Missing retained class')
    same(r.tests, { ...answers, ...(exited ? {
      alteredGrant: 'refused', expiredGrant: 'denied', disagreement: 'repaired', supersededBackup: 'refused',
    } : { wrongRecipient: 'denied', wrongDisclosure: 'refused' }) }, 'Incorrect refusal or unavailable evidence')
    same(r.replacement, { records: length, point: previous, originalId: r.assetId, anchor: 'verified', pulls: 2 },
      'Wrong replacement history')
    same(r.reviews, exited ? expectedReviews : [], 'Unexpected wallet reviews')
    if (!exited) assert(r.controlAt === null && r.continuedAt === null)
    same(r.continuation, exited ? { transfer: points[4], action: points[5], transferSignatures: 1,
      simulatedSubmissions: 2, formerHolder: 'refused', buyerDocument: 'verified', nextAction: 'hold' } : null,
    'Unexpected signing result')
    measures.push({ name, readerMs: r.reader.elapsedMs, holderMs: r.beneficiary.elapsedMs, rebuildMs,
      restoredControlMs: exited ? elapsed(r.controlAt) : null, continuedMs: exited ? elapsed(r.continuedAt) : null,
      acknowledgedRecords: count, unacknowledgedAtLoss: uncovered.length, rebuiltRecords: length,
      signing: r.signing, offlineFreshness: 'unknown' })
  }
  return { mode: 'rehearsal', trial: plan.trial, status: 'rehearsal-only', observationsSha256: hash(result),
    measures, independentAdministration: 'unverified', physicalWallet: 'unverified',
    settlement: 'unknown', globalSpendability: 'unknown', broadcasts: 0 }
}
