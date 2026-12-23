import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrivateKey } from '@bsv/sdk'
import { expect, it, vi } from 'vitest'
import { at } from '../../../dpp-protocol/test/oneColor/appointments.js'
import { BackupContinuity } from '../../experimental/oneColor/backupContinuity.js'
import { BackupJournal, expectedHistory } from '../../experimental/oneColor/backupJournal.js'
import { DeviceJournal, type JournalSettings } from '../../experimental/oneColor/deviceJournal.js'
import { fingerprint } from '../../experimental/oneColor/freshness.js'
import { DiskReplica } from './backupReplica.js'
import { discard, edit, permit, prepareHolder } from './continuityScenario.js'
import { DiskArchive, DiskWitness } from './journalStore.js'
import { cleanup } from './recoveryScenario.js'
import { install } from './toolbox.js'

// Each case starts a wallet and separate on-disk replicas, archive and witness.
vi.setConfig({ testTimeout: 15_000 })

async function experiment() {
  const { f, empty, now, live, original, holder, judge, first, slot, target, next } = await prepareHolder()
  const dir = mkdtempSync(join(tmpdir(), 'lost-device-'))
  const file = (name: string) => join(dir, name + '.sqlite')
  const local = file('local')
  cleanup.push(async () => rmSync(dir, { recursive: true, force: true }))
  const keys = Array.from({ length: 5 }, () => PrivateKey.fromRandom())
  function services() {
    const replicas = ['a', 'b', 'c'].map((name, i) => new DiskReplica(file(name), keys[i], now))
    const archive = new DiskArchive(file('archive'), keys[3], now)
    const witness = new DiskWitness(file('witness'), keys[4], now)
    const run = (book: DeviceJournal) => new BackupContinuity(book, replicas, judge.service, now, 60_000)
    let closed = false
    const close = async () => {
      if (closed) return
      for (const service of [...replicas, archive, witness]) service.close()
      closed = true
    }
    cleanup.push(close)
    return { replicas, archive, witness, run, close }
  }

  const initial = services()
  const [a, b, c] = initial.replicas
  // Public settings can be recovered separately. No checkpoint, wallet
  // database, local journal, permit or holder copy is required as input.
  const pins: JournalSettings['pins'] = {
    providers: [a.identity, b.identity], referee: judge.service.identity,
    holder: (await holder.getPublicKey({ identityKey: true })).publicKey,
    archive: initial.archive.identity, witness: initial.witness.identity,
  }
  const settings = ({ archive, witness }: ReturnType<typeof services>): JournalSettings =>
    ({ pins, now, maxAgeMs: 60_000, archive, witness })
  const book = await DeviceJournal.open(local, holder, target, settings(initial), 'enrol')
  let closed = false
  cleanup.push(async () => { if (!closed) book.close() })
  const writer = initial.run(book)
  const firstAck = await writer.save(holder, target, first)
  expect(book.checkpoint().sequence).toBe(3)
  const { second, resolve } = await next(firstAck)
  const save = () => writer.save(holder, target, second)
  const interrupt = async (replica = a) => {
    vi.spyOn(replica, 'install').mockRejectedValueOnce(new Error('device-lost'))
    await expect(save()).rejects.toThrow('device-lost')
    expect(book.checkpoint().sequence).toBe(4)
    return expectedHistory(book.read())[1]
  }

  async function newDevice(hosts: ReturnType<typeof services>, name = 'local') {
    const device = await empty(f.b, new Uint8Array(), true)
    const { wallet, source } = device
    expect((await wallet.inventory()).totalOutputs).toBe(0)
    const config = settings(hosts)
    const open = async (mode?: Parameters<typeof DeviceJournal.open>[4]) => {
      const journal = await DeviceJournal.open(file(name), wallet.wallet, target, config, mode)
      cleanup.push(async () => journal.close())
      const recovery = hosts.run(journal)
      const restore = () => wallet.restore(new Uint8Array(), { ...source, backups: recovery.reader() })
      return { journal, recovery, restore }
    }
    return { ...hosts, config, wallet, open }
  }

  async function lose(afterLoss?: () => void) {
    book.close()
    closed = true
    await discard(original.wallet)
    rmSync(local)
    await initial.close()
    expect(existsSync(local)).toBe(false)
    afterLoss?.()
    return newDevice(services())
  }
  const conflictingProvider = () => {
    const candidate = new DiskReplica(file('conflicting'), keys[3], now)
    cleanup.push(async () => candidate.close())
    return new BackupContinuity(book, [a, b, candidate], judge.service, now, 60_000)
  }
  return { f, file, local, slot, live, book, initial, save, writer, original, first, second, target, resolve, conflictingProvider,
    a, b, c, interrupt, lose, peer: () => newDevice(initial, 'peer') }
}

it('rebuilds the confirmed journal from two restarted services with a fresh wallet and no local file', async () => {
  const t = await experiment()
  const previous = t.book.read()
  const fresh = await t.lose()
  const { journal, restore } = await fresh.open()
  expect(journal.read()).toEqual(previous)
  expect(journal.staged()).toBeUndefined()
  const result = await restore()
  expect(result.backup).toEqual({ revision: 1, supplied: 'missing', disputes: 0 })
  expect((await fresh.wallet.inventory()).totalOutputs).toBe(1)
  expect(fresh.wallet.host.prompts.map(p => p.approval)).toEqual(['restore'])
  expect(fresh.wallet.submissions()).toBe(0)
})

it.each([0, 1])('retains a disputed write after loss with %i updated providers', async count => {
  const t = await experiment()
  const entry = await t.interrupt(count ? t.b : t.a)
  const fresh = await t.lose()
  const { journal, recovery, restore } = await fresh.open()
  const [a, b] = fresh.replicas
  expect(a.entries(t.slot)).toHaveLength(1 + count)
  expect(b.entries(t.slot)).toHaveLength(1)
  expect(journal.staged()).toEqual(t.second)
  expect(recovery.report()).toMatchObject({ confirmed: 1, expected: 2, pending: true })
  await expect(restore()).rejects.toThrow('backup-pending')
  const writes = [vi.spyOn(a, 'install'), vi.spyOn(b, 'install')]
  expect(await recovery.resume(fresh.wallet.wallet, t.target)).toEqual({ revision: 2, entry })
  expect(writes[0]).toHaveBeenCalledTimes(1 - count)
  expect(writes[1]).toHaveBeenCalledTimes(1)
  expect(await a.get(t.slot, fingerprint(t.second))).toEqual(t.second)
  expect(a.entries(t.slot)).toEqual(b.entries(t.slot))
  expect(journal.checkpoint().sequence).toBe(5)
  expect(journal.staged()).toBeUndefined()
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  expect(fresh.wallet.host.prompts).toEqual([])
  expect((await fresh.wallet.inventory()).totalOutputs).toBe(0)
  t.resolve(entry)
  expect((await restore()).backup).toEqual({ revision: 2, supplied: 'missing', disputes: 1 })
  expect(fresh.wallet.submissions()).toBe(0)
})

it('catches up an older local prefix instead of importing its clean copy', async () => {
  const t = await experiment()
  copyFileSync(t.local, t.file('old'))
  await t.save()
  const fresh = await t.lose(() => copyFileSync(t.file('old'), t.local))
  const { journal, restore } = await fresh.open()
  expect(journal.checkpoint().sequence).toBe(5)
  expect(journal.read().confirmed?.history).toHaveLength(2)
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  expect(fresh.wallet.host.prompts).toEqual([])
})

it('will not overwrite a local branch with a different history', async () => {
  const t = await experiment()
  copyFileSync(t.local, t.file('other'))
  await t.save()
  const fresh = await t.lose(() => {
    copyFileSync(t.file('other'), t.local)
    edit(t.local, "UPDATE inspections SET data=json_set(data, '$.pending.packet', 'different') WHERE seq=2")
  })
  await expect(fresh.open()).rejects.toThrow('conflicting-local-journal')
  const local = new BackupJournal(t.local)
  try { expect(local.read().sequence).toBe(3) } finally { local.close() }
})

it.each(['archive', 'witness', 'both'])('refuses to enrol an empty journal during recovery when %s is missing', async missing => {
  const t = await experiment()
  await t.interrupt()
  const fresh = await t.lose(() => {
    if (missing !== 'witness') rmSync(t.file('archive'))
    if (missing !== 'archive') rmSync(t.file('witness'))
  })
  await expect(fresh.open()).rejects.toThrow('missing-independent-journal')
  await expect(fresh.open('finish-interrupted-append')).rejects.toThrow('missing-independent-journal')
  expect(existsSync(t.local)).toBe(false)
  expect(fresh.wallet.host.prompts).toEqual([])
})

it('rejects an old, correctly signed archive even when both backup providers still agree on the old revision', async () => {
  const t = await experiment()
  copyFileSync(t.file('archive'), t.file('old'))
  await t.interrupt()
  const fresh = await t.lose(() => copyFileSync(t.file('old'), t.file('archive')))
  expect(fresh.replicas[0].entries(t.slot)).toEqual(fresh.replicas[1].entries(t.slot))
  await expect(fresh.open()).rejects.toThrow('independent-journal-disagreement')
  await expect(fresh.open('finish-interrupted-append')).rejects.toThrow('independent-journal-disagreement')
  expect(existsSync(t.local)).toBe(false)
})

it('detects a shared rollback only with surviving evidence of a later independent revision', async () => {
  const t = await experiment()
  await t.interrupt()
  const minimum = t.book.checkpoint()
  const fresh = await t.lose(() => {
    for (const name of ['archive', 'witness']) edit(t.file(name), 'DELETE FROM log WHERE seq=4')
    edit(t.file('archive'), 'DELETE FROM staging')
  })
  fresh.config.minimum = minimum
  await expect(fresh.open()).rejects.toThrow('journal-behind-checkpoint')
  expect(existsSync(t.local)).toBe(false)
  // Exhibit the trust boundary. The same authorities can attest to an
  // older prefix if both lost state. Do not import a token in this case.
  delete fresh.config.minimum
  const { journal } = await fresh.open()
  expect(journal.checkpoint().sequence).toBe(minimum.sequence - 1)
  expect(journal.read().pending).toBeUndefined()
  expect(fresh.wallet.host.prompts).toEqual([])
})

it('keeps a surviving newer local inspection when both services have rolled back', async () => {
  const t = await experiment()
  await t.interrupt()
  copyFileSync(t.local, t.file('survivor'))
  const fresh = await t.lose(() => {
    copyFileSync(t.file('survivor'), t.local)
    for (const name of ['archive', 'witness']) edit(t.file(name), 'DELETE FROM log WHERE seq=4')
  })
  await expect(fresh.open()).rejects.toThrow('conflicting-local-journal')
  const local = new BackupJournal(t.local)
  try { expect(local.staged()).toEqual(t.second) } finally { local.close() }
})

it('requires the original wallet identity, network and independently pinned service roles', async () => {
  const t = await experiment()
  const fresh = await t.lose()
  const { config } = fresh
  const other = await install(PrivateKey.fromRandom(), t.target, t.f.provider, t.f.headers, t.live.time)
  cleanup.push(other.close)
  const request = vi.spyOn(fresh.archive, 'read')
  await expect(DeviceJournal.open(t.local, other.wallet, t.target, config)).rejects.toThrow('wrong-journal-holder')
  vi.spyOn(fresh.wallet.wallet, 'getNetwork').mockResolvedValueOnce({ network: 'mainnet' })
  await expect(fresh.open()).rejects.toThrow('wrong-network')
  await expect(DeviceJournal.open(t.local, fresh.wallet.wallet, t.target, {
    ...config, pins: { ...config.pins, witness: config.pins.providers[0] },
  })).rejects.toThrow('journal-role-conflict')
  expect(request).not.toHaveBeenCalled()
  await expect(DeviceJournal.open(t.local, fresh.wallet.wallet, { ...t.target, passportId: 'another-passport' }, config))
    .rejects.toThrow('missing-independent-journal')
  expect(existsSync(t.local)).toBe(false)
  expect(other.host.prompts).toEqual([])
})

it('rejects a replay, a substitute signer and an expired signed inspection before using the archive', async () => {
  const t = await experiment()
  const fresh = await t.lose()
  const read = fresh.witness.read.bind(fresh.witness)
  const get = vi.spyOn(fresh.archive, 'get')
  vi.spyOn(fresh.witness, 'read')
    .mockImplementationOnce(location => read(location, 'old-challenge'))
    .mockImplementationOnce((...args) => fresh.archive.read(...args))
    .mockImplementationOnce(async (...args) => {
      const answer = await read(...args)
      t.live.time = at(11, '04')
      return answer
    })
  await expect(fresh.open()).rejects.toThrow('invalid-journal-receipt')
  await expect(fresh.open()).rejects.toThrow('invalid-journal-receipt')
  await expect(fresh.open()).rejects.toThrow('stale-backup-evidence')
  expect(get).not.toHaveBeenCalled()
  expect(existsSync(t.local)).toBe(false)
})

it('rejects corrupt encrypted history, an altered staged file and a fork with the same length', async () => {
  const t = await experiment()
  await t.interrupt()
  const fresh = await t.lose()
  vi.spyOn(fresh.archive, 'get').mockResolvedValueOnce(new Uint8Array([1]))
  await expect(fresh.open()).rejects.toThrow('missing-journal-record')
  vi.spyOn(fresh.archive, 'staged').mockResolvedValueOnce(t.first)
  await expect(fresh.open()).rejects.toThrow('wrong-staged-copy')
  edit(t.file('witness'), "UPDATE log SET digest=lower(hex(zeroblob(32))) WHERE seq=2")
  await expect(fresh.open()).rejects.toThrow('independent-journal-disagreement')
  expect(existsSync(t.local)).toBe(false)
})

it('keeps a pending marker when the encrypted file is missing everywhere', async () => {
  const t = await experiment()
  await t.interrupt()
  const fresh = await t.lose(() => edit(t.file('archive'), 'DELETE FROM staging'))
  const { journal, recovery, restore } = await fresh.open()
  expect(journal.staged()).toBeUndefined()
  await expect(recovery.resume(fresh.wallet.wallet, t.target)).rejects.toThrow('latest-backup-unavailable')
  await expect(restore()).rejects.toThrow('backup-pending')
  expect(fresh.wallet.host.prompts).toEqual([])
  expect((await fresh.wallet.inventory()).totalOutputs).toBe(0)
})

it('uses the only surviving copy with the expected digest when temporary storage has disappeared', async () => {
  const t = await experiment()
  const entry = await t.interrupt(t.b)
  const fresh = await t.lose(() => edit(t.file('archive'), 'DELETE FROM staging'))
  const { recovery, restore } = await fresh.open()
  expect(await recovery.resume(fresh.wallet.wallet, t.target)).toEqual({ revision: 2, entry })
  expect(await fresh.replicas[1].get(t.slot, fingerprint(t.second))).toEqual(t.second)
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
})

it('finishes a single authenticated archive append interrupted before the witness committed', async () => {
  const t = await experiment()
  vi.spyOn(t.initial.witness, 'append').mockRejectedValueOnce(new Error('interrupted'))
  await expect(t.save()).rejects.toThrow('interrupted')
  expect(t.a.entries(t.slot)).toHaveLength(1)
  expect(t.b.entries(t.slot)).toHaveLength(1)
  const fresh = await t.lose()
  await expect(fresh.open()).rejects.toThrow('independent-journal-disagreement')
  const { journal, recovery, restore } = await fresh.open('finish-interrupted-append')
  expect(journal.staged()).toEqual(t.second)
  await expect(restore()).rejects.toThrow('backup-pending')
  await recovery.resume(fresh.wallet.wallet, t.target)
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  expect(fresh.wallet.host.prompts).toEqual([])
})

it('does not extend the witness through skipped records even when both services sign a matching prefix', async () => {
  const t = await experiment()
  await t.save()
  const fresh = await t.lose(() => {
    edit(t.file('archive'), 'DELETE FROM log WHERE seq=4')
    edit(t.file('witness'), 'DELETE FROM log WHERE seq>3')
  })
  const advance = vi.spyOn(fresh.witness, 'append')
  await expect(fresh.open('finish-interrupted-append')).rejects.toThrow('broken-device-journal')
  expect(advance).not.toHaveBeenCalled()
  expect(existsSync(t.local)).toBe(false)
})

it('recovers both signed receipts after losing the final reply without repeating either provider write', async () => {
  const t = await experiment()
  const write = t.initial.witness.append.bind(t.initial.witness)
  vi.spyOn(t.initial.witness, 'append').mockImplementationOnce(write).mockImplementationOnce(async (...args) => {
    await write(...args)
    throw new Error('reply-lost')
  })
  await expect(t.save()).rejects.toThrow('reply-lost')
  expect(t.book.read().pending).toBeDefined()
  const fresh = await t.lose()
  const installs = fresh.replicas.map(replica => vi.spyOn(replica, 'install'))
  const { journal, restore } = await fresh.open()
  expect(journal.read().confirmed?.receipts.map(r => r.signer)).toEqual([t.a.identity, t.b.identity])
  expect(journal.checkpoint().sequence).toBe(5)
  expect(journal.staged()).toBeUndefined()
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  for (const install of installs) expect(install).not.toHaveBeenCalled()
})

it('reconstructs a planned provider change and checks its outgoing inspection after expiry', async () => {
  const t = await experiment()
  const change = t.writer.proposal(t.a.identity, t.c.identity, 'planned', at(11, '03'))
  t.live.time = at(11, '02')
  await t.writer.replace(t.original.wallet.wallet, t.target, await permit(t.original.wallet, change))
  t.live.time = at(11, '04')
  const fresh = await t.lose()
  const read = vi.spyOn(fresh.replicas[0], 'read')
  const { journal, restore } = await fresh.open()
  expect(journal.read().providers).toEqual([t.c.identity, t.b.identity])
  expect(journal.read().confirmed?.overlap?.signer).toBe(t.a.identity)
  expect((await restore()).backup?.revision).toBe(1)
  expect(read).not.toHaveBeenCalled()
})

it('keeps an expired pending replacement blocked until the holder renews the same destination', async () => {
  const t = await experiment()
  const entry = await t.interrupt()
  const change = t.writer.proposal(t.b.identity, t.c.identity, 'lost', at(11, '03'))
  vi.spyOn(t.c, 'install').mockRejectedValueOnce(new Error('device-lost'))
  await expect(t.writer.replace(t.original.wallet.wallet, t.target, await permit(t.original.wallet, change)))
    .rejects.toThrow('device-lost')
  t.live.time = at(11, '04')
  const fresh = await t.lose()
  const { journal, recovery, restore } = await fresh.open()
  expect(journal.staged()).toEqual(t.second)
  await expect(restore()).rejects.toThrow('replacement-pending')
  await expect(recovery.resume(fresh.wallet.wallet, t.target)).rejects.toThrow('replacement-expired')
  const renewal = recovery.proposal(t.b.identity, t.c.identity, 'lost', at(11, '08'))
  expect(await recovery.replace(fresh.wallet.wallet, t.target, await permit(fresh.wallet, renewal)))
    .toEqual({ revision: 2, entry })
  expect(journal.read().providers).toEqual([t.a.identity, t.c.identity])
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  expect(fresh.wallet.host.prompts).toEqual([])
})

it('prevents a journal service from becoming a storage provider', async () => {
  const t = await experiment()
  const change = t.writer.proposal(t.a.identity, t.initial.archive.identity, 'lost', at(11, '05'))
  const writer = t.conflictingProvider()
  await expect(writer.replace(t.original.wallet.wallet, t.target, await permit(t.original.wallet, change)))
    .rejects.toThrow('journal-role-conflict')
  expect(t.book.read().providers).not.toContain(t.initial.archive.identity)
})

it('withholds credit when another installation commits a dispute during holder approval', async () => {
  const t = await experiment()
  const peer = await t.peer()
  const { restore } = await peer.open()
  const prompt = vi.spyOn(peer.wallet.host, 'confirm').mockImplementationOnce(async review => {
    await t.interrupt()
    return review.approval
  })
  await expect(restore()).rejects.toThrow('independent-journal-changed')
  expect(prompt).toHaveBeenCalledTimes(1)
  expect((await peer.wallet.inventory()).totalOutputs).toBe(0)
  expect(peer.wallet.submissions()).toBe(0)
})

it('serialises two installations reserving the same revision through the independent archive', async () => {
  const t = await experiment()
  const peer = await t.peer()
  const { recovery } = await peer.open()
  const answers = await Promise.allSettled([t.save(), recovery.save(peer.wallet.wallet, t.target, t.second)])
  expect(answers.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(t.a.entries(t.slot)).toHaveLength(2)
  expect(t.a.entries(t.slot)).toEqual(t.b.entries(t.slot))
  const fresh = await t.lose()
  const { journal, restore } = await fresh.open()
  expect(journal.checkpoint().sequence).toBe(5)
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
})

it('exposes only an opaque location and ordered frame digests to the witness and clears staging on confirmation', async () => {
  const t = await experiment()
  const witness = vi.spyOn(t.initial.witness, 'append')
  const archive = vi.spyOn(t.initial.archive, 'append')
  await t.save()
  expect(witness).toHaveBeenCalledTimes(2)
  for (const [i, args] of witness.mock.calls.entries()) {
    expect(args).toHaveLength(3)
    for (const field of args) expect(field).toMatch(/^[a-f0-9]{64}$/)
    expect(args[0]).not.toBe(t.slot)
    expect(args[2]).toBe(fingerprint(archive.mock.calls[i][2]))
    expect(await t.initial.archive.staged(args[0], args[2])).toBeUndefined()
  }
  expect(archive.mock.calls[0][3]).toEqual(t.second)
  expect(archive.mock.calls[1][3]).toBeUndefined()
  for (const name of ['archive', 'witness']) {
    const contents = readFileSync(t.file(name))
    for (const field of [t.slot, t.target.assetId, t.target.passportId, t.a.identity, t.b.identity, 'confirmed', 'disputed']) {
      expect(contents.includes(field)).toBe(false)
    }
  }
})

it('pauses during a witness outage and retries unchanged evidence without losing holder approval checks', async () => {
  const t = await experiment()
  const fresh = await t.lose()
  const { restore } = await fresh.open()
  vi.spyOn(fresh.witness, 'read').mockRejectedValueOnce(new Error('witness-offline'))
  await expect(restore()).rejects.toThrow('witness-offline')
  expect(fresh.wallet.host.prompts).toEqual([])
  expect((await fresh.wallet.inventory()).totalOutputs).toBe(0)
  expect((await restore()).backup?.revision).toBe(1)
  expect(fresh.wallet.host.prompts.map(p => p.approval)).toEqual(['restore'])
})

it('remembers a newer signed journal seen during an outage even if both services subsequently roll back', async () => {
  const t = await experiment()
  const peer = await t.peer()
  const { restore } = await peer.open()
  await t.interrupt()
  vi.spyOn(peer.archive, 'read').mockRejectedValueOnce(new Error('archive-offline'))
  await expect(restore()).rejects.toThrow('independent-journal-changed')
  for (const name of ['archive', 'witness']) edit(t.file(name), 'DELETE FROM log WHERE seq=4')
  await expect(restore()).rejects.toThrow('independent-journal-changed')
  expect(peer.wallet.host.prompts).toEqual([])
  expect((await peer.wallet.inventory()).totalOutputs).toBe(0)
})

it('requires fresh agreement again if the journal changes while the replacement wallet is opening it', async () => {
  const t = await experiment()
  const peer = await t.peer()
  const get = peer.archive.get.bind(peer.archive)
  vi.spyOn(peer.archive, 'get').mockImplementationOnce(async (...args) => {
    const bytes = await get(...args)
    await t.interrupt()
    return bytes
  })
  await expect(peer.open()).rejects.toThrow('independent-journal-changed')
  expect(existsSync(t.file('peer'))).toBe(false)
  expect(peer.wallet.host.prompts).toEqual([])
})

it('keeps the recovery boundary explicit when the original device fails before any independent write', async () => {
  const t = await experiment()
  const checkpoint = t.book.checkpoint()
  vi.spyOn(t.initial.archive, 'append').mockRejectedValueOnce(new Error('no-commit'))
  const witnessed = vi.spyOn(t.initial.witness, 'append')
  await expect(t.save()).rejects.toThrow('no-commit')
  expect(witnessed).not.toHaveBeenCalled()
  const fresh = await t.lose()
  const { journal, recovery } = await fresh.open()
  expect(journal.checkpoint()).toEqual(checkpoint)
  expect(recovery.report()).toMatchObject({ confirmed: 1, expected: 1, pending: false })
  expect(fresh.replicas[0].entries(t.slot)).toHaveLength(1)
  expect(fresh.replicas[1].entries(t.slot)).toHaveLength(1)
  expect(fresh.wallet.host.prompts).toEqual([])
})

it('pauses when the replacement clock predates pending evidence even with fresh service replies', async () => {
  const t = await experiment()
  await t.interrupt()
  t.live.time = at(11, '00')
  const fresh = await t.lose()
  await expect(fresh.open()).rejects.toThrow('backup-clock-rollback')
  expect(existsSync(t.local)).toBe(false)
  t.live.time = at(11, '02')
  const { restore } = await fresh.open()
  await expect(restore()).rejects.toThrow('backup-pending')
  expect(fresh.wallet.host.prompts).toEqual([])
})

it('does not advance the witness or either provider without reading back the exact staged ciphertext', async () => {
  const t = await experiment()
  const witness = vi.spyOn(t.initial.witness, 'append')
  vi.spyOn(t.initial.archive, 'staged').mockResolvedValueOnce(undefined)
  await expect(t.save()).rejects.toThrow('missing-staged-copy')
  expect(witness).not.toHaveBeenCalled()
  expect(t.a.entries(t.slot)).toHaveLength(1)
  expect(t.b.entries(t.slot)).toHaveLength(1)
  const fresh = await t.lose()
  await expect(fresh.open()).rejects.toThrow('independent-journal-disagreement')
  const { journal } = await fresh.open('finish-interrupted-append')
  expect(journal.staged()).toEqual(t.second)
})
