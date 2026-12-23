/** Opt in to one independently approved external lot edition. */
import { Ajv2020 } from 'ajv/dist/2020.js'
import { confirmOrigin, validateBranch } from './branch.js'
import type { GeneralExpectations, RecipientAcceptance, FundingTransactions } from './index.js'
import { resolveLot, type EditionCheck } from './lotProfile.js'
import { lotExpectations } from './lotSchemas.js'
import { readHistory, type Reading } from './reader.js'

export type { LotApproval, EditionCheck } from './lotProfile.js'
export type LotExpectations = Omit<GeneralExpectations, 'delegation' | 'recoveryAuthority' | 'initialHolder'> & {
  initialHolder?: { controller: string, destinationScript: string }
}
export type LotReport = Reading & { reportVersion: 'dpp-1color-lot-report@1', edition: EditionCheck }

const valid = new Ajv2020({ strict: true, ownProperties: true }).compile<LotExpectations>(lotExpectations)

export async function openLotProfile(...args: Parameters<typeof resolveLot>) {
  const { edition, profile } = await resolveLot(...args)
  function read(
    transactions: readonly string[], expected: LotExpectations,
    acceptances: Readonly<Record<string, RecipientAcceptance>> = {}, fundingTransactions?: FundingTransactions,
  ): LotReport {
    validateBranch(transactions, expected, acceptances, valid)
    const reading = readHistory(transactions, { ...expected, fundingTransactions }, profile, new Map(Object.entries(acceptances)))
    return { reportVersion: 'dpp-1color-lot-report@1', edition, ...reading }
  }
  function verifyOrigin(
    signed: string, expected: Omit<LotExpectations, 'assetId'> & { assetId?: string }, signature: string,
    fundingTransactions?: FundingTransactions,
  ) {
    return confirmOrigin(signed, expected, signature, pins => read([signed], pins, {}, fundingTransactions))
  }
  return Object.freeze({ edition, profile, read, verifyOrigin })
}
