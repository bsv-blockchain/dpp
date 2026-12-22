// A separate holder-controlled disk, attached to the writer only after
// the wallet has opened the storage key. No wallet call runs under SQLite.
import { createHash } from 'node:crypto'
import { closeSync, existsSync, openSync, statSync, unlinkSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { SymmetricKey } from '@bsv/sdk'
import { canonicalJson } from '../../src/canonicalJson.js'
import {
  maxChanges, maxPlain, verifyMillHistory, type MillPacketStore, type MillReader, type MillReceipt, type MillSettings,
  type MillWallet,
} from './millArchive.js'
import { readHead, verifyChanges } from './millCheckpoint.js'
import { maxChangeBytes } from './millJournal.js'
import { device } from './millPermit.js'
import {
  downloadReplica, enrolReplica, forgetPendingManifest, localManifest, openManifest, publicationPacket, readReplica,
  replicate, retainPublication, sealManifest, type Cover, type MillReplica, type ReplicaUpdate,
} from './millReplica.js'
import { check, PROTOCOL, Refusal } from './record.js'

type Trust = Omit<MillSettings, 'pins'>
const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex')
const commitment = ({ root, through, receipt, pins }: Cover) => digest(JSON.stringify([root, through, receipt, pins]))
const pinsHash = (pins: MillSettings['pins']) => digest(canonicalJson(pins))
const config = ({ owner, slot, identityKey, approval, policy }: Trust) =>
  digest(canonicalJson({ owner, slot, identityKey, approval, policy }))

async function access(wallet: MillReader, trust: Trust) {
  check((await wallet.getNetwork({})).network === 'testnet', 'wrong-network')
  check((await wallet.getPublicKey({ identityKey: true })).publicKey === trust.identityKey, 'wrong-mill-wallet')
  return { protocolID: PROTOCOL, keyID: 'mill retention 1 ' + config(trust), counterparty: 'self' as const }
}

function cover(db: DatabaseSync) {
  const row = db.prepare('SELECT root, through, receipt, pins FROM retained.cover WHERE id = 1').get()
  check(row, 'missing-mill-retention')
  return row as Cover
}

async function unwrap(wallet: MillReader, trust: Trust, wrapped: unknown) {
  check(wrapped instanceof Uint8Array && wrapped.length > 0 && wrapped.length <= 1024, 'missing-mill-retention')
  const { plaintext } = await wallet.decrypt({ ...await access(wallet, trust), ciphertext: Array.from(wrapped) })
  check(plaintext.length === 32, 'unreadable-mill-retention')
  return new SymmetricKey(plaintext)
}

function decrypt(key: SymmetricKey, packet: unknown) {
  check(packet instanceof Uint8Array && packet.length <= maxChangeBytes + 1024, 'invalid-retained-change')
  try { return Buffer.from(key.decrypt(Array.from(packet)) as number[]) }
  catch { throw new Refusal('invalid-retained-change') }
}

function checkCopy(db: DatabaseSync, settings: MillSettings,
  { wrapped, cover, changes }: Awaited<ReturnType<typeof openManifest>>) {
  const head = readHead(db, settings.slot, settings.owner)
  const marker = db.prepare('SELECT * FROM device.retention WHERE id = 1').get()
  check(head.root === cover.root && marker?.binding === digest(wrapped) && marker.commitment === commitment(cover) &&
    marker.packets === digest(changes.join('')), 'stale-mill-retention')
  const { through, receipt } = cover
  check(head.seq > 0 && head.seq <= maxChanges && through >= 0 && through + changes.length === head.seq &&
    !!receipt === (through > 0), 'missing-retained-change')
  return head
}

async function verifyPending(wallet: MillReader, trust: MillSettings, checkpoint: string,
  opened: Awaited<ReturnType<typeof openManifest>>, archive?: Pick<MillPacketStore, 'get'>, changes?: Buffer[]) {
  const { through, pins, receipt: value } = opened.cover
  const head = device(checkpoint, false, db => checkCopy(db, trust, opened))
  check(pins === pinsHash(trust.pins), 'wrong-mill-settings')
  const receipt = value ? JSON.parse(value) as MillReceipt : undefined
  // A publication covers the entire head. After later edits the receipt can
  // predate both the current generation and the later encrypted changes.
  if (changes === undefined) {
    check(opened.changes.length === 0, 'missing-retained-change')
    check(through === head.seq && receipt?.root === head.root &&
      receipt.settings === digest(canonicalJson(trust)), 'wrong-mill-settings')
  }
  const recent = (changes ?? []).map(bytes => decrypt(opened.key, bytes))
  if (receipt) {
    check(archive, 'missing-mill-replica-object')
    await verifyMillHistory(wallet, trust, { head, through, receipt, recent }, archive)
  } else verifyChanges(head, recent.map((bytes, i) => ({ seq: i + 1, digest: digest(bytes) })))
  const current = (db: DatabaseSync) => {
    check(canonicalJson(checkCopy(db, trust, opened)) === canonicalJson(head), 'stale-mill-retention')
  }
  device(checkpoint, false, current)
  return current
}

// A pending publication must prove full coverage before even asking the
// successor for the manifest. Otherwise require the file or a staged copy.
export async function prepareMillTransfer(wallet: MillReader, settings: MillSettings, manifest: string,
  store: MillReplica, file?: string,
  publication?: { checkpoint: string, packet: Uint8Array, archive: Pick<MillPacketStore, 'get'> }) {
  let value
  const packets: Uint8Array[] = []
  const source = publication ? undefined : file
  if (publication) value = publication.packet
  else if (source) {
    const db = new DatabaseSync(source, { readOnly: true })
    try {
      db.exec('BEGIN')
      value = db.prepare('SELECT packet FROM replica WHERE id = 1').get()?.packet
      check(value instanceof Uint8Array, 'missing-mill-retention')
      let size = 0
      for (const { packet } of db.prepare('SELECT packet FROM recent ORDER BY seq').iterate()) {
        check(packet instanceof Uint8Array && packet.length <= maxChangeBytes + 1024, 'invalid-retained-change')
        size += packet.length
        check(size <= maxPlain && packets.length < maxChanges, 'mill-archive-limit')
        packets.push(packet)
      }
    } finally { db.close() }
  } else value = await store.get(manifest)
  const opened = await openManifest(value, manifest, bytes => unwrap(wallet, settings, bytes))
  const { packet, key, cover, changes } = opened
  check(cover.pins === pinsHash(settings.pins), 'wrong-mill-settings')
  if (source) check(changes.length === packets.length && packets.every((bytes, i) => digest(bytes) === changes[i]),
    'missing-retained-change')
  const verified = publication && await verifyPending(wallet, settings, publication.checkpoint, opened, publication.archive)
  const { through, receipt } = cover
  return {
    checkCurrent(db: DatabaseSync) {
      if (verified) {
        check(publicationPacket(db, manifest), 'stale-mill-replica')
        verified(db)
      } else checkCopy(db, settings, opened)
    },
    async transfer(signer: string, guard: () => void) {
      if (source) {
        for (const [i, bytes] of packets.entries()) {
          guard()
          await store.put(changes[i], bytes)
        }
        guard()
        await store.put(manifest, Uint8Array.from(packet))
      }
      // Read every object back under the original digest and require a new
      // signed challenge, even after a lost response to the last attempt.
      const copy = await readReplica(store, signer, manifest, async () => key, { guard, publication: publication?.packet })
      return { through, receipt: receipt ? JSON.parse(receipt) as MillReceipt : undefined,
        recent: copy.recent.map(bytes => decrypt(key, bytes)) }
    },
  }
}

function initialise(file: string, wrapped: Uint8Array, saved?: Awaited<ReturnType<typeof downloadReplica>>) {
  closeSync(openSync(file, 'wx', 0o600))
  try {
    const db = new DatabaseSync(file)
    try {
      db.exec(`
        BEGIN;
        CREATE TABLE cover (id INTEGER PRIMARY KEY CHECK(id = 1), wrapped BLOB NOT NULL,
          root TEXT, through INTEGER NOT NULL, receipt TEXT, pins TEXT NOT NULL);
        CREATE TABLE recent (seq INTEGER PRIMARY KEY, packet BLOB NOT NULL);
      `)
      const { root, through, receipt, pins } = saved?.cover ?? { root: null, through: 0, receipt: null, pins: pinsHash([]) }
      db.prepare('INSERT INTO cover VALUES (1, ?, ?, ?, ?, ?)').run(wrapped, root, through, receipt, pins)
      if (saved) {
        db.exec('CREATE TABLE replica (id INTEGER PRIMARY KEY CHECK(id = 1), packet BLOB NOT NULL)')
        db.prepare('INSERT INTO replica VALUES (1, ?)').run(saved.packet)
        const insert = db.prepare('INSERT INTO recent VALUES (?, ?)')
        saved.recent.forEach((bytes, i) => insert.run(through + i + 1, bytes))
      }
      db.exec('COMMIT')
    } finally { db.close() }
  } catch (error) { unlinkSync(file); throw error }
}

export class MillRetention {
  readonly #key: SymmetricKey
  private readonly disk
  private readonly signer?: string

  private constructor(private readonly file: string, private readonly trust: Trust,
    private readonly binding: string, key: SymmetricKey, private readonly replica?: MillReplica) {
    this.#key = key
    this.disk = statSync(file, { bigint: true })
    this.signer = replica?.signer
  }

  static async create(file: string, wallet: MillWallet, settings: Trust, replica?: MillReplica) {
    const trust = structuredClone(settings)
    const key = SymmetricKey.fromRandom()
    const { ciphertext } = await wallet.encrypt({ ...await access(wallet, trust), plaintext: key.toArray('be', 32) })
    const wrapped = Uint8Array.from(ciphertext)
    check(key.eq(await unwrap(wallet, trust, wrapped)), 'unreadable-mill-retention')
    initialise(file, wrapped)
    return new MillRetention(file, trust, digest(wrapped), key, replica)
  }

  static async open(file: string, wallet: MillReader, settings: Trust, replica?: MillReplica) {
    const trust = structuredClone(settings)
    const db = new DatabaseSync(file, { readOnly: true })
    let wrapped
    try { wrapped = db.prepare('SELECT wrapped FROM cover WHERE id = 1').get()?.wrapped }
    finally { db.close() }
    check(wrapped instanceof Uint8Array, 'missing-mill-retention')
    return new MillRetention(file, trust, digest(wrapped), await unwrap(wallet, trust, wrapped), replica)
  }

  // Only the exact protected manifest may be repaired, and only after
  // proving the complete history for this writer generation.
  static async recreate(file: string, wallet: MillReader, settings: MillSettings, checkpoint: string,
    replica: MillReplica, archive?: Pick<MillPacketStore, 'get'>) {
    const trust = structuredClone(settings)
    const copy = await downloadReplica(replica, checkpoint, wrapped => unwrap(wallet, trust, wrapped),
      (opened, changes) => verifyPending(wallet, trust, checkpoint, opened, archive, changes))
    check(copy.cover.pins === pinsHash(trust.pins), 'wrong-mill-settings')
    initialise(file, copy.wrapped, copy)
    try {
      const retained = new MillRetention(file, trust, digest(copy.wrapped), copy.key, replica)
      retained.read(checkpoint, trust)
      copy.finish()
      return retained
    } catch (error) { unlinkSync(file); throw error }
  }

  get replicated() { return !!this.replica }

  attach(db: DatabaseSync) {
    this.checkFile()
    db.prepare('ATTACH DATABASE ? AS retained').run(this.file)
    this.checkBinding(db)
  }

  // An open SQLite handle can outlive the file at its original path.
  private checkFile() {
    const disk = statSync(this.file, { bigint: true, throwIfNoEntry: false })
    check(disk && disk.dev === this.disk.dev && disk.ino === this.disk.ino, 'missing-mill-retention')
  }

  private checkBinding(db: DatabaseSync) {
    this.checkFile()
    const wrapped = db.prepare('SELECT wrapped FROM retained.cover WHERE id = 1').get()?.wrapped
    check(wrapped instanceof Uint8Array && digest(wrapped) === this.binding, 'wrong-mill-retention')
  }

  enrol(db: DatabaseSync) {
    check(cover(db).root === null, 'mill-retention-occupied')
    const { approval, policy } = this.trust
    check(db.prepare('SELECT policy FROM main.config WHERE id = 1').get()?.policy ===
      JSON.stringify([approval.profile, approval.bindingDigest, policy.required, policy.maxAgeMs]), 'wrong-mill-settings')
    db.exec('CREATE TABLE device.retention (id INTEGER PRIMARY KEY CHECK(id = 1), binding TEXT, commitment TEXT, packets TEXT)')
    db.prepare('INSERT INTO device.retention VALUES (1, ?, NULL, ?)').run(this.binding, digest(''))
    if (this.replica) enrolReplica(db, this.replica.signer, this.trust.identityKey)
    this.advance(db)
  }

  // The checkpoint and the holder's copy must agree in both directions.
  // In particular, rolling back only the receipt must not release a suffix.
  current(db: DatabaseSync) {
    this.checkBinding(db)
    const enabled = db.prepare("SELECT 1 FROM device.sqlite_schema WHERE name = 'replica'").get()
    check(!!enabled === !!this.replica, 'mill-replica-required')
    if (this.replica) {
      check(this.replica.signer === this.signer, 'wrong-mill-replica')
      localManifest(db, this.replica.signer)
    }
    const head = readHead(db, this.trust.slot, this.trust.owner)
    const saved = cover(db)
    const marker = db.prepare('SELECT binding, commitment FROM device.retention WHERE id = 1').get()
    check(marker?.binding === this.binding && marker.commitment === commitment(saved) &&
      saved.root === head.root, 'stale-mill-retention')
    const { through } = saved
    const rows = db.prepare('SELECT COUNT(*) AS n, MIN(seq) AS first, MAX(seq) AS last FROM retained.recent').get()!
    check(through >= 0 && through <= head.seq && !!saved.receipt === (through > 0) &&
      rows.n === head.seq - through && (!rows.n || rows.first === through + 1 && rows.last === head.seq),
      'missing-retained-change')
    return { head, saved, revision: marker.commitment }
  }

  private commit(db: DatabaseSync, changes: string[], update?: ReplicaUpdate) {
    const saved = cover(db)
    if (this.replica) sealManifest(db, this.#key, saved, changes, this.replica.signer, update)
    db.prepare('UPDATE device.retention SET commitment = ?, packets = ? WHERE id = 1')
      .run(commitment(saved), digest(changes.join('')))
    this.current(db)
  }

  private checkPackets(db: DatabaseSync, full?: ReturnType<typeof readHead>) {
    const changes = []
    const history = []
    let size = 0
    for (const { seq, packet } of db.prepare('SELECT seq, packet FROM retained.recent ORDER BY seq').iterate()) {
      check(packet instanceof Uint8Array, 'invalid-retained-change')
      size += packet.length
      check(size <= maxPlain && changes.length < maxChanges, 'mill-archive-limit')
      changes.push(digest(packet))
      if (full) history.push({ seq: Number(seq), digest: digest(decrypt(this.#key, packet)) })
    }
    check(db.prepare('SELECT packets FROM device.retention WHERE id = 1').get()?.packets ===
      digest(changes.join('')), 'invalid-retained-change')
    if (full) verifyChanges(full, history)
    return { changes, size }
  }

  // Before the first receipt every change must be present, in the order
  // committed by the device. A staged upload is never a source of history.
  firstHistory(db: DatabaseSync, settings: MillSettings, retainedPins?: MillSettings['pins']) {
    this.checkSettings(settings)
    const { head, saved, revision } = this.current(db)
    check(head.seq > 0 && saved.through === 0 && saved.receipt === null, 'first-mill-archive-required')
    if (retainedPins !== undefined) {
      check(Array.isArray(retainedPins) && saved.pins === pinsHash(retainedPins), 'wrong-mill-settings')
    }
    this.checkPackets(db, head)
    return { root: head.root, revision, through: saved.through }
  }

  // Runs inside the same transaction as a reservation, signing attempt,
  // ticket, observation or takeover. A takeover can change just the root.
  advance(db: DatabaseSync, bytes?: Uint8Array, pins?: MillSettings['pins'], source?: 'suspension' | 'recheck') {
    const { seq, root } = readHead(db, this.trust.slot, this.trust.owner)
    check(seq <= maxChanges, 'mill-archive-limit')
    const { changes, size } = this.checkPackets(db)
    if (bytes) {
      check(bytes.length <= maxChangeBytes, 'mill-change-too-large')
      const packet = Uint8Array.from(this.#key.encrypt(Array.from(bytes)) as number[])
      check(size + packet.length <= maxPlain, 'mill-archive-limit')
      db.prepare('INSERT INTO retained.recent VALUES (?, ?)').run(seq, packet)
      const stored = db.prepare('SELECT packet FROM retained.recent WHERE seq = ?').get(seq)
      check(decrypt(this.#key, stored?.packet).equals(bytes), 'invalid-retained-change')
      changes.push(digest(packet))
    }
    // A reservation can add a new lot. Keep the earlier pin digest for
    // the predecessor check and verify today's settings independently.
    const update = bytes ? source ?? { previousPins: cover(db).pins } : seq > 0 ? 'takeover' : undefined
    db.prepare('UPDATE retained.cover SET root = ?, pins = COALESCE(?, pins) WHERE id = 1')
      .run(root, pins ? pinsHash(pins) : null)
    this.commit(db, changes, update)
  }

  checkSettings(settings: MillSettings) {
    check(config(settings) === config(this.trust), 'wrong-mill-settings')
  }

  // Record the new receipt and retire the covered changes together. The
  // caller already compared the bytes read back from the archive store.
  confirm(db: DatabaseSync, expected: string, settings: MillSettings, receipt: MillReceipt) {
    const { head, revision } = this.current(db)
    this.checkSettings(settings)
    check(head.root === receipt.root && revision === expected, 'stale-mill-retention')
    db.prepare('UPDATE retained.cover SET through = ?, receipt = ?, pins = ? WHERE id = 1')
      .run(head.seq, JSON.stringify(receipt), pinsHash(settings.pins))
    db.exec('DELETE FROM retained.recent')
    this.commit(db, [])
    if (this.replica) retainPublication(db, this.replica.signer)
  }

  // Snapshot the manifest and its changes together. The caller releases
  // the database before sending and checks freshness again on return.
  prepareCopy(db: DatabaseSync) {
    const store = this.replica
    check(store, 'mill-replica-required')
    const { signer } = store
    const { manifest, packet } = localManifest(db, signer)
    const recent = db.prepare('SELECT packet FROM retained.recent ORDER BY seq').all().map(r => r.packet as Uint8Array)
    check(db.prepare('SELECT packets FROM device.retention WHERE id = 1').get()?.packets ===
      digest(recent.map(digest).join('')), 'invalid-retained-change')
    return {
      send: () => replicate(store, signer, manifest, packet, recent),
      verify: () => {
        check(localManifest(db, signer).manifest === manifest, 'stale-mill-replica')
        forgetPendingManifest(db, manifest)
      },
    }
  }

  private snapshot<T>(checkpoint: string, read: (db: DatabaseSync) => T) {
    check(existsSync(checkpoint), 'missing-mill-protection')
    const db = new DatabaseSync(':memory:')
    try {
      db.prepare('ATTACH DATABASE ? AS device').run(checkpoint)
      this.attach(db)
      db.exec('PRAGMA query_only = ON; BEGIN')
      return read(db)
    } finally { db.close() }
  }

  revision(checkpoint: string) {
    return this.snapshot(checkpoint, db => this.current(db).revision)
  }

  read(checkpoint: string, settings: MillSettings) {
    this.checkSettings(settings)
    return this.snapshot(checkpoint, db => {
      const { head, saved, revision } = this.current(db)
      check(head.seq > 0 && head.seq <= maxChanges, 'mill-archive-limit')
      check(saved.pins === pinsHash(settings.pins), 'wrong-mill-settings')
      const receipt: MillReceipt | undefined = saved.receipt ? JSON.parse(saved.receipt) : undefined
      const recent = []
      let size = 0
      for (const row of db.prepare('SELECT packet FROM retained.recent ORDER BY seq').iterate()) {
        const bytes = decrypt(this.#key, row.packet)
        size += bytes.length
        check(size <= maxPlain, 'mill-archive-limit')
        recent.push(bytes)
      }
      return { head, receipt, through: saved.through, recent, revision }
    })
  }
}
