// A private storage decision by the holder. Neither store can choose the
// other's identity, advance the checkpoint or release a suspended action.
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { canonicalJson } from '../../src/canonicalJson.js'
import { verifyMillHistory, type MillPacketStore, type MillReader, type MillSettings } from './millArchive.js'
import { checkArchiveRole } from './millArchiveCopies.js'
import { readHead } from './millCheckpoint.js'
import {
  authorise, clock, device, handover, live, remember, retrying, verify, type Approver, type Choice,
} from './millPermit.js'
import { forgetPendingManifest, publicationPacket, type MillReplica } from './millReplica.js'
import { prepareMillTransfer } from './millRetention.js'
import { check, message } from './record.js'

type Change = Choice & {
  holder: string, slot: string, owner: string, settings: string, root: string, manifest: string, sequence: number
}
export type MillPermit = { change: Change, signature: string }

function scope(db: DatabaseSync, trust: MillSettings, choice: Choice, sequence: number): Change {
  const { retiring, successor, from, until } = choice
  const { slot, owner, identityKey: holder } = trust
  const { root } = readHead(db, slot, owner)
  const pinned = db.prepare('SELECT signer, manifest FROM device.replica WHERE id = 1').get()
  check(pinned?.signer === retiring && typeof pinned.manifest === 'string', 'wrong-mill-replica')
  check(/^(02|03)[0-9a-f]{64}$/.test(successor) && successor !== retiring && successor !== holder,
    'wrong-mill-successor')
  checkArchiveRole(db, successor)
  const settings = createHash('sha256').update(canonicalJson(trust)).digest('hex')
  return { holder, slot, owner, settings, root, manifest: pinned.manifest, sequence, retiring, successor, from, until }
}

function proof(change: Change) {
  return message('replace-mill-replica', change.manifest,
    Array.from(Buffer.from(canonicalJson({ network: 'test', change }))))
}

// Supply both identities from the holder's review, independently of the
// store connections. Only this call needs permission to sign.
export async function authoriseMillReplacement(wallet: Approver,
  settings: MillSettings, checkpoint: string, choice: Choice, now = clock): Promise<MillPermit> {
  const trust = structuredClone(settings)
  const review = structuredClone(choice)
  const proposal = () => device(checkpoint, false, db =>
    scope(db, trust, review, (handover(db)?.sequence ?? 0) + 1))
  return authorise(wallet, proposal, proof, now)
}

export function millReplacementStatus(checkpoint: string) {
  return device(checkpoint, false, db => {
    const saved = handover(db)
    if (!saved) return
    const permit = JSON.parse(saved.permit) as MillPermit
    return { permit, pending: !!saved.pending }
  })
}

export async function replaceMillReplica(wallet: MillReader, settings: MillSettings, checkpoint: string,
  approval: MillPermit, successor: MillReplica, archive: Pick<MillPacketStore, 'get'>, file?: string, now = clock) {
  const trust = structuredClone(settings)
  const permit = structuredClone(approval)
  const { change } = permit
  const { sequence, manifest, retiring } = change
  const signed = canonicalJson(permit)
  verify(trust.identityKey, permit, proof)
  function guard() {
    live(change, now())
    check(successor.signer === change.successor, 'wrong-mill-successor')
  }
  function current(db: DatabaseSync) {
    guard()
    check(canonicalJson(scope(db, trust, change, sequence)) === canonicalJson(change), 'stale-mill-permit')
    return retrying(db, 'handover', sequence, signed)
  }

  const packet = device(checkpoint, false, db => {
    current(db)
    return publicationPacket(db, manifest)
  })
  const copy = await prepareMillTransfer(wallet, trust, manifest, successor, file,
    packet && { checkpoint, packet, archive })
  const head = device(checkpoint, true, db => {
    const retry = current(db)
    copy.checkCurrent(db)
    if (!retry) remember(db, 'handover', sequence, signed)
    return readHead(db, trust.slot, trust.owner)
  })
  function pending(db: DatabaseSync) {
    check(current(db), 'stale-mill-permit')
    copy.checkCurrent(db)
  }
  const received = await copy.transfer(change.successor, () => {
    // Stop a superseded attempt before it sends another object or challenge.
    device(checkpoint, false, db => {
      if (packet) return pending(db)
      guard()
      const saved = handover(db)
      check(saved?.pending && saved.permit === signed, 'stale-mill-permit')
    })
  })
  device(checkpoint, false, pending)
  await verifyMillHistory(wallet, trust, { head, ...received }, archive)
  device(checkpoint, true, db => {
    pending(db)
    check(db.prepare('UPDATE device.replica SET signer = ? WHERE id = 1 AND signer = ? AND manifest = ?')
      .run(change.successor, retiring, manifest).changes === 1, 'stale-mill-permit')
    forgetPendingManifest(db, manifest)
    db.exec('UPDATE device.handover SET pending = 0 WHERE id = 1')
  })
  return { through: received.through, later: received.recent.length }
}
