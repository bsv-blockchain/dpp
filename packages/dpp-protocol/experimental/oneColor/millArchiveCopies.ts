// One immutable encrypted object, two independently pinned stores. Only
// the existing holder receipt determines what a recovery may read.
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { MillPacketStore, MillReceipt } from './millArchive.js'
import { handover } from './millPermit.js'
import { acknowledge, type MillReplica } from './millReplica.js'
import { check, Refusal } from './record.js'

export const maxPacket = 2 * 1024 * 1024
type Source = Pick<MillPacketStore, 'get'>
type Signers = readonly [string, string]
export type SealedArchive = { packet: Uint8Array, receipt: MillReceipt }

export function checkedPacket(packet: unknown, digest: string) {
  check(packet instanceof Uint8Array && packet.length > 0 && packet.length <= maxPacket &&
    createHash('sha256').update(packet).digest('hex') === digest, 'wrong-mill-archive')
  return Uint8Array.from(packet)
}

// Ask both sources for the SAME protected digest. A fast but invalid reply
// must not beat a good one. Neither source can choose a different revision.
export function millArchiveSources(first: Source, second: Source, timeoutMs = 10000): Source {
  check(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 2147483647, 'invalid-mill-timeout')
  return {
    async get(digest) {
      check(/^[0-9a-f]{64}$/.test(digest), 'wrong-mill-archive')
      const attempts = [first, second].map(async source => checkedPacket(await source.get(digest), digest))
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        return await Promise.race([Promise.any(attempts), new Promise<never>((_, reject) => {
          timer = setTimeout(reject, timeoutMs)
        })])
      } catch { throw new Refusal('unavailable-mill-archive') }
      finally { clearTimeout(timer) }
    },
  }
}

export class MillArchivePair {
  readonly signers: Signers
  private readonly stores: readonly [MillReplica, MillReplica]

  constructor(signers: Signers, stores: readonly [MillReplica, MillReplica]) {
    this.signers = Object.freeze([...signers] as const)
    this.stores = [...stores]
    check(stores.length === 2 && signers.length === 2 && new Set(signers).size === 2 &&
      signers.every(key => /^0[23][a-f0-9]{64}$/.test(key)), 'wrong-mill-archives')
    this.checkStores()
  }

  private checkStores() {
    check(this.stores.every((store, i) => store.signer === this.signers[i]), 'wrong-mill-archives')
  }

  async copy({ packet, receipt }: SealedArchive, current: () => void) {
    const digest = receipt.ciphertext
    for (const [i, store] of this.stores.entries()) {
      current()
      this.checkStores()
      await store.put(digest, Uint8Array.from(packet))
      current()
      this.checkStores()
      checkedPacket(await store.get(digest), digest)
      current()
      this.checkStores()
      // The full packet is self-contained. The existing replica proof
      // covers its exact digest with no additional referenced objects.
      await acknowledge(store, this.signers[i], digest, [])
      this.checkStores()
    }
  }
}

function record(db: DatabaseSync) {
  if (!db.prepare("SELECT 1 FROM device.sqlite_schema WHERE name = 'archives'").get()) return
  const row = db.prepare('SELECT * FROM device.archives WHERE id = 1').get()
  check(row, 'missing-mill-archives')
  return row
}

export function checkArchiveRole(db: DatabaseSync, signer: string) {
  const row = record(db)
  check(!row || signer !== row.first && signer !== row.second, 'wrong-mill-archives')
  const repair = handover(db, 'archive_handover')
  check(!repair?.pending || JSON.parse(repair.permit).change.successor !== signer, 'wrong-mill-archives')
}

export function archiveSigners(db: DatabaseSync): Signers {
  const row = record(db)
  check(row && typeof row.first === 'string' && typeof row.second === 'string' && row.first !== row.second,
    'missing-mill-archives')
  return [row.first, row.second]
}

export function checkReplicaRole(db: DatabaseSync, signers: readonly string[]) {
  if (db.prepare("SELECT 1 FROM device.sqlite_schema WHERE name = 'replica'").get()) {
    const signer = db.prepare('SELECT signer FROM device.replica WHERE id = 1').get()?.signer
    check(typeof signer === 'string' && !signers.includes(signer), 'wrong-mill-archives')
  }
}

// The checkpoint keeps the identities and pending digest. The holder
// keeps the ciphertext. Neither is the confirmed coverage of the journal.
// A takeover or later edit changes the revision and invalidates this offer.
export function stagedArchive(db: DatabaseSync, revision: string, holder: string,
  signers?: Signers, offer?: SealedArchive): SealedArchive | undefined {
  check(!handover(db, 'archive_handover')?.pending, 'mill-archive-replacement-pending')
  const row = record(db)
  check(!row || signers && row.first === signers[0] && row.second === signers[1], 'wrong-mill-archives')
  if (!signers) return
  check(!signers.includes(holder), 'wrong-mill-archives')
  checkReplicaRole(db, signers)
  if (row?.revision === revision) {
    const receipt = JSON.parse(String(row.receipt)) as MillReceipt
    return readUpload(db, receipt)
  }
  if (!offer) return
  db.exec(`CREATE TABLE IF NOT EXISTS device.archives (id INTEGER PRIMARY KEY CHECK(id = 1),
      first TEXT NOT NULL, second TEXT NOT NULL, revision TEXT, receipt TEXT)`)
  if (!row) db.prepare('INSERT INTO device.archives (id, first, second) VALUES (1, ?, ?)').run(...signers)
  saveUpload(db, revision, offer)
  return offer
}

export function saveUpload(db: DatabaseSync, revision: string, { receipt, packet }: SealedArchive) {
  db.exec('CREATE TABLE IF NOT EXISTS retained.upload (id INTEGER PRIMARY KEY CHECK(id = 1), packet BLOB NOT NULL)')
  db.prepare('UPDATE device.archives SET revision = ?, receipt = ? WHERE id = 1').run(revision, JSON.stringify(receipt))
  db.prepare('INSERT OR REPLACE INTO retained.upload VALUES (1, ?)').run(packet)
}

export function readUpload(db: DatabaseSync, receipt: MillReceipt) {
  check(db.prepare("SELECT 1 FROM retained.sqlite_schema WHERE name = 'upload'").get(), 'missing-mill-archive')
  const packet = db.prepare('SELECT packet FROM retained.upload WHERE id = 1').get()?.packet
  return { packet: checkedPacket(packet, receipt.ciphertext), receipt }
}

// Check the protected record between store calls without reading the
// entire staged packet again. A single-store upload cannot bypass the pair.
export function checkUpload(db: DatabaseSync, revision: string, receipt: MillReceipt, signers?: Signers) {
  check(!handover(db, 'archive_handover')?.pending, 'mill-archive-replacement-pending')
  checkStaged(db, revision, receipt, signers)
}

export function checkStaged(db: DatabaseSync, revision: string, receipt: MillReceipt, signers?: Signers) {
  const row = record(db)
  if (!row && !signers) return
  check(row && signers && row.first === signers[0] && row.second === signers[1], 'wrong-mill-archives')
  check(row.revision === revision && row.receipt === JSON.stringify(receipt), 'stale-mill-retention')
}

export function clearUpload(db: DatabaseSync) {
  db.exec('UPDATE device.archives SET revision = NULL, receipt = NULL WHERE id = 1; DELETE FROM retained.upload')
}
