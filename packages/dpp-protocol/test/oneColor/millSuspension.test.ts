import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { publishMillArchive, restoreRetainedMill } from '../../experimental/oneColor/millArchive.js'
import { MillArchivePair } from '../../experimental/oneColor/millArchiveCopies.js'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import type { MillReplica } from '../../experimental/oneColor/millReplica.js'
import { cleanup, sql, trial } from './millReceipt.js'
import { millWallet } from './millWallet.js'
import { riceTrial } from './rice.js'

async function interrupted(archived = true) {
  const f = await trial()
  const { mill, key, release, store, settings, retained, checkpoint, archive, replica, service, head, saved } = f
  if (archived) await f.publish()
  const base = head()
  let answer = ''
  await expect(mill.writer.sign(key, async layout => {
    answer = await release(layout)
    throw Error('wallet-reply-lost')
  })).rejects.toThrow('wallet-reply-lost')
  const previous = head()
  const prior = saved()
  let count = 0
  async function restore() {
    const dir = join(store.holder, 'replacement-' + ++count)
    const { files } = await restoreRetainedMill(millWallet(), settings, checkpoint, retained, archive, dir)
    const host = await riceTrial(undefined, new MillJournal(files, 'rebuild', retained), settings)
    cleanup.push(host.dispose)
    host.tick(0)
    return host
  }
  const host = await restore()
  const manifest = head()
  const expected = saved()
  expect(expected.head.seq).toBe(prior.head.seq + 1)
  expect(expected.head.generation).not.toBe(prior.head.generation)
  expect(expected.head.state).not.toBe(prior.head.state)
  expect(host.writer.status(key).phase).toBe('signing')
  const names: string[] = []
  replica.put = async (name, bytes) => {
    if (name === manifest) throw Error('manifest-not-sent')
    await service.replica.put(name, bytes)
    names.push(name)
  }
  await expect(host.writer.replicateMill()).rejects.toThrow('manifest-not-sent')
  replica.put = service.replica.put
  expect(names).toHaveLength(expected.recent.length)
  expect(new Set(names).size).toBe(names.length)
  expect(await replica.get(previous)).toBeInstanceOf(Uint8Array)
  expect(await replica.get(manifest)).toBeUndefined()
  expect(() => mill.writer.requests()).toThrow('mill-checkpoint-mismatch')
  await expect(mill.writer.replicateMill()).rejects.toThrow('mill-checkpoint-mismatch')
  const pending = () => sql(checkpoint, db => db.prepare('SELECT * FROM suspension_sync WHERE id = 1').get())
  expect(pending()).toMatchObject({ previous, manifest, packet: expect.any(Uint8Array) })
  expect(f.pending()).toBeUndefined()
  expect(sql(checkpoint, db => db.prepare('SELECT * FROM takeover_sync').get())).toBeUndefined()
  return { ...f, base, previous, manifest, names, host, answer, restore, expected, suspension: pending,
    discard() { host.dispose(); f.lose() } }
}

it.each([true, false])('recovers the copied suspension before its manifest, archived = %s', async archived => {
  const f = await interrupted(archived)
  const { discard, recover, replica, names, manifest, expected, settings, checkpoint, service, archive, key, answer } = f
  const exact = f.suspension()!.packet
  discard()
  const writes: string[] = []
  const recovered = await recover({
    ...replica,
    async put(name, bytes) {
      expect(bytes).toEqual(exact)
      writes.push(name)
      await replica.put(name, bytes)
    },
    async confirm(name, changes, challenge) {
      expect([name, changes]).toEqual([manifest, names])
      return replica.confirm(name, changes, challenge)
    },
  })
  expect(writes).toEqual([manifest])
  expect(f.suspension()).toBeUndefined()
  expect(recovered.read(checkpoint, settings)).toEqual(expected)
  const restored = await restoreRetainedMill(millWallet(), settings, checkpoint, recovered, archive,
    join(service.directory, 'recovered'))
  const next = await riceTrial(undefined, new MillJournal(restored.files, 'rebuild', recovered), settings)
  cleanup.push(next.dispose)
  next.tick(0)
  expect(next.writer.status(key).phase).toBe('signing')
  expect(recovered.read(checkpoint, settings).head.seq).toBe(expected.head.seq)
  expect(next.writer.recover(key, answer)).toBe(next.writer.restore(key).signed!.txid)
  expect(next.fundingCalls.size).toBe(0)
  expect(existsSync(service.path(manifest))).toBe(true)
})

it.each(['missing', 'substitution', 'truncated'].flatMap(fault =>
  [0, 1, 2].map(index => ({ fault, index }))))('refuses $fault at change $index without a base archive', async ({ fault, index }) => {
  const { names, service, discard, replica, recover, suspension, target, manifest, checkpoint, settings, expected } =
    await interrupted(false)
  discard()
  const row = suspension()
  const file = service.path(names[index])
  const bytes = readFileSync(file)
  if (fault === 'missing') unlinkSync(file)
  else writeFileSync(file, fault === 'substitution' ? readFileSync(service.path(names[(index + 1) % names.length])) :
    bytes.subarray(1))
  await expect(recover()).rejects.toThrow('missing-mill-replica-object')
  expect(await replica.get(manifest)).toBeUndefined()
  expect(suspension()).toEqual(row)
  expect(existsSync(target)).toBe(false)
  // Only the original bytes make a retry possible.
  writeFileSync(file, bytes, { mode: 0o600 })
  expect((await recover()).read(checkpoint, settings)).toEqual(expected)
})

it.each(['offline', 'empty', 'old', 'predecessor', 'short', 'base', 'earlier', 'suspension', 'pins', 'identity',
  'sequence', 'state', 'generation', 'packets', 'oversize', 'damaged', 'ambiguous', 'wrong-kind', 'discarded'])(
  'refuses %s evidence before sending any manifest or requesting confirmation', async fault => {
    const f = await interrupted()
    const { previous, manifest, base, names, checkpoint, settings, replica, target, archive, recover } = f
    f.discard()
    const source = { ...archive }
    const trust = structuredClone(settings)
    const events: string[] = []
    const port: MillReplica = {
      ...replica,
      async get(name) {
        if (name === manifest) {
          if (fault === 'offline') throw Error('store-offline')
          if (fault === 'empty') return new Uint8Array()
          if (fault === 'old') return replica.get(previous)
        }
        if (name === previous && fault === 'predecessor') return
        if (name === names[0] && fault === 'earlier') return replica.get(names[1])
        if (name === names[1] && fault === 'suspension') return
        return replica.get(name)
      },
      async put() { events.push('write') },
      async confirm() { events.push('confirm'); throw Error('unexpected-confirmation') },
    }
    if (fault === 'short') sql(checkpoint, db => db.prepare('UPDATE suspension_sync SET previous = ?').run(base))
    if (fault === 'base') source.get = async () => undefined
    if (fault === 'pins') trust.pins = []
    if (fault === 'identity') trust.identityKey = replica.signer
    if (fault === 'sequence') sql(checkpoint, db => db.exec('UPDATE checkpoint SET seq = seq - 1'))
    if (fault === 'state') sql(checkpoint, db => db.exec("UPDATE checkpoint SET state = 'other'"))
    if (fault === 'generation') sql(checkpoint, db => db.exec("UPDATE checkpoint SET generation = 'old'"))
    if (fault === 'packets') sql(checkpoint, db => db.exec("UPDATE retention SET packets = 'other'"))
    if (fault === 'oversize') sql(checkpoint, db => db.exec('UPDATE suspension_sync SET packet = zeroblob(65537)'))
    if (fault === 'damaged') sql(checkpoint, db => db.exec("UPDATE suspension_sync SET packet = x'80'"))
    if (fault === 'ambiguous' || fault === 'wrong-kind') {
      sql(checkpoint, db => db.exec('INSERT INTO takeover_sync SELECT * FROM suspension_sync'))
    }
    if (fault === 'wrong-kind' || fault === 'discarded') sql(checkpoint, db => db.exec('DELETE FROM suspension_sync'))
    await expect(recover(port, source, trust)).rejects.toThrow()
    expect(events).toEqual([])
    expect(f.head()).toBe(manifest)
    expect(await replica.get(manifest)).toBeUndefined()
    expect(existsSync(target)).toBe(false)
  })

it.each(['write', 'read', 'reply', 'replay', 'cleanup'])('rechecks the entire copy after a lost %s', async fault => {
  const { names, discard, replica, target, manifest, previous, recover, archive, suspension, checkpoint } = await interrupted()
  discard()
  const row = suspension()
  const writes: string[] = []
  const reads: string[] = []
  const challenges = new Set<string>()
  let first = true
  const port: MillReplica = {
    ...replica,
    async get(name) {
      reads.push(name)
      const result = await replica.get(name)
      return first && fault === 'read' && name === manifest ? result?.slice(1) : result
    },
    async put(name, bytes) {
      writes.push(name)
      await replica.put(name, bytes)
      if (first && fault === 'write') throw Error('reply-lost')
    },
    async confirm(name, changes, challenge) {
      expect(challenges.has(challenge)).toBe(false)
      challenges.add(challenge)
      const proof = await replica.confirm(name, changes, challenge)
      if (first && fault === 'reply') throw Error('reply-lost')
      if (first && fault === 'replay') return replica.confirm(name, changes, '0'.repeat(64))
      return proof
    },
  }
  const source = { async get(name: string) { reads.push('archive'); return archive.get(name) } }
  if (fault === 'cleanup') sql(checkpoint, db => db.exec(`CREATE TRIGGER deny BEFORE DELETE ON suspension_sync
    BEGIN SELECT RAISE(ABORT, 'cleanup-failed'); END`))
  await expect(recover(port, source)).rejects.toThrow(
    /reply-lost|missing-mill-replica-object|invalid-mill-acknowledgement|cleanup-failed/)
  expect(reads.slice(0, 3 + names.length)).toEqual([manifest, previous, ...names, 'archive'])
  expect(existsSync(target)).toBe(false)
  expect(suspension()).toEqual(row)
  if (fault === 'cleanup') sql(checkpoint, db => db.exec('DROP TRIGGER deny'))
  first = false
  reads.length = 0
  await recover(port, source)
  expect(reads).toEqual([manifest, ...names, 'archive'])
  expect(writes).toEqual([manifest])
  expect(suspension()).toBeUndefined()
})

it.each(['acknowledgement', 'answer', 'publication'])('retires the temporary copy on %s', async reason => {
  const { host, key, answer, replica, manifest, head, suspension, settings, first, second, discard, recover, service } =
    await interrupted()
  if (reason === 'answer') host.writer.recover(key, answer)
  if (reason === 'publication') {
    const pair = new MillArchivePair([first.replica.signer, second.replica.signer], [first.replica, second.replica])
    await publishMillArchive(millWallet(), host.writer, settings, pair)
  }
  if (reason === 'acknowledgement') await host.writer.replicateMill()
  expect(head() === manifest).toBe(reason === 'acknowledgement')
  expect(suspension()).toBeUndefined()
  if (await replica.get(head())) unlinkSync(service.path(head()))
  discard()
  await expect(recover()).rejects.toThrow('missing-mill-replica-object')
})

it.each(['previous', 'suspension', 'archive', 'put', 'read-back', 'confirm'])(
  'preserves the suspension across another takeover during %s', async stop => {
    const { replica, names, previous, manifest, restore, head, recover, discard, suspension, target, archive } =
      await interrupted()
    let replacement: Awaited<ReturnType<typeof restore>> | undefined
    async function rotate(step: string) {
      if (step === stop) replacement = await restore()
    }
    const writes: string[] = []
    const port: MillReplica = {
      ...replica,
      async get(name) {
        if (name === previous) await rotate('previous')
        if (name === names.at(-1)) await rotate('suspension')
        if (name === manifest && writes.length) await rotate('read-back')
        return replica.get(name)
      },
      async put(name, bytes) {
        writes.push(name)
        await replica.put(name, bytes)
        await rotate('put')
      },
      async confirm(...args) {
        const proof = await replica.confirm(...args)
        await rotate('confirm')
        return proof
      },
    }
    const source = { async get(name: string) { await rotate('archive'); return archive.get(name) } }
    await expect(recover(port, source)).rejects.toThrow(/stale-mill-replica|stale-mill-retention/)
    expect(writes).toEqual(['put', 'read-back', 'confirm'].includes(stop) ? [manifest] : [])
    expect(head()).not.toBe(manifest)
    expect(suspension()).toMatchObject({ manifest: head(), previous })
    expect(existsSync(target)).toBe(false)
    replacement!.dispose()
    discard()
    await recover()
    expect(suspension()).toBeUndefined()
  })

it('rolls back the generation, suspension and index together on a device failure', async () => {
  const { mill, key, store, checkpoint, settings, retained, archive, saved, head } = await trial()
  await expect(mill.writer.sign(key, async () => { throw Error('reply-lost') })).rejects.toThrow('reply-lost')
  const prior = saved()
  const previous = head()
  const { files } = await restoreRetainedMill(millWallet(), settings, checkpoint, retained, archive,
    join(store.holder, 'replacement'))
  sql(checkpoint, db => db.exec(`CREATE TRIGGER deny BEFORE UPDATE ON retention WHEN NEW.packets <> OLD.packets
    BEGIN SELECT RAISE(ABORT, 'device-full'); END`))
  await expect(riceTrial(undefined, new MillJournal(files, 'rebuild', retained), settings)).rejects.toThrow('device-full')
  expect(saved()).toEqual(prior)
  expect(head()).toEqual(previous)
  expect(mill.writer.status(key).phase).toBe('signing')
  await mill.writer.replicateMill()
})
