import { LockingScript, Transaction, UnlockingScript, type TransactionOutput } from '@bsv/sdk'
import { priceLayout, type FeeTerms } from '../../oneColor/funding.js'
import { check, FUNDED_FORMAT } from './record.js'
import { attachedSources, candidate, plainLock, recordFrom, verifyLayout } from './transaction.js'

export type Coin = { tx: Transaction, index: number }

/** Wallet-side trial adapter. The wallet selects ordinary coins and supplies
 * its change key. Only the passport input may carry a 1Color prefix. */
export function fundLayout(
  effect: TransactionOutput, previous: (Coin & { assetId: string }) | undefined,
  coins: readonly Coin[], terms: FeeTerms, feeLimit: number,
) {
  check(coins.length > 0, 'missing-fee-input')
  const tx = new Transaction()
  const points = new Set<string>()
  for (const { tx: parent, index } of previous ? [previous, ...coins] : coins) {
    const output = parent.outputs[index]
    check(Number.isInteger(index) && output, 'missing-source')
    const sourceTXID = parent.id('hex')
    const point = sourceTXID + ':' + index
    check(!points.has(point), 'reused-input')
    points.add(point)
    if (!previous || tx.inputs.length) check(plainLock(output.lockingScript.toHex()), 'not-ordinary-funding')
    tx.addInput({ sourceTXID, sourceTransaction: parent, sourceOutputIndex: index, unlockingScript: new UnlockingScript() })
  }
  tx.addOutput(effect)
  const { body } = recordFrom(candidate(tx, previous?.assetId), !previous)
  check(body.format === FUNDED_FORMAT && body.outputIndex === 0 && body.carrierSatoshis === body.units &&
    body.units === effect.satoshis && body.feeLimitSatoshis <= feeLimit, 'wrong-funding-terms')
  if (previous) {
    const id = previous.tx.id('hex')
    check(body.assetId === previous.assetId && body.previous === id + ':0' &&
      previous.index === 0 && previous.tx.outputs[0].satoshis === 1, 'wrong-predecessor')
    const deploy = id + '_0' === previous.assetId
    const prior = candidate(previous.tx, deploy ? undefined : previous.assetId)
    check(prior.token && prior.index === 0 && recordFrom(prior, deploy).body.format === FUNDED_FORMAT, 'wrong-predecessor')
  }
  const sources = attachedSources(tx)
  const price = priceLayout(tx, sources, terms, body.feeLimitSatoshis)
  if (price.changeSatoshis) {
    tx.addOutput({ lockingScript: LockingScript.fromHex(terms.changeScript), satoshis: price.changeSatoshis })
  }
  check(verifyLayout(tx, sources) === price.feeSatoshis, 'wrong-fee')
  return { tx, price }
}
