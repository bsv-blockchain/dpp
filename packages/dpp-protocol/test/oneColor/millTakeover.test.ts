import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { publishMillArchive, restoreRetainedMill, type MillReader } from '../../experimental/oneColor/millArchive.js'
import { MillArchivePair } from '../../experimental/oneColor/millArchiveCopies.js'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import { MillRetention } from '../../experimental/oneColor/millRetention.js'
import type { MillReplica } from '../../experimental/oneColor/millReplica.js'
import { TestHeaders } from './inspection.js'
import { cleanup, sql, trial } from './millReceipt.js'
import { millWallet } from './millWallet.js'
import { riceTrial } from './rice.js'

async function setup() {
  const f = await trial()
  const { store, checkpoint, retained, settings, archive } = f
  let count = 0
  const takeover = async () => {
    const path = join(store.holder, 'host-' + ++count)
    const { files } = await restoreRetainedMill(millWallet(), settings, checkpoint, retained, archive, path)
    const host = await riceTrial(undefined, new MillJournal(files, 'rebuild', retained), settings)
    cleanup.push(host.dispose)
    return host
  }
  const device = () => sql(checkpoint, db => db.prepare('SELECT * FROM checkpoint').get()!)
  const pending = () => sql(checkpoint, db => {
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'takeover_sync'").get()) {
      return db.prepare('SELECT * FROM takeover_sync WHERE id = 1').get()
    }
  })
  return { ...f, takeover, device, pending }
}

it.each(['reserved', 'signing', 'signed'])('repairs only the changed writer generation for a %s request', async phase => {
  const f = await setup()
  const { mill, key, release, takeover, device, saved, head, lose, recover, settings, checkpoint } = f
  await f.publish()
  if (phase === 'signing') {
    await expect(mill.writer.sign(key, async () => { throw Error('lost-reply') })).rejects.toThrow('lost-reply')
  }
  if (phase === 'signed') {
    await mill.writer.sign(key, release)
    await mill.writer.beginNetwork(key)
  }
  // The first suspension of a signing request is a real edit. Retain it
  // before testing an immediate second failure with the same requests.
  const prior = await takeover()
  await prior.writer.replicateMill()
  const before = device()
  const previous = head()
  const after = await takeover()
  const current = device()
  const manifest = head()
  expect(current).toEqual({ ...before, generation: expect.any(String), root: expect.any(String) })
  expect(current.generation).not.toBe(before.generation)
  expect(current.root).not.toBe(before.root)
  expect(manifest).not.toBe(previous)
  expect(() => prior.writer.requests()).toThrow()
  expect(() => mill.writer.requests()).toThrow()
  const expected = saved()
  prior.dispose()
  after.dispose()
  lose()
  expect(await f.replica.get(manifest)).toBeUndefined()
  expect(await f.replica.get(previous)).toBeInstanceOf(Uint8Array)
  const retained = await recover()
  expect(retained.read(checkpoint, settings)).toEqual(expected)
  expect(device()).toEqual(current)
  expect(head()).toBe(manifest)
  expect(await f.replica.get(manifest)).toBeInstanceOf(Uint8Array)
})

async function ready(published = true) {
  const f = await setup()
  const { mill, key, release, head, pending, takeover, device } = f
  if (published) await f.publish()
  const earlier = head()
  await mill.writer.sign(key, release)
  const { ticket } = await mill.writer.beginNetwork(key)
  const previous = head()
  const host = await takeover()
  const manifest = head()
  const row = pending()
  expect(row).toMatchObject({ previous, manifest })
  expect(row!.packet).toBeInstanceOf(Uint8Array)
  expect((row!.packet as Uint8Array).length).toBeLessThanOrEqual(65536)
  return { ...f, previous, manifest, earlier, ticket, host, row, current: device() }
}

it('recovers before the first receipt using only the ordered encrypted changes', async () => {
  const { host, lose, checkpoint, reader, settings, replica, target, pending, key, ticket } = await ready(false)
  host.dispose()
  lose()
  const retained = await MillRetention.recreate(target, reader, settings, checkpoint, replica)
  expect(pending()).toBeUndefined()
  const archive = { async get() { throw Error('unexpected-archive') } }
  const restored = await restoreRetainedMill(millWallet(), settings, checkpoint, retained, archive, target + '.files')
  expect([restored.through, restored.later]).toEqual([0, 4])
  const next = await riceTrial(undefined, new MillJournal(restored.files, 'rebuild', retained), settings)
  cleanup.push(next.dispose)
  expect(next.writer.status(key).deliveries[0]).toMatchObject(ticket)
  await expect(next.writer.beginNetwork(key)).rejects.toThrow()
  expect(next.fundingCalls.size).toBe(0)
})

it('keeps the copied predecessor over consecutive rotations without changes', async () => {
  const { host, previous, manifest, head, pending, takeover, lose, recover, checkpoint, settings, device } = await ready()
  const next = await takeover()
  expect(head()).not.toBe(manifest)
  expect(pending()).toMatchObject({ previous, manifest: head() })
  const current = device()
  host.dispose()
  next.dispose()
  lose()
  expect((await recover()).read(checkpoint, settings).head).toEqual(current)
  expect(pending()).toBeUndefined()
})

it('refuses a missing suspension even though the signing attempt is readable', async () => {
  const { mill, key, release, head, takeover, pending, recover, lose, replica, target, device } = await setup()
  await expect(mill.writer.sign(key, async layout => {
    await release(layout)
    throw Error('lost-reply')
  })).rejects.toThrow('lost-reply')
  const previous = head()
  const seq = device().seq
  const host = await takeover()
  expect(device().seq).toBe(Number(seq) + 1)
  expect(pending()).toBeUndefined()
  host.dispose()
  lose()
  expect(await replica.get(previous)).toBeInstanceOf(Uint8Array)
  await expect(recover()).rejects.toThrow('missing-mill-replica-object')
  expect(existsSync(target)).toBe(false)
})

it('never accepts an earlier reconciliation on the unchanged attempt revision', async () => {
  const { mill, key, release, takeover, device } = await setup()
  await mill.writer.sign(key, release)
  const { ticket } = await mill.writer.beginNetwork(key)
  mill.writer.answer(key, ticket, 'seen')
  const prior = await takeover()
  prior.tick(0)
  const read = prior.writer.beginReconciliation(key)
  await prior.writer.replicateMill()
  const before = device()
  const next = await takeover()
  next.tick(0)
  expect(device().seq).toBe(before.seq)
  expect(device().state).toBe(before.state)
  expect(device().generation).not.toBe(read.generation)
  await expect(next.writer.finishReconciliation(key, read, new TestHeaders(), { networkSeen: true }))
    .rejects.toThrow('stale-reconciliation')
  expect(next.writer.beginReconciliation(key).recheckNetwork).toBe(true)
})

it.each(['answer', 'acknowledged', 'publication'])('retires the takeover index after %s', async reason => {
  const f = await ready()
  const { host, pending, ticket, key, replica, service, head, manifest, recover, target, lose } = f
  if (reason === 'answer') host.writer.answer(key, ticket, 'unavailable')
  if (reason === 'acknowledged') {
    await host.writer.replicateMill()
    expect(head()).toBe(manifest)
    unlinkSync(service.path(manifest))
  }
  if (reason === 'publication') {
    const { first, second } = f
    const pair = new MillArchivePair([first.replica.signer, second.replica.signer], [first.replica, second.replica])
    await publishMillArchive(millWallet(), host.writer, f.settings, pair)
    expect(head()).not.toBe(manifest)
    unlinkSync(service.path(head()))
  }
  expect(pending()).toBeUndefined()
  expect(await replica.get(head())).toBeUndefined()
  host.dispose()
  lose()
  await expect(recover()).rejects.toThrow('missing-mill-replica-object')
  expect(existsSync(target)).toBe(false)
})

it.each(['offline', 'empty', 'stale', 'predecessor', 'unrelated', 'missing', 'corrupt', 'archive', 'history',
  'network', 'wallet', 'pins', 'policy', 'signer', 'generation', 'state', 'height', 'binding', 'packets', 'commitment',
  'damaged', 'oversize', 'discarded'])('withholds the new manifest and holder on %s evidence', async fault => {
  const f = await ready()
  const { host, replica, manifest, previous, earlier, settings, reader, checkpoint, target, archive, recover } = f
  host.dispose()
  f.lose()
  const wallet: MillReader = { ...reader }
  const trust = structuredClone(settings)
  const source = { ...archive }
  const events: string[] = []
  const port: MillReplica = {
    ...replica,
    async get(name) {
      if (name === manifest) {
        if (fault === 'offline') throw Error('store-offline')
        if (fault === 'empty') return new Uint8Array()
        if (fault === 'stale') return replica.get(previous)
      } else if (name === previous) {
        if (fault === 'predecessor') return
      } else {
        if (fault === 'missing') return
        if (fault === 'corrupt') return (await replica.get(name))!.slice(1)
      }
      return replica.get(name)
    },
    async put() { events.push('write') },
    async confirm() { events.push('confirm'); throw Error('unexpected-confirmation') },
  }
  if (fault === 'unrelated') sql(checkpoint, db => db.prepare('UPDATE takeover_sync SET previous = ?').run(earlier))
  if (fault === 'archive') source.get = async () => undefined
  if (fault === 'history') {
    const plaintext = Array.from(gzipSync(JSON.stringify(['AQ=='])))
    wallet.decrypt = args => args.keyID.startsWith('mill archive ') ? Promise.resolve({ plaintext }) : reader.decrypt(args)
  }
  if (fault === 'network') wallet.getNetwork = async () => ({ network: 'mainnet' })
  if (fault === 'wallet') wallet.getPublicKey = async () => ({ publicKey: replica.signer })
  if (fault === 'pins') trust.pins = []
  if (fault === 'policy') trust.policy.maxAgeMs++
  if (fault === 'signer') port.signer = f.first.replica.signer
  if (['generation', 'state'].includes(fault)) sql(checkpoint, db => db.exec("UPDATE checkpoint SET " + fault + " = 'old'"))
  if (fault === 'height') sql(checkpoint, db => db.exec('UPDATE checkpoint SET seq = seq + 1'))
  if (['binding', 'packets', 'commitment'].includes(fault)) {
    sql(checkpoint, db => db.exec("UPDATE retention SET " + fault + " = 'changed'"))
  }
  if (fault === 'damaged') sql(checkpoint, db => db.exec("UPDATE takeover_sync SET packet = x'79'"))
  if (fault === 'oversize') sql(checkpoint, db => db.exec('UPDATE takeover_sync SET packet = zeroblob(65537)'))
  if (fault === 'discarded') sql(checkpoint, db => db.exec('DELETE FROM takeover_sync'))
  await expect(recover(port, source, trust, wallet)).rejects.toThrow()
  expect(events).toEqual([])
  expect(existsSync(target)).toBe(false)
  expect(f.head()).toBe(manifest)
  expect(await replica.get(manifest)).toBeUndefined()
})

it.each(['write', 'read', 'reply', 'replay', 'signer', 'cleanup', 'occupied'])(
  'retries after %s with a fresh challenge and no second write', async fault => {
    const f = await ready()
    const { host, replica, recover, device, current, pending, row, target, manifest, checkpoint, settings } = f
    host.dispose()
    f.lose()
    const challenges = new Set<string>()
    const writes: string[] = []
    let fail = true
    const port: MillReplica = {
      ...replica,
      async get(name) {
        const bytes = await replica.get(name)
        return fail && fault === 'read' && name === manifest ? bytes?.slice(1) : bytes
      },
      async put(name, bytes) {
        writes.push(name)
        expect(bytes).toEqual(row!.packet)
        await replica.put(name, bytes)
        if (fail && fault === 'write') throw Error('lost-write')
      },
      async confirm(name, changes, challenge) {
        expect(challenges.has(challenge)).toBe(false)
        challenges.add(challenge)
        const answer = await replica.confirm(name, changes, challenge)
        if (fail && fault === 'reply') throw Error('lost-reply')
        if (fail && fault === 'replay') return replica.confirm(name, changes, '0'.repeat(64))
        if (fail && fault === 'signer') port.signer = f.first.replica.signer
        return answer
      },
    }
    if (fault === 'cleanup') sql(checkpoint, db => db.exec(`CREATE TRIGGER stop BEFORE DELETE ON takeover_sync
      BEGIN SELECT RAISE(ABORT, 'cleanup-failed'); END`))
    if (fault === 'occupied') sql(target, db => db.exec('CREATE TABLE existing (id INTEGER)'))
    await expect(recover(port)).rejects.toThrow(
      /lost-write|missing-mill-replica-object|lost-reply|invalid-mill-acknowledgement|stale-mill-replica|cleanup-failed|EEXIST/)
    expect(device()).toEqual(current)
    expect(pending()).toEqual(row)
    expect(existsSync(target)).toBe(fault === 'occupied')
    if (fault === 'cleanup') sql(checkpoint, db => db.exec('DROP TRIGGER stop'))
    if (fault === 'occupied') unlinkSync(target)
    fail = false
    port.signer = replica.signer
    const retained = await recover(port)
    expect(retained.read(checkpoint, settings).head).toEqual(current)
    expect(pending()).toBeUndefined()
    expect(writes).toEqual([manifest])
  })

it.each(['prior', 'change', 'archive', 'put', 'confirm'])(
  'never promotes or clears a superseded generation during %s', async stop => {
    const f = await ready()
    const { replica, takeover, recover, manifest, previous, pending, head, target, archive } = f
    const writes: string[] = []
    let rotated = false
    async function wait(step: string) {
      if (rotated || step !== stop) return
      rotated = true
      await takeover()
    }
    const port: MillReplica = {
      ...replica,
      async get(name) {
        if (name !== manifest) await wait(name === previous ? 'prior' : 'change')
        return replica.get(name)
      },
      async put(name, bytes) {
        writes.push(name)
        await replica.put(name, bytes)
        await wait('put')
      },
      async confirm(...args) {
        const reply = await replica.confirm(...args)
        await wait('confirm')
        return reply
      },
    }
    const source = { async get(name: string) { await wait('archive'); return archive.get(name) } }
    await expect(recover(port, source)).rejects.toThrow(/stale-mill-replica|stale-mill-retention/)
    expect(rotated).toBe(true)
    expect(writes).toEqual(['put', 'confirm'].includes(stop) ? [manifest] : [])
    expect(existsSync(target)).toBe(false)
    expect(head()).not.toBe(manifest)
    expect(pending()).toMatchObject({ manifest: head(), previous })
    await recover()
    expect(pending()).toBeUndefined()
  })

it('rolls back writer rotation and leaves the previous writer usable on a device failure', async () => {
  const { host, device, head, current, manifest, pending, row, checkpoint, takeover } = await ready()
  sql(checkpoint, db => db.exec(`CREATE TRIGGER stop BEFORE INSERT ON takeover_sync
    BEGIN SELECT RAISE(ABORT, 'device-full'); END`))
  await expect(takeover()).rejects.toThrow('device-full')
  expect(device()).toEqual(current)
  expect(head()).toBe(manifest)
  expect(pending()).toEqual(row)
  expect(host.writer.requests()).toHaveLength(1)
})
