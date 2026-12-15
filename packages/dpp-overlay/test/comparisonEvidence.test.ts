import { Beef, LockingScript, MerklePath, Transaction, UnlockingScript, Utils } from '@bsv/sdk'
import { describe, expect, it } from 'vitest'
import { comparisonEvidence } from '../src/comparisonEvidence.js'
import type { StoredOutput } from '../src/engineStorage.js'

function record(tx: Transaction): StoredOutput {
  const out = tx.outputs[0]
  return {
    txid: tx.id('hex'), outputIndex: 0, topic: 'tm_dpp', spent: false, satoshis: out.satoshis!,
    outputScript: Utils.toBase64(out.lockingScript.toBinary()), consumedBy: [], outputsConsumed: [],
  }
}

// Synthetic paths exercise framing and outpoint binding without a chain tracker.
function pair() {
  const funding = new Transaction()
  const lockingScript = LockingScript.fromHex('51')
  funding.addOutput({ satoshis: 2, lockingScript })
  funding.merklePath = MerklePath.fromCoinbaseTxidAndHeight(funding.id('hex'), 700_000)
  const tx = new Transaction()
  tx.addInput({ sourceTransaction: funding, sourceOutputIndex: 0, unlockingScript: new UnlockingScript() })
  tx.addOutput({ satoshis: 1, lockingScript })
  return { funding, tx, row: record(tx) }
}

describe('evidence retained by the comparison service', () => {
  it('keeps ordinary and atomic wrappers equivalent and never credits an ancestor proof to its child', () => {
    const { tx, row } = pair()
    const expected = { raw: tx.toHex(), proof: '' }
    for (const bytes of [tx.toBEEF(), tx.toAtomicBEEF()]) {
      expect(comparisonEvidence(row, Utils.toBase64(bytes))).toEqual(expected)
    }
  })

  it('preserves a proved subject when ordinary BEEF includes the earlier funding transaction', () => {
    const { funding, tx, row } = pair()
    tx.merklePath = MerklePath.fromCoinbaseTxidAndHeight(row.txid, 700_001)
    const withFunding = Beef.fromBinaryStrict(funding.toBEEF())
    withFunding.mergeBeef(tx.toBEEF())
    expect(withFunding.txs).toHaveLength(2)
    expect(comparisonEvidence(row, Utils.toBase64(withFunding.toBinary())))
      .toEqual(comparisonEvidence(row, Utils.toBase64(tx.toAtomicBEEF())))
  })

  it('compares the marked transaction path with its height, ignoring sibling markers', () => {
    const { tx, row } = pair()
    const full = new MerklePath(700_001, [[
      { offset: 0, hash: row.txid, txid: true }, { offset: 1, hash: 'ab'.repeat(32), txid: true },
      { offset: 2, hash: 'cd'.repeat(32), txid: true }, { offset: 3, hash: 'ef'.repeat(32), txid: true },
    ]])
    tx.merklePath = full
    const combined = comparisonEvidence(row, Utils.toBase64(tx.toBEEF()))
    const single = full.extract([row.txid])
    delete single.path[0][1].txid
    expect(combined).toEqual({ raw: tx.toHex(), proof: single.toHex() })
    tx.merklePath = single
    expect(comparisonEvidence(row, Utils.toBase64(tx.toAtomicBEEF()))).toEqual(combined)
    tx.merklePath = new MerklePath(700_002, single.path)
    expect(comparisonEvidence(row, Utils.toBase64(tx.toAtomicBEEF())).proof).not.toBe(combined.proof)
  })

  it('refuses a target that occurs only as an unmarked sibling hash', () => {
    const { tx, row } = pair()
    tx.merklePath = new MerklePath(700_001, [[
      { offset: 0, hash: row.txid }, { offset: 1, hash: 'ab'.repeat(32), txid: true },
    ]])
    const bytes = Utils.toBase64(tx.toAtomicBEEF())
    expect(() => comparisonEvidence(row, bytes)).toThrow(/marker/)
  })

  it('rejects a different subject even when the indexed transaction appears in its ancestry', () => {
    const { funding, tx } = pair()
    for (const bytes of [tx.toBEEF(), tx.toAtomicBEEF()]) {
      expect(() => comparisonEvidence(record(funding), Utils.toBase64(bytes))).toThrow(/subject/)
    }
  })

  it('rejects an incomplete unproved transaction with a missing parent', () => {
    const { tx, row } = pair()
    const missing = new Beef()
    missing.mergeRawTx(tx.toBinary())
    expect(() => comparisonEvidence(row, Utils.toBase64(missing.toBinary()))).toThrow(/Invalid stored BEEF/)
  })

  it('rejects trailing bytes after a complete packet', () => {
    const { tx, row } = pair()
    expect(() => comparisonEvidence(row, Utils.toBase64([...tx.toBEEF(), 0]))).toThrow()
  })

  it('rejects damaged storage', () => {
    const { tx, row } = pair()
    const bytes = tx.toBEEF()
    for (const stored of ['', Utils.toBase64(bytes) + '!', Utils.toBase64(bytes.slice(0, -1))]) {
      expect(() => comparisonEvidence(row, stored)).toThrow()
    }
  })

  it('checks the indexed script, output number and value against the subject', () => {
    const { tx, row } = pair()
    const bytes = Utils.toBase64(tx.toBEEF())
    for (const changes of [{ outputIndex: 1 }, { outputScript: 'AA==' }, { satoshis: 2 }]) {
      expect(() => comparisonEvidence({ ...row, ...changes }, bytes)).toThrow(/output/)
    }
  })
})
