// Opt-in, immutable public demonstration. The operator checks the signed
// histories and disclosure policy before export. Only these two reviewed
// public exports may be served. Never accept a path or a digest from a scan.
import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { MerklePath, Transaction } from '@bsv/sdk'

export const checkpoints = {
  transfer: 'a92267f678a9fb74dacc20d214a8acea561d17d4d0fa19d6d06474991e78368f',
  retired: 'ccee9376187af63d6249f56da28554ba30e13b480d6195227fd45042bfb803be',
} as const

export interface RecordState {
  recordId: string
  recordDigest: string
  timestamp: string
  op: 'ISSUE' | 'UPDATE' | 'TRANSFER' | 'RETIRE'
  status: string
  reason: string | null
  holds: number
  height: number
}
export interface Passport {
  id: string
  passportId: string
  assetId: string
  scan: string
  profile: string
  subject: string
  product: Record<string, unknown>
  states: RecordState[]
  localUnit: string | null
  continuity: 'incomplete'
  current: 'unknown'
  settlement: 'unknown'
  spendability: 'unknown'
  access: 'public-only'
  evidence: { transactions: string[], proofs: string[] }
}
export interface Snapshot {
  format: 'dpp-1color-demo@1'
  checkpoint: keyof typeof checkpoints
  network: 'test'
  synthetic: true
  roots: Record<number, string>
  passports: Passport[]
  handover: {
    report: { inspection: { outcome: string, recordId: string, disposition: string }, cutoff: string }
    files: Record<string, string>
  }
}

export async function readSnapshot(path: string): Promise<Snapshot> {
  if (!isAbsolute(path)) throw new Error('Expected a local snapshot')
  const file = await open(path, 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > 512 * 1024) throw new Error('Unexpected snapshot type or size')
    const bytes = await file.readFile()
    const pin = createHash('sha256').update(bytes).digest('hex')
    if (!Object.values<string>(checkpoints).includes(pin)) throw new Error('Unrecognised snapshot')
    const data: Snapshot = JSON.parse(bytes.toString('utf8'))
    if (data.format !== 'dpp-1color-demo@1' || data.network !== 'test' || data.synthetic !== true ||
      checkpoints[data.checkpoint] !== pin) throw new Error('Invalid snapshot')
    return data
  } finally {
    await file.close()
  }
}

export function resolveScan(passports: Passport[], input: string) {
  // Opaque identifiers. No redirects, origin substitution or remote fetches.
  const candidates = passports.filter(p => [p.id, p.passportId, p.assetId, p.scan, p.subject, p.product.id,
    ...p.states.map(state => state.recordId)].includes(input))
  return candidates.length === 1 ? candidates[0] : undefined
}

/** Restrict the export to the chosen history and the roots it actually uses. */
export function publicBundle(data: Snapshot, passport: Passport) {
  const roots = Object.fromEntries(passport.states.map(s => [s.height, data.roots[s.height]]))
  return { format: data.format, network: data.network, synthetic: data.synthetic, checkpoint: data.checkpoint, passport, roots }
}

export function checkHistory(p: Passport, roots: Snapshot['roots']) {
  const { transactions, proofs } = p.evidence
  if (!p.states.length || p.states.length !== transactions.length || transactions.length !== proofs.length) return false
  return p.states.every(({ recordId, height, op }, index) => {
    const tx = Transaction.fromHex(transactions[index])
    const txid = tx.id('hex')
    const proof = MerklePath.fromHex(proofs[index])
    const previous = p.states[index - 1]
    const first = tx.inputs[0]
    return txid + ':0' === recordId && proof.blockHeight === height && proof.computeRoot(txid) === roots[height] &&
      proof.path[0].some(leaf => leaf.hash === txid) &&
      (index === 0 ? op === 'ISSUE' && txid + '_0' === p.assetId :
        op !== 'ISSUE' && previous.op !== 'RETIRE' && first.sourceTXID + ':' + first.sourceOutputIndex === previous.recordId)
  })
}
