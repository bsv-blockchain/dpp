// Host-owned, private SQLite trial. This database has a separate lifecycle
// from either provider and the wallet installation. Its latest revision is
// a trusted input. A copy supplied by a provider cannot replace it.
import { DatabaseSync } from 'node:sqlite'
import { canonicalJson } from '../../../dpp-protocol/src/canonicalJson.js'
import { check, utc } from '../../../dpp-protocol/experimental/oneColor/record.js'
import { fingerprint, verifyIndexReceipt, type IndexReceipt } from './freshness.js'

export type Pair = [string, string]

export type Replacement = {
  slot: string
  sequence: number
  providers: Pair
  retiring: string
  successor: string
  referee: string
  mode: 'planned' | 'lost'
  revision: number
  entry: string
  from: string
  until: string
}

export type Permit = { change: Replacement, signature: string }

export type Confirmation = {
  at: string
  history: string[]
  packet: string
  receipts: [IndexReceipt, IndexReceipt]
  overlap?: IndexReceipt
  pendingMs: number
  replacementMs: number
  sinceInspectionMs?: number
}

export type BackupState = {
  sequence: number
  slot: string
  providers: Pair
  referee: string
  confirmed?: Confirmation
  pending?: { since: string, entry: string, packet: string }
  replacement?: { since: string, permit: Permit }
}

export function pendingBytes(state: BackupState) {
  const value = state.pending?.entry
  check(value && /^(?:[0-9a-f]{2}){1,4096}$/.test(value), 'invalid-staged-entry')
  return Uint8Array.from(Buffer.from(value, 'hex'))
}

export function expectedHistory(state: BackupState) {
  const prior = state.confirmed?.history ?? []
  return state.pending ? [...prior, fingerprint(pendingBytes(state))] : prior
}

export function validateInspection(state: BackupState) {
  check(Number.isSafeInteger(state.sequence) && state.sequence > 0 && /^[a-f0-9]{64}$/.test(state.slot) &&
    state.providers.length === 2 && new Set([...state.providers, state.referee]).size === 3,
  'invalid-backup-journal')
  const ack = state.confirmed
  if (ack) {
    check(utc(ack.at) && ack.history.length > 0 && ack.receipts.length === 2, 'invalid-backup-journal')
    for (const [i, receipt] of ack.receipts.entries()) {
      verifyIndexReceipt(state.slot, ack.history, receipt, state.providers[i])
      check(utc(receipt.at) && receipt.at <= ack.at, 'invalid-backup-journal')
    }
  }
}

// Only encrypted bytes are staged. Keep the small intent and the signed
// inspections in order. Remove the staged file with the confirmation.
export class BackupJournal {
  private readonly db: DatabaseSync

  constructor(file: string, enrol?: Pick<BackupState, 'slot' | 'providers' | 'referee'>) {
    this.db = new DatabaseSync(file)
    try {
      this.db.exec('PRAGMA synchronous = FULL; PRAGMA busy_timeout = 2000;')
      if (enrol) {
        this.db.exec(`
          BEGIN IMMEDIATE;
          CREATE TABLE inspections (seq INTEGER PRIMARY KEY, data TEXT NOT NULL);
          CREATE TABLE staging (id INTEGER PRIMARY KEY CHECK(id=1), packet BLOB NOT NULL);
        `)
        const initial: BackupState = { slot: enrol.slot, providers: enrol.providers, referee: enrol.referee, sequence: 1 }
        this.db.prepare('INSERT INTO inspections VALUES (1, ?)').run(JSON.stringify(initial))
        this.db.exec('COMMIT')
      }
      this.read()
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  close() { this.db.close() }

  read(): BackupState {
    const row = this.db.prepare('SELECT seq, data FROM inspections ORDER BY seq DESC LIMIT 1').get()
    check(row && typeof row.data === 'string', 'missing-backup-journal')
    const state: BackupState = JSON.parse(row.data)
    check(state.sequence === row.seq, 'invalid-backup-journal')
    validateInspection(state)
    return state
  }

  staged(): Uint8Array | undefined {
    const file = this.db.prepare('SELECT packet FROM staging WHERE id=1').get()?.packet
    if (file instanceof Uint8Array) return file
  }

  // The caller has authenticated the independent history. An existing
  // installation is also evidence. Never truncate it or change branches.
  requirePrefix(history: BackupState[]) {
    const rows = this.db.prepare('SELECT seq, data FROM inspections ORDER BY seq LIMIT ?').all(history.length + 1)
    check(rows.length > 0 && rows.length <= history.length && rows.every(({ seq, data }, i) =>
      seq === i + 1 && typeof data === 'string' && canonicalJson(JSON.parse(data)) === canonicalJson(history[i])),
    'conflicting-local-journal')
    return rows.length
  }

  catchUp(history: BackupState[], packet?: Uint8Array) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const retained = this.requirePrefix(history)
      const insert = this.db.prepare('INSERT INTO inspections VALUES (?, ?)')
      for (const state of history.slice(retained)) insert.run(state.sequence, JSON.stringify(state))
      const expected = history.at(-1)?.pending?.packet
      const file = packet ?? this.staged()
      this.db.exec('DELETE FROM staging')
      if (file && expected && fingerprint(file) === expected) {
        this.db.prepare('INSERT INTO staging VALUES (1, ?)').run(file)
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  // Compare and append. No lock spans a wallet interaction or service call.
  advance(state: BackupState, packet?: Uint8Array): BackupState {
    const next = { ...state, sequence: state.sequence + 1 }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const current = this.db.prepare('SELECT MAX(seq) AS seq FROM inspections').get()
      check(current?.seq === state.sequence, 'backup-journal-changed')
      if (packet) this.db.prepare('INSERT INTO staging VALUES (1, ?)').run(packet)
      if (!next.pending) this.db.exec('DELETE FROM staging')
      this.db.prepare('INSERT INTO inspections VALUES (?, ?)').run(next.sequence, JSON.stringify(next))
      this.db.exec('COMMIT')
      return next
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
