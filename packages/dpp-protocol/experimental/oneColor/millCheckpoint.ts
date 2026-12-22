// Private storage for the mill exercise. The archive keeps only the order
// of change digests alongside its files. A separately protected device
// commits to that exact order and the final state in a single row.
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { check } from './record.js'

export type Protection = { slot: string, index: string, checkpoint: string }
type Head = { slot: string, owner: string, generation: string, seq: number, initial: string, state: string }
type Change = { seq: number, digest: string }

function commitment(head: Head, changes: Change[]) {
  const { slot, owner, generation, seq, initial, state } = head
  return createHash('sha256').update(JSON.stringify([
    'mill-checkpoint@1', slot, owner, generation, seq, initial, state, changes.map(c => [c.seq, c.digest]),
  ])).digest('hex')
}

function catalogue(db: DatabaseSync) {
  return db.prepare('SELECT seq, digest FROM catalogue.changes ORDER BY seq').all() as Change[]
}

// A replacement creates its own schema. Never attach a database supplied
// by a portable archive.
export function createCatalogue(db: DatabaseSync, generation: string) {
  db.exec(`
    CREATE TABLE catalogue.changes (seq INTEGER PRIMARY KEY, digest TEXT NOT NULL);
    CREATE TABLE catalogue.current (generation TEXT NOT NULL);
  `)
  db.prepare('INSERT INTO catalogue.current VALUES (?)').run(generation)
}

export function enrolCheckpoint(db: DatabaseSync, slot: string) {
  check(slot.length > 0, 'wrong-mill-slot')
  createCatalogue(db, String(db.prepare('SELECT generation FROM witness.identity').get()!.generation))
  db.exec(`
    CREATE TABLE device.checkpoint (
      id INTEGER PRIMARY KEY CHECK(id = 1), slot TEXT NOT NULL, owner TEXT NOT NULL,
      generation TEXT NOT NULL, seq INTEGER NOT NULL, initial TEXT NOT NULL, state TEXT NOT NULL, root TEXT NOT NULL
    );
  `)
  saveCheckpoint(db, slot)
}

export function readHead(db: DatabaseSync, slot: string, owner: string) {
  const head = db.prepare('SELECT * FROM device.checkpoint WHERE id = 1').get() as (Head & { root: string }) | undefined
  check(head && head.slot === slot, 'wrong-mill-slot')
  check(head.owner === owner, 'wrong-mill-owner')
  return head
}

export function verifyChanges(head: Head & { root: string }, changes: Change[]) {
  check(changes.length === head.seq && changes.every((c, i) => c.seq === i + 1) &&
    commitment(head, changes) === head.root, 'mill-checkpoint-mismatch')
}

// The archive cannot choose the latest revision, and an old checkpoint
// cannot silently discard a committed suffix or reverse a takeover.
export function readCheckpoint(db: DatabaseSync, slot: string, owner: string) {
  const head = readHead(db, slot, owner)
  check(db.prepare('SELECT generation FROM catalogue.current').get()?.generation === head.generation,
    'mill-checkpoint-mismatch')
  const changes = catalogue(db)
  verifyChanges(head, changes)
  return { head, changes }
}

function witnessHead(db: DatabaseSync, slot: string) {
  return db.prepare(`SELECT ? AS slot, owner, generation, seq,
    (SELECT state FROM witness.history WHERE seq = 0) AS initial,
    (SELECT state FROM witness.history WHERE seq = w.seq) AS state FROM witness.identity w`).get(slot) as Head
}

function checkOrder(db: DatabaseSync, seq: number) {
  const row = db.prepare(`SELECT COUNT(*) AS matched FROM catalogue.changes c
    JOIN witness.history w ON w.seq = c.seq AND w.digest = c.digest`).get()
  check(row?.matched === seq, 'conflicting-mill-witness')
}

// An open worker must not overwrite a changed checkpoint.
export function requireCurrentWitness(db: DatabaseSync, slot: string) {
  const witness = witnessHead(db, slot)
  const { head } = readCheckpoint(db, slot, witness.owner)
  check(head.seq === witness.seq && head.generation === witness.generation &&
    head.initial === witness.initial && head.state === witness.state, 'stale-mill-witness')
  checkOrder(db, head.seq)
  return head.state
}

// All writes here share the writer's existing BEGIN IMMEDIATE transaction.
export function saveCheckpoint(db: DatabaseSync, slot: string) {
  const head = witnessHead(db, slot)
  const changes = catalogue(db)
  check(changes.length === head.seq, 'mill-checkpoint-mismatch')
  checkOrder(db, head.seq)
  db.prepare('UPDATE catalogue.current SET generation = ?').run(head.generation)
  db.prepare('INSERT OR REPLACE INTO device.checkpoint VALUES (1, ?, ?, ?, ?, ?, ?, ?)')
    .run(slot, head.owner, head.generation, head.seq, head.initial, head.state, commitment(head, changes))
}
