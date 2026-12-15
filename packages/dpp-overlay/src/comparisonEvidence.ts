import { Beef, Utils } from '@bsv/sdk'
import type { StoredOutput } from './engineStorage.js'

/** Check the stored output and reduce its own path. Header trust is a separate check. */
export function comparisonEvidence(row: StoredOutput, bytes: string): { raw: string; proof: string } {
  const encoded = Utils.toArray(bytes, 'base64')
  if (!encoded.length || Utils.toBase64(encoded) !== bytes) throw new Error('Malformed stored BEEF')
  const beef = Beef.fromBinaryStrict(encoded)
  // The engine reads the declared atomic subject or the final transaction in ordinary BEEF.
  // Read it before verifyValid sorts the transactions.
  const subject = beef.atomicTxid ?? beef.txs.at(-1)?.txid
  if (subject !== row.txid) throw new Error('Wrong stored BEEF subject')
  if (!beef.verifyValid(false).valid) throw new Error('Invalid stored BEEF')
  const held = beef.findTxid(row.txid)
  const tx = held?.tx
  const out = tx?.outputs[row.outputIndex]
  if (!tx || !out || tx.id('hex') !== row.txid || out.satoshis !== row.satoshis ||
    Utils.toBase64(out.lockingScript.toBinary()) !== row.outputScript) throw new Error('Wrong indexed output')

  const raw = tx.toHex()
  if (held?.bumpIndex == null) return { raw, proof: '' }
  const proof = beef.bumps[held.bumpIndex]
  // extract marks the selected hash, so check its original marker first.
  if (!proof?.path[0]?.some(leaf => leaf.hash === row.txid && leaf.txid === true)) {
    throw new Error('Missing transaction marker in stored proof')
  }
  const path = proof.extract([row.txid])
  // Sibling transaction markers vary between individual and compound paths.
  for (const leaf of path.path[0]) if (leaf.hash !== row.txid) delete leaf.txid
  return { raw, proof: path.toHex() }
}
