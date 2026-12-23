// Interpret the fictional run only. This does not validate field records.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { publicFiles, statement, domesticFiles, optional } from './routes.mjs'

const stages = [
  ['missing-parent-closure', 'incomplete', 'missing-closure'],
  ['merged', 'verified', null, 3000000, 0],
  ['interrupted-after-X1', 'incomplete', 'missing-issue'],
  ['awaiting-mill-closure', 'incomplete', 'missing-closure'],
  ['reconciled', 'verified', null, 2700000, 300000],
  ['duplicate-delivery', 'verified', null, 2700000, 300000],
  ['changed-loss', 'refused', 'mass-imbalance'],
  ['wrong-unit', 'refused', 'wrong-allocation-plan'],
  ['conflicting-result', 'refused', 'competing-confirmation'],
]

export const walletDigest = '97ea2b255401aa34ef804b9150906f5c824f1f6fbcb629ac1b044a86b7dc6689'
export const sha256 = value => createHash('sha256').update(value).digest('hex')
export function replay(report) {
  const { asset, next, entitledBuyer: { tip } } = report.pack
  assert([tip, next].every(v => typeof v === 'string' && /^[0-9a-f]{64}:0$/.test(v)))
  assert(typeof asset === 'string' && /^[0-9a-f]{64}_0$/.test(asset))
  assert.equal(new Set([asset, next, tip].map(v => v.slice(0, 64))).size, 3)
  const publicReading = { inspection: 'unknown', claimSignature: 'unknown', source: 'unknown', anchor: 'verified',
    commitment: 'unknown', state: 'unknown', acceptance: 'undisclosed', tip, records: 4, settlement: 'unknown', spendability: 'unknown' }
  const named = { ...publicReading, claimSignature: 'verified', commitment: 'verified', state: 'verified' }
  const buyer = { ...named, inspection: 'verified', source: 'verified', acceptance: 'verified' }
  const indexes = [...publicFiles].sort()
  const expected = {
    pack: { edition: 'example-rice-handover@1', label: 'https://passports.example/01/09529876000101/21/DEMO-01',
      asset, kilograms: 5, lastCheckedAt: '2026-12-19T12:10:00.000Z', publicProfile: 'unknown',
      publicIndexes: [publicReading, publicReading], namedRecipient: named, entitledBuyer: buyer,
      origin: 'removed', buyerProfile: 'pass', next, buyerAction: 'hold', optionalPhoto: 'unavailable',
      audienceFiles: { 'public-one': indexes, 'public-two': indexes, 'named-abroad': [...indexes, statement].sort(),
        'domestic-recovery': domesticFiles.filter(k => k !== optional).sort() },
      controls: { wrongRecipient: 'denied', travel: 'denied', expired: 'denied', revoked: 'denied',
        oldCopyAfterWithdrawal: 'retained', missingRequired: 5, changedLot: 'refused', changedSource: 'failed',
        wrongLabel: 'refused', noHeaders: 'refused', unapprovedIssue: 'blocked', declinedTransfer: 'blocked' } },
    lots: { edition: 'example-rice-lot@2', basis: 'net', unit: 'GRM', inputGrams: [1000000, 2000000],
      resumed: ['X2', 'D'], firstSignatures: 1, firstFundingCalls: 1,
      availableByLot: { A: 0, B: 0, M: 0, X1: 1200000, X2: 600000, D: 900000 },
      readings: stages.map(([stage, status, reason, availableGrams = null, lossGrams = null]) =>
        ({ stage, status, reason, availableGrams, lossGrams })), settlement: 'unknown', spendability: 'unknown' },
  }
  assert.deepEqual(report, expected, 'Inconsistent rice exercise observations')
  return { mode: 'rehearsal', status: 'rehearsal-only', walletDigest, observationsDigest: sha256(JSON.stringify(report)),
    pack: { publicProfile: report.pack.publicProfile, namedInspection: report.pack.namedRecipient.inspection,
      buyerProfile: report.pack.buyerProfile, buyerInspection: report.pack.entitledBuyer.inspection, next: report.pack.buyerAction },
    lots: { resumed: report.lots.resumed, ...report.lots.readings.find(row => row.stage === 'reconciled') },
    fieldTrial: 'unverified', dataResidency: 'unverified', broadcasts: 0 }
}
