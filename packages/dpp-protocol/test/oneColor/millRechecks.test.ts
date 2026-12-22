import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { publishMillArchive, restoreRetainedMill } from '../../experimental/oneColor/millArchive.js'
import { MillArchivePair } from '../../experimental/oneColor/millArchiveCopies.js'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import { TestHeaders } from './inspection.js'
import { cleanup, sql, trial } from './millReceipt.js'
import { millWallet } from './millWallet.js'
import { riceTrial } from './rice.js'

async function interrupted(archived = true, copiedSuspension = false) {
  const f = await trial()
  const { mill, key, release, checkpoint, settings, retained, store, archive, replica, service, saved, head } = f
  if (archived) await f.publish()
  await mill.writer.sign(key, release)
  const { ticket } = await mill.writer.beginNetwork(key)
  mill.writer.answer(key, ticket, 'seen')
  await mill.writer.replicateMill()
  const initial = head()
  let count = 0
  async function takeover() {
    const { files } = await restoreRetainedMill(millWallet(), settings, checkpoint, retained, archive,
      join(store.holder, 'replacement-' + ++count))
    const host = await riceTrial(undefined, new MillJournal(files, 'rebuild', retained), settings)
    cleanup.push(host.dispose)
    host.tick(0)
    return host
  }
  const host = await takeover()
  if (copiedSuspension) await host.writer.replicateMill()
  const previous = copiedSuspension ? head() : initial
  const suspended = saved()
  // The first lookup has no network answer. Only the fresh pair clears
  // the request. Both reads and the observation belong to the history.
  const old = host.writer.beginReconciliation(key)
  const read = host.writer.beginReconciliation(key)
  const result = { networkSeen: true, current: host.writer.status(key).point }
  expect(read.recheckNetwork).toBe(true)
  const finish = (r: typeof read) => host.writer.finishReconciliation(key, r, new TestHeaders(), result)
  await expect(finish(old)).rejects.toThrow('stale-reconciliation')
  expect(await finish(read)).toBe(true)
  const expected = saved()
  expect(expected.head.seq).toBe(suspended.head.seq + 3)
  const manifest = head()
  const copied: string[] = []
  replica.put = async (name, bytes) => {
    if (name === manifest) throw Error('index-not-sent')
    await service.replica.put(name, bytes)
    copied.push(name)
  }
  await expect(host.writer.replicateMill()).rejects.toThrow('index-not-sent')
  replica.put = service.replica.put
  expect(copied.length).toBe(expected.recent.length)
  expect(await replica.get(manifest)).toBeUndefined()
  expect(await replica.get(previous)).toBeInstanceOf(Uint8Array)
  const pending = () => sql(checkpoint, db => db.prepare('SELECT * FROM recheck_sync WHERE id = 1').get())
  expect(pending()).toMatchObject({ manifest, previous, appended: copiedSuspension ? 3 : 4, packet: expect.any(Uint8Array) })
  return { ...f, host, read, result, initial, previous, manifest, expected, copied, takeover, pending,
    discard() { host.dispose(); f.lose() } }
}

it.each([[true, false], [true, true], [false, false], [false, true]])(
  'proves all rechecks with archive %s and copied suspension %s', async (archived, copiedSuspension) => {
    const f = await interrupted(archived, copiedSuspension)
    const { discard, recover, settings, checkpoint, replica, manifest, previous, copied, archive, service, key } = f
    discard()
    const events: string[] = []
    const retained = await recover({
      ...replica,
      async get(name) { events.push(name); return replica.get(name) },
      async put(name, bytes) {
        expect(name).toBe(manifest)
        events.push('write')
        await replica.put(name, bytes)
      },
      async confirm(name, changes, challenge) {
        expect([name, changes]).toEqual([manifest, copied])
        events.push('confirm')
        return replica.confirm(name, changes, challenge)
      },
    }, { async get(name) { events.push('archive'); return archive.get(name) } })
    expect(events).toEqual([manifest, previous, ...copied, ...archived ? ['archive'] : [], 'write', manifest, 'confirm'])
    expect(retained.read(checkpoint, settings)).toEqual(f.expected)
    expect(f.pending()).toBeUndefined()
    const restored = await restoreRetainedMill(millWallet(), settings, checkpoint, retained, archive,
      join(service.directory, 'recovered'))
    const next = await riceTrial(undefined, new MillJournal(restored.files, 'rebuild', retained), settings)
    cleanup.push(next.dispose)
    next.tick(0)
    const fresh = next.writer.beginReconciliation(key)
    expect(fresh.generation).not.toBe(f.read.generation)
    expect(fresh.recheckNetwork).toBe(true)
    await expect(next.writer.finishReconciliation(key, { ...fresh, generation: f.read.generation }, new TestHeaders(), f.result))
      .rejects.toThrow('stale-reconciliation')
    expect(next.writer.status(key).blocked).toBe(true)
    expect(await next.writer.finishReconciliation(key, fresh, new TestHeaders(), f.result)).toBe(true)
    expect(next.fundingCalls.size).toBe(0)
  })

it.each(['missing', 'substituted', 'truncated'].flatMap(fault =>
  [3, 2, 1].map(offset => ({ fault, offset }))))('refuses a $fault recheck at offset $offset from the end',
  async ({ fault, offset }) => {
    const f = await interrupted(false)
    const { copied, replica, manifest, recover, target, pending } = f
    const row = pending()
    f.discard()
    const reads: string[] = []
    await expect(recover({
      ...replica,
      async get(name) {
        reads.push(name)
        if (name !== copied.at(-offset)) return replica.get(name)
        if (fault === 'substituted') return replica.get(copied.at(-offset - 1)!)
        if (fault === 'truncated') return (await replica.get(name))!.slice(1)
      },
      async put() { throw Error('unexpected-write') },
      async confirm() { throw Error('unexpected-confirmation') },
    })).rejects.toThrow('missing-mill-replica-object')
    expect(reads).toEqual([manifest, f.previous, ...copied.slice(0, copied.length - offset + 1)])
    expect(pending()).toEqual(row)
    expect(existsSync(target)).toBe(false)
    expect((await recover()).read(f.checkpoint, f.settings)).toEqual(f.expected)
  })

it.each(['no predecessor', 'short prefix', 'zero', 'too many', 'fraction', 'wrong count', 'overlap',
  'wrong index', 'oversize', 'receipt', 'pins', 'state', 'generation', 'packets', 'missing record'])(
  'stops before sending the recheck index with %s', async fault => {
    const f = await interrupted(true, true)
    const { replica, previous, checkpoint, settings, archive, recover, target } = f
    f.discard()
    sql(checkpoint, db => {
      if (fault === 'short prefix') db.prepare('UPDATE recheck_sync SET previous = ?').run(f.initial)
      if (fault === 'zero') db.exec('UPDATE recheck_sync SET appended = 0')
      if (fault === 'too many') db.exec('UPDATE recheck_sync SET appended = 513')
      if (fault === 'fraction') db.exec('UPDATE recheck_sync SET appended = 2.5')
      if (fault === 'wrong count') db.exec('UPDATE recheck_sync SET appended = 2')
      if (fault === 'overlap') db.exec('INSERT INTO suspension_sync SELECT id, manifest, previous, packet FROM recheck_sync')
      if (fault === 'wrong index') db.exec("UPDATE recheck_sync SET packet = x'10'")
      if (fault === 'oversize') db.exec('UPDATE recheck_sync SET packet = zeroblob(65537)')
      if (fault === 'state') db.exec("UPDATE checkpoint SET state = 'old'")
      if (fault === 'generation') db.exec("UPDATE checkpoint SET generation = 'old'")
      if (fault === 'packets') db.exec("UPDATE retention SET packets = 'other'")
      if (fault === 'missing record') db.exec('DELETE FROM recheck_sync')
    })
    const events: string[] = []
    await expect(recover({
      ...replica,
      async get(name) { if (name !== previous || fault !== 'no predecessor') return replica.get(name) },
      async put() { events.push('write') },
      async confirm() { events.push('confirm'); throw Error('unexpected-confirmation') },
    }, fault === 'receipt' ? { async get() { return undefined } } : archive,
    fault === 'pins' ? { ...settings, pins: [] } : settings)).rejects.toThrow()
    expect(events).toEqual([])
    expect(await replica.get(f.manifest)).toBeUndefined()
    expect(existsSync(target)).toBe(false)
  })

it.each(['lost reply', 'old challenge', 'bad read-back'])('verifies the copied history again after a %s', async fault => {
  const f = await interrupted()
  const { replica, pending, previous, manifest, copied, recover, target, archive } = f
  f.discard()
  const writes: string[] = []
  const reads: string[] = []
  const challenges = new Set<string>()
  let retry = false
  const port = {
    ...replica,
    async get(name: string) {
      reads.push(name)
      const bytes = await replica.get(name)
      return !retry && fault === 'bad read-back' && name === manifest ? bytes?.slice(1) : bytes
    },
    async put(name: string, bytes: Uint8Array) {
      expect(bytes).toEqual(pending()!.packet)
      writes.push(name)
      await replica.put(name, bytes)
    },
    async confirm(...args: Parameters<typeof replica.confirm>) {
      const [name, changes, challenge] = args
      expect([name, changes]).toEqual([manifest, copied])
      expect(challenges.has(challenge)).toBe(false)
      challenges.add(challenge)
      if (!retry && fault === 'old challenge') return replica.confirm(name, changes, '0'.repeat(64))
      const reply = await replica.confirm(...args)
      if (!retry) throw Error('reply-lost')
      return reply
    },
  }
  const source = { async get(name: string) { reads.push('archive'); return archive.get(name) } }
  await expect(recover(port, source)).rejects.toThrow(/reply-lost|invalid-mill-acknowledgement|missing-mill-replica-object/)
  expect(reads.splice(0)).toEqual([manifest, previous, ...copied, 'archive', manifest])
  expect(existsSync(target)).toBe(false)
  retry = true
  await recover(port, source)
  expect(reads).toEqual([manifest, ...copied, 'archive'])
  expect(writes).toEqual([manifest])
  expect(pending()).toBeUndefined()
})

it.each(['acknowledgement', 'ticket', 'publication'])('retires the recheck record on %s', async reason => {
  const f = await interrupted()
  const { host, key, replica, head, first, second, service, pending, settings } = f
  if (reason === 'acknowledgement') await host.writer.replicateMill()
  if (reason === 'ticket') host.writer.begin(key, 'discovery')
  if (reason === 'publication') {
    const pair = new MillArchivePair([first.replica.signer, second.replica.signer], [first.replica, second.replica])
    await publishMillArchive(millWallet(), host.writer, settings, pair)
  }
  expect(pending()).toBeUndefined()
  if (await replica.get(head())) unlinkSync(service.path(head()))
  f.discard()
  await expect(f.recover()).rejects.toThrow('missing-mill-replica-object')
})

it.each(['read', 'takeover', 'confirmation'])('retains a newer generation or read during %s', async stop => {
  const f = await interrupted()
  const { host, key, replica, previous, manifest, head, pending, copied, recover } = f
  let active = host
  await expect(recover({
    ...replica,
    async get(name) {
      if (name === copied.at(-1)) {
        if (stop === 'takeover') active = await f.takeover()
        if (stop === 'read') host.writer.beginReconciliation(key)
      }
      return replica.get(name)
    },
    async confirm(...args) {
      const proof = await replica.confirm(...args)
      if (stop === 'confirmation') host.writer.beginReconciliation(key)
      return proof
    },
  })).rejects.toThrow(/stale-mill-replica|stale-mill-retention/)
  expect(head()).not.toBe(manifest)
  expect(pending()).toMatchObject({ previous, manifest: head(), appended: 5 })
  expect(existsSync(f.target)).toBe(false)
  const expected = f.saved()
  replica.put = async (name, bytes) => {
    if (name === head()) throw Error('index-not-sent')
    await f.service.replica.put(name, bytes)
  }
  await expect(active.writer.replicateMill()).rejects.toThrow('index-not-sent')
  replica.put = f.service.replica.put
  active.dispose()
  f.discard()
  expect((await recover()).read(f.checkpoint, f.settings)).toEqual(expected)
})

it('rolls back a failed recheck together with its protected index', async () => {
  const f = await interrupted()
  const before = f.pending()
  sql(f.checkpoint, db => db.exec(`CREATE TRIGGER deny BEFORE INSERT ON recheck_sync
    BEGIN SELECT RAISE(ABORT, 'device-full'); END`))
  expect(() => f.host.writer.beginReconciliation(f.key)).toThrow('device-full')
  expect(f.pending()).toEqual(before)
  expect(f.saved()).toEqual(f.expected)
  f.discard()
  expect((await f.recover()).read(f.checkpoint, f.settings)).toEqual(f.expected)
})
