// Private holder decisions for the two separate storage roles. Keep the
// signing domains, sequences and pending decisions independent.
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { WalletInterface } from '@bsv/sdk'
import { canonicalJson } from '../../src/canonicalJson.js'
import { check, type message, PROTOCOL, utc, verifies } from './record.js'

export type Choice = { retiring: string, successor: string, from: string, until: string }
export type Approver = Pick<WalletInterface, 'getNetwork' | 'getPublicKey' | 'createSignature'>
type Decision = Choice & { holder: string, sequence: number }
type Permit<T> = { change: T, signature: string }
type Domain<T> = (change: T) => ReturnType<typeof message>
type Table = 'handover' | 'archive_handover'

export const clock = () => new Date().toISOString()

// Only the protected device is written. A pending decision survives an
// interrupted copy. No wallet, archive or store call holds this lock.
export function device<T>(path: string, write: boolean, run: (db: DatabaseSync) => T) {
  check(existsSync(path), 'missing-mill-protection')
  const db = new DatabaseSync(':memory:')
  try {
    db.prepare('ATTACH DATABASE ? AS device').run(path)
    if (write) {
      check(db.prepare('PRAGMA device.journal_mode').get()?.journal_mode === 'delete', 'unsupported-mill-storage')
      db.exec('PRAGMA device.synchronous = FULL; BEGIN IMMEDIATE')
    } else db.exec('PRAGMA query_only = ON; BEGIN')
    const result = run(db)
    db.exec('COMMIT')
    return result
  } finally { db.close() }
}

export function live({ from, until }: Choice, now: string) {
  check(utc(from) && utc(until) && utc(now) && from <= now && now < until, 'mill-permit-expired')
}

export function verify<T extends Decision>(holder: string, { change, signature }: Permit<T>, proof: Domain<T>) {
  check(holder === change.holder && /^(?:[a-f0-9]{2}){8,72}$/.test(signature) &&
    verifies(holder, proof(change), Buffer.from(signature, 'hex')), 'invalid-mill-permit')
}

export async function authorise<T extends Decision>(wallet: Approver, proposal: () => T, proof: Domain<T>,
  now: () => string): Promise<Permit<T>> {
  const change = proposal()
  check((await wallet.getNetwork({})).network === 'testnet', 'wrong-network')
  check((await wallet.getPublicKey({ identityKey: true })).publicKey === change.holder, 'wrong-mill-wallet')
  live(change, now())
  const { signature } = await wallet.createSignature({ ...proof(change), protocolID: PROTOCOL, counterparty: 'anyone' })
  const permit = { change, signature: Buffer.from(signature).toString('hex') }
  verify(change.holder, permit, proof)
  live(change, now())
  check(canonicalJson(proposal()) === canonicalJson(change), 'stale-mill-permit')
  return permit
}

export function handover(db: DatabaseSync, table: Table = 'handover') {
  check(table === 'handover' || table === 'archive_handover', 'invalid-mill-handover')
  if (!db.prepare('SELECT 1 FROM device.sqlite_schema WHERE name = ?').get(table)) return
  const row = db.prepare('SELECT sequence, permit, pending FROM device.' + table + ' WHERE id = 1').get()
  check(row, 'missing-mill-handover')
  return row as { sequence: number, permit: string, pending: number }
}

export function retrying(db: DatabaseSync, table: Table, sequence: number, signed: string) {
  const saved = handover(db, table)
  if (saved?.pending && saved.permit === signed) return true
  check(sequence === (saved?.sequence ?? 0) + 1, 'stale-mill-permit')
  return false
}

// A higher numbered approval may supersede an expired permit or a failed
// destination. Earlier attempts can no longer activate.
export function remember(db: DatabaseSync, table: Table, sequence: number, signed: string) {
  check(table === 'handover' || table === 'archive_handover', 'invalid-mill-handover')
  db.exec(`CREATE TABLE IF NOT EXISTS device.${table} (id INTEGER PRIMARY KEY CHECK(id = 1),
    sequence INTEGER NOT NULL, permit TEXT NOT NULL, pending INTEGER NOT NULL)`)
  db.prepare('INSERT OR REPLACE INTO device.' + table + ' VALUES (1, ?, ?, 1)').run(sequence, signed)
}
