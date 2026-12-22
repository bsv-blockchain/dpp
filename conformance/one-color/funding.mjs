import { Hash } from '@bsv/sdk'
import { bytes, digest, encode, keys, outpoint, p2pkh, parseTransaction, requireThat as check, signature, time, verifyInput } from './wire.mjs'

export function fund(tx, key, version, trust, coins, parents, spent) {
  const first = tx.inputs[0]
  const prior = coins.get(key)
  check(prior && !spent.has(key), 'wrong-input')
  const ordered = [prior]
  for (const [i, input] of tx.inputs.entries()) {
    const id = outpoint(input)
    check(!spent.has(id), 'reused-input')
    spent.add(id)
    if (i === 0) continue
    check(version === 8, 'extra-input')
    let coin = coins.get(id)
    if (!coin) {
      const raw = parents?.[input.sourceTXID]
      check(raw, 'missing-funding-parent', true)
      const parent = parseTransaction(raw, true)
      const output = parent.outputs[input.sourceOutputIndex]
      check(parent.id('hex') === input.sourceTXID && output, 'bad-funding-parent')
      coin = { outpoint: id, satoshis: output.satoshis, lockingScript: output.lockingScript.toHex() }
    }
    check(p2pkh(coin.lockingScript) && coin.satoshis > 0, 'bad-funding-input')
    verifyInput(tx, i, coin)
    ordered.push(coin)
  }
  const inputSatoshis = ordered.reduce((n, c) => n + c.satoshis, 0)
  const total = tx.outputs.reduce((n, c) => n + c.satoshis, 0)
  const feeSatoshis = inputSatoshis - total
  check(Number.isSafeInteger(inputSatoshis) && Number.isSafeInteger(total) && feeSatoshis >= 0 &&
    feeSatoshis <= trust.feeLimitSatoshis, 'fee-limit')
  const layout = {
    version: tx.version, lockTime: tx.lockTime,
    inputs: ordered.map(({ outpoint, satoshis }, i) => ({ outpoint, satoshis, sequence: tx.inputs[i].sequence })),
    outputs: tx.outputs.map(o => ({ satoshis: o.satoshis, lockingScript: o.lockingScript.toHex() })),
  }
  const signedBytes = tx.toHex().length / 2
  const draftBytes = tx.inputs.reduce((n, i) => n + 108 - i.unlockingScript.toHex().length / 2, signedBytes)
  return { layout, signedBytes, draftBytes, inputSatoshis, feeSatoshis, returnScript:
    '76a914' + Buffer.from(Hash.hash160(first.unlockingScript.chunks[1].data)).toString('hex') + '88ac' }
}

export function pricing(b, trust, reviewed, managed) {
  const { layout, signedBytes, draftBytes, inputSatoshis, feeSatoshis } = reviewed
  const change = layout.outputs[1 - b.outputIndex]
  const changeSatoshis = change?.satoshis ?? 0
  check(b.feeLimitSatoshis <= trust.feeLimitSatoshis && feeSatoshis <= b.feeLimitSatoshis, 'fee-limit')
  if (managed || b.event?.changeReason === 'recovery') check(feeSatoshis === b.feeLimitSatoshis, 'wrong-fee')
  if (b.format !== 'dpp-1color@8') {
    check(!change || !managed && b.event?.changeReason !== 'recovery' && changeSatoshis > 0 &&
      change.lockingScript === reviewed.returnScript, 'wrong-change')
    return
  }
  check(b.outputIndex === 0 && (b.op === 'ISSUE' || layout.inputs.length > 1), 'wrong-output-order')
  check(inputSatoshis <= 2100000000000000 && signedBytes <= draftBytes, 'bad-funding')
  check(layout.outputs[0].satoshis === (b.op === 'RETIRE' ? 0 : 1), 'wrong-carrier')
  const terms = trust.feeTerms?.[b.requestId]
  check(terms, 'missing-fee-terms', true)
  const { miningFee, changeScript } = terms
  check(p2pkh(changeScript) && [miningFee.bytes, miningFee.satoshis].every(v => Number.isSafeInteger(v) && v > 0), 'bad-terms')
  const price = size => {
    const product = BigInt(size) * BigInt(miningFee.satoshis)
    const divisor = BigInt(miningFee.bytes)
    const cost = product / divisor + (product % divisor === 0n ? 0n : 1n)
    check(cost <= BigInt(Number.MAX_SAFE_INTEGER), 'bad-terms')
    return Number(cost)
  }
  check(feeSatoshis >= price(signedBytes) && feeSatoshis >= price(draftBytes), 'fee-too-low')
  if (change) check(changeSatoshis > 0 && change.lockingScript === changeScript && feeSatoshis === price(draftBytes), 'wrong-change')
  else check(feeSatoshis < 1 + price(draftBytes + 34), 'missing-change')
  return { inputSatoshis, feeSatoshis, changeSatoshis, draftBytes, signedBytes }
}

export async function consent(b, receipts, layout, decision) {
  if (!['TRANSFER', 'ISSUE'].includes(b.op) || b.op === 'ISSUE' && !b.custodian && b.issuer === b.controller) {
    decision.acceptance = 'not-required'
    return
  }
  const receipt = receipts?.[b.requestId]
  if (!receipt) { decision.acceptance = 'undisclosed'; return }
  decision.acceptance = 'invalid'
  const { publicJSON, protectedDigest } = b
  const d = receipt.decision
  check(keys(receipt, 'decision signature') && keys(d, 'slot decision decisionAt evidenceDigest') &&
    typeof receipt.signature === 'string' && d.slot === 'recipient' && d.decision === 'accept' && time(d.decisionAt) &&
    d.decisionAt >= b.timestamp && d.decisionAt < b.expiresAt &&
    d.evidenceDigest === digest({ publicJSON, protectedDigest }), 'bad-decision')
  await signature(b.custodian ?? b.controller, 'accept ' + b.requestId, b.format + '/recipient',
    [bytes(digest(layout)), encode(d)], receipt.signature, 'bad-acceptance')
  decision.acceptance = 'verified'
}
