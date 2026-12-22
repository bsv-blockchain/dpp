// An independently selected private store. Only encrypted objects, their
// digests and a fresh challenge cross this interface. The protected device
// selects the exact manifest, including after a change of writer generation.
import { createHash, randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { SymmetricKey } from '@bsv/sdk'
import { maxChanges, maxPlain, type MillPacketStore } from './millArchive.js'
import { maxChangeBytes } from './millJournal.js'
import { device, handover } from './millPermit.js'
import { check, message, verifies } from './record.js'

export { handover }

export type MillReplica = MillPacketStore & {
  signer: string
  // Check the manifest and every named object in durable storage before
  // signing. Repeating a put with identical bytes must be harmless.
  confirm(manifest: string, changes: string[], challenge: string): Promise<Uint8Array>
}

export type Cover = { root: string, through: number, receipt: string | null, pins: string }
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const digest = /^[0-9a-f]{64}$/
const maxManifest = 64 * 1024

export function replicaProof(manifest: string, changes: string[], challenge: string) {
  return message('mill-replica', manifest, Array.from(Buffer.from(JSON.stringify(['test', manifest, changes, challenge]))))
}

export async function acknowledge(store: MillReplica, signer: string, manifest: string, changes: string[]) {
  const challenge = randomBytes(32).toString('hex')
  const proof = replicaProof(manifest, changes, challenge)
  const signature = await store.confirm(manifest, [...changes], challenge)
  check(signature instanceof Uint8Array && signature.length <= 72 && verifies(signer, proof, signature),
    'invalid-mill-acknowledgement')
}

export function enrolReplica(db: DatabaseSync, signer: string, holder: string) {
  check(/^(02|03)[0-9a-f]{64}$/.test(signer) && signer !== holder, 'wrong-mill-replica')
  db.exec('CREATE TABLE device.replica (id INTEGER PRIMARY KEY CHECK(id = 1), signer TEXT, manifest TEXT)')
  db.prepare('INSERT INTO device.replica VALUES (1, ?, NULL)').run(signer)
  db.exec('CREATE TABLE retained.replica (id INTEGER PRIMARY KEY CHECK(id = 1), packet BLOB NOT NULL)')
}

function head(db: DatabaseSync, signer: string) {
  check(!handover(db)?.pending, 'mill-replacement-pending')
  const row = db.prepare('SELECT signer, manifest FROM device.replica WHERE id = 1').get()
  check(row?.signer === signer && typeof row.manifest === 'string' && digest.test(row.manifest), 'wrong-mill-replica')
  return row.manifest
}

export function localManifest(db: DatabaseSync, signer: string) {
  const manifest = head(db, signer)
  const packet = db.prepare('SELECT packet FROM retained.replica WHERE id = 1').get()?.packet
  check(packet instanceof Uint8Array && packet.length <= maxManifest && hash(packet) === manifest, 'stale-mill-replica')
  return { manifest, packet }
}

// A full receipt can commit before its manifest reaches the replica.
// Retain its encrypted manifest with no later changes in the same transaction.
// Never put changes, plaintext keys or the full packet on the device.
export function retainPublication(db: DatabaseSync, signer: string) {
  const { manifest, packet } = localManifest(db, signer)
  db.exec(`CREATE TABLE IF NOT EXISTS device.archive_sync (
    id INTEGER PRIMARY KEY CHECK(id = 1), manifest TEXT NOT NULL, packet BLOB NOT NULL)`)
  db.prepare('INSERT OR REPLACE INTO device.archive_sync VALUES (1, ?, ?)').run(manifest, packet)
}

const recoveryTables = ['takeover_sync', 'suspension_sync', 'recheck_sync', 'change_sync'] as const
const pendingTables = ['archive_sync', ...recoveryTables] as const

function hasTable(db: DatabaseSync, table: typeof pendingTables[number]) {
  return db.prepare("SELECT 1 FROM device.sqlite_schema WHERE name = ?").get(table)
}

export function publicationPacket(db: DatabaseSync, manifest: string) {
  if (!hasTable(db, 'archive_sync')) return
  const row = db.prepare(`SELECT manifest, CASE WHEN length(packet) <= ? THEN packet END AS packet
    FROM device.archive_sync WHERE id = 1`).get(maxManifest)
  if (!row) return
  check(row.manifest === manifest, 'stale-mill-replica')
  return object(row.packet, manifest, maxManifest)
}

// One encrypted index only. All change bytes must survive independently.
// Earlier checkpoints keep their original takeover and recheck records.
// A batch of later edits can span a change of writer or approved lot pins.
export type ReplicaUpdate = 'takeover' | 'suspension' | 'recheck' | { previousPins: string }
type PendingCopy = {
  previous: string | null, previousPins: string | null, packet: Buffer,
  table: typeof recoveryTables[number], appended: number,
}
function pendingCopy(db: DatabaseSync, manifest: string) {
  let saved: PendingCopy | undefined
  for (const table of recoveryTables) {
    if (!hasTable(db, table)) continue
    const count = table === 'takeover_sync' ? '0' : table === 'suspension_sync' ? '1' : 'appended'
    const pins = table === 'change_sync' ? 'previousPins' : 'NULL'
    const row = db.prepare(`SELECT manifest, previous, ${count} AS appended, ${pins} AS previousPins,
      CASE WHEN length(packet) <= ? THEN packet END AS packet
      FROM device.${table} WHERE id = 1`).get(maxManifest)
    if (!row) continue
    const { previous, previousPins, appended } = row
    check(!saved && row.manifest === manifest && previous !== manifest, 'stale-mill-replica')
    check((previous === null && table === 'change_sync') ||
      (typeof previous === 'string' && digest.test(previous)), 'stale-mill-replica')
    check((previousPins === null && table !== 'change_sync') ||
      (typeof previousPins === 'string' && digest.test(previousPins)), 'stale-mill-replica')
    check(typeof appended === 'number' && Number.isSafeInteger(appended) && appended <= maxChanges &&
      (table === 'takeover_sync' || appended > 0), 'stale-mill-replica')
    saved = { previous, previousPins, packet: object(row.packet, manifest, maxManifest), table, appended }
  }
  return saved
}

// A late acknowledgement must never remove a more recent manifest.
export function forgetPendingManifest(db: DatabaseSync, manifest: string) {
  for (const table of pendingTables) {
    if (hasTable(db, table)) db.prepare(`DELETE FROM device.${table} WHERE id = 1 AND manifest = ?`).run(manifest)
  }
}

// Called in the local commit. The wallet-wrapped key is needed before the
// index can be opened. The protected digest covers both parts as stored.
export function sealManifest(db: DatabaseSync, key: SymmetricKey, cover: Cover, changes: string[],
  signer: string, update?: ReplicaUpdate) {
  const wrapped = db.prepare('SELECT wrapped FROM retained.cover WHERE id = 1').get()!.wrapped as Uint8Array
  const bytes = Buffer.from(JSON.stringify({ cover, changes }))
  const encrypted = key.encrypt(Array.from(bytes)) as number[]
  const packet = Buffer.from(JSON.stringify([Buffer.from(wrapped).toString('base64'), Buffer.from(encrypted).toString('base64')]))
  check(packet.length <= maxManifest, 'mill-archive-limit')
  const manifest = hash(packet)
  // Carry the original prefix across every intervening edit. Intermediate
  // manifests may never have left this host.
  const prior = update && head(db, signer)
  const pending = prior ? pendingCopy(db, prior) : undefined
  if (update === 'suspension') {
    check(pending && pending.table !== 'suspension_sync' && changes.length > 0, 'stale-mill-retention')
  }
  for (const table of pendingTables) {
    if (hasTable(db, table)) db.exec(`DELETE FROM device.${table}`)
  }
  if (prior && update) {
    const previous = pending ? pending.previous : prior
    const appended = (pending?.appended ?? 0) + (update === 'takeover' ? 0 : 1)
    check(appended <= changes.length, 'stale-mill-retention')
    if (typeof update === 'object' || pending?.table === 'change_sync') {
      const pins = pending?.previousPins ?? (typeof update === 'object' ? update.previousPins : cover.pins)
      const first = !pending && cover.through === 0 && changes.length === 1
      db.exec(`CREATE TABLE IF NOT EXISTS device.change_sync (
        id INTEGER PRIMARY KEY CHECK(id = 1), manifest TEXT NOT NULL, previous TEXT,
        packet BLOB NOT NULL, appended INTEGER NOT NULL, previousPins TEXT NOT NULL)`)
      db.prepare('INSERT INTO device.change_sync VALUES (1, ?, ?, ?, ?, ?)')
        .run(manifest, first ? null : previous, packet, appended, pins)
    } else if (update === 'recheck' || pending?.table === 'recheck_sync') {
      db.exec(`CREATE TABLE IF NOT EXISTS device.recheck_sync (
        id INTEGER PRIMARY KEY CHECK(id = 1), manifest TEXT NOT NULL, previous TEXT NOT NULL,
        packet BLOB NOT NULL, appended INTEGER NOT NULL)`)
      db.prepare('INSERT INTO device.recheck_sync VALUES (1, ?, ?, ?, ?)').run(manifest, previous, packet, appended)
    } else {
      const table = appended ? 'suspension_sync' : 'takeover_sync'
      db.exec(`CREATE TABLE IF NOT EXISTS device.${table} (
        id INTEGER PRIMARY KEY CHECK(id = 1), manifest TEXT NOT NULL, previous TEXT NOT NULL, packet BLOB NOT NULL)`)
      db.prepare(`INSERT INTO device.${table} VALUES (1, ?, ?, ?)`).run(manifest, previous, packet)
    }
  }
  db.prepare('INSERT OR REPLACE INTO retained.replica VALUES (1, ?)').run(packet)
  db.prepare('UPDATE device.replica SET manifest = ? WHERE id = 1').run(manifest)
}

function object(bytes: unknown, name: string, limit: number) {
  check(bytes instanceof Uint8Array && bytes.length > 0 && bytes.length <= limit && hash(bytes) === name,
    'missing-mill-replica-object')
  return Buffer.from(bytes)
}

export async function replicate(store: MillReplica, signer: string, manifest: string, packet: Uint8Array,
  recent: Uint8Array[]) {
  const changes = recent.map(hash)
  for (const [i, bytes] of recent.entries()) await store.put(changes[i], bytes)
  await store.put(manifest, packet)
  object(await store.get(manifest), manifest, maxManifest)
  await acknowledge(store, signer, manifest, changes)
}

export function replicaHead(checkpoint: string, signer: string) {
  return device(checkpoint, false, db => head(db, signer))
}

// Read only authenticated, bounded bytes. Never open a remote SQLite file
// or let a store choose paths, keys, the latest generation or the order.
export async function openManifest(value: Uint8Array | undefined, manifest: string,
  unwrap: (wrapped: Uint8Array) => Promise<SymmetricKey>) {
  const packet = object(value, manifest, maxManifest)
  const [wrappedText, encrypted] = JSON.parse(packet.toString('utf8'))
  const wrapped = Buffer.from(wrappedText, 'base64')
  const key = await unwrap(wrapped)
  const bytes = key.decrypt(Array.from(Buffer.from(encrypted, 'base64'))) as number[]
  const { cover, changes } = JSON.parse(Buffer.from(bytes).toString('utf8')) as { cover: Cover, changes: string[] }
  check(Array.isArray(changes) && changes.length <= maxChanges && changes.every(name => digest.test(name)),
    'invalid-mill-replica')
  return { packet, wrapped, key, cover, changes }
}

type Opened = Awaited<ReturnType<typeof openManifest>>

async function readChanges(store: MillReplica, changes: string[], guard?: () => void) {
  const recent = []
  let size = 0
  for (const name of changes) {
    const value = object(await store.get(name), name, maxChangeBytes + 1024)
    guard?.()
    size += value.length
    check(size <= maxPlain, 'mill-archive-limit')
    recent.push(value)
  }
  return recent
}

// With no predecessor, only the entire history from enrolment can qualify.
async function checkPredecessor(store: MillReplica, { previous, previousPins, appended }: PendingCopy, opened: Opened) {
  if (previous === null) {
    check(opened.cover.through === 0 && opened.cover.receipt === null && appended === opened.changes.length,
      'stale-mill-retention')
    return
  }
  const prior = await openManifest(await store.get(previous), previous, async () => opened.key)
  const { root, pins, through, receipt } = prior.cover
  check(prior.wrapped.equals(opened.wrapped) && root !== opened.cover.root && pins === (previousPins ?? opened.cover.pins) &&
    through === opened.cover.through && receipt === opened.cover.receipt &&
    prior.changes.length + appended === opened.changes.length &&
    prior.changes.every((name, i) => name === opened.changes[i]),
  'stale-mill-retention')
}

async function confirmCopy(store: MillReplica, signer: string, manifest: string,
  { packet, wrapped, key, cover, changes }: Opened, guard?: () => void, checked?: Buffer[]) {
  const recent = checked ?? await readChanges(store, changes, guard)
  await acknowledge(store, signer, manifest, changes)
  check(store.signer === signer, 'stale-mill-replica')
  return { packet, wrapped, key, cover, recent }
}

// Only an explicit absence allows a handover worker to seed a successor
// from the verified publication. Read back and challenge every attempt.
export async function readReplica(store: MillReplica, signer: string, manifest: string,
  unwrap: (wrapped: Uint8Array) => Promise<SymmetricKey>, transfer?: { guard: () => void, publication?: Uint8Array }) {
  const guard = transfer?.guard
  guard?.()
  let value = await store.get(manifest)
  if (value === undefined && transfer?.publication) {
    transfer.guard()
    await store.put(manifest, Uint8Array.from(object(transfer.publication, manifest, maxManifest)))
    transfer.guard()
    value = await store.get(manifest)
  }
  const opened = await openManifest(value, manifest, unwrap)
  guard?.()
  return confirmCopy(store, signer, manifest, opened, guard)
}

export async function downloadReplica(store: MillReplica, checkpoint: string,
  unwrap: (wrapped: Uint8Array) => Promise<SymmetricKey>,
  verify?: (copy: Opened, recent?: Buffer[]) => Promise<(db: DatabaseSync) => void>) {
  const { signer } = store
  const { manifest, publication, unconfirmed } = device(checkpoint, false, db => {
    const manifest = head(db, signer)
    const publication = hasTable(db, 'archive_sync') &&
      db.prepare('SELECT 1 FROM device.archive_sync WHERE id = 1 AND manifest = ?').get(manifest)
    const unconfirmed = pendingCopy(db, manifest)
    check(!publication || !unconfirmed, 'stale-mill-replica')
    return { manifest, publication, unconfirmed }
  })
  let verified: ((db: DatabaseSync) => void) | undefined
  const current = (db: DatabaseSync) => {
    check(store.signer === signer && head(db, signer) === manifest, 'stale-mill-replica')
    if (unconfirmed) {
      const saved = pendingCopy(db, manifest)
      check(saved?.previous === unconfirmed.previous && saved.previousPins === unconfirmed.previousPins &&
        saved.table === unconfirmed.table && saved.appended === unconfirmed.appended, 'stale-mill-replica')
    }
    verified?.(db)
  }
  const guard = () => device(checkpoint, false, current)
  const saved = (db: DatabaseSync) => {
    current(db)
    const packet = publicationPacket(db, manifest)
    check(packet, 'missing-mill-replica-object')
    return packet
  }
  // An explicit absence permits repair. A failed read or different bytes
  // must stop recovery, even when the protected device still has a copy.
  const value = await store.get(manifest)
  const missing = value === undefined
  let packet = value
  if (missing) packet = publication ? device(checkpoint, false, saved) : unconfirmed?.packet
  const opened = await openManifest(packet, manifest, unwrap)
  let recent: Buffer[] | undefined
  if (missing || unconfirmed) {
    check(verify, 'missing-mill-replica-object')
    if (unconfirmed) {
      guard()
      check(unconfirmed.appended <= opened.changes.length, 'stale-mill-retention')
      if (missing) {
        await checkPredecessor(store, unconfirmed, opened)
        guard()
      }
      recent = await readChanges(store, opened.changes, guard)
    } else check(opened.changes.length === 0, 'missing-retained-change')
    verified = await verify(opened, recent)
  }
  if (missing) {
    if (publication) device(checkpoint, false, saved)
    else guard()
    await store.put(manifest, Uint8Array.from(opened.packet))
    guard()
    object(await store.get(manifest), manifest, maxManifest)
  }
  guard()
  const copy = await confirmCopy(store, signer, manifest, opened, undefined, recent)
  guard()
  return {
    ...copy,
    finish() {
      if (publication || unconfirmed) device(checkpoint, true, db => {
        current(db)
        forgetPendingManifest(db, manifest)
      })
    },
  }
}
