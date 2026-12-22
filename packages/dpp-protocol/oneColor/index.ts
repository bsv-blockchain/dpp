/** Read-only Node entry point for one General 1Color branch. */
import { readFileSync } from 'node:fs'
import { validateBranch, confirmOrigin } from './branch.js'
import { compiler, generalFor } from './general.js'
import { readHistory, type Expectations, type Reading } from './reader.js'
import type { FundingTransactions } from './funding.js'
export type { FeeTerms, FundingTransactions } from './funding.js'
import type { DelegationEvidence } from './delegation.js'
export type { DelegationEvidence, DelegationPolicy } from './delegation.js'
import {
  CORRECTION_FORMAT, DELEGATED_FORMAT, DIRECT_FORMAT, FINDING_FORMAT, FUNDED_FORMAT, MANAGED_FORMAT, RECOVERY_FORMAT,
  type Acceptance,
} from './record.js'

export type GeneralExpectations = Omit<Expectations, 'publisher' | 'delegationEvidence' | 'fundingTransactions' | 'issueDestination'> & { publisher: string }
export type RecipientAcceptance = Acceptance
export type GeneralReport = Reading & { reportVersion: `dpp-1color-general-report@${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}` }

const validExpectations = compiler.compile<GeneralExpectations>(
  JSON.parse(readFileSync(new URL('./expectations.schema.json', import.meta.url), 'utf8')),
)

/**
 * Pass ordered raw transaction hex separately from independent expectations.
 * Private receipts are keyed by the signed direct issue or transfer request ID.
 * This checks one supplied branch. It never determines the current unspent tip.
 */
export function readGeneralPassport(
  transactions: readonly string[],
  expected: GeneralExpectations,
  acceptances: Readonly<Record<string, RecipientAcceptance>> = {},
  delegationEvidence?: DelegationEvidence,
  fundingTransactions?: FundingTransactions,
): GeneralReport {
  validateBranch(transactions, expected, acceptances, validExpectations)
  const profile = generalFor(expected.subject)
  const reading = readHistory(transactions, { ...expected, delegationEvidence, fundingTransactions }, profile, new Map(Object.entries(acceptances)))
  const format = reading.history[0]?.body.format
  const reportVersion = format === FUNDED_FORMAT ? 'dpp-1color-general-report@8'
    : format === RECOVERY_FORMAT ? 'dpp-1color-general-report@7'
    : format === DELEGATED_FORMAT ? 'dpp-1color-general-report@6'
    : format === MANAGED_FORMAT ? 'dpp-1color-general-report@5'
    : format === DIRECT_FORMAT ? 'dpp-1color-general-report@4'
    : format === FINDING_FORMAT ? 'dpp-1color-general-report@3'
      : format === CORRECTION_FORMAT ? 'dpp-1color-general-report@2' : 'dpp-1color-general-report@1'
  return { reportVersion, ...reading }
}

/** Authenticate an initially unknown origin using independently trusted
 * offer details and the issuer's separate confirmation of the signed output.
 * This does not assert acceptance, settlement or uniqueness across issuers. */
export function verifyDirectIssueOrigin(
  signed: string, expected: Omit<GeneralExpectations, 'assetId'> & { assetId?: string }, signature: string,
  fundingTransactions?: FundingTransactions,
): string {
  return confirmOrigin(signed, expected, signature, pins => readGeneralPassport([signed], pins, {}, undefined, fundingTransactions))
}
