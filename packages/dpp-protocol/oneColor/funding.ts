import { LockingScript, Transaction, UnlockingScript } from '@bsv/sdk'
import { check } from './record.js'
import { plainLock, type Source } from './transaction.js'

/** Snapshot of the Broadcaster miningFee and the wallet's own change lock.
 * Replay uses the terms at review time, never today's network price. */
export type FeeTerms = {
  miningFee: { satoshis: number, bytes: number }
  changeScript: string
}
export type FundingTransactions = Readonly<Record<string, string>>

// The SDK's P2PKH bound includes both pushes, a DER signature with scope
// and a compressed public key. The 1Color prefix leaves the same unlock.
export const unlockBytes = 108

export function minimumFee(size: number, { satoshis, bytes }: FeeTerms['miningFee']) {
  check(Number.isSafeInteger(satoshis) && satoshis > 0 && Number.isSafeInteger(bytes) && bytes > 0, 'bad-fee-rate')
  const cost = (BigInt(size) * BigInt(satoshis) + BigInt(bytes) - 1n) / BigInt(bytes)
  check(cost <= BigInt(Number.MAX_SAFE_INTEGER), 'fee-limit')
  return Number(cost)
}

/** Size both serialisations. Omit change only when the extra output would
 * leave less than one satoshi. Any remainder still counts towards the cap. */
export function priceLayout(tx: Transaction, sources: readonly Source[], terms: FeeTerms, limit: number) {
  const amount = tx.outputs[0]?.satoshis
  check(amount === 0 || amount === 1, 'wrong-carrier')
  return priceOutputs(tx, sources, terms, limit)
}

/** A direct v4 deployment has one ordinary input and keeps 500 sats with
 * the holder. The separate v8 fee-input rules above still require 0 or 1. */
export function priceDirectIssue(tx: Transaction, source: Source, rate: FeeTerms['miningFee'], limit: number) {
  check(tx.inputs.length === 1 && tx.outputs[0]?.satoshis === 500, 'wrong-carrier')
  return priceOutputs(tx, [source], { miningFee: rate, changeScript: source.lockingScript }, limit)
}

function priceOutputs(tx: Transaction, sources: readonly Source[], terms: FeeTerms, limit: number) {
  check(terms && plainLock(terms.changeScript), 'bad-change-lock')
  check(terms.miningFee, 'bad-fee-rate')
  const inputSatoshis = sources.reduce((sum, s) => sum + s.satoshis, 0)
  check(Number.isSafeInteger(inputSatoshis) && inputSatoshis <= 21e14 &&
    sources.every(s => Number.isSafeInteger(s.satoshis) && s.satoshis > 0), 'bad-funding')
  const effect = tx.outputs[0]
  const available = inputSatoshis - effect.satoshis!
  const inputs = tx.inputs.map(input => ({
    ...input, unlockingScript: UnlockingScript.fromBinary(Array(unlockBytes).fill(0)),
  }))
  const change = { satoshis: 1, lockingScript: LockingScript.fromHex(terms.changeScript) }
  const size = (outputs: Transaction['outputs']) => new Transaction(tx.version, inputs, outputs, tx.lockTime).toBinary().length
  const withChange = size([effect, change])
  const price = minimumFee(withChange, terms.miningFee)
  const changeSatoshis = Math.max(0, available - price)
  const draftBytes = changeSatoshis ? withChange : size([effect])
  const feeSatoshis = available - changeSatoshis
  check(feeSatoshis >= minimumFee(draftBytes, terms.miningFee), 'insufficient-funding')
  check(Number.isSafeInteger(limit) && feeSatoshis <= limit, 'fee-limit')
  return { inputSatoshis, draftBytes, feeSatoshis, changeSatoshis }
}

export function checkFunding(
  tx: Transaction, sources: readonly Source[], terms: FeeTerms | undefined, limit: number, fee: number, signed: boolean,
): ReturnType<typeof priceLayout> & { signedBytes?: number } {
  check(terms, 'missing-fee-terms')
  const price = priceLayout(tx, sources, terms, limit)
  const change = tx.outputs[1]
  check(tx.outputs.length === (price.changeSatoshis ? 2 : 1) &&
    (!change || (change.lockingScript.toHex() === terms.changeScript && change.satoshis === price.changeSatoshis)),
  'unexpected-change')
  check(fee === price.feeSatoshis, 'wrong-fee')
  if (!signed) return price
  const signedBytes = tx.toBinary().length
  check(tx.inputs.every(i => i.unlockingScript!.toBinary().length <= unlockBytes) &&
    signedBytes <= price.draftBytes && fee >= minimumFee(signedBytes, terms.miningFee), 'underfunded-spend')
  return { ...price, signedBytes }
}
