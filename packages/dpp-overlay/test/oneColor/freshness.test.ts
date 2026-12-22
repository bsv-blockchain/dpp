import { PrivateKey } from '@bsv/sdk'
import { expect, it, vi } from 'vitest'
import { canonicalJson } from '../../../dpp-protocol/src/canonicalJson.js'
import { policyDigest } from '../../../dpp-protocol/src/publisherPolicy.js'
import { at } from '../../../dpp-protocol/test/oneColor/appointments.js'
import { identity, publisher, receiver, sign } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import {
  BackupRecovery, fingerprint, indexProof, type BackupStore, type Dispute,
} from '../../experimental/oneColor/freshness.js'
import { openCopy, sealCopy } from '../../experimental/oneColor/recovery.js'
import { referee } from './referee.js'
import { scenario } from './authorityScenario.js'
import { cleanup, propose } from './recoveryScenario.js'

// Independent, private in-memory stores. Keep the index available even
// when a packet is missing, or deliberately simulate a lagging replica.
function storage(now: () => string) {
  const key = PrivateKey.fromRandom()
  const state = {
    index: [] as Uint8Array[], packets: new Map<string, Uint8Array>(), online: true,
    slot: '', time: '', replay: '', challenges: [] as string[],
  }
  const service: BackupStore = {
    identity: identity(key),
    async read(slot, challenge) {
      if (!state.online) throw new Error('store-offline')
      state.challenges.push(challenge)
      const index = slot === state.slot ? state.index.map(entry => entry.slice()) : []
      const at = state.time || now()
      const signature = await sign(key, indexProof(slot, index.map(fingerprint), state.replay || challenge, at))
      return { index, at, signature }
    },
    async append(slot, previous, entry, bytes) {
      if (!state.slot) state.slot = slot
      expect(slot).toBe(state.slot)
      const tip = state.index.at(-1)
      if (previous !== (tip ? fingerprint(tip) : '')) throw new Error('stale-write')
      state.packets.set(fingerprint(bytes), bytes.slice())
      state.index.push(entry.slice())
    },
    async get(slot, digest) {
      return slot === state.slot ? state.packets.get(digest)?.slice() : undefined
    },
  }
  return { key, service, state }
}

async function trial(conflict: 'policy' | 'observation' = 'policy') {
  const s = await scenario()
  const { f, empty, live, mandate, rotate } = s
  const now = () => live.time
  const a = storage(now)
  const b = storage(now)
  const judge = referee(now)
  const newReader = () => new BackupRecovery([a.service, b.service], judge.service, now, 60_000)
  const writer = newReader()
  const original = await empty()
  const { copy } = await original.restore()
  const wallet = original.wallet.wallet
  const clean = original.authority.checkpoint()
  const prior = await sealCopy(wallet, f.asset, { ...copy, checkpoint: clean })
  expect(await writer.retain(wallet, f.trust, prior)).toMatchObject({ revision: 1 })

  // Two genuinely signed policy branches, no intervening token spend.
  const accepted = mandate.chain.pop()!
  rotate({ retire: identity(publisher) }, at(10, '30'))
  live.online = true
  const alternative = mandate.chain[1]
  if (conflict === 'policy') {
    live.digest = policyDigest(alternative)
    await expect(original.authority.forApproval()).rejects.toThrow('conflicting-publisher-policy')
  } else {
    mandate.chain[1] = accepted
    const saved = s.archive.get(s.transfer)!
    const changed = await s.sign(f.trust, { recordId: s.transfer }, {
      ...mandate.observed[s.transfer], at: at(10, '08'),
    })
    s.archive.set(s.transfer, JSON.stringify(changed))
    await expect(original.authority.recover(await f.b.lookup(), f.headers)).rejects.toThrow('conflicting-publisher-observation')
    s.archive.set(s.transfer, saved)
  }
  const disputed = original.authority.checkpoint()
  expect(disputed).toEqual({ ...clean, disputed: true })
  const latest = await sealCopy(wallet, f.asset, { ...copy, checkpoint: disputed })
  const receipt = await writer.retain(wallet, f.trust, latest)
  expect(receipt.revision).toBe(2)
  mandate.chain[1] = accepted
  live.digest = policyDigest(accepted)
  // Simulate the referee independently choosing this exact retained
  // prefix. No request from the new wallet is sufficient for approval.
  const decision: Dispute = {
    entry: receipt.entry, previous: fingerprint(a.state.index[0]), recordId: copy.recordId,
    assetId: f.asset, passportId: f.trust.passportId, checkpoint: disputed, packet: fingerprint(latest),
  }
  const approve = () => judge.state.approved.add(canonicalJson(decision))
  const closing = cleanup.indexOf(original.wallet.close)
  expect(closing).toBeGreaterThanOrEqual(0)
  cleanup.splice(closing, 1)
  await original.wallet.close()

  async function fresh(hint = prior) {
    const { wallet, source, authority } = await empty()
    const backups = newReader()
    const restore = () => wallet.restore(hint, { ...source, backups })
    return { wallet, source, authority, backups, restore }
  }
  return { ...s, a, b, judge, fresh, approve, decision, prior, latest, newReader, alternative, accepted, receipt }
}

it('finds a later dispute on the same unspent output and restores only after an independent ruling', async () => {
  const { a, b, f, fresh, approve, prior, latest, judge, decision, live } = await trial()
  const { wallet, restore, backups } = await fresh()
  const old = await openCopy(wallet.wallet, f.asset, prior)
  const current = await openCopy(wallet.wallet, f.asset, latest)
  expect(old.recordId).toBe(current.recordId)
  expect(old.checkpoint?.disputed).toBe(false)
  expect(current.checkpoint?.disputed).toBe(true)
  expect(a.state.slot).toBe(b.state.slot)
  expect(a.state.slot).toMatch(/^[0-9a-f]{64}$/)
  a.state.packets.clear()
  b.state.packets.delete(fingerprint(prior))
  const selection = await backups.select(wallet.wallet, f.trust, prior)
  expect(selection.report).toEqual({ revision: 2, supplied: 'outdated', disputes: 1 })
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  expect(judge.state.requests).toEqual([decision])
  expect(wallet.host.prompts).toEqual([])
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  approve()
  live.online = false
  const recovered = await restore()
  expect(recovered.copy).toEqual(current)
  expect(recovered.backup).toEqual(selection.report)
  expect((await wallet.inventory()).outputs.map(o => o.outpoint)).toEqual([current.recordId.replace(':', '.')])
  expect(wallet.host.prompts.map(p => p.approval)).toEqual(['restore'])
  expect(judge.state.requests.length).toBe(4)
  expect(new Set(judge.state.challenges).size).toBe(4)
  expect(wallet.submissions()).toBe(0)
  live.online = true
  const held = await propose(f, wallet, 11, current.custody)
  expect(held.recordId).not.toBe(current.recordId)
  expect(wallet.host.prompts.map(p => p.approval)).toEqual(['restore', 'hold'])
  expect(wallet.submissions()).toBe(0)
})

it('needs no local file and can use a matching local copy when both remote files are gone', async () => {
  const { a, b, fresh, approve, latest } = await trial()
  approve()
  const empty = await fresh(new Uint8Array())
  expect((await empty.restore()).backup?.supplied).toBe('missing')
  a.state.packets.clear()
  b.state.packets.clear()
  const current = await fresh(latest)
  expect((await current.restore()).backup?.supplied).toBe('current')
})

it('never falls back to a genuine older backup when the current file is missing or corrupt', async () => {
  const { a, b, approve, fresh, prior, latest } = await trial()
  approve()
  const { restore, wallet } = await fresh()
  a.state.packets.delete(fingerprint(latest))
  b.state.packets.set(fingerprint(latest), prior)
  await expect(restore()).rejects.toThrow('latest-backup-unavailable')
  expect(wallet.host.prompts).toEqual([])
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  a.state.packets.set(fingerprint(latest), latest)
  expect((await restore()).backup?.revision).toBe(2)
})

it('remembers a signed extension through an outage and only accepts catch-up in the same direction', async () => {
  const { a, b, fresh, approve } = await trial()
  const { restore, wallet } = await fresh()
  approve()
  const tip = b.state.index.pop()!
  b.state.online = false
  await expect(restore()).rejects.toThrow('store-offline')
  b.state.online = true
  await expect(restore()).rejects.toThrow('backup-history-behind')
  a.state.index.pop()
  await expect(restore()).rejects.toThrow('backup-history-behind')
  expect(wallet.host.prompts).toEqual([])
  a.state.index.push(tip)
  b.state.index.push(tip)
  expect((await restore()).backup?.revision).toBe(2)
})

it('detects two services rolling back together with a separately retained anchor or a newer local file', async () => {
  const { a, b, judge, live, receipt, latest, prior, f, newReader, fresh } = await trial()
  for (const store of [a, b]) store.state.index.pop()
  const newer = await fresh(latest)
  await expect(newer.restore()).rejects.toThrow('unlisted-backup')
  const { wallet, source } = await fresh()
  const backups = new BackupRecovery([a.service, b.service], judge.service, () => live.time, 60_000, receipt)
  await expect(wallet.restore(prior, { ...source, backups })).rejects.toThrow('backup-anchor-mismatch')
  expect(wallet.host.prompts).toEqual([])
  // The precise limit of this trial. An entirely new reader with neither
  // clue cannot distinguish this rollback from a genuine one-entry history.
  const blind = await newReader().select(wallet.wallet, f.trust, prior)
  expect(blind.report).toEqual({ revision: 1, disputes: 0, supplied: 'current' })
})

it('blocks diverging signed histories even after both services switch back to the earlier answer', async () => {
  const { a, b, fresh, approve, judge } = await trial()
  const { wallet, restore } = await fresh()
  approve()
  b.state.index[1] = b.state.index[0]
  await expect(restore()).rejects.toThrow('conflicting-backup-histories')
  b.state.index = a.state.index.slice()
  await expect(restore()).rejects.toThrow('conflicting-backup-histories')
  expect(judge.state.requests).toEqual([])
  expect(wallet.host.prompts).toEqual([])
})

it('checks the wallet-encrypted predecessor even if both stores omit or reorder an entry', async () => {
  const { a, b, fresh, latest } = await trial()
  for (const store of [a, b]) store.state.index.shift()
  const { wallet, restore } = await fresh(latest)
  await expect(restore()).rejects.toThrow('broken-backup-chain')
  expect(wallet.host.prompts).toEqual([])
})

it('rejects stale, future and replayed storage receipts and cannot count one identity twice', async () => {
  const { a, b, judge, fresh, newReader, live, pins, prior } = await trial()
  const { wallet, source, restore } = await fresh()
  expect(() => new BackupRecovery([a.service, a.service], judge.service, () => live.time, 60_000))
    .toThrow('backup-role-conflict')
  for (const id of [identity(receiver), pins.observer, pins.identityKey, a.service.identity]) {
    const configured = () => new BackupRecovery([a.service, b.service], { ...judge.service, identity: id }, () => live.time, 60_000)
    await expect(async () => wallet.restore(prior, { ...source, backups: configured() })).rejects.toThrow('backup-role-conflict')
  }
  for (const time of [at(10, '58'), at(11, '01')]) {
    b.state.time = time
    await expect(restore()).rejects.toThrow('stale-backup-evidence')
  }
  b.state.time = ''
  b.state.replay = b.state.challenges[0]
  await expect(restore()).rejects.toThrow('invalid-backup-receipt')
  b.state.replay = ''
  const pinned = newReader()
  b.service.identity = identity(PrivateKey.fromRandom())
  expect(pinned.signers[1]).toBe(identity(b.key))
  const swapped = await fresh()
  await expect(swapped.restore()).rejects.toThrow('invalid-backup-receipt')
  expect(wallet.host.prompts).toEqual([])
})

it('preserves the dispute when a clean copy is appended and requires a ruling per contested entry', async () => {
  const { a, b, f, prior, latest, fresh, judge, approve } = await trial()
  const { wallet, backups, restore } = await fresh()
  expect((await backups.retain(wallet.wallet, f.trust, prior)).revision).toBe(3)
  a.state.packets.delete(fingerprint(latest))
  b.state.packets.delete(fingerprint(latest))
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  approve()
  const check = await backups.select(wallet.wallet, f.trust, prior)
  expect(check.report).toEqual({ revision: 3, supplied: 'current', disputes: 1 })
  expect((await check.confirm()).map(c => c.disputed)).toEqual([false, true, false])
  expect((await backups.retain(wallet.wallet, f.trust, latest)).revision).toBe(4)
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  expect(new Set(judge.state.requests.map(r => r.entry)).size).toBe(2)
  expect(wallet.host.prompts).toEqual([])
})

it('acknowledges neither a checkpoint-free copy nor a file that fails read-back', async () => {
  const { f, b, prior, fresh } = await trial()
  const { wallet, backups } = await fresh()
  await expect(backups.retain(wallet.wallet, f.trust, f.packet)).rejects.toThrow('missing-publisher-checkpoint')
  expect(b.state.index).toHaveLength(2)
  vi.spyOn(b.service, 'get').mockResolvedValueOnce(undefined)
  await expect(backups.retain(wallet.wallet, f.trust, prior)).rejects.toThrow('unconfirmed-backup')
  expect(wallet.host.prompts).toEqual([])
})

it('rejects a ruling from the holder, a storage signer or a publisher, and checks its exact scope', async () => {
  const { a, judge, fresh, approve, decision } = await trial()
  const { wallet, restore } = await fresh()
  approve()
  for (const key of [receiver, a.key, publisher]) {
    judge.state.signer = key
    await expect(restore()).rejects.toThrow('invalid-publisher-resolution')
  }
  judge.state.signer = judge.key
  for (const changed of [
    { passportId: 'https://passports.example/bikes/002' },
    { assetId: 'aa'.repeat(32) + '_0' }, { recordId: 'aa'.repeat(32) + ':1' },
    { entry: decision.previous }, { packet: 'aa'.repeat(32) },
    { checkpoint: { ...decision.checkpoint, observations: 'ab'.repeat(32) } },
  ]) {
    judge.state.amend = dispute => ({ ...dispute, ...changed })
    await expect(restore()).rejects.toThrow('invalid-publisher-resolution')
  }
  expect(wallet.host.prompts).toEqual([])
  expect((await wallet.inventory()).totalOutputs).toBe(0)
})

it('refuses old, future or replayed decisions and honours a withdrawal during approval', async () => {
  const { approve, judge, fresh } = await trial()
  const { restore, wallet } = await fresh()
  approve()
  for (const time of [at(10, '58'), at(11, '01')]) {
    judge.state.time = time
    await expect(restore()).rejects.toThrow('stale-backup-evidence')
  }
  judge.state.time = ''
  judge.state.replay = judge.state.challenges[0]
  await expect(restore()).rejects.toThrow('invalid-publisher-resolution')
  judge.state.replay = ''
  expect(wallet.host.prompts).toEqual([])
  wallet.host.duringPrompt = () => judge.state.approved.clear()
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  wallet.host.duringPrompt = undefined
  approve()
  await restore()
  expect(wallet.host.prompts.map(p => p.approval)).toEqual(['restore', 'restore'])
  expect((await wallet.inventory()).totalOutputs).toBe(1)
  expect(wallet.submissions()).toBe(0)
})

it('requires a new review if a later backup appears while the owner is deciding', async () => {
  const { a, b, fresh, approve, f, prior, newReader } = await trial()
  const { restore, wallet } = await fresh()
  approve()
  // Prepare a genuine successor in advance, visible to the reader only
  // after the prompt. The change cannot authorise the earlier request.
  await newReader().retain(wallet.wallet, f.trust, prior)
  const tip = a.state.index.pop()!
  b.state.index.pop()
  wallet.host.duringPrompt = () => {
    a.state.index.push(tip)
    b.state.index.push(tip)
  }
  await expect(restore()).rejects.toThrow('backup-changed')
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  wallet.host.duringPrompt = undefined
  expect((await restore()).backup?.revision).toBe(3)
  expect(wallet.host.prompts).toHaveLength(2)
})

it('cannot use a ruling to select the other signed branch or clear a new local conflict', async () => {
  const { fresh, approve, mandate, alternative, accepted } = await trial()
  approve()
  const { wallet, restore } = await fresh()
  mandate.chain[1] = alternative
  await expect(restore()).rejects.toThrow('conflicting-publisher-policy')
  mandate.chain[1] = accepted
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  expect(wallet.host.prompts).toEqual([])
  expect((await wallet.inventory()).totalOutputs).toBe(0)
})

it('keeps missing evidence, an overlay dispute and the owner’s refusal independent of the ruling', async () => {
  const { archive, transfer, fresh, approve, prior } = await trial()
  const { wallet, restore, source, backups } = await fresh()
  approve()
  const bytes = archive.get(transfer)!
  archive.delete(transfer)
  await expect(restore()).rejects.toThrow('publisher-evidence-unavailable')
  archive.set(transfer, bytes)
  const previous = { disputed: true, time: at(10), routes: { a: 'offline', b: 'offline' } } as const
  await expect(wallet.restore(prior, { ...source, previous, backups })).rejects.toThrow('reconciliation-required')
  expect(wallet.host.prompts).toEqual([])
  wallet.host.answer = 'decline'
  await expect(restore()).rejects.toThrow('declined')
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  expect(wallet.submissions()).toBe(0)
})

it('rechecks before requesting a new actor signature and on both sides of a later spending prompt', async () => {
  const { f, fresh, judge, approve, backup } = await trial()
  approve()
  const { wallet, restore } = await fresh()
  const { copy } = await restore()
  const actor = vi.spyOn(wallet.wallet, 'createSignature')
  const publisher = vi.spyOn(backup, 'countersign')
  judge.state.approved.clear()
  await expect(propose(f, wallet, 11, copy.custody)).rejects.toThrow('publisher-reconciliation-required')
  expect(actor).not.toHaveBeenCalled()
  expect(publisher).not.toHaveBeenCalled()
  approve()
  wallet.host.duringPrompt = () => judge.state.approved.clear()
  await expect(propose(f, wallet, 11, copy.custody)).rejects.toThrow('publisher-reconciliation-required')
  expect(wallet.host.prompts.map(p => p.approval)).toEqual(['restore', 'hold'])
  expect((await wallet.inventory()).outputs[0].outpoint).toBe(copy.recordId.replace(':', '.'))
  expect(wallet.submissions()).toBe(0)
})

it('still rejects an acknowledged and adjudicated backup once its output has been spent', async () => {
  const { fresh, f, approve, live } = await trial()
  approve()
  const prior = await fresh()
  const { copy } = await prior.restore()
  await propose(f, prior.wallet, 11, copy.custody)
  live.time = at(11, '08')
  const { wallet, restore } = await fresh()
  await expect(restore()).rejects.toThrow('superseded-copy')
  expect(wallet.host.prompts).toEqual([])
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  expect(wallet.submissions()).toBe(0)
})

it('cannot remove or replace the backup policy or publisher verifier on a retry', async () => {
  const { prior, fresh, newReader, verifier } = await trial()
  const { wallet, restore, source, backups } = await fresh()
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  await expect(wallet.restore(prior, source)).rejects.toThrow('backup-policy-changed')
  await expect(wallet.restore(prior, { ...source, backups: newReader() })).rejects.toThrow('backup-policy-changed')
  await expect(wallet.restore(prior, { ...source, backups, authority: verifier() })).rejects.toThrow('backup-policy-changed')
  expect(wallet.host.prompts).toEqual([])
  expect((await wallet.inventory()).totalOutputs).toBe(0)
})

it('keeps an undisputed recovery private from the referee and rejects an overlapping publisher role', async () => {
  const { f, empty, live, backup } = await scenario()
  const now = () => live.time
  const a = storage(now)
  const b = storage(now)
  const judge = referee(now)
  const build = (service = judge.service) => new BackupRecovery([a.service, b.service], service, now, 60_000)
  const original = await empty()
  const { copy } = await original.restore()
  const packet = await sealCopy(original.wallet.wallet, f.asset, { ...copy, checkpoint: original.authority.checkpoint() })
  const first = await build().retain(original.wallet.wallet, f.trust, packet)
  const conflict = await empty()
  const overlapping = build({ ...judge.service, identity: backup.identity })
  await expect(conflict.wallet.restore(packet, { ...conflict.source, backups: overlapping }))
    .rejects.toThrow('backup-role-conflict')
  expect(conflict.wallet.host.prompts).toEqual([])
  const { wallet, source } = await empty()
  const backups = new BackupRecovery([a.service, b.service], judge.service, now, 60_000, first)
  const result = await wallet.restore(new Uint8Array(), { ...source, backups })
  expect(result.backup).toEqual({ revision: 1, supplied: 'missing', disputes: 0 })
  expect(judge.state.requests).toEqual([])
  expect(wallet.submissions()).toBe(0)
})

it('remembers an authenticated unlisted local checkpoint until both stores catch up', async () => {
  const { a, b, latest, prior, fresh, approve } = await trial()
  const tip = a.state.index.pop()!
  b.state.index.pop()
  const { wallet, restore, source, backups } = await fresh(latest)
  await expect(restore()).rejects.toThrow('unlisted-backup')
  await expect(wallet.restore(prior, { ...source, backups })).rejects.toThrow('unlisted-backup')
  expect(wallet.host.prompts).toEqual([])
  a.state.index.push(tip)
  b.state.index.push(tip)
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  approve()
  expect((await restore()).backup?.revision).toBe(2)
})

it('reconciles an observer dispute only against the original independently verified execution times', async () => {
  const { f, sign, mandate, fresh, archive, transfer, approve, decision } = await trial('observation')
  const { restore, wallet } = await fresh()
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  approve()
  const original = archive.get(transfer)!
  const different = await sign(f.trust, { recordId: transfer }, { ...mandate.observed[transfer], at: at(10, '08') })
  archive.set(transfer, JSON.stringify(different))
  await expect(restore()).rejects.toThrow('conflicting-publisher-observation')
  expect(wallet.host.prompts).toEqual([])
  archive.set(transfer, original)
  const independent = await fresh()
  const recovered = await independent.restore()
  expect(recovered.copy.checkpoint).toEqual(decision.checkpoint)
  expect(independent.authority.checkpoint().observations).toBe(decision.checkpoint.observations)
  expect((await independent.wallet.inventory()).totalOutputs).toBe(1)
})
