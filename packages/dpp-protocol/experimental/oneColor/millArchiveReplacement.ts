// Repair one full archive copy without changing the confirmed receipt,
// journal coverage, writer generation or the store for recent changes.
import type { DatabaseSync } from 'node:sqlite'
import { canonicalJson } from '../../src/canonicalJson.js'
import { verifyMillHistory, type MillReader, type MillSettings } from './millArchive.js'
import { checkedPacket } from './millArchiveCopies.js'
import { activateArchiveSigner, archiveDecision, type ArchiveReview, type MillArchivePermit } from './millArchiveDecision.js'
import {
  authorise, clock, device, handover, live, remember, retrying, verify, type Approver,
} from './millPermit.js'
import { acknowledge, type MillReplica } from './millReplica.js'
import type { MillRetention } from './millRetention.js'
import { check, message } from './record.js'

export type { MillArchivePermit }
const table = 'archive_handover'

function scope(db: DatabaseSync, trust: MillSettings, snapshot: ReturnType<MillRetention['read']>,
  review: ArchiveReview, sequence: number) {
  const { revision, receipt, through, head } = snapshot
  check(receipt && through > 0, 'missing-mill-archive')
  return archiveDecision(db, trust, review, sequence, {
    revision, root: head.root, through, ciphertext: receipt.ciphertext,
  })
}

function proof(change: MillArchivePermit['change']) {
  return message('replace-mill-archive', change.ciphertext,
    Array.from(Buffer.from(canonicalJson({ network: 'test', change }))))
}

// The holder supplies all three identities independently of the store ports.
export async function authoriseMillArchiveReplacement(wallet: Approver, settings: MillSettings, checkpoint: string,
  retained: MillRetention, choice: ArchiveReview, now = clock): Promise<MillArchivePermit> {
  const trust = structuredClone(settings)
  const review = structuredClone(choice)
  const snapshot = retained.read(checkpoint, trust)
  const proposal = () => device(checkpoint, false, db =>
    scope(db, trust, snapshot, review, (handover(db, table)?.sequence ?? 0) + 1))
  return authorise(wallet, proposal, proof, now)
}

export function millArchiveReplacementStatus(checkpoint: string) {
  return device(checkpoint, false, db => {
    const saved = handover(db, table)
    if (!saved) return
    return { permit: JSON.parse(saved.permit) as MillArchivePermit, pending: !!saved.pending }
  })
}

export async function replaceMillArchive(wallet: MillReader, settings: MillSettings, checkpoint: string,
  retained: MillRetention, approval: MillArchivePermit, survivor: MillReplica, successor: MillReplica, now = clock) {
  const trust = structuredClone(settings)
  const permit = structuredClone(approval)
  const { change } = permit
  const { sequence, ciphertext } = change
  verify(trust.identityKey, permit, proof)
  const signed = canonicalJson(permit)
  const snapshot = retained.read(checkpoint, trust)
  function current(db: DatabaseSync) {
    live(change, now())
    check(survivor.signer === change.survivor && successor.signer === change.successor, 'wrong-mill-archives')
    check(canonicalJson(scope(db, trust, snapshot, change, sequence)) === canonicalJson(change), 'stale-mill-permit')
    return retrying(db, table, sequence, signed)
  }

  // Check the old receipt and all later changes before sending anything
  // to the successor. Even a retry needs a fresh response from each store.
  device(checkpoint, false, current)
  const packet = checkedPacket(await survivor.get(ciphertext), ciphertext)
  device(checkpoint, false, current)
  await acknowledge(survivor, change.survivor, ciphertext, [])
  device(checkpoint, false, current)
  await verifyMillHistory(wallet, trust, snapshot, { get: async () => packet })
  check(retained.revision(checkpoint) === change.revision, 'stale-mill-permit')
  device(checkpoint, true, db => {
    if (!current(db)) remember(db, table, sequence, signed)
  })
  const pending = (db: DatabaseSync) => check(current(db), 'stale-mill-permit')
  await successor.put(ciphertext, packet)
  device(checkpoint, false, pending)
  checkedPacket(await successor.get(ciphertext), ciphertext)
  device(checkpoint, false, pending)
  await acknowledge(successor, change.successor, ciphertext, [])
  // The receipt can still be current even if a local change was damaged
  // while waiting for the store. Compare with the verified history.
  const latest = retained.read(checkpoint, trust)
  check(latest.revision === change.revision && latest.recent.length === snapshot.recent.length &&
    latest.recent.every((bytes, i) => bytes.equals(snapshot.recent[i])), 'stale-mill-permit')
  device(checkpoint, true, db => {
    pending(db)
    activateArchiveSigner(db, change)
  })
  return { through: snapshot.through, later: snapshot.recent.length }
}
