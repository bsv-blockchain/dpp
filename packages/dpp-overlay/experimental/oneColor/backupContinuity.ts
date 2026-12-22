// Private recovery only. The holder's journal decides what to repair.
// No provider can supply its own mandate, discard a pending write, select
// a policy branch or authorise a token spend.
import { Utils, type WalletInterface } from '@bsv/sdk'
import { canonicalJson } from '../../../dpp-protocol/src/canonicalJson.js'
import { check, message, Refusal, utc, verifies } from '../../../dpp-protocol/experimental/oneColor/record.js'
import { openCopy } from './recovery.js'
import {
  BackupRecovery, BackupSession, fingerprint, fresh, indexLimit, isPacket, locate, openEntry, readIndex, sealEntry,
  type BackupStore, type BackupTarget, type BackupWallet, type Referee,
} from './freshness.js'
import {
  expectedHistory, pendingBytes, type BackupState, type Confirmation, type Pair,
  type Permit, type Replacement,
} from './backupJournal.js'

type Wallet = BackupWallet & Pick<WalletInterface, 'getPublicKey' | 'getNetwork'>
type Target = BackupTarget & { issuer: string }
type WriteWallet = Wallet & Pick<WalletInterface, 'encrypt'>

export interface ContinuityJournal {
  read(): BackupState
  staged(): Uint8Array | undefined
  advance(state: BackupState, packet?: Uint8Array): BackupState | Promise<BackupState>
  checkCurrent?(): Promise<void>
}

export type Replica = BackupStore & {
  // Compare the current tip and install only the missing encrypted suffix
  // and exact latest file in one transaction. Older files can be absent.
  install(slot: string, previous: string, suffix: Uint8Array[], file: Uint8Array): Promise<void>
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, i) => b[i] === item)

export function replacementProof(change: Replacement) {
  return message('replace-backup-provider', change.slot, Utils.toArray(canonicalJson({
    network: 'test', purpose: 'private-holder-copy', change,
  }), 'utf8'))
}

function scope(state: BackupState, sequence: number) {
  const history = expectedHistory(state)
  check(history.length > 0, 'missing-backup-index')
  return {
    slot: state.slot, sequence, providers: state.providers, referee: state.referee,
    revision: history.length, entry: history.at(-1)!,
  }
}

export function permitted(state: BackupState, holder: string, now: string): Pair {
  if (!state.replacement) return state.providers
  const { change, signature } = state.replacement.permit
  const { retiring, successor, mode, from, until } = change
  const expected = { ...scope(state, state.sequence - 1), retiring, successor, mode, from, until }
  check(canonicalJson(change) === canonicalJson(expected) && state.providers.includes(retiring) &&
    (mode === 'planned' || mode === 'lost'), 'wrong-replacement-scope')
  check(utc(from) && utc(until) && utc(now) && from <= now && now < until, 'replacement-expired')
  check(/^(02|03)[a-f0-9]{64}$/.test(successor) &&
    ![...state.providers, state.referee, holder].includes(successor), 'backup-role-conflict')
  check(/^(?:[a-f0-9]{2}){8,72}$/.test(signature) &&
    verifies(holder, replacementProof(change), Uint8Array.from(Utils.toArray(signature, 'hex'))), 'invalid-replacement-permit')
  const pair: Pair = [...state.providers]
  pair[pair.indexOf(retiring)] = successor
  return pair
}

function time(state: BackupState, now: string) {
  const since = state.replacement?.since ?? state.pending?.since ?? state.confirmed?.at
  check(utc(now) && (!since || now >= since), 'backup-clock-rollback')
  return now
}

export class BackupContinuity {
  private readonly services = new Map<string, Replica>()

  constructor(
    private readonly journal: ContinuityJournal,
    services: readonly Replica[],
    private readonly referee: Referee,
    private readonly now: () => string,
    private readonly maxAgeMs: number,
  ) {
    for (const service of services) {
      check(!this.services.has(service.identity), 'backup-role-conflict')
      this.services.set(service.identity, service)
    }
    check(Number.isSafeInteger(maxAgeMs) && maxAgeMs > 0, 'bad-backup-policy')
    check(journal.read().referee === referee.identity, 'wrong-backup-referee')
  }

  private store(id: string) {
    const service = this.services.get(id)
    check(service && service.identity === id, 'missing-backup-provider')
    return service
  }

  // The existing wallet path checks this before and after reading both
  // indexes, including when an earlier approval is still on screen.
  private readonly session = new BackupSession(async (slot, signers, history) => {
    await this.journal.checkCurrent?.()
    const state = this.journal.read()
    check(state.slot === slot && same([...state.providers, state.referee], signers) &&
      this.referee.identity === state.referee, 'backup-policy-changed')
    check(!state.replacement, 'replacement-pending')
    check(!state.pending, 'backup-pending')
    check(state.confirmed && (!history || same(history, state.confirmed.history)), 'backup-anchor-mismatch')
  })

  reader() {
    const { providers } = this.journal.read()
    return new BackupRecovery([this.store(providers[0]), this.store(providers[1])],
      this.referee, this.now, this.maxAgeMs, undefined, this.session)
  }

  private elapsed(state: BackupState, at: string) {
    const now = Date.parse(at)
    return {
      pendingMs: state.pending ? now - Date.parse(state.pending.since) : 0,
      replacementMs: state.replacement ? now - Date.parse(state.replacement.since) : 0,
      sinceInspectionMs: state.confirmed ? now - Date.parse(state.confirmed.at) : undefined,
    }
  }

  report() {
    const state = this.journal.read()
    return {
      confirmed: state.confirmed?.history.length ?? 0, expected: expectedHistory(state).length,
      pending: !!state.pending, replacing: !!state.replacement,
      ...this.elapsed(state, time(state, this.now())),
    }
  }

  async save(wallet: WriteWallet, target: Target, bytes: Uint8Array) {
    check(isPacket(bytes), 'invalid-copy')
    const file = Uint8Array.from(bytes)
    const state = this.journal.read()
    check(!state.pending && !state.replacement, 'backup-pending')
    await this.holder(wallet, target, state)
    const packet = fingerprint(file)
    if (packet === state.confirmed?.packet) return this.resume(wallet, target)
    const history = expectedHistory(state)
    check(history.length < indexLimit, 'backup-index-full')
    const copy = await openCopy(wallet, target.assetId, file)
    const entry = await sealEntry(wallet, state.slot, history.at(-1) ?? '', packet, copy)
    const pending = { since: time(state, this.now()), packet, entry: Utils.toHex(Array.from(entry)) }
    // The independent journal commits first, including the exact ciphertext.
    // Resuming never has to encrypt or sign a replacement passport.
    await this.journal.advance({ ...state, pending }, file)
    return this.resume(wallet, target)
  }

  // Only trusted wallet settings supply the candidate and the change
  // reviewed by the holder. A failed planned transfer can be renewed for
  // the same destination under a new, explicitly approved time window.
  proposal(retiring: string, successor: string, mode: Replacement['mode'], until: string): Replacement {
    const state = this.journal.read()
    return { ...scope(state, state.sequence), retiring, successor, mode, from: time(state, this.now()), until }
  }

  async replace(wallet: Wallet, target: Target, permit: Permit) {
    const state = this.journal.read()
    const replacement = { since: state.replacement?.since ?? time(state, this.now()), permit: structuredClone(permit) }
    const { change } = replacement.permit
    if (state.replacement) {
      const old = state.replacement.permit.change
      check(old.retiring === change.retiring && old.successor === change.successor, 'wrong-replacement-scope')
    }
    const holder = await this.holder(wallet, target, state)
    permitted({ ...state, sequence: state.sequence + 1, replacement }, holder, time(state, this.now()))
    check(change.successor !== target.issuer, 'backup-role-conflict')
    this.store(change.successor)
    await this.journal.advance({ ...state, replacement })
    return this.resume(wallet, target)
  }

  private async holder(wallet: Wallet, target: Target, state: BackupState) {
    check((await wallet.getNetwork({})).network === 'testnet', 'wrong-network')
    check(state.slot === await locate(wallet, target), 'wrong-backup-slot')
    const { publicKey } = await wallet.getPublicKey({ identityKey: true })
    check([...state.providers, state.referee].every(key => key !== publicKey && key !== target.issuer),
      'backup-role-conflict')
    return publicKey
  }

  private async file(state: BackupState, stores: Replica[], supplied?: Uint8Array) {
    const expected = state.pending?.packet ?? state.confirmed?.packet
    check(expected, 'missing-backup-index')
    const matches = (bytes?: Uint8Array): bytes is Uint8Array => isPacket(bytes) && fingerprint(bytes) === expected
    if (matches(supplied)) return Uint8Array.from(supplied)
    if (state.pending) {
      const staged = this.journal.staged()
      if (matches(staged)) return staged
    }
    for (const store of stores) {
      const file = await store.get(state.slot, expected).catch(() => undefined)
      if (matches(file)) return Uint8Array.from(file)
    }
    throw new Refusal('latest-backup-unavailable')
  }

  async resume(wallet: Wallet, target: Target, supplied?: Uint8Array) {
    const state = this.journal.read()
    const { slot, sequence, pending, replacement } = state
    const holder = await this.holder(wallet, target, state)
    const validate = async () => {
      await this.journal.checkCurrent?.()
      check(this.journal.read().sequence === sequence, 'backup-journal-changed')
      return permitted(state, holder, time(state, this.now()))
    }
    const providers = await validate()
    const history = expectedHistory(state)
    check(history.length > 0 && history.length <= indexLimit, 'missing-backup-index')
    const ids = [...providers]
    if (replacement?.permit.change.mode === 'planned') ids.push(replacement.permit.change.retiring)
    const stores = ids.map(id => this.store(id))
    const inspect = (store: Replica, i: number) => readIndex(store, slot, ids[i], this.now, this.maxAgeMs)
    const before = await Promise.all(stores.map(inspect))
    const previous = state.confirmed?.history.length ?? 0
    for (const [i, snapshot] of before.entries()) {
      check(snapshot.history.every((id, n) => id === history[n]), 'conflicting-backup-histories')
      // A new destination may start empty. Existing providers must still
      // attest to the complete last acknowledged prefix.
      check(!state.providers.includes(ids[i]) || snapshot.history.length >= previous, 'backup-history-behind')
    }

    const survivor = before.find((_, i) => state.providers.includes(ids[i]))!
    const entries = survivor.entries.slice(0, previous)
    if (pending) entries.push(pendingBytes(state))
    const index = await Promise.all(entries.map((bytes, i) => openEntry(wallet, slot, bytes, history[i - 1] ?? '')))
    const latest = index.at(-1)!
    const file = await this.file(state, stores, supplied)
    const copy = await openCopy(wallet, target.assetId, file)
    check(copy.checkpoint && latest.packet === fingerprint(file) && copy.recordId === latest.recordId &&
      canonicalJson(copy.checkpoint) === canonicalJson(latest.checkpoint), 'wrong-backup-checkpoint')

    // Restart from signed provider state, including after a reply was lost.
    // Refuse a different branch even if the service offers a longer one.
    for (const [i, store] of stores.entries()) {
      const seen = before[i].history
      const held = seen.length === history.length ? await store.get(slot, latest.packet) : undefined
      if (isPacket(held) && fingerprint(held) === latest.packet) continue
      await validate()
      fresh(before[i].at, this.now(), this.maxAgeMs)
      const suffix = entries.slice(seen.length).map(bytes => bytes.slice())
      await store.install(slot, seen.at(-1) ?? '', suffix, file.slice())
    }
    for (const store of stores) {
      const bytes = await store.get(slot, latest.packet)
      check(isPacket(bytes) && fingerprint(bytes) === latest.packet, 'unconfirmed-backup')
    }
    const after = await Promise.all(stores.map(inspect))
    await validate()
    const at = time(state, this.now())
    for (const answer of after) {
      fresh(answer.at, at, this.maxAgeMs)
      check(same(answer.history, history), 'backup-changed')
    }
    const confirmed: Confirmation = {
      at, history, packet: latest.packet, receipts: [after[0].receipt, after[1].receipt],
      ...this.elapsed(state, at),
      ...(after[2] && { overlap: after[2].receipt }),
    }
    await this.journal.advance({ sequence, slot, providers, referee: state.referee, confirmed })
    return { revision: history.length, entry: history.at(-1)! }
  }
}
