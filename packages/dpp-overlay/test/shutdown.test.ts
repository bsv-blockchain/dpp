import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { runBoundaryCases } from './shutdown/boundary.js'
import { runContinuityCases } from './shutdown/continuity.js'
import { runCustodyCases } from './shutdown/custody.js'
import { runShutdown } from './shutdown/recovery.js'

describe('provider shutdown', () => {
  let recovery: Awaited<ReturnType<typeof runShutdown>>
  let continuity: Awaited<ReturnType<typeof runContinuityCases>>
  let custody: Awaited<ReturnType<typeof runCustodyCases>>
  let boundaries: Awaited<ReturnType<typeof runBoundaryCases>>
  beforeAll(async () => {
    recovery = await runShutdown()
    continuity = await runContinuityCases()
    custody = await runCustodyCases()
    boundaries = await runBoundaryCases()
    if (process.env.npm_lifecycle_event === 'test:shutdown' || process.env.DPP_SHUTDOWN_REPORT) {
      const path = process.env.DPP_SHUTDOWN_REPORT || join(mkdtempSync(join(tmpdir(), 'dpp-shutdown-')), 'report.json')
      const report = { format: 'dpp-shutdown-test@1', ...recovery, boundaries, custody, continuity }
      writeFileSync(path, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
      console.log('Local shutdown results saved to', path)
    }
  }, 300_000)

  it('distinguishes discovery, retained evidence and control after each loss', () => {
    const { scenarios } = recovery
    expect(recovery.publicInventory).toEqual({ proofs: 3, transactions: 3, reports: 1, status: 1 })
    for (const loss of ['control', 'domain', 'issuer', 'custodian', 'index', 'registry', 'all'] as const) {
      const row = scenarios[loss]
      expect(row, `missing recovery results for ${loss}`).toBeDefined()
      const indexed = loss !== 'index' && loss !== 'all'
      expect(row.identifier, loss).toMatchObject({
        originalUrl: loss !== 'all' && loss !== 'domain',
        exact: indexed ? 3 : 0, fallback: indexed ? 3 : 0,
        states: indexed ? 3 : 0, anchor: indexed, body: loss !== 'all' && loss !== 'registry',
        attachment: indexed && loss !== 'issuer',
        protectedAccess: false, continued: false,
      })
      expect(row.custodyBackup, loss).toBe(loss !== 'all' && loss !== 'custodian')
      expect(row.wallet, loss).toMatchObject({ states: 0, protectedAccess: false, continued: false })
      const retained = {
        states: 3, snapshotComplete: true, freshness: 'unknown',
        checks: { actorSignatures: 'pass', publisherSignatures: 'pass', subjectBinding: 'pass', linkage: 'pass', inclusion: 'pass' },
      }
      expect(row.publicPackage, loss).toMatchObject({
        ...retained, anchor: false, body: false, receipts: 0, protectedAccess: false, continued: false,
        checks: { ...retained.checks, subjectBinding: 'unknown', evidenceAvailability: 'unknown' },
      })
      expect(row.replica, loss).toMatchObject({
        fallbackOnlyComplete: true,
        ...retained, anchor: true, anchorInclusion: 'pass', body: false, receipts: 0, protectedAccess: false, continued: false,
        checks: { ...retained.checks, anchorSignature: 'pass', anchorDigestAndMetadataBinding: 'unknown' },
      })
      const archive = {
        ...retained, anchor: true, anchorInclusion: 'pass', body: true, receipts: 2, attachment: true, protectedAccess: true,
        checks: { ...retained.checks, anchorSignature: 'pass', anchorKeyDerivation: 'pass',
          externalCredentialProof: 'pass', anchorDigestAndMetadataBinding: 'pass', evidenceAvailability: 'pass' },
      }
      expect(row.archive, loss).toMatchObject({ ...archive, continued: false })
      expect(row.replacement, loss).toMatchObject({
        ...archive, continued: true, oldPublisherCheck: 'fail',
        successorChecks: { actorSignatures: 'pass', publisherSignatures: 'pass', linkage: 'pass',
          subjectBinding: 'pass', evidenceAvailability: 'pass', inclusion: 'unknown' },
      })
    }
  })

  it('preserves old editions and requires authenticated continuity while enforcing terminal retirement', () => {
    expect(continuity).toMatchObject({
      transition: { route: 'migrate', from: 'general@1', to: 'general@2',
        operations: ['ACTIVATE', 'UPDATE', 'TRANSFER', 'RETIRE'], originalBytesPreserved: true },
      successor: { route: 'linked-issue', from: 'battery@2', to: 'eu-battery@2', claims: 6, previousOperation: 'RECYCLED',
        archived: true, historicalSchema: 'unknown', inclusion: 'pending', freshness: 'unknown' },
      portable: { status: 'linked', sourceSpends: 1, from: 'battery@2', to: 'eu-battery@2', ownerTier: 'opened-separately',
        reasons: { treasury: 'invalid-forward-link', fixture: 'invalid-spend', substituted: 'invalid-forward-link' } },
      terminal: { scriptValid: true, recognised: false, overlay: 'lineage-retired', blocked: [
        { op: 'UPDATE', overlay: 'lineage-retired' },
        { op: 'TRANSFER', overlay: 'lineage-retired' },
        { op: 'RETIRE', overlay: 'lineage-retired' },
        { op: 'ISSUE', overlay: 'genesis-spends-passport-output' },
        { op: 'REPAIRED', overlay: 'version-transition-invalid' },
      ] },
      refusals: { wrongIssuer: 'unauthorised-issuer', wrongController: 'invalid-forward-link',
        missingBacklink: 'invalid-backlink', competingIssues: 'ambiguous' },
    })
  })

  it('requires an actual wallet lock match even when acceptance is valid', () => {
    expect(custody).toMatchObject({
      issue: 'matched', exit: 'matched', receiptBoundOnWrongLock: true,
      refusals: { wrongLock: 'lock', wrongRecipient: 'recipient', alteredTerms: 'receipt', alteredProof: 'proof',
        expired: 'window', staleTip: 'predecessor', wrongInput: 'predecessor', wrongActor: 'actor',
        wrongPublisher: 'publisher', wrongCustodian: 'receipt' },
    })
  })

  it('recovers the acknowledged holder copy and detects a lost, withheld or expired class independently', () => {
    const { checkpoints, restoreMs } = recovery.retention
    expect(checkpoints).toHaveLength(3)
    expect(checkpoints[1].policy.replica).toBe(checkpoints[0].policy.replica)
    expect(checkpoints[2].policy.replica).not.toBe(checkpoints[0].policy.replica)
    expect(new Set(checkpoints.map(check => check.receiptSha256)).size).toBe(3)
    expect(restoreMs).toBeGreaterThan(0)
    expect(restoreMs).toBeLessThanOrEqual(checkpoints[2].policy.maximumRestoreMs)
    expect(recovery.retention).toMatchObject({
      purpose: 'holder', classes: 12, acknowledged: true, findings: [],
      recoveryTime: 'met', zeroLoss: 'observed',
      continuity: { continuous: true, findings: [], nextCheckBy: expect.any(Number) },
      missedRenewal: { continuous: false, findings: ['inspection-3:gap'] },
      independentAdministrationDemonstrated: false,
      stale: { acknowledged: false, findings: ['window'] },
      incomplete: { acknowledged: false, findings: ['proofs:unproved', 'status:expired', 'claims:missing', 'attachments:withheld'] },
    })
  })

  it('rejects incomplete recovery and refuses the wrong wallet on either side of the handover', () => {
    expect(recovery.faults).toMatchObject({
      missingReceipt: { checks: { evidenceAvailability: 'unknown' } },
      missingBody: { anchor: true, checks: { anchorSignature: 'pass', anchorDigestAndMetadataBinding: 'unknown' } },
      noHeaders: { anchorInclusion: 'unknown', checks: { actorSignatures: 'pass', inclusion: 'unknown' } },
      omittedTip: { snapshotComplete: false, freshness: 'unknown', checks: { linkage: 'pass', inclusion: 'pass' } },
      observedSpend: { snapshotComplete: false, freshness: 'superseded' },
      wrongOrigin: { checks: { subjectBinding: 'fail' } },
      conflict: { exact: 3, candidates: 2, selected: null },
      coldIndex: { exact: 0, fallback: 0 },
      wrongHeaders: { anchorInclusion: 'fail', checks: { inclusion: 'fail' } },
      corruptClaim: { checks: { anchorDigestAndMetadataBinding: 'fail', externalCredentialProof: 'fail' } },
      damagedTier: { protectedAccess: false },
      formerHolder: { continued: false, protectedAccess: true },
      beforeHandover: { continued: false, protectedAccess: false },
    })
  })

  it('reconstructs the authorised history at and beyond the public limit and rejects incomplete or corrupt parts', () => {
    const bounded = { signedInventory: true, completeForSnapshot: true, genesis: true, absent: 0, reconstructable: true, spv: 'pending' }
    const complete = { complete: true, exactHistory: true, missingPartRejected: true, corruptPartRejected: true, spv: 'pending' }
    expect(boundaries.cases).toMatchObject([
      { states: 499, unauthorisedStatus: 401, public: { ...bounded, states: 499 }, authorised: { ...complete, states: 499, parts: [499] } },
      { states: 500, unauthorisedStatus: 401, public: { ...bounded, states: 500 }, authorised: { ...complete, states: 500, parts: [500] } },
      {
        states: 501, unauthorisedStatus: 401,
        public: { signedInventory: true, completeForSnapshot: false, genesis: false, absent: 2, states: 500, reconstructable: false, reason: 'missing-genesis' },
        authorised: { ...complete, states: 501, parts: [500, 1] },
      },
    ])
    expect(boundaries.replayed).toBe(501)
  })
})
