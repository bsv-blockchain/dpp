import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { canonicalJson } from '../../src/canonicalJson.js'
import type { MillReceipt, MillSettings } from './millArchive.js'
import { archiveSigners, checkReplicaRole, checkStaged } from './millArchiveCopies.js'
import { readHead } from './millCheckpoint.js'
import { handover, live, retrying, type Choice } from './millPermit.js'
import { check, message } from './record.js'

export type ArchiveReview = Choice & { survivor: string }
type Change = ArchiveReview & {
  holder: string, slot: string, owner: string, settings: string, root: string, revision: string,
  through: number, ciphertext: string, position: number, sequence: number
}
export type MillArchivePermit = { change: Change, signature: string }

// Both replacement procedures bind the same slot, current revision,
// ordered position and three independently chosen signing identities.
export function archiveDecision(db: DatabaseSync, trust: MillSettings, review: ArchiveReview, sequence: number,
  coverage: { root: string, revision: string, through: number, ciphertext: string }): Change {
  const { slot, owner, identityKey: holder } = trust
  const { root, revision, through, ciphertext } = coverage
  const head = readHead(db, slot, owner)
  const marker = db.prepare('SELECT commitment FROM device.retention WHERE id = 1').get()
  check(root === head.root && marker?.commitment === revision, 'stale-mill-permit')
  const position = checkArchiveReview(db, holder, review)
  const { retiring, survivor, successor, from, until } = review
  const settings = createHash('sha256').update(canonicalJson(trust)).digest('hex')
  return { holder, slot, owner, settings, root, revision, through, ciphertext,
    position, sequence, retiring, survivor, successor, from, until }
}

export function checkArchiveReview(db: DatabaseSync, holder: string, { retiring, survivor, successor }: ArchiveReview) {
  const pair = archiveSigners(db)
  const position = pair.indexOf(retiring)
  check(position !== -1 && pair[1 - position] === survivor, 'wrong-mill-archives')
  check(/^0[23][0-9a-f]{64}$/.test(successor) && !pair.includes(successor) && successor !== holder,
    'wrong-mill-successor')
  check(!handover(db)?.pending, 'mill-replacement-pending')
  checkReplicaRole(db, [successor])
  return position
}

export function firstArchiveProof(change: Change) {
  return message('replace-first-mill-archive', change.ciphertext,
    Array.from(Buffer.from(canonicalJson({ network: 'test', change }))))
}

// The first publication has its own signing domain and zero prior coverage.
// Recheck the exact decision between calls and inside the final transaction.
export function checkFirstDecision(db: DatabaseSync, trust: MillSettings, permit: MillArchivePermit,
  now: string, pair?: readonly [string, string]): MillReceipt {
  const { change } = permit
  const { root, revision, sequence, ciphertext, position, survivor, successor } = change
  live(change, now)
  const expected = archiveDecision(db, trust, change, sequence, { root, revision, through: 0, ciphertext })
  check(canonicalJson(expected) === canonicalJson(change), 'stale-mill-permit')
  const retry = retrying(db, 'archive_handover', sequence, canonicalJson(permit))
  check(retry === !!pair, 'stale-mill-permit')
  const receipt = { root, settings: expected.settings, ciphertext }
  if (pair) {
    check(pair[position] === successor && pair[1 - position] === survivor, 'wrong-mill-archives')
    checkStaged(db, revision, receipt, archiveSigners(db))
  }
  return receipt
}

export function activateArchiveSigner(db: DatabaseSync, { position, successor }: Change) {
  const pair = [...archiveSigners(db)]
  pair[position] = successor
  db.prepare('UPDATE device.archives SET first = ?, second = ?, revision = NULL, receipt = NULL WHERE id = 1')
    .run(...pair)
  db.exec('UPDATE device.archive_handover SET pending = 0 WHERE id = 1')
}
