import assert from 'node:assert/strict'
import { MerklePath, Transaction } from '@bsv/sdk'
import { needsPacket, packetId, steps } from './schedule.mjs'
import { hashOf } from './common.mjs'

export function packets(data) {
  const { trust, transactions, proofs, roots, inspection } = data
  const signed = (raw, proof) => {
    const tx = Transaction.fromHex(raw)
    tx.merklePath = MerklePath.fromHex(proof)
    assert.equal(tx.merklePath.computeRoot(tx.id('hex')), roots[tx.merklePath.blockHeight])
    return tx
  }
  const branch = transactions.map((raw, i) => signed(raw, proofs[i]))
  const anchor = signed(inspection['anchor.hex'], inspection['anchor.proof'])
  const { assetId } = trust
  assert.equal(branch[0].id('hex') + '_0', assetId)
  const second = signed(data.external.issue, data.external.proof)
  const outside = Transaction.fromHex(data.external.spent)
  assert.equal(outside.inputs[0].sourceTXID, second.id('hex'))
  outside.inputs[0].sourceTransaction = second
  const files = {}
  for (const step of steps.filter(needsPacket)) {
    const id = packetId(step)
    if (step.action.endsWith('-proof')) {
      files[id] = { id, txid: branch[4].id('hex'), proof: proofs[4] }
      continue
    }
    const tx = step.action === 'anchor' ? anchor : step.source === 'second' ? second :
      step.source === 'outside' ? outside : branch[step.source]
    if (step.id === 'transfer') {
      // The new transaction is still unproved. Its parent already has a
      // trusted path, so the two providers can validate the spend.
      const pending = Transaction.fromHex(transactions[4])
      assert.equal(pending.inputs[0].sourceTXID, branch[3].id('hex'))
      pending.inputs[0].sourceTransaction = branch[3]
      files[id] = { id, beef: Buffer.from(pending.toBEEF()).toString('hex') }
    } else files[id] = { id, beef: Buffer.from(tx.toBEEF()).toString('hex') }
  }
  return files
}

export function enrolment(data) {
  const { trust, roots, inventories } = data
  const hashes = Object.entries(packets(data)).map(([id, packet]) => [id, hashOf(packet)])
  return { trust, secondary: data.external.trust, roots, anchorKey: inventories[0].policy.inspection.anchoredBy, packets: Object.fromEntries(hashes) }
}
