// Private, bounded recovery trial for a single holder and General passport.
// The wallet obtains all three identities independently of the providers.
import { Utils, type WalletInterface } from '@bsv/sdk'
import { canonicalJson } from '../../../dpp-protocol/src/canonicalJson.js'
import { check, digest, message, PROTOCOL, Refusal, utc, verifies } from '../../../dpp-protocol/experimental/oneColor/record.js'
import type { Expectations } from '../../../dpp-protocol/experimental/oneColor/reader.js'
import type { PublisherCheckpoint } from './authority.js'
import { checkedCheckpoint, openCopy, type HolderCopy } from './recovery.js'

export type BackupWallet = Pick<WalletInterface, 'createHmac' | 'decrypt'>
export type BackupTarget = Pick<Expectations, 'assetId' | 'passportId'>
type Receipt = { at: string, signature: Uint8Array }
type Entry = {
  previous: string
  packet: string
  recordId: string
  checkpoint: PublisherCheckpoint
}
export type Dispute = BackupTarget & Entry & { entry: string }
export type BackupAnchor = { revision: number, entry: string }
export type BackupStore = {
  identity: string
  read(slot: string, challenge: string): Promise<Receipt & { index: Uint8Array[] }>
  get(slot: string, packet: string): Promise<Uint8Array | undefined>
  append(slot: string, previous: string, entry: Uint8Array, bytes: Uint8Array): Promise<void>
}
export type Referee = {
  identity: string
  reaffirm(dispute: Dispute, challenge: string): Promise<Receipt | undefined>
}

export const indexLimit = 32
const encode = (value: unknown) => Utils.toArray(canonicalJson(value), 'utf8')
export const fingerprint = (bytes: Uint8Array) => digest(Array.from(bytes))
const isDigest = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
export const isPacket = (bytes?: Uint8Array): bytes is Uint8Array =>
  bytes instanceof Uint8Array && bytes.length > 0 && bytes.length <= 512 * 1024

// The private stores see an opaque slot, encrypted entries and encrypted
// packets. A fresh installation derives the same slot with its own wallet.
export async function locate(wallet: BackupWallet, { assetId, passportId }: BackupTarget) {
  const { hmac } = await wallet.createHmac({
    protocolID: PROTOCOL, keyID: 'backup slot', counterparty: 'self',
    data: encode({ network: 'test', assetId, passportId }),
  })
  return Utils.toHex(hmac)
}
const protection = (slot: string) => ({
  protocolID: PROTOCOL, keyID: 'backup index ' + slot, counterparty: 'self' as const,
})

export function indexProof(slot: string, history: string[], challenge: string, at: string) {
  return message('backup-index', slot, encode({ network: 'test', slot, history, challenge, at }))
}

export function reaffirmationProof(dispute: Dispute, challenge: string, at: string) {
  return message('publisher-reconciliation', dispute.entry, encode({
    network: 'test', decision: 'reaffirm-retained-prefix', dispute, challenge, at,
  }))
}

export function fresh(at: string, now: string, maxAgeMs: number) {
  check(utc(at) && utc(now) && at <= now && Date.parse(now) - Date.parse(at) <= maxAgeMs, 'stale-backup-evidence')
}

export async function openEntry(wallet: BackupWallet, slot: string, bytes: Uint8Array, previous: string): Promise<Entry> {
  const { plaintext } = await wallet.decrypt({ ...protection(slot), ciphertext: Array.from(bytes) })
  const raw = Utils.toUTF8(plaintext)
  const { packet, recordId, checkpoint } = JSON.parse(raw)
  const entry = { previous, packet, recordId, checkpoint: checkedCheckpoint(checkpoint) }
  check(isDigest(packet) && /^[0-9a-f]{64}:[01]$/.test(recordId) && canonicalJson(entry) === raw, 'broken-backup-chain')
  return entry
}

export async function sealEntry(
  wallet: Pick<WalletInterface, 'encrypt'>, slot: string, previous: string, packet: string, copy: HolderCopy,
) {
  const { recordId, checkpoint } = copy
  check(checkpoint, 'missing-publisher-checkpoint')
  const entry: Entry = { previous, packet, recordId, checkpoint }
  const { ciphertext } = await wallet.encrypt({ ...protection(slot), plaintext: encode(entry) })
  return Uint8Array.from(ciphertext)
}

export type IndexReceipt = { signer: string, challenge: string, at: string, signature: string }

export function verifyIndexReceipt(slot: string, history: string[], receipt: IndexReceipt, signer: string) {
  const { challenge, at, signature } = receipt
  check(receipt.signer === signer && /^(?:[0-9a-f]{2}){8,72}$/.test(signature) &&
    verifies(signer, indexProof(slot, history, challenge, at), Uint8Array.from(Utils.toArray(signature, 'hex'))),
  'invalid-backup-receipt')
}

export async function readIndex(store: BackupStore, slot: string, signer: string, now: () => string, maxAgeMs: number) {
  const challenge = crypto.randomUUID()
  const { index, at, signature } = await store.read(slot, challenge)
  check(Array.isArray(index) && index.length <= indexLimit &&
    index.every(e => e instanceof Uint8Array && e.length > 0 && e.length <= 4096), 'invalid-backup-index')
  const entries = index.map(e => Uint8Array.from(e))
  const history = entries.map(fingerprint)
  check(signature instanceof Uint8Array && signature.length <= 72, 'invalid-backup-receipt')
  const receipt = { signer, challenge, at, signature: Utils.toHex(Array.from(signature)) }
  verifyIndexReceipt(slot, history, receipt, signer)
  fresh(at, now(), maxAgeMs)
  return { entries, history, at, receipt }
}

export type Selection = {
  backups: BackupRecovery
  copy: HolderCopy
  report: { revision: number, supplied: 'outdated' | 'current' | 'missing', disputes: number }
  confirm(): Promise<PublisherCheckpoint[]>
}

// A trusted host keeps this state across changes to its approved pair.
// Every guarded read checks the current signer list against the same log.
export class BackupSession {
  slot?: string
  seen: string[] = []
  conflict = false
  readonly unlisted = new Set<string>()
  constructor(readonly guard?: (slot: string, signers: readonly string[], history?: string[]) => void | Promise<void>) {}
}

/** One verifier per holder and deployment. Both pinned histories must
 * agree. Either store or the holder can supply the matching ciphertext. */
export class BackupRecovery {
  readonly signers: readonly string[]
  private readonly anchor?: BackupAnchor

  constructor(
    private readonly stores: readonly [BackupStore, BackupStore],
    private readonly referee: Referee,
    private readonly now: () => string,
    private readonly maxAgeMs: number,
    anchor?: BackupAnchor,
    private readonly session = new BackupSession(),
  ) {
    check(Number.isSafeInteger(maxAgeMs) && maxAgeMs > 0, 'bad-backup-policy')
    this.signers = Object.freeze([...stores.map(store => store.identity), referee.identity])
    check(new Set(this.signers).size === 3 && this.signers.every(k => /^(02|03)[0-9a-f]{64}$/.test(k)),
      'backup-role-conflict')
    if (anchor) {
      check(isDigest(anchor.entry) && Number.isSafeInteger(anchor.revision) && anchor.revision > 0 &&
        anchor.revision <= indexLimit, 'invalid-backup-anchor')
      this.anchor = { ...anchor }
    }
  }

  samePolicy(other?: BackupRecovery) {
    return this === other || (!!this.session.guard && this.session === other?.session)
  }

  private async agreed(slot: string) {
    const session = this.session
    await session.guard?.(slot, this.signers)
    check(!session.slot || session.slot === slot, 'wrong-backup-slot')
    session.slot = slot
    check(!session.conflict, 'conflicting-backup-histories')
    const answers = await Promise.allSettled(this.stores.map((store, i) =>
      readIndex(store, slot, this.signers[i], this.now, this.maxAgeMs)))
    // Remember even a lone signed extension. A missing reply followed by
    // two older answers must never remove a dispute we have already seen.
    for (const answer of answers) {
      if (answer.status !== 'fulfilled') continue
      const { history } = answer.value
      if (history.some((id, i) => i < session.seen.length && session.seen[i] !== id)) session.conflict = true
      if (history.length > session.seen.length) session.seen = history
    }
    check(!session.conflict, 'conflicting-backup-histories')
    const [left, right] = answers
    if (left.status === 'rejected') throw left.reason
    if (right.status === 'rejected') throw right.reason
    for (const { value } of [left, right]) check(value.history.length === session.seen.length, 'backup-history-behind')
    if (this.anchor) {
      check(session.seen[this.anchor.revision - 1] === this.anchor.entry, 'backup-anchor-mismatch')
    }
    await session.guard?.(slot, this.signers, session.seen)
    for (const { value } of [left, right]) fresh(value.at, this.now(), this.maxAgeMs)
    return left.value
  }

  private async verifiedIndex(wallet: BackupWallet, slot: string) {
    const { entries, history } = await this.agreed(slot)
    const index = await Promise.all(entries.map((bytes, i) => openEntry(wallet, slot, bytes, history[i - 1] ?? '')))
    for (const entry of index) this.session.unlisted.delete(entry.packet)
    return { history, index }
  }

  // Acknowledge only after reading the exact bytes and the appended index
  // back from both stores. A partial write can require operator repair.
  async retain(wallet: BackupWallet & Pick<WalletInterface, 'encrypt'>, target: BackupTarget, bytes: Uint8Array) {
    check(!this.session.guard, 'use-backup-journal')
    check(isPacket(bytes), 'invalid-copy')
    const packet = Uint8Array.from(bytes)
    const copy = await openCopy(wallet, target.assetId, packet)
    check(copy.checkpoint, 'missing-publisher-checkpoint')
    const slot = await locate(wallet, target)
    const { history } = await this.verifiedIndex(wallet, slot)
    check(history.length < indexLimit, 'backup-index-full')
    const previous = history.at(-1) ?? ''
    const expected = fingerprint(packet)
    check(!this.session.unlisted.size || this.session.unlisted.has(expected), 'unlisted-backup')
    const ciphertext = await sealEntry(wallet, slot, previous, expected, copy)
    const id = fingerprint(ciphertext)
    await Promise.all(this.stores.map(store => store.append(slot, previous, ciphertext.slice(), packet.slice())))
    const saved = await this.agreed(slot)
    check(saved.history.at(-1) === id, 'unconfirmed-backup')
    for (const store of this.stores) {
      const bytes = await store.get(slot, expected)
      check(isPacket(bytes) && fingerprint(bytes) === expected, 'unconfirmed-backup')
    }
    return { revision: saved.history.length, entry: id }
  }

  private async fetch(slot: string, expected: string) {
    for (const store of this.stores) {
      const found = await store.get(slot, expected).catch(() => undefined)
      if (!isPacket(found)) continue
      const bytes = Uint8Array.from(found)
      if (fingerprint(bytes) === expected) return bytes
    }
    throw new Refusal('latest-backup-unavailable')
  }

  async select(wallet: BackupWallet, target: BackupTarget, supplied: Uint8Array): Promise<Selection> {
    const { assetId, passportId } = target
    const slot = await locate(wallet, target)
    const { index, history } = await this.verifiedIndex(wallet, slot)
    check(!supplied.length || isPacket(supplied), 'invalid-copy')
    const hint = supplied.length ? Uint8Array.from(supplied) : undefined
    const id = hint ? fingerprint(hint) : ''
    // An unlisted local packet could be newer than BOTH returned histories.
    if (hint && !index.some(e => e.packet === id)) {
      const local = await openCopy(wallet, assetId, hint)
      if (local.checkpoint) this.session.unlisted.add(id)
      throw new Refusal('unlisted-backup')
    }
    check(!this.session.unlisted.size, 'unlisted-backup')
    check(history.length, 'missing-backup-index')
    const latest = index.at(-1)!
    const match = hint && id === latest.packet
    const bytes = match ? hint : await this.fetch(slot, latest.packet)
    const copy = await openCopy(wallet, assetId, bytes)
    check(copy.recordId === latest.recordId && copy.checkpoint &&
      canonicalJson(copy.checkpoint) === canonicalJson(latest.checkpoint), 'wrong-backup-checkpoint')

    // Keep each earlier dispute in scope even if someone appends a clean
    // copy of the same output. A ruling can only reaffirm the saved prefix.
    const disputes = index.flatMap((entry, i) => entry.checkpoint.disputed
      ? [{ ...entry, assetId, passportId, entry: history[i] }] : [])
    const report: Selection['report'] = {
      revision: history.length, disputes: disputes.length,
      supplied: match ? 'current' : hint ? 'outdated' : 'missing',
    }
    const confirm = async () => {
      const decisions = await Promise.all(disputes.map(async dispute => {
        const challenge = crypto.randomUUID()
        const verdict = await this.referee.reaffirm(structuredClone(dispute), challenge)
        check(verdict, 'publisher-reconciliation-required')
        const { signature, at } = verdict
        check(signature.length <= 72 && verifies(this.signers[2], reaffirmationProof(dispute, challenge, at), signature),
          'invalid-publisher-resolution')
        return at
      }))
      const current = await this.agreed(slot)
      check(current.history.at(-1) === history.at(-1), 'backup-changed')
      check(!this.session.unlisted.size, 'unlisted-backup')
      for (const at of decisions) fresh(at, this.now(), this.maxAgeMs)
      // Keep every original dispute flag even when the authority agrees.
      return index.map(e => ({ ...e.checkpoint }))
    }
    return { backups: this, copy, report, confirm }
  }
}
