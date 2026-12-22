// Private, single-host trial. Keep the witness on trusted, independently
// retained storage. The witness receives digests, never wallet packets.
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { canonicalJson } from '../../src/canonicalJson.js'
import { enrolCheckpoint, readCheckpoint, requireCurrentWitness, saveCheckpoint, type Protection } from './millCheckpoint.js'
import type { MillPacketStore, MillSettings } from './millArchive.js'
import {
  checkedPacket, checkUpload, clearUpload, MillArchivePair, readUpload, saveUpload, stagedArchive, type SealedArchive,
} from './millArchiveCopies.js'
import {
  activateArchiveSigner, checkArchiveReview, checkFirstDecision, firstArchiveProof, type ArchiveReview, type MillArchivePermit,
} from './millArchiveDecision.js'
import { handover, remember, verify } from './millPermit.js'
import type { MillRetention } from './millRetention.js'
import { check } from './record.js'
import type { AllocationJournal } from './writer.js'

export type MillStorage = { witness: string, archive: string, backup?: string, protection?: Protection }
type Mode = 'enrol' | 'open' | 'recover' | 'rebuild'
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export const maxChangeBytes = 16 * 1024 * 1024

export function readMillChange({ archive, backup }: MillStorage, digest: string) {
  check(/^[0-9a-f]{64}$/.test(digest), 'invalid-mill-checkpoint')
  const file = backup && existsSync(join(backup, digest)) ? join(backup, digest) : join(archive, digest)
  check(existsSync(file), 'missing-mill-change')
  check(statSync(file).size <= maxChangeBytes, 'mill-change-too-large')
  const bytes = readFileSync(file)
  check(hash(bytes) === digest, 'corrupt-mill-change')
  return bytes
}

// Check the reconstructed rows as well as the input changesets. SQLite can
// ignore changes for an unknown table. An incomplete replay must never open.
function state(db: DatabaseSync) {
  const digest = createHash('sha256')
  for (const table of ['config', 'attempts', 'reserved_coins', 'observations', 'allocations']) {
    digest.update(table)
    for (const row of db.prepare('SELECT * FROM ' + table + ' ORDER BY 1').iterate()) {
      digest.update(JSON.stringify(row))
    }
  }
  return digest.digest('hex')
}

export class MillJournal implements AllocationJournal {
  private readonly files: MillStorage
  private editing?: DatabaseSync
  private active?: DatabaseSync
  readonly replicate?: () => Promise<() => void>

  constructor(files: MillStorage, private readonly mode: Mode = 'open', private readonly retention?: MillRetention) {
    this.files = structuredClone(files)
    if (retention?.replicated) this.replicate = async () => {
      const db = this.active
      check(db && !this.editing, 'mill-replica-unavailable')
      db.exec('BEGIN')
      let copy
      try {
        this.current(db)
        copy = retention.prepareCopy(db)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      await copy.send()
      return () => {
        this.current(db)
        copy.verify()
      }
    }
  }

  storage() { return structuredClone(this.files) }

  private archiveTransaction<T>(run: (db: DatabaseSync, retention: MillRetention) => T) {
    const db = this.active
    check(db && this.retention, 'mill-retention-required')
    db.exec('BEGIN IMMEDIATE')
    try {
      this.current(db)
      const result = run(db, this.retention)
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  prepareArchive(settings: MillSettings, pair?: MillArchivePair, offer?: { revision: string, sealed: SealedArchive }) {
    return this.archiveTransaction((db, retention) => {
      retention.checkSettings(settings)
      const { revision } = retention.current(db)
      check(!offer || offer.revision === revision, 'stale-mill-retention')
      const sealed = stagedArchive(db, revision, settings.identityKey, pair?.signers, offer?.sealed)
      return { revision, sealed }
    })
  }

  firstArchiveReview(settings: MillSettings, pins: MillSettings['pins'], review: ArchiveReview) {
    return this.archiveTransaction((db, retention) => {
      checkArchiveReview(db, settings.identityKey, review)
      const history = retention.firstHistory(db, settings, pins)
      const sequence = (handover(db, 'archive_handover')?.sequence ?? 0) + 1
      return { history, sequence }
    })
  }

  // A new permit supersedes an interrupted offer without installing a new
  // signer. The approved packet and decision survive or roll back together.
  stageFirstArchive(settings: MillSettings, permit: MillArchivePermit, sealed: SealedArchive, now: () => string) {
    verify(settings.identityKey, permit, firstArchiveProof)
    this.archiveTransaction((db, retention) => {
      retention.firstHistory(db, settings)
      const receipt = checkFirstDecision(db, settings, permit, now())
      check(canonicalJson(receipt) === canonicalJson(sealed.receipt), 'wrong-mill-archive')
      const packet = checkedPacket(sealed.packet, receipt.ciphertext)
      const { sequence, revision } = permit.change
      remember(db, 'archive_handover', sequence, canonicalJson(permit))
      saveUpload(db, revision, { receipt, packet })
    })
  }

  async publishFirstArchive(settings: MillSettings, approval: MillArchivePermit, pair: MillArchivePair,
    open: (copy: SealedArchive) => Promise<void>, checkWriter: () => void, now: () => string) {
    const permit = structuredClone(approval)
    verify(settings.identityKey, permit, firstArchiveProof)
    const current = (db: DatabaseSync) => checkFirstDecision(db, settings, permit, now(), pair.signers)
    const sealed = this.archiveTransaction((db, retention) => {
      const receipt = current(db)
      retention.firstHistory(db, settings)
      return readUpload(db, receipt)
    })
    await open(sealed)
    await pair.copy(sealed, () => {
      checkWriter()
      check(this.active, 'mill-retention-required')
      current(this.active)
    })
    checkWriter()
    this.archiveTransaction((db, retention) => {
      retention.firstHistory(db, settings)
      const receipt = current(db)
      readUpload(db, receipt)
      activateArchiveSigner(db, permit.change)
      db.exec('DELETE FROM retained.upload')
      retention.confirm(db, permit.change.revision, settings, receipt)
    })
    return sealed.receipt
  }

  // The caller cannot promote a staged digest simply by presenting its
  // receipt. Both acknowledgements must succeed in this invocation.
  async publishArchive(expected: string, settings: MillSettings, sealed: SealedArchive,
    store: MillPacketStore | MillArchivePair, checkWriter: () => void) {
    const { receipt, packet } = sealed
    const signers = store instanceof MillArchivePair ? store.signers : undefined
    const current = () => {
      checkWriter()
      check(this.active && this.retention?.current(this.active).revision === expected, 'stale-mill-retention')
      checkUpload(this.active, expected, receipt, signers)
    }
    if (store instanceof MillArchivePair) await store.copy(sealed, current)
    else {
      current()
      await store.put(receipt.ciphertext, packet.slice())
      checkedPacket(await store.get(receipt.ciphertext), receipt.ciphertext)
    }
    checkWriter()
    this.archiveTransaction((db, retention) => {
      checkUpload(db, expected, receipt, signers)
      if (signers) clearUpload(db)
      retention.confirm(db, expected, settings, receipt)
    })
  }

  open(db: DatabaseSync, owner: string, recover: () => void) {
    const { witness, protection } = this.files
    const enrol = this.mode === 'enrol'
    const rebuild = this.mode === 'rebuild'
    const restore = this.mode === 'recover' || rebuild
    check(!(rebuild || this.retention) || protection, 'mill-protection-required')
    const present = db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'mill_checkpoint'").get()
    check(this.mode === 'open' ? present : !present, 'wrong-mill-open-mode')
    if (!present) {
      for (const table of ['attempts', 'reserved_coins', 'observations', 'allocations']) {
        check(!db.prepare('SELECT 1 FROM ' + table + ' LIMIT 1').get(), 'nonempty-mill-journal')
      }
    }
    if (protection) {
      for (const path of [protection.index, protection.checkpoint]) {
        if (enrol) closeSync(openSync(path, 'wx', 0o600))
        else check(existsSync(path), 'missing-mill-protection')
      }
      db.prepare('ATTACH DATABASE ? AS catalogue').run(protection.index)
      db.prepare('ATTACH DATABASE ? AS device').run(protection.checkpoint)
    }
    if (enrol || (rebuild && !existsSync(witness))) closeSync(openSync(witness, 'wx', 0o600))
    else check(existsSync(witness), 'missing-mill-witness')
    db.prepare('ATTACH DATABASE ? AS witness').run(witness)
    this.retention?.attach(db)
    // Atomic commit requires disk files and rollback journals throughout.
    check(db.prepare('PRAGMA database_list').all().filter(r => r.name !== 'temp').every(r => r.file),
      'unsupported-mill-storage')
    const schemas = protection ? ['main', 'witness', 'catalogue', 'device'] : ['main', 'witness']
    if (this.retention) schemas.push('retained')
    for (const schema of schemas) {
      check(db.prepare('PRAGMA ' + schema + '.journal_mode').get()?.journal_mode === 'delete', 'unsupported-mill-storage')
      db.exec('PRAGMA ' + schema + '.synchronous = FULL')
    }
    db.exec('BEGIN IMMEDIATE')
    try {
      const empty = !db.prepare('SELECT 1 FROM witness.sqlite_schema LIMIT 1').get()
      if (enrol || (rebuild && empty)) {
        db.exec(`
          CREATE TABLE witness.identity (owner TEXT NOT NULL, generation TEXT NOT NULL, seq INTEGER NOT NULL);
          CREATE TABLE witness.history (seq INTEGER PRIMARY KEY, digest TEXT, state TEXT NOT NULL);
        `)
        db.prepare('INSERT INTO witness.identity VALUES (?, ?, 0)').run(owner, randomUUID())
        db.prepare('INSERT INTO witness.history VALUES (0, NULL, ?)').run(state(db))
        if (protection) {
          db.exec('CREATE TABLE witness.protection (slot TEXT NOT NULL)')
          db.prepare('INSERT INTO witness.protection VALUES (?)').run(protection.slot)
          if (enrol) enrolCheckpoint(db, protection.slot)
        }
      }
      const protectedWitness = db.prepare("SELECT 1 FROM witness.sqlite_schema WHERE name = 'protection'").get()
      check(!!protectedWitness === !!protection, 'mill-protection-required')
      check(db.prepare('SELECT owner FROM witness.identity').get()?.owner === owner, 'wrong-mill-owner')
      check(db.prepare(`SELECT 1 FROM witness.identity WHERE seq = (SELECT MAX(seq) FROM witness.history)
        AND seq + 1 = (SELECT COUNT(*) FROM witness.history)`).get(), 'missing-mill-checkpoint')
      if (protection) {
        check(db.prepare('SELECT slot FROM witness.protection').get()?.slot === protection.slot, 'wrong-mill-slot')
        if (enrol) this.retention?.enrol(db)
        const retained = db.prepare("SELECT 1 FROM device.sqlite_schema WHERE name = 'retention'").get()
        check(!!retained === !!this.retention, 'mill-retention-required')
        this.retention?.current(db)
        if (rebuild) {
          const { head, changes } = readCheckpoint(db, protection.slot, owner)
          this.rebuild(db, head, changes)
        } else if (restore) requireCurrentWitness(db, protection.slot)
      }
      if (restore) {
        if (!rebuild) this.replay(db)
        // Invalidate the previous writer even if no requests have changed.
        db.prepare('UPDATE witness.identity SET generation = ?').run(randomUUID())
        if (protection) saveCheckpoint(db, protection.slot)
        this.retention?.advance(db)
      }
      if (!present) {
        db.exec('CREATE TABLE mill_checkpoint AS SELECT generation, seq FROM witness.identity')
      }
      this.current(db)
      check(state(db) === db.prepare('SELECT state FROM witness.history ORDER BY seq DESC LIMIT 1').get()?.state,
        'mill-state-mismatch')
      if (restore) this.record(db, recover, 'suspension')
      const generation = db.prepare('SELECT generation FROM mill_checkpoint').get()!.generation as string
      db.exec('COMMIT')
      this.active = db
      return generation
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  current(db: DatabaseSync) {
    // A nested read during a local edit already holds the write lock.
    // It may need the proposed rows before the checkpoint can advance.
    if (this.editing === db) return
    const expected = this.files.protection && requireCurrentWitness(db, this.files.protection.slot)
    this.retention?.current(db)
    check(db.prepare(`SELECT 1 FROM mill_checkpoint, witness.identity
      WHERE mill_checkpoint.generation = witness.identity.generation
      AND mill_checkpoint.seq = witness.identity.seq
      AND mill_checkpoint.seq = (SELECT MAX(seq) FROM witness.history)`).get(), 'stale-mill-journal')
    if (expected !== undefined) check(state(db) === expected, 'mill-state-mismatch')
  }

  private replay(db: DatabaseSync) {
    const rows = db.prepare('SELECT seq, digest, state FROM witness.history ORDER BY seq').all()
    check(rows[0]?.seq === 0 && rows[0].state === state(db), 'wrong-mill-policy')
    for (const [i, row] of rows.entries()) {
      if (!i) continue
      check(row.seq === i && typeof row.digest === 'string', 'missing-mill-checkpoint')
      check(db.applyChangeset(readMillChange(this.files, row.digest)), 'mill-replay-conflict')
    }
  }

  // Recreate each state digest from the actual bytes. A surviving witness
  // is usable only as an exact prefix, never as the authority for the end.
  private rebuild(db: DatabaseSync, head: { seq: number, initial: string, state: string },
    changes: { seq: number, digest: string }[]) {
    check(state(db) === head.initial, 'wrong-mill-policy')
    const rows = db.prepare('SELECT seq, digest, state FROM witness.history ORDER BY seq').all()
    check(rows.length <= head.seq + 1 && rows[0]?.state === head.initial, 'conflicting-mill-witness')
    const append = db.prepare('INSERT INTO witness.history VALUES (?, ?, ?)')
    for (const { seq, digest } of changes) {
      check(db.applyChangeset(readMillChange(this.files, digest)), 'mill-replay-conflict')
      const expected = state(db)
      const previous = rows[seq]
      if (previous) check(previous.seq === seq && previous.digest === digest && previous.state === expected,
        'conflicting-mill-witness')
      else append.run(seq, digest, expected)
    }
    check(state(db) === head.state, 'mill-state-mismatch')
    db.prepare('UPDATE witness.identity SET seq = ?').run(head.seq)
  }

  change<T>(db: DatabaseSync, fn: () => T, pins?: () => MillSettings['pins'], source?: 'recheck'): T {
    return this.record(db, fn, source, pins)
  }

  private record<T>(db: DatabaseSync, fn: () => T, source?: 'suspension' | 'recheck', pins?: () => MillSettings['pins']): T {
    this.current(db)
    const session = db.createSession()
    this.editing = db
    try {
      const result = fn()
      const bytes = session.changeset()
      if (bytes.length) {
        // Write and verify the immutable change before committing its digest.
        // A rollback can leave an unreferenced file, never a second ticket.
        const digest = hash(bytes)
        const file = join(this.files.archive, digest)
        if (!existsSync(file)) writeFileSync(file, bytes, { flag: 'wx', mode: 0o600, flush: true })
        readMillChange(this.files, digest)
        db.prepare('INSERT INTO witness.history (digest, state) VALUES (?, ?)').run(digest, state(db))
        db.exec('UPDATE witness.identity SET seq = seq + 1; UPDATE mill_checkpoint SET seq = seq + 1')
        if (this.files.protection) {
          db.prepare('INSERT INTO catalogue.changes SELECT seq, ? FROM witness.identity').run(digest)
          saveCheckpoint(db, this.files.protection.slot)
          this.retention?.advance(db, bytes, pins?.(), source)
        }
      }
      return result
    } finally {
      this.editing = undefined
      session.close()
    }
  }
}
