// Fixed, wallet-selected fee payments for the one-satoshi edition. Remittance
// selectors and payment proofs come from enrolment, never from an action.
import { P2PKH, PublicKey, UnlockingScript } from '@bsv/sdk'
import { outpoint, p2pkh, parseTransaction, requireThat as check, verifyInput } from '../wire.mjs'
import { tracker, verified } from '../remote.mjs'

const protocol = [2, '3241645161d8']
const selector = entry => entry.prefix + ' ' + entry.suffix

export async function paymentLock(keys, entry) {
  const { publicKey } = await keys.getPublicKey({
    protocolID: protocol, keyID: selector(entry), counterparty: entry.sender, forSelf: true,
  })
  return new P2PKH().lock(PublicKey.fromString(publicKey).toHash())
}

// A recipient can check the offered amount, order and change without
// learning the paying wallet's remittances or obtaining its spending keys.
export function offeredCoins(view, tx) {
  const used = new Set(view.packets.flatMap(t => t.inputs.map(outpoint)))
  return tx.inputs.slice(1).map(input => {
    const id = outpoint(input)
    check(!used.has(id), 'reused-input')
    used.add(id)
    const parent = view.packets.find(p => p.id('hex') === input.sourceTXID) ??
      parseTransaction(view.trust.fundingTransactions?.[input.sourceTXID], true)
    const output = parent.outputs[input.sourceOutputIndex]
    check(parent.id('hex') === input.sourceTXID && output?.satoshis > 0 &&
      p2pkh(output.lockingScript.toHex()), 'wrong-funding-parent')
    return { outpoint: id, satoshis: output.satoshis }
  })
}

export async function fundDraft(tx, view, keys, payment, chain, body) {
  const terms = view.trust.feeTerms?.[body.requestId]
  check(payment?.coins?.length && payment.coins.length <= 8 && terms && payment.change.sender === 'self',
    'missing-wallet-funding')
  const change = await paymentLock(keys, payment.change)
  check(change.toHex() === terms.changeScript, 'wrong-change')
  const used = new Set(view.packets.flatMap(t => t.inputs.map(outpoint)))
  const coins = []
  const issue = body.op === 'ISSUE'
  if (issue) check(payment.coins.length === 1 && !view.last, 'wrong-issue-funding')
  let available = (view.last?.body.carrierSatoshis ?? 0) - body.carrierSatoshis
  for (const entry of payment.coins) {
    const prior = entry.changeFrom && view.history.find(h => h.body.requestId === entry.changeFrom)
    const txid = prior ? prior.recordId.split(':')[0] : entry.txid
    const fromHistory = view.packets.find(p => p.id('hex') === txid)
    check(!entry.changeFrom || fromHistory && entry.index === 1, 'missing-change')
    const parent = fromHistory ?? await verified(entry.beef, tracker(chain))
    const id = parent.id('hex') + ':' + entry.index
    check(!used.has(id), 'reused-input')
    used.add(id)
    const output = parent.outputs[entry.index]
    if (issue) check(id === view.trust.funding.outpoint && output?.satoshis === view.trust.funding.satoshis &&
      output.lockingScript.toHex() === view.trust.funding.lockingScript, 'wrong-issue-funding')
    check(output && parent.id('hex') === txid && Number.isSafeInteger(output.satoshis) && output.satoshis > 0 &&
      (issue || fromHistory || view.trust.fundingTransactions?.[txid] === parent.toHex()), 'wrong-funding-parent')
    const lockingScript = output.lockingScript.toHex()
    check(p2pkh(lockingScript) && (await paymentLock(keys, entry)).toHex() === lockingScript, 'wrong-wallet-coin')
    coins.push({ entry, parent, outpoint: id, satoshis: output.satoshis, lockingScript })
    available += output.satoshis
    tx.addInput({ sourceTXID: txid, sourceOutputIndex: entry.index, unlockingScript: new UnlockingScript() })
  }
  const { satoshis, bytes } = terms.miningFee
  check([available, satoshis, bytes].every(n => Number.isSafeInteger(n) && n > 0), 'bad-terms')
  const cost = size => Number((BigInt(size) * BigInt(satoshis) + BigInt(bytes - 1)) / BigInt(bytes))
  const size = tx.toBinary().length + 108 * tx.inputs.length
  check(available >= cost(size), 'insufficient-funds')
  const surplus = available - cost(size + 34)
  if (surplus > 0) tx.addOutput({ satoshis: surplus, lockingScript: change })
  return coins
}

// Only the vault may call this, after approval of the full ordered layout.
export async function signPayments(tx, coins, keys, offset = 1) {
  for (const [i, coin] of coins.entries()) {
    const input = tx.inputs[i + offset]
    check(outpoint(input) === coin.outpoint, 'wrong-wallet-coin')
    const key = keys.keyDeriver.derivePrivateKey(protocol, selector(coin.entry), coin.entry.sender)
    input.sourceTransaction = coin.parent
    input.unlockingScript = await new P2PKH().unlock(key, 'all', false).sign(tx, i + offset)
    verifyInput(tx, i + offset, coin)
  }
}
