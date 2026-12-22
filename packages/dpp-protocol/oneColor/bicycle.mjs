// Run this file from a consumer installation. All inputs are fictional.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readGeneralPassport, verifyDirectIssueOrigin } from '@bsv/dpp-protocol/one-color'

const sample = name => JSON.parse(readFileSync(new URL(name + '.json', import.meta.url), 'utf8'))
const expected = sample('trust')
const transactions = sample('transactions')
const branches = sample('branches')

const publicOnly = readGeneralPassport(transactions, expected)
const acceptances = { 'bike-3': sample('acceptance') }
const withReceipt = readGeneralPassport(transactions, expected, acceptances)
assert.equal(withReceipt.continuity, 'verified')
assert.equal(withReceipt.checks[3].acceptance, 'verified')
assert.equal(publicOnly.continuity, 'incomplete')
assert.equal(publicOnly.checks[3].acceptance, 'undisclosed')
assert.deepEqual(publicOnly.history, withReceipt.history)
assert.deepEqual(publicOnly.history.map(s => s.body.op), ['ISSUE', 'UPDATE', 'UPDATE', 'TRANSFER', 'RETIRE'])
assert.deepEqual(publicOnly.history.map(s => s.body.status), ['active', 'inactive', 'active', 'active', 'archived'])
assert.equal(withReceipt.spendability, 'unknown')
assert.equal(withReceipt.settlement, 'unknown')

// Each alternative spends an output on the same branch. Stop at that spend.
const refusals = {}
for (const [name, count, reason] of [
  ['tokenOnly', 1, 'missing-record'],
  ['differentItem', 1, 'wrong-subject'],
  ['accidentalBurn', 4, 'unexpected-spend'],
]) {
  const branch = [...transactions.slice(0, count), branches[name]]
  const result = readGeneralPassport(branch, expected, acceptances)
  assert.equal(result.continuity, 'broken')
  assert.equal(result.refusal, reason)
  assert.deepEqual(result.history, publicOnly.history.slice(0, count))
  assert.equal(result.checks.at(-1).spent, result.history.at(-1).recordId)
  refusals[name] = result.refusal
}

// A second deployment permits the issuer to correct public care instructions.
const trial = sample('correction')
const corrected = readGeneralPassport(trial.transactions, trial.trust, trial.acceptances)
const [issue, transfer, hold, edit, release, closure] = corrected.history
assert.equal(corrected.continuity, 'verified')
assert.equal(corrected.reportVersion, 'dpp-1color-general-report@2')
assert.equal(edit.body.actor, trial.trust.issuer)
assert.equal(edit.body.controller, transfer.body.controller)
assert.equal(edit.body.previous, hold.recordId)
assert.deepEqual(edit.holds, [hold.recordId])
assert.deepEqual(edit.correction, {
  field: '/careNote', before: 'Wipe the frame with a damp cltoh.', after: 'Wipe the frame with a damp cloth.',
  target: issue.recordId,
})
assert.equal(release.body.status, 'active')
assert.equal(closure.body.status, 'archived')

const decisions = sample('findings')
const reviewed = readGeneralPassport(decisions.transactions, decisions.trust, decisions.acceptances)
assert.equal(reviewed.continuity, 'verified')
assert.equal(reviewed.reportVersion, 'dpp-1color-general-report@3')
const [, , voluntary, first, second, partial, last, cleared, active] = reviewed.history
assert.deepEqual(second.findings, [first.recordId, second.recordId])
assert.deepEqual(partial.findings, [second.recordId])
assert.equal(partial.body.status, 'invalid')
assert.deepEqual(last.findings, [])
assert.deepEqual(last.holds, [voluntary.recordId, last.recordId])
assert.equal(last.body.status, 'inactive')
assert.deepEqual(cleared.holds, [voluntary.recordId])
assert.equal(cleared.body.status, 'inactive')
assert.equal(active.body.status, 'active')
assert.deepEqual(active.holds, [])

const direct = sample('direct')
const { assetId, ...offer } = direct.trust
assert.equal(verifyDirectIssueOrigin(direct.transactions[0], offer, direct.confirmation), assetId)
const received = readGeneralPassport(direct.transactions, direct.trust, direct.acceptances)
assert.equal(received.reportVersion, 'dpp-1color-general-report@4')
assert.equal(received.continuity, 'verified')
assert.equal(received.history[0].body.controller, offer.initialHolder.controller)
assert.notEqual(received.history[0].body.controller, offer.issuer)
assert.deepEqual(received.checks.map(c => c.acceptance), ['verified', 'not-required', 'not-required', 'verified'])
const undisclosed = readGeneralPassport(direct.transactions, direct.trust)
assert.equal(undisclosed.continuity, 'incomplete')
assert.deepEqual(undisclosed.history, received.history)

const managed = sample('managed')
const exited = readGeneralPassport(managed.transactions, managed.trust, managed.acceptances)
assert.equal(exited.reportVersion, 'dpp-1color-general-report@5')
assert.equal(exited.continuity, 'verified')
assert.equal(verifyDirectIssueOrigin(managed.transactions[0], managed.trust, managed.confirmation), managed.trust.assetId)
const [entry, , clearedForExit, exit, personal] = exited.history
assert.equal(entry.body.custodian, managed.trust.initialHolder.custodian)
assert.equal(clearedForExit.body.custodian, entry.body.custodian)
assert.equal(exit.body.controller, entry.body.controller)
assert.equal(exit.body.custodian, undefined)
assert.equal(exit.body.event.changeReason, 'profile:managed-exit')
assert.equal(personal.body.previous, exit.recordId)
assert.deepEqual(exited.checks.map(c => c.acceptance), ['verified', 'not-required', 'not-required', 'verified', 'not-required'])
assert.equal(readGeneralPassport(managed.transactions, managed.trust).continuity, 'incomplete')

const delegated = sample('delegated')
const { transactions: chain, trust, acceptances: receipts, delegationEvidence } = delegated
const earlier = readGeneralPassport(chain, trust, receipts, delegationEvidence)
assert.equal(earlier.reportVersion, 'dpp-1color-general-report@6')
assert.equal(earlier.continuity, 'verified')
const mandate = earlier.checks[3].delegation
assert.equal(mandate.principal, trust.issuer)
assert.equal(mandate.delegate, earlier.history[3].body.actor)
assert.equal(mandate.field, '/careNote')
assert(mandate.approvedAt <= mandate.spentAt && mandate.spentAt < mandate.revokedAt)
assert.deepEqual(earlier.history[3].holds, [earlier.history[2].recordId])
assert.equal(earlier.history[4].body.actor, trust.issuer)
assert.equal(earlier.history[4].body.grantDigest, undefined)
assert.deepEqual(earlier.history[5].holds, [])
const unproven = readGeneralPassport(chain, trust, receipts)
assert.equal(unproven.refusal, 'missing-delegation-evidence')
assert.equal(unproven.continuity, 'incomplete')
assert.deepEqual(unproven.history, earlier.history.slice(0, 3))

const exception = sample('exceptional-transfer')
const recovered = readGeneralPassport(exception.transactions, exception.trust, exception.acceptances)
assert.equal(recovered.reportVersion, 'dpp-1color-general-report@7')
assert.equal(recovered.continuity, 'verified')
const [, , originalHold, , reviewHold, handover, stillHeld, released] = recovered.history
assert.equal(handover.body.event.changeReason, 'recovery')
assert.equal(handover.body.recoveryAuthority, exception.trust.recoveryAuthority)
assert.notEqual(handover.body.controller, reviewHold.body.controller)
assert.equal(handover.body.status, 'inactive')
assert.deepEqual(handover.holds, [originalHold.recordId, reviewHold.recordId])
assert.deepEqual(handover.holds, reviewHold.holds)
assert.equal(stillHeld.body.actor, exception.trust.issuer)
assert.equal(stillHeld.body.status, 'inactive')
assert.deepEqual(stillHeld.holds, [originalHold.recordId])
assert.equal(released.body.actor, originalHold.body.actor)
assert.equal(released.body.status, 'active')
assert.deepEqual(released.holds, [])
const { recoveryAuthority, ...withoutAuthority } = exception.trust
const partialHistory = readGeneralPassport(exception.transactions, withoutAuthority, exception.acceptances)
assert.equal(partialHistory.refusal, 'missing-recovery-authority')
assert.deepEqual(partialHistory.history, recovered.history.slice(0, 5))
const unconfirmed = readGeneralPassport(exception.transactions, exception.trust)
assert.equal(unconfirmed.continuity, 'incomplete')
assert.equal(unconfirmed.checks[5].acceptance, 'undisclosed')
assert.deepEqual(unconfirmed.history, recovered.history)

const funded = sample('funded')
const paid = readGeneralPassport(funded.transactions, funded.trust, funded.acceptances, undefined, funded.fundingTransactions)
assert.equal(paid.reportVersion, 'dpp-1color-general-report@8')
assert.equal(paid.continuity, 'verified')
assert.deepEqual(paid.history.map(s => s.body.carrierSatoshis), [1, 1, 1, 1, 0])
assert.deepEqual(paid.checks.map(s => s.funding.feeSatoshis), [2, 3, 3, 3, 3])
assert.deepEqual(paid.checks.map(s => s.funding.changeSatoshis), [997, 9, 0, 13, 995])
const missingCoin = readGeneralPassport(funded.transactions, funded.trust, funded.acceptances)
assert.equal(missingCoin.continuity, 'incomplete')
assert.equal(missingCoin.refusal, 'missing-funding-parent')
assert.equal(missingCoin.history.length, 1)

const model = sample('model')
const design = readGeneralPassport(model.transactions, model.trust, model.acceptances, undefined, model.fundingTransactions)
assert.equal(design.continuity, 'verified')
assert.equal(design.history.length, 6)
assert(design.history.every(s => s.body.subject === 'model:CITY-01' && !('serialNumber' in JSON.parse(s.body.publicJSON))))
assert.deepEqual(design.history[2].holds, [design.history[1].recordId])
assert.equal(design.history[2].correction.target, design.history[0].recordId)
assert.equal(design.history[5].body.status, 'archived')

const summary = {
  model: { subject: model.trust.subject, records: design.history.length, status: design.history.at(-1).body.status },
  subject: expected.subject,
  funded: { subject: funded.trust.subject, fees: paid.checks.map(c => c.funding.feeSatoshis) },
  history: withReceipt.history.map(({ body }) => [body.op, body.status]),
  publicContinuity: publicOnly.continuity,
  withReceipt: withReceipt.continuity,
  settlement: withReceipt.settlement,
  spendability: withReceipt.spendability,
  refusals,
  direct: { subject: direct.trust.subject, firstHolderAccepted: received.checks[0].acceptance },
  managed: { subject: managed.trust.subject, exit: exit.body.event.changeReason, holderAction: personal.body.event.changeReason },
  delegated: { subject: trust.subject, field: mandate.field, spentAt: mandate.spentAt, revokedAt: mandate.revokedAt },
  recovery: { subject: exception.trust.subject, holds: handover.holds.length, status: handover.body.status, recoveryAuthority },
  correction: { subject: trial.trust.subject, ...edit.correction, status: edit.body.status },
  decisions: reviewed.history.slice(2).map(({ body, findings, holds }) => ({
    action: body.event.changeReason, status: body.status, findings: findings.length, holds: holds.length,
  })),
}
const report = process.argv.includes('--model') ? design
  : process.argv.includes('--funded') ? paid
  : process.argv.includes('--recovery') ? recovered
  : process.argv.includes('--delegated') ? earlier
  : process.argv.includes('--managed') ? exited
  : process.argv.includes('--direct') ? received
  : process.argv.includes('--findings') ? reviewed
    : process.argv.includes('--correction') ? corrected : withReceipt
console.log(JSON.stringify(process.argv.includes('--report') ? report : summary, null, 2))
