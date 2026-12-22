// Private test-network transfer between trusted mill hosts. Keep the latest
// receipt, settings and protected checkpoint independently of the ciphertext.
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { WalletInterface } from '@bsv/sdk'
import { canonicalJson } from '../../src/canonicalJson.js'
import type { AllocationPin } from '../../oneColor/allocationPlan.js'
import type { LotApproval } from '../../oneColor/lotProfile.js'
import { createCatalogue, readCheckpoint, readHead, verifyChanges } from './millCheckpoint.js'
import { checkedPacket, maxPacket, MillArchivePair } from './millArchiveCopies.js'
import { archiveDecision, firstArchiveProof, type ArchiveReview, type MillArchivePermit } from './millArchiveDecision.js'
import { maxChangeBytes, MillJournal, readMillChange } from './millJournal.js'
import { authorise, clock, handover, live, type Approver } from './millPermit.js'
import type { MillRetention } from './millRetention.js'
import type { Policy } from './publication.js'
import { check, PROTOCOL, Refusal } from './record.js'
import type { Writer } from './writer.js'

export type MillReader = Pick<WalletInterface, 'getNetwork' | 'getPublicKey' | 'decrypt'>
export type MillWallet = MillReader & Pick<WalletInterface, 'encrypt'>
export type MillPacketStore = {
  put(digest: string, packet: Uint8Array): Promise<void>
  get(digest: string): Promise<Uint8Array | undefined>
}
export type MillSettings = {
  slot: string, owner: string, identityKey: string, policy: Policy, approval: LotApproval, pins: AllocationPin[]
}
export type MillReceipt = { root: string, settings: string, ciphertext: string }
const hash = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex')
export const maxPlain = 48 * 1024 * 1024
export const maxChanges = 512

function fingerprint(settings: MillSettings) {
  check(settings?.slot && settings.owner && settings.identityKey && settings.policy &&
    settings.approval?.state === 'active' && settings.pins?.length > 0 && settings.pins.length <= 64,
    'missing-mill-settings')
  return hash(canonicalJson(settings))
}

async function protection(wallet: MillReader, settings: MillSettings, root: string, context = fingerprint(settings)) {
  check((await wallet.getNetwork({})).network === 'testnet', 'wrong-network')
  check((await wallet.getPublicKey({ identityKey: true })).publicKey === settings.identityKey, 'wrong-mill-wallet')
  return { protocolID: PROTOCOL, keyID: 'mill archive 1 ' + root + ' ' + context, counterparty: 'self' as const }
}

// Open only paths provided by the trusted host. No database lock spans a
// wallet call. Recheck the head before releasing the result.
function device<T>(path: string, read: (db: DatabaseSync) => T) {
  check(existsSync(path), 'missing-mill-protection')
  const db = new DatabaseSync(':memory:')
  try {
    db.prepare('ATTACH DATABASE ? AS device').run(path)
    db.exec('PRAGMA query_only = ON')
    return read(db)
  } finally { db.close() }
}

function current(checkpoint: string, { slot, owner }: MillSettings, root: string) {
  const head = device(checkpoint, db => readHead(db, slot, owner))
  check(head.root === root, 'stale-mill-archive')
  return head
}

function pack(settings: MillSettings, writer: Writer) {
  const journal = writer.millJournal(settings)
  check(journal instanceof MillJournal, 'mill-journal-required')
  const files = journal.storage()
  const { protection } = files
  check(protection && existsSync(protection.index), 'missing-mill-protection')
  check(protection.slot === settings.slot, 'wrong-mill-slot')
  const { head, changes } = device(protection.checkpoint, db => {
    db.prepare('ATTACH DATABASE ? AS catalogue').run(protection.index)
    db.exec('BEGIN')
    return readCheckpoint(db, settings.slot, settings.owner)
  })
  check(head.seq > 0 && head.seq <= maxChanges, 'mill-archive-limit')
  // Include the expectations for the as yet unissued children. Those
  // cannot be learnt from the public history or from earlier drafts.
  const pins = new Map(settings.pins.map(pin => [pin.passportId, pin]))
  check(pins.size === settings.pins.length, 'duplicate-mill-pin')
  for (const { plan } of writer.lotEvidence().approvals) {
    for (const item of [...plan.sources, ...plan.outputs]) check(pins.has(item.passportId), 'missing-mill-pin')
  }
  for (const key of writer.requests()) {
    const pin = pins.get(key.passportId)
    const { draft, signed } = writer.restore(key)
    check(pin && pin.subject === draft.trust.subject && pin.issuer === draft.trust.issuer &&
      (!pin.assetId || !signed || pin.assetId === signed.assetId), 'wrong-mill-pin')
  }
  let size = 2
  const rows = changes.map(({ digest }) => {
    const value = readMillChange(files, digest).toString('base64')
    size += value.length + 3
    check(size <= maxPlain, 'mill-archive-limit')
    return value
  })
  const payload = gzipSync(JSON.stringify(rows))
  check(payload.length <= maxPacket, 'mill-archive-limit')
  return { root: head.root, payload, checkpoint: protection.checkpoint }
}

export async function sealMillArchive(wallet: MillWallet, writer: Writer, trust: MillSettings) {
  const settings = structuredClone(trust)
  const digest = fingerprint(settings)
  const { root, payload, checkpoint } = pack(settings, writer)
  const args = await protection(wallet, settings, root)
  const { ciphertext } = await wallet.encrypt({ ...args, plaintext: Array.from(payload) })
  check(ciphertext.length > 0 && ciphertext.length <= maxPacket, 'mill-archive-limit')
  // Do not replace a known readable archive with an unreadable one.
  const packet = Uint8Array.from(ciphertext)
  const result = await wallet.decrypt({ ...await protection(wallet, settings, root), ciphertext: Array.from(packet) })
  check(payload.equals(Uint8Array.from(result.plaintext)), 'unreadable-mill-archive')
  current(checkpoint, settings, root)
  writer.millJournal(settings)
  return { packet, receipt: { root, settings: digest, ciphertext: hash(packet) } }
}

// There is no trusted prefix to copy. Verify the entire retained history
// and obtain a separate decision for a newly sealed first publication.
export async function authoriseFirstMillArchiveReplacement(wallet: MillWallet & Approver, writer: Writer,
  trust: MillSettings, choice: ArchiveReview & { retainedPins?: MillSettings['pins'] }, now = clock) {
  const settings = structuredClone(trust)
  const { retainedPins = settings.pins, ...review } = structuredClone(choice)
  const journal = writer.millJournal(settings)
  check(journal instanceof MillJournal, 'mill-journal-required')
  const { history, sequence } = journal.firstArchiveReview(settings, retainedPins, review)
  live(review, now())
  const sealed = await sealMillArchive(wallet, writer, settings)
  const { checkpoint } = journal.storage().protection!
  const proposal = () => {
    writer.millJournal(settings)
    return device(checkpoint, db => {
      check(sequence === (handover(db, 'archive_handover')?.sequence ?? 0) + 1, 'stale-mill-permit')
      return archiveDecision(db, settings, review, sequence, { ...history, ciphertext: sealed.receipt.ciphertext })
    })
  }
  const permit = await authorise(wallet, proposal, firstArchiveProof, now)
  journal.stageFirstArchive(settings, permit, sealed, now)
  return permit
}

export async function publishFirstMillArchiveReplacement(wallet: MillReader, writer: Writer, trust: MillSettings,
  approval: MillArchivePermit, pair: MillArchivePair, now = clock) {
  const settings = structuredClone(trust)
  const journal = writer.millJournal(settings)
  check(journal instanceof MillJournal, 'mill-journal-required')
  check(pair instanceof MillArchivePair, 'wrong-mill-archives')
  const { checkpoint } = journal.storage().protection!
  const receipt = await journal.publishFirstArchive(settings, approval, pair, async copy => {
    const { head, bytes } = await openArchive(wallet, settings, copy.receipt, checkpoint, copy.packet)
    checkedChanges(head, bytes)
  }, () => writer.millJournal(settings), now)
  if (journal.replicate) await writer.replicateMill()
  return receipt
}

// Each upload has its own immutable name. Neither a successful put nor a
// lost acknowledgement authorises replacing the last verified receipt.
export async function publishMillArchive(wallet: MillWallet, writer: Writer, trust: MillSettings,
  store: MillPacketStore | MillArchivePair) {
  const settings = structuredClone(trust)
  const journal = writer.millJournal(settings)
  check(journal instanceof MillJournal, 'mill-journal-required')
  const pair = store instanceof MillArchivePair ? store : undefined
  const { revision, sealed } = journal.prepareArchive(settings, pair)
  const fresh = sealed ? undefined : await sealMillArchive(wallet, writer, settings)
  // Another invocation may have staged this revision while the wallet
  // was sealing it. Use that exact packet and recheck it on every retry.
  const copy = pair && fresh ? journal.prepareArchive(settings, pair, { revision, sealed: fresh }).sealed : sealed ?? fresh
  check(copy, 'missing-mill-archive')
  if (copy !== fresh) {
    const { checkpoint } = journal.storage().protection!
    const { head, bytes } = await openArchive(wallet, settings, copy.receipt, checkpoint, copy.packet)
    checkedChanges(head, bytes)
  }
  await journal.publishArchive(revision, settings, copy, store, () => writer.millJournal(settings))
  if (journal.replicate) await writer.replicateMill()
  return copy.receipt
}

function unpack(bytes: number[], count: number) {
  try {
    check(bytes.length <= maxPacket, 'mill-archive-limit')
    const rows = JSON.parse(gunzipSync(Uint8Array.from(bytes), { maxOutputLength: maxPlain }).toString('utf8'))
    check(Array.isArray(rows) && rows.length === count, 'invalid-mill-archive')
    return rows.map(value => {
      check(typeof value === 'string', 'invalid-mill-archive')
      const change = Buffer.from(value, 'base64')
      check(change.length > 0 && change.length <= maxChangeBytes && change.toString('base64') === value,
        'invalid-mill-archive')
      return change
    })
  } catch { throw new Refusal('invalid-mill-archive') }
}

// Create only new storage. A successful import prepares a rebuild. The
// writer checks the still-current device again and takes over atomically.
export async function importMillArchive(wallet: MillWallet, trust: MillSettings, latest: MillReceipt,
  checkpoint: string, packet: Uint8Array, target: string) {
  const settings = structuredClone(trust)
  const { head, bytes } = await openArchive(wallet, settings, structuredClone(latest), checkpoint, packet)
  return prepare(settings, checkpoint, head, bytes, target)
}

async function openArchive(wallet: MillReader, settings: MillSettings, receipt: MillReceipt, checkpoint: string,
  packet: Uint8Array) {
  check(receipt && fingerprint(settings) === receipt.settings, 'wrong-mill-settings')
  checkedPacket(packet, receipt.ciphertext)
  const { root } = receipt
  const head = current(checkpoint, settings, root)
  check(head.seq > 0 && head.seq <= maxChanges, 'mill-archive-limit')
  const ciphertext = Array.from(packet)
  const args = await protection(wallet, settings, root)
  const { plaintext } = await wallet.decrypt({ ...args, ciphertext })
  return { head, bytes: unpack(plaintext, head.seq) }
}

// Only the independently protected holder record can name an older packet.
// It supplies the original encryption context. The current settings and
// the entire reconstructed history must still match the latest checkpoint.
export async function restoreRetainedMill(wallet: MillWallet, trust: MillSettings, checkpoint: string,
  retention: MillRetention, store: Pick<MillPacketStore, 'get'>, target: string) {
  const settings = structuredClone(trust)
  fingerprint(settings)
  const snapshot = retention.read(checkpoint, settings)
  const { head, through, recent, revision } = snapshot
  const bytes = await history(wallet, settings, snapshot, store)
  check(retention.revision(checkpoint) === revision, 'stale-mill-retention')
  const restored = prepare(settings, checkpoint, head, bytes, target)
  return { ...restored, through, later: recent.length }
}

type History = Pick<ReturnType<MillRetention['read']>, 'head' | 'receipt' | 'through' | 'recent'>

async function history(wallet: MillReader, settings: MillSettings, { head, receipt, through, recent }: History,
  store: Pick<MillPacketStore, 'get'>) {
  const bytes: Buffer[] = []
  if (receipt) {
    const packet = checkedPacket(await store.get(receipt.ciphertext), receipt.ciphertext)
    const ciphertext = Array.from(packet)
    const args = await protection(wallet, settings, receipt.root, receipt.settings)
    const { plaintext } = await wallet.decrypt({ ...args, ciphertext })
    bytes.push(...unpack(plaintext, through))
  } else {
    // No full packet has been acknowledged yet. The holder must have the
    // entire history from enrolment and still control the original wallet.
    await protection(wallet, settings, head.root)
  }
  return bytes.concat(recent)
}

function checkedChanges(head: History['head'], bytes: Buffer[]) {
  const changes = bytes.map((value, i) => ({ seq: i + 1, digest: hash(value) }))
  verifyChanges(head, changes)
  return changes
}

// A storage handover must prove the same history as a rebuild, without
// replacing the writer, taking over its generation or creating host files.
export async function verifyMillHistory(wallet: MillReader, settings: MillSettings, copy: History,
  store: Pick<MillPacketStore, 'get'>) {
  fingerprint(settings)
  checkedChanges(copy.head, await history(wallet, settings, copy, store))
}

function prepare(settings: MillSettings, checkpoint: string, head: ReturnType<typeof readHead>, bytes: Buffer[], target: string) {
  const changes = checkedChanges(head, bytes)
  current(checkpoint, settings, head.root)

  const index = join(target, 'index.sqlite')
  const files = {
    witness: join(target, 'witness.sqlite'), archive: join(target, 'changes'),
    protection: { index, slot: settings.slot, checkpoint },
  }
  mkdirSync(target, { mode: 0o700 })
  try {
    mkdirSync(files.archive, { mode: 0o700 })
    closeSync(openSync(index, 'wx', 0o600))
    const db = new DatabaseSync(':memory:')
    try {
      db.prepare('ATTACH DATABASE ? AS catalogue').run(index)
      db.exec('BEGIN')
      createCatalogue(db, head.generation)
      const insert = db.prepare('INSERT INTO catalogue.changes VALUES (?, ?)')
      for (const { seq, digest } of changes) {
        const file = join(files.archive, digest)
        if (!existsSync(file)) writeFileSync(file, bytes[seq - 1], { flag: 'wx', mode: 0o600, flush: true })
        readMillChange(files, digest)
        insert.run(seq, digest)
      }
      db.exec('COMMIT')
    } finally { db.close() }
    return { files, settings }
  } catch (error) {
    rmSync(target, { recursive: true, force: true })
    throw error
  }
}
