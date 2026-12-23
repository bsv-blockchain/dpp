import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrivateKey, Utils } from '@bsv/sdk'
import { expect, it, vi } from 'vitest'
import { at } from '../../../dpp-protocol/test/oneColor/appointments.js'
import { sign } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import { BackupContinuity, replacementProof } from '../../experimental/oneColor/backupContinuity.js'
import { BackupJournal, expectedHistory } from '../../experimental/oneColor/backupJournal.js'
import { fingerprint } from '../../experimental/oneColor/freshness.js'
import { discard, edit, permit, prepareHolder } from './continuityScenario.js'
import { DiskReplica } from './backupReplica.js'
import { cleanup, propose } from './recoveryScenario.js'

async function experiment(kind: 'dispute' | 'clean' = 'dispute') {
  const { f, empty, live, now, target, original, holder, slot, judge, first, next } = await prepareHolder()
  const dir = mkdtempSync(join(tmpdir(), 'holder-continuity-'))
  const file = (name: string) => join(dir, name + '.sqlite')
  const keys = [PrivateKey.fromRandom(), PrivateKey.fromRandom(), PrivateKey.fromRandom()]
  const disk = (i: number) => new DiskReplica(file(String(i)), keys[i], now)
  const a = disk(0)
  const b = disk(1)
  const c = disk(2)
  let closed = false
  const enrol = { slot, providers: [a.identity, b.identity] as [string, string], referee: judge.service.identity }
  const book = new BackupJournal(file('holder'), enrol)
  const run = (log: BackupJournal, services: DiskReplica[]) =>
    new BackupContinuity(log, services, judge.service, now, 60_000)
  const writer = run(book, [a, b, c])
  const close = () => {
    if (!closed) {
      a.close()
      b.close()
      c.close()
      book.close()
      closed = true
    }
  }
  cleanup.push(async () => {
    close()
    rmSync(dir, { recursive: true, force: true })
  })
  const confirmed = await writer.save(holder, target, first)
  expect(confirmed.revision).toBe(1)
  expect(book.staged()).toBeUndefined()
  const { second, resolve } = await next(confirmed, kind)
  const save = () => writer.save(holder, target, second)
  async function interrupt() {
    vi.spyOn(b, 'install').mockRejectedValueOnce(new Error('power-loss'))
    await expect(save()).rejects.toThrow('power-loss')
    expect(a.entries(slot)).toHaveLength(2)
    expect(b.entries(slot)).toHaveLength(1)
    expect(book.read().confirmed?.history).toEqual([confirmed.entry])
    expect(book.staged()).toEqual(second)
    return expectedHistory(book.read())[1]
  }
  // With a permanent loss even the old database file is absent. Supply
  // service signers independently. No previous wallet instance is reused.
  async function restart(lost?: 0 | 1) {
    close()
    await discard(original.wallet)
    if (lost !== undefined) rmSync(file(String(lost)))
    const stores = [0, 1, 2].filter(i => i !== lost).map(disk)
    const journal = new BackupJournal(file('holder'))
    cleanup.push(async () => {
      for (const service of stores) service.close()
      journal.close()
    })
    const recovery = run(journal, stores)
    const fresh = await empty()
    const restore = (backups = recovery.reader()) =>
      fresh.wallet.restore(new Uint8Array(), { ...fresh.source, backups })
    return { stores, journal, recovery, fresh, wallet: fresh.wallet, restore }
  }
  return { a, b, c, writer, save, book, original, slot, file, live, target, holder, judge,
    f, first, second, confirmed, resolve, interrupt, restart, empty, run }
}

it('restores the exact missed entry after the wallet and both providers restart, preserving the dispute', async () => {
  const t = await experiment()
  const entry = await t.interrupt()
  const { recovery, wallet, stores, journal, restore } = await t.restart()
  const backups = recovery.reader()
  t.live.time = at(11, '04')
  expect(recovery.report()).toMatchObject({ confirmed: 1, expected: 2, pendingMs: 180_000, sinceInspectionMs: 240_000 })
  await expect(restore(backups)).rejects.toThrow('backup-pending')
  expect(wallet.host.prompts).toEqual([])
  const first = vi.spyOn(stores[0], 'install')
  const second = vi.spyOn(stores[1], 'install')
  const encrypt = vi.spyOn(wallet.wallet, 'encrypt')
  expect(await recovery.resume(wallet.wallet, t.target)).toEqual({ revision: 2, entry })
  expect(first).not.toHaveBeenCalled()
  expect(second).toHaveBeenCalledTimes(1)
  expect(encrypt).not.toHaveBeenCalled()
  expect(stores[0].entries(t.slot)).toEqual(stores[1].entries(t.slot))
  expect(journal.staged()).toBeUndefined()
  expect(journal.read().confirmed?.receipts.map(r => r.signer)).toEqual([t.a.identity, t.b.identity])
  await expect(restore(backups)).rejects.toThrow('publisher-reconciliation-required')
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  t.resolve(entry)
  const result = await restore(backups)
  expect(result.backup).toEqual({ revision: 2, supplied: 'missing', disputes: 1 })
  expect(result.copy.checkpoint?.disputed).toBe(true)
  expect(wallet.host.prompts.map(p => p.approval)).toEqual(['restore'])
  expect(wallet.submissions()).toBe(0)
})

it('replaces the only provider that received the new dispute using the independent encrypted staging file', async () => {
  const t = await experiment()
  const entry = await t.interrupt()
  const { wallet, journal, stores, recovery, restore } = await t.restart(0)
  t.live.time = at(11, '06')
  const change = recovery.proposal(t.a.identity, t.c.identity, 'lost', at(11, '15'))
  expect(change.entry).toBe(entry)
  const result = await recovery.replace(wallet.wallet, t.target, await permit(wallet, change))
  expect(result).toEqual({ revision: 2, entry })
  expect(journal.read().providers).toEqual([t.c.identity, t.b.identity])
  expect(journal.read().confirmed?.overlap).toBeUndefined()
  expect(stores[0].entries(t.slot)).toEqual(stores[1].entries(t.slot))
  expect(await stores[1].get(t.slot, fingerprint(t.second))).toEqual(t.second)
  expect(await stores[1].get(t.slot, fingerprint(t.first))).toBeUndefined()
  expect(journal.staged()).toBeUndefined()
  const backups = recovery.reader()
  await expect(restore(backups)).rejects.toThrow('publisher-reconciliation-required')
  t.resolve(entry)
  const restored = await restore(backups)
  expect(restored.backup?.revision).toBe(2)
  t.live.online = true
  t.live.time = t.live.at = at(12, '00')
  const held = await propose(t.f, wallet, 12, restored.copy.custody)
  expect(held.recordId).not.toBe(restored.copy.recordId)
  expect(wallet.host.prompts.map(p => p.approval)).toEqual(['restore', 'hold'])
  expect(wallet.submissions()).toBe(0)
})

it('blocks two matching older histories if the wallet stops before the first provider commits', async () => {
  const t = await experiment()
  vi.spyOn(t.a, 'install').mockRejectedValueOnce(new Error('offline'))
  await expect(t.save()).rejects.toThrow('offline')
  const { recovery, wallet, stores, restore } = await t.restart()
  expect(stores.slice(0, 2).map(s => s.entries(t.slot).length)).toEqual([1, 1])
  const backups = recovery.reader()
  await expect(restore(backups)).rejects.toThrow('backup-pending')
  await expect(recovery.save(wallet.wallet, t.target, t.first)).rejects.toThrow('backup-pending')
  await expect(backups.retain(wallet.wallet, t.target, t.first)).rejects.toThrow('use-backup-journal')
  expect(wallet.host.prompts).toEqual([])
  await recovery.resume(wallet.wallet, t.target)
  await expect(restore(backups)).rejects.toThrow('publisher-reconciliation-required')
})

it('recovers the missing file from the first provider if temporary storage was lost', async () => {
  const t = await experiment()
  const entry = await t.interrupt()
  edit(t.file('holder'), 'DELETE FROM staging')
  const { recovery, wallet, stores, journal } = await t.restart()
  expect(journal.staged()).toBeUndefined()
  expect(await recovery.resume(wallet.wallet, t.target)).toEqual({ revision: 2, entry })
  expect(await stores[1].get(t.slot, fingerprint(t.second))).toEqual(t.second)
})

it('reads back both committed files after a lost reply without appending another revision', async () => {
  const t = await experiment()
  const write = t.b.install.bind(t.b)
  vi.spyOn(t.b, 'install').mockImplementationOnce(async (...args) => {
    await write(...args)
    throw new Error('lost-reply')
  })
  await expect(t.save()).rejects.toThrow('lost-reply')
  expect(t.book.read().confirmed?.history).toEqual([t.confirmed.entry])
  const { recovery, wallet, stores, journal } = await t.restart()
  const calls = stores.map(s => vi.spyOn(s, 'install'))
  const receipt = await recovery.resume(wallet.wallet, t.target)
  expect(receipt.revision).toBe(2)
  expect(await recovery.save(wallet.wallet, t.target, t.second)).toEqual(receipt)
  expect(calls.every(call => call.mock.calls.length === 0)).toBe(true)
  expect(journal.staged()).toBeUndefined()
  expect(stores.slice(0, 2).map(s => s.entries(t.slot).length)).toEqual([2, 2])
})

it('measures an uncovered revision and preserves the previous receipt if every new file disappears', async () => {
  const t = await experiment()
  const entry = await t.interrupt()
  edit(t.file('holder'), 'DELETE FROM staging')
  const { wallet, recovery, journal, stores, restore } = await t.restart(0)
  t.live.time = at(11, '06')
  const change = recovery.proposal(t.a.identity, t.c.identity, 'lost', at(11, '15'))
  await expect(recovery.replace(wallet.wallet, t.target, await permit(wallet, change)))
    .rejects.toThrow('latest-backup-unavailable')
  t.live.time = at(11, '09')
  expect(recovery.report()).toEqual({
    confirmed: 1, expected: 2, pending: true, replacing: true, pendingMs: 480_000,
    replacementMs: 180_000, sinceInspectionMs: 540_000,
  })
  await expect(recovery.resume(wallet.wallet, t.target, t.first)).rejects.toThrow('latest-backup-unavailable')
  expect(journal.read().confirmed?.history).toEqual([t.confirmed.entry])
  expect(journal.read().providers).toEqual([t.a.identity, t.b.identity])
  expect(stores[1].entries(t.slot)).toHaveLength(0)
  expect(wallet.host.prompts).toEqual([])
  // Only the exact independently recovered ciphertext can close this gap.
  // The simulated holder finds it on a separate device a minute later.
  t.live.time = at(11, '10')
  expect(await recovery.resume(wallet.wallet, t.target, t.second)).toEqual({ revision: 2, entry })
  expect(journal.read().confirmed).toMatchObject({
    pendingMs: 540_000, replacementMs: 240_000, sinceInspectionMs: 600_000,
  })
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  expect((await wallet.inventory()).totalOutputs).toBe(0)
})

it('requires a verified overlap for planned replacement then restores with the old provider gone', async () => {
  const t = await experiment('clean')
  const previous = t.writer.reader()
  const change = t.writer.proposal(t.b.identity, t.c.identity, 'planned', at(11, '15'))
  const request = await permit(t.original.wallet, change)
  vi.spyOn(t.b, 'read').mockRejectedValueOnce(new Error('outgoing-offline'))
  await expect(t.writer.replace(t.holder, t.target, request)).rejects.toThrow('outgoing-offline')
  expect(t.book.read().providers).toEqual([t.a.identity, t.b.identity])
  expect(t.c.entries(t.slot)).toEqual([])
  await expect(previous.select(t.holder, t.target, t.first)).rejects.toThrow('replacement-pending')
  const result = await t.writer.resume(t.holder, t.target)
  expect(result).toEqual(t.confirmed)
  expect(t.book.read().confirmed?.overlap?.signer).toBe(t.b.identity)
  expect(t.book.read().confirmed?.receipts.map(r => r.signer)).toEqual([t.a.identity, t.c.identity])
  await expect(previous.select(t.holder, t.target, t.first)).rejects.toThrow('backup-policy-changed')
  const { restore, wallet } = await t.restart(1)
  const recovered = await restore()
  expect(recovered.backup).toEqual({ revision: 1, supplied: 'missing', disputes: 0 })
  expect((await wallet.inventory()).totalOutputs).toBe(1)
  expect(wallet.submissions()).toBe(0)
})

it('does not disclose entries to a successor nominated by a provider or through a stale or altered request', async () => {
  const t = await experiment('clean')
  const other = PrivateKey.fromRandom()
  const change = t.writer.proposal(t.a.identity, t.c.identity, 'lost', at(11, '05'))
  const signed = await permit(t.original.wallet, change)
  const contact = vi.spyOn(t.c, 'read')
  const forged = Utils.toHex(Array.from(await sign(other, replacementProof(change))))
  await expect(t.writer.replace(t.holder, t.target, { change, signature: forged })).rejects.toThrow('invalid-replacement-permit')
  for (const edit of [
    { slot: '00'.repeat(32) }, { sequence: 1 }, { revision: 2 }, { entry: '00'.repeat(32) },
    { retiring: t.b.identity }, { successor: t.b.identity }, { referee: t.a.identity },
    { mode: 'planned' as const }, { until: at(12) },
  ]) {
    await expect(t.writer.replace(t.holder, t.target, { ...signed, change: { ...change, ...edit } }))
      .rejects.toThrow(/wrong-replacement-scope|invalid-replacement-permit|backup-role-conflict/)
  }
  t.live.time = change.until
  await expect(t.writer.replace(t.holder, t.target, signed)).rejects.toThrow('replacement-expired')
  expect(contact).not.toHaveBeenCalled()
  expect(t.c.entries(t.slot)).toHaveLength(0)
  expect(t.book.read().replacement).toBeUndefined()
})

it('requires a new approval if the handover expires before both copies are verified', async () => {
  const t = await experiment('clean')
  const change = t.writer.proposal(t.b.identity, t.c.identity, 'planned', at(11, '02'))
  const signed = await permit(t.original.wallet, change)
  const install = t.c.install.bind(t.c)
  const write = vi.spyOn(t.c, 'install').mockImplementationOnce(async (...args) => {
    await install(...args)
    t.live.time = change.until
  })
  await expect(t.writer.replace(t.holder, t.target, signed)).rejects.toThrow('replacement-expired')
  expect(t.book.read().providers).toEqual([t.a.identity, t.b.identity])
  await expect(t.writer.resume(t.holder, t.target)).rejects.toThrow('replacement-expired')
  const renew = t.writer.proposal(t.b.identity, t.c.identity, 'planned', at(11, '10'))
  const renewed = await permit(t.original.wallet, renew)
  expect(await t.writer.replace(t.holder, t.target, renewed)).toEqual(t.confirmed)
  expect(write).toHaveBeenCalledTimes(1)
  expect(t.book.read().confirmed?.replacementMs).toBe(60_000)
  await expect(t.writer.replace(t.holder, t.target, renewed)).rejects.toThrow('wrong-replacement-scope')
})

it('finishes an interrupted replacement from its saved mandate without either the old service or a second copy', async () => {
  const t = await experiment()
  const receipt = await t.save()
  const change = t.writer.proposal(t.a.identity, t.c.identity, 'lost', at(11, '10'))
  const signed = await permit(t.original.wallet, change)
  const install = t.c.install.bind(t.c)
  vi.spyOn(t.c, 'install').mockImplementationOnce(async (...args) => {
    await install(...args)
    throw new Error('disconnected')
  })
  const retired = vi.spyOn(t.a, 'read')
  await expect(t.writer.replace(t.holder, t.target, signed)).rejects.toThrow('disconnected')
  expect(retired).not.toHaveBeenCalled()
  expect(t.book.read().providers).toContain(t.a.identity)
  const { stores, recovery, wallet, journal, restore } = await t.restart(0)
  t.live.time = at(11, '04')
  const write = vi.spyOn(stores[1], 'install')
  expect(await recovery.resume(wallet.wallet, t.target)).toEqual(receipt)
  expect(write).not.toHaveBeenCalled()
  expect(journal.read().providers).toEqual([t.c.identity, t.b.identity])
  expect(journal.read().confirmed?.replacementMs).toBe(180_000)
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
})

it('rejects a conflicting signed service history before sending any bytes to the replacement', async () => {
  const t = await experiment()
  await t.interrupt()
  const { recovery, stores, wallet, journal } = await t.restart(0)
  const [survivor, candidate] = stores
  await survivor.install(t.slot, t.confirmed.entry, [survivor.entries(t.slot)[0]], t.first)
  const change = recovery.proposal(t.a.identity, t.c.identity, 'lost', at(11, '15'))
  await expect(recovery.replace(wallet.wallet, t.target, await permit(wallet, change)))
    .rejects.toThrow('conflicting-backup-histories')
  expect(candidate.entries(t.slot)).toEqual([])
  expect(journal.read().providers).toContain(t.a.identity)
  expect(journal.staged()).toEqual(t.second)
  expect(journal.read().confirmed?.history).toEqual([t.confirmed.entry])
})

it('will not seed a replacement from a survivor that lost a previously acknowledged entry', async () => {
  const t = await experiment()
  const last = await t.save()
  edit(t.file('1'), 'DELETE FROM entries WHERE pos=1')
  const { recovery, wallet, stores, journal } = await t.restart(0)
  const change = recovery.proposal(t.a.identity, t.c.identity, 'lost', at(11, '12'))
  await expect(recovery.replace(wallet.wallet, t.target, await permit(wallet, change)))
    .rejects.toThrow('backup-history-behind')
  expect(journal.read().confirmed?.history.at(-1)).toBe(last.entry)
  expect(stores[1].entries(t.slot)).toHaveLength(0)
  expect((await wallet.inventory()).totalOutputs).toBe(0)
})

it('keeps the staged copy and the old signed receipt when readback returns different bytes', async () => {
  const t = await experiment()
  vi.spyOn(t.b, 'get').mockResolvedValueOnce(t.first)
  await expect(t.save()).rejects.toThrow('unconfirmed-backup')
  expect(t.book.staged()).toEqual(t.second)
  expect(t.book.read().confirmed?.history).toEqual([t.confirmed.entry])
  const { recovery, wallet, journal } = await t.restart()
  const result = await recovery.resume(wallet.wallet, t.target)
  expect(result.revision).toBe(2)
  expect(journal.staged()).toBeUndefined()
})

it('never confirms a successor on a replayed inspection of its stored index', async () => {
  const t = await experiment('clean')
  const change = t.writer.proposal(t.b.identity, t.c.identity, 'planned', at(11, '15'))
  const read = t.c.read.bind(t.c)
  let prior = ''
  vi.spyOn(t.c, 'read').mockImplementation(async (slot, challenge) => {
    if (!prior) prior = challenge
    return read(slot, prior)
  })
  await expect(t.writer.replace(t.holder, t.target, await permit(t.original.wallet, change)))
    .rejects.toThrow('invalid-backup-receipt')
  expect(t.c.entries(t.slot)).toEqual(t.a.entries(t.slot))
  expect(t.book.read().providers).toContain(t.b.identity)
  expect(t.writer.report().replacing).toBe(true)
})

it('revalidates the independently retained receipts when reopening the journal', async () => {
  const t = await experiment('clean')
  edit(t.file('holder'), `UPDATE inspections SET data=json_set(data, '$.confirmed.receipts[1].signature','00')
    WHERE seq=(SELECT max(seq) FROM inspections)`)
  expect(() => new BackupJournal(t.file('holder'))).toThrow('invalid-backup-receipt')
  expect(() => t.writer.reader()).toThrow('invalid-backup-receipt')
})

it('reserves one encrypted entry when two workers start from the same acknowledged revision', async () => {
  const t = await experiment()
  const other = new BackupJournal(t.file('holder'))
  try {
    const peer = t.run(other, [t.a, t.b])
    const answers = await Promise.allSettled([t.save(), peer.save(t.holder, t.target, t.second)])
    expect(answers.filter(a => a.status === 'fulfilled')).toHaveLength(1)
    const failed = answers.find(a => a.status === 'rejected')!
    expect(failed.reason.message).toMatch(/backup-journal-changed|backup-pending/)
    expect(other.read().confirmed?.history).toEqual(t.a.entries(t.slot).map(fingerprint))
    expect(t.a.entries(t.slot)).toEqual(t.b.entries(t.slot))
    expect(t.a.entries(t.slot)).toHaveLength(2)
    expect(other.staged()).toBeUndefined()
  } finally {
    other.close()
  }
})

it('withholds credit when a pending dispute is recorded while a restore prompt is open', async () => {
  const t = await experiment()
  const fresh = await t.empty()
  const backups = t.writer.reader()
  const restore = () => fresh.wallet.restore(t.first, { ...fresh.source, backups })
  const prompt = vi.spyOn(fresh.wallet.host, 'confirm').mockImplementationOnce(async review => {
    await t.interrupt()
    return review.approval
  })
  await expect(restore()).rejects.toThrow('backup-pending')
  expect(prompt).toHaveBeenCalledTimes(1)
  expect((await fresh.wallet.inventory()).totalOutputs).toBe(0)
  const saved = await t.writer.resume(fresh.wallet.wallet, t.target)
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  expect(prompt).toHaveBeenCalledTimes(1)
  t.resolve(saved.entry)
  expect((await restore()).backup?.revision).toBe(2)
  expect(prompt).toHaveBeenCalledTimes(2)
  expect(fresh.wallet.submissions()).toBe(0)
})

it('lets the same wallet retry against its approved successor, preserving the dispute and refusing a different journal session', async () => {
  const t = await experiment()
  const entry = await t.interrupt()
  const { recovery, stores, journal, wallet, restore } = await t.restart()
  const original = recovery.reader()
  await expect(restore(original)).rejects.toThrow('backup-pending')
  const previous = vi.spyOn(stores[1], 'read').mockRejectedValue(new Error('permanently-offline'))
  const change = recovery.proposal(t.b.identity, t.c.identity, 'lost', at(11, '15'))
  await recovery.replace(wallet.wallet, t.target, await permit(wallet, change))
  await expect(restore(original)).rejects.toThrow('backup-policy-changed')
  await expect(restore(t.run(journal, stores).reader())).rejects.toThrow('backup-policy-changed')
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  expect(wallet.host.prompts).toEqual([])
  t.resolve(entry)
  expect((await restore()).backup?.revision).toBe(2)
  expect(previous).not.toHaveBeenCalled()
  expect(wallet.host.prompts).toHaveLength(1)
})
