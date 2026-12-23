// Private, bounded testnet trial. The host supplies the trusted identities
// and wallet independently of the two services. Only the archive sees the
// encrypted journal records. The witness keeps the ordered digests.
import { existsSync } from 'node:fs'
import { Utils, type WalletInterface } from '@bsv/sdk'
import { canonicalJson } from '../../../dpp-protocol/src/canonicalJson.js'
import { check, message, PROTOCOL, utc, verifies } from '../../../dpp-protocol/experimental/oneColor/record.js'
import { permitted, type ContinuityJournal } from './backupContinuity.js'
import { BackupJournal, expectedHistory, pendingBytes, validateInspection, type BackupState, type Pair } from './backupJournal.js'
import {
  fingerprint, fresh, indexLimit, isPacket, locate, openEntry, verifyIndexReceipt, type BackupTarget, type BackupWallet,
} from './freshness.js'

type Holder = BackupWallet & Pick<WalletInterface, 'encrypt' | 'getPublicKey' | 'getNetwork'>
type Head = {
  read(location: string, challenge: string): Promise<{ history: string[], at: string, signature: Uint8Array }>
}
export type JournalArchive = Head & {
  get(location: string, digest: string): Promise<Uint8Array | undefined>
  staged(location: string, digest: string): Promise<Uint8Array | undefined>
  append(location: string, previous: string, frame: Uint8Array, packet?: Uint8Array): Promise<void>
}
export type JournalWitness = Head & {
  append(location: string, previous: string, digest: string): Promise<void>
}
export type JournalCheckpoint = { sequence: number, digest: string }
export type JournalSettings = {
  pins: { holder: string, providers: Pair, referee: string, archive: string, witness: string }
  archive: JournalArchive
  witness: JournalWitness
  minimum?: JournalCheckpoint
  // A separate holder device may make checkpoint retention mandatory.
  retention?: {
    checkCurrent(): Promise<void>
    retain(checkpoint: JournalCheckpoint): Promise<void>
  }
  now(): string
  maxAgeMs: number
}

const limit = 128
const encode = (data: unknown) => Utils.toArray(canonicalJson(data), 'utf8')
const equal = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b)
const validFrame = (bytes?: Uint8Array): bytes is Uint8Array => isPacket(bytes) && bytes.length <= 32 * 1024

export function journalProof(location: string, history: string[], challenge: string, at: string) {
  return message('device-journal', location, encode({ network: 'test', location, history, challenge, at }))
}

// Recheck historical receipts at their recorded time. A pending replacement
// still needs an unexpired holder permit when the host actually resumes it.
async function verifyStep(wallet: Holder, holder: string, last: BackupState, next: BackupState) {
  validateInspection(next)
  const sequence = last.sequence + 1
  const { slot, referee } = last
  const history = expectedHistory(last)
  const priorTime = last.replacement?.permit.change.from ?? last.pending?.since ?? last.confirmed?.at ?? ''
  const invalid = 'invalid-journal-step'
  if (next.replacement) {
    const replacement = next.replacement
    const old = last.replacement?.permit.change
    const { change } = replacement.permit
    check(equal(next, { ...last, sequence, replacement }) && change.from >= priorTime &&
      (!old || (change.retiring === old.retiring && change.successor === old.successor)) &&
      utc(replacement.since) && (last.replacement ? replacement.since === last.replacement.since :
        replacement.since >= change.from && replacement.since < change.until), invalid)
    permitted(next, holder, change.from)
  } else if (next.pending) {
    const pending = next.pending
    check(!last.pending && !last.replacement && equal(next, { ...last, sequence, pending }) &&
      history.length < indexLimit && utc(pending.since) && pending.since >= priorTime, invalid)
    const entry = await openEntry(wallet, slot, pendingBytes(next), history.at(-1) ?? '')
    check(entry.packet === pending.packet, invalid)
  } else {
    const { confirmed } = next
    check(confirmed && confirmed.at >= priorTime && equal(confirmed.history, history) &&
      confirmed.packet === (last.pending?.packet ?? last.confirmed?.packet), invalid)
    const providers = permitted(last, holder, confirmed.at)
    check(equal(next, { sequence, slot, referee, providers, confirmed }), invalid)
    const change = last.replacement?.permit.change
    if (change?.mode === 'planned') {
      const receipt = confirmed.overlap
      check(receipt && utc(receipt.at) && receipt.at <= confirmed.at, invalid)
      verifyIndexReceipt(slot, history, receipt, change.retiring)
    } else check(!confirmed.overlap, invalid)
  }
}

export class DeviceJournal implements ContinuityJournal {
  private local!: BackupJournal
  private history: string[] = []
  private current!: BackupState
  private changed = false

  private constructor(
    private readonly wallet: Holder,
    private readonly settings: JournalSettings,
    private readonly location: string,
    private readonly reserved: string[],
  ) {}

  // Recovery never treats a failed lookup or an empty result as enrolment.
  static async open(
    file: string, wallet: Holder, target: BackupTarget & { issuer: string }, settings: JournalSettings,
    mode: 'recover' | 'enrol' | 'finish-interrupted-append' = 'recover',
  ) {
    const pins = structuredClone(settings.pins)
    const { holder, providers, referee, archive, witness } = pins
    const reserved = [holder, target.issuer, referee, archive, witness]
    const keys = [...reserved, ...providers]
    check(keys.every(key => /^(02|03)[a-f0-9]{64}$/.test(key)) && new Set(keys).size === 7 &&
      providers.length === 2, 'journal-role-conflict')
    check(Number.isSafeInteger(settings.maxAgeMs) && settings.maxAgeMs > 0, 'bad-backup-policy')
    check((await wallet.getNetwork({})).network === 'testnet', 'wrong-network')
    check((await wallet.getPublicKey({ identityKey: true })).publicKey === holder, 'wrong-journal-holder')
    const slot = await locate(wallet, target)
    const { hmac } = await wallet.createHmac({
      protocolID: PROTOCOL, keyID: 'device journal location', counterparty: 'self',
      data: encode({ network: 'test', slot, issuer: target.issuer, pins }),
    })
    const initial = { sequence: 1, slot, providers, referee }
    const journal = new DeviceJournal(wallet, { ...settings, pins, minimum: structuredClone(settings.minimum) },
      Utils.toHex(hmac), reserved)
    await journal.settings.retention?.checkCurrent()
    const [stored, witnessed] = await journal.heads()
    if (mode === 'enrol') {
      check(!existsSync(file) && !stored.length && !witnessed.length && !settings.minimum, 'journal-already-exists')
      await journal.publish(initial)
      journal.local = new BackupJournal(file, initial)
    } else {
      await journal.recover(file, initial, stored, witnessed, mode === 'finish-interrupted-append')
    }
    return journal
  }

  private async recover(file: string, initial: BackupState, stored: string[], witnessed: string[], repairing: boolean) {
    check(stored.length && witnessed.length, 'missing-independent-journal')
    check(stored.length === witnessed.length + (repairing ? 1 : 0) &&
      witnessed.every((digest, i) => stored[i] === digest), 'independent-journal-disagreement')
    const states: BackupState[] = []
    for (const [i, digest] of stored.entries()) {
      const frame = await this.frame(digest)
      const previous = stored[i - 1] ?? ''
      const { plaintext } = await this.wallet.decrypt({ ...this.protection(), ciphertext: Array.from(frame) })
      const raw = Utils.toUTF8(plaintext)
      const state: BackupState = JSON.parse(raw).state
      check(canonicalJson({ version: 1, previous, state }) === raw, 'broken-device-journal')
      if (i === 0) check(equal(initial, state), 'wrong-journal-enrolment')
      else await this.validate(states[i - 1], state)
      states.push(state)
    }
    const latest = states.at(-1)!
    const packet = latest.pending ? await this.staging(stored.at(-1)!, latest) : undefined
    await this.expect(stored, witnessed)
    let local: BackupJournal | undefined
    try {
      if (existsSync(file)) {
        local = new BackupJournal(file)
        local.requirePrefix(states)
      }
      if (repairing) {
        await this.settings.witness.append(this.location, witnessed.at(-1)!, stored.at(-1)!)
        await this.expect(stored)
      }
      await this.retain(stored)
      local ??= new BackupJournal(file, initial)
      local.catchUp(states, packet)
      this.history = stored
      this.current = latest
      this.local = local
    } catch (error) {
      local?.close()
      throw error
    }
  }

  private protection() {
    return { protocolID: PROTOCOL, keyID: 'device journal ' + this.location, counterparty: 'self' as const }
  }

  private async validate(last: BackupState, next: BackupState) {
    const candidate = next.replacement?.permit.change.successor
    check(!candidate || !this.reserved.includes(candidate), 'journal-role-conflict')
    await verifyStep(this.wallet, this.settings.pins.holder, last, next)
    this.checkTime(next)
  }

  private checkTime(state: BackupState) {
    const now = this.settings.now()
    const last = state.replacement?.since ?? state.pending?.since ?? state.confirmed?.at
    check(utc(now) && (!last || last <= now) && (!state.replacement ||
      state.replacement.permit.change.from <= now), 'backup-clock-rollback')
  }

  private async heads(expected?: [string[], string[]]) {
    check(!this.changed, 'independent-journal-changed')
    const { archive, witness, pins, now, maxAgeMs, minimum } = this.settings
    const read = async (service: Head, identity: string, index: number) => {
      const challenge = crypto.randomUUID()
      const { history, at, signature } = await service.read(this.location, challenge)
      check(Array.isArray(history) && history.length <= limit && history.every(id =>
        typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)), 'invalid-journal-history')
      const entries = history.slice()
      check(signature instanceof Uint8Array && signature.length <= 72 &&
        verifies(identity, journalProof(this.location, entries, challenge, at), signature), 'invalid-journal-receipt')
      // Remember a signed change even if the other service is offline.
      // A later retry must reopen and verify the changed history.
      if (expected && !equal(expected[index], entries)) this.changed = true
      if (minimum) check(Number.isSafeInteger(minimum.sequence) && minimum.sequence > 0 && minimum.sequence <= limit &&
        typeof minimum.digest === 'string' && /^[0-9a-f]{64}$/.test(minimum.digest) &&
        entries[minimum.sequence - 1] === minimum.digest, 'journal-behind-checkpoint')
      return { entries, at }
    }
    const answers = await Promise.allSettled([read(archive, pins.archive, 0), read(witness, pins.witness, 1)])
    check(!this.changed, 'independent-journal-changed')
    await this.settings.retention?.checkCurrent()
    const time = now()
    return answers.map(answer => {
      if (answer.status === 'rejected') throw answer.reason
      fresh(answer.value.at, time, maxAgeMs)
      return answer.value.entries
    })
  }

  private async expect(archive: string[], witness = archive) {
    await this.heads([archive, witness])
  }

  private async retain(history: string[]) {
    const { retention, minimum } = this.settings
    if (!retention || minimum?.sequence === history.length) return
    const checkpoint = { sequence: history.length, digest: history.at(-1)! }
    await retention.retain({ ...checkpoint })
    this.settings.minimum = checkpoint
    await this.expect(history)
  }

  private async frame(digest: string) {
    const bytes = await this.settings.archive.get(this.location, digest)
    check(validFrame(bytes) && fingerprint(bytes) === digest, 'missing-journal-record')
    return Uint8Array.from(bytes)
  }

  private async staging(digest: string, state: BackupState) {
    const file = await this.settings.archive.staged(this.location, digest)
    if (file === undefined) return
    check(isPacket(file) && fingerprint(file) === state.pending?.packet, 'wrong-staged-copy')
    return Uint8Array.from(file)
  }

  // The archive commits first. The witness records only digests. The caller
  // cannot write to a provider until both fresh readbacks have succeeded.
  private async publish(state: BackupState, packet?: Uint8Array) {
    check(state.sequence === this.history.length + 1, 'backup-journal-changed')
    // Leave room for the confirmation of a pending save or replacement.
    check(state.sequence + (state.pending || state.replacement ? 1 : 0) <= limit, 'device-journal-full')
    const previous = this.history.at(-1) ?? ''
    const { ciphertext } = await this.wallet.encrypt({
      ...this.protection(), plaintext: encode({ version: 1, previous, state }),
    })
    const frame = Uint8Array.from(ciphertext)
    check(validFrame(frame), 'oversized-journal-record')
    const digest = fingerprint(frame)
    const next = [...this.history, digest]
    const { archive, witness } = this.settings
    await archive.append(this.location, previous, frame, packet?.slice())
    await this.frame(digest)
    if (packet) check(await this.staging(digest, state), 'missing-staged-copy')
    await this.expect(next, this.history)
    await witness.append(this.location, previous, digest)
    await this.expect(next)
    await this.retain(next)
    this.history = next
    this.current = state
  }

  close() { this.local.close() }

  checkpoint() {
    return { sequence: this.history.length, digest: this.history.at(-1)! }
  }

  read() {
    const state = this.local.read()
    check(equal(state, this.current), 'backup-journal-changed')
    return state
  }

  staged() { return this.local.staged() }

  async checkCurrent() {
    await this.expect(this.history)
    this.checkTime(this.read())
  }

  async advance(state: BackupState, packet?: Uint8Array) {
    const update = structuredClone(state)
    const file = packet?.slice()
    await this.checkCurrent()
    const next = { ...update, sequence: update.sequence + 1 }
    check(update.sequence === this.history.length, 'backup-journal-changed')
    await this.validate(this.current, next)
    const staged = next.pending ? file ?? this.staged() : undefined
    if (next.pending && !this.current.pending) check(staged, 'missing-staged-copy')
    if (staged) check(isPacket(staged) && fingerprint(staged) === next.pending?.packet, 'wrong-staged-copy')
    await this.publish(next, staged)
    return this.local.advance(update, file)
  }
}
