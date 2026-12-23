import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import {
  authoriseFirstMillArchiveReplacement, publishFirstMillArchiveReplacement, restoreRetainedMill,
  type MillReader,
} from '../../experimental/oneColor/millArchive.js'
import { MillArchivePair } from '../../experimental/oneColor/millArchiveCopies.js'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import { authoriseMillReplacement, replaceMillReplica } from '../../experimental/oneColor/millReplacement.js'
import { replicaHead } from '../../experimental/oneColor/millReplica.js'
import { MillRetention } from '../../experimental/oneColor/millRetention.js'
import { cleanup, sql, trial } from './millReceipt.js'
import { millStore } from './millStore.js'
import { millWallet } from './millWallet.js'
import { riceTrial } from './rice.js'

it.each(['write', 'reply'])('resumes the committed receipt after losing the replica %s and both files', async stop => {
  const f = await trial()
  const { mill, key, release, replica, service, store, settings, checkpoint, archive, pending, lose } = f
  const txid = await mill.writer.sign(key, release)
  const { ticket } = await mill.writer.beginNetwork(key)
  const { manifest, receipt, through } = await f.interrupt(stop === 'reply')
  const expected = sql(store.file, db => db.prepare('SELECT packet FROM replica WHERE id = 1').get()!.packet)
  lose()
  const events: string[] = []
  replica.get = name => { expect(name).toBe(manifest); events.push('get'); return service.replica.get(name) }
  replica.put = (name, bytes) => {
    expect(name).toBe(manifest)
    expect(bytes).toEqual(expected)
    events.push('put')
    return service.replica.put(name, bytes)
  }
  replica.confirm = async (...args) => {
    events.push('confirm')
    expect(args.slice(0, 2)).toEqual([manifest, []])
    return service.replica.confirm(...args)
  }
  const retained = await f.recover()
  expect(events).toEqual(stop === 'write' ? ['get', 'put', 'get', 'confirm'] : ['get', 'confirm'])
  expect(pending()).toBeUndefined()
  expect(f.head()).toBe(manifest)
  expect(retained.read(checkpoint, settings)).toMatchObject({ through, receipt, recent: [] })
  const restored = await restoreRetainedMill(millWallet(), settings, checkpoint, retained, archive, join(store.packets, 'new'))
  const next = await riceTrial(undefined, new MillJournal(restored.files, 'rebuild', retained), settings)
  cleanup.push(next.dispose)
  expect(next.writer.status(key).deliveries[0]).toMatchObject(ticket)
  expect(next.writer.restore(key).signed!.txid).toBe(txid)
  await expect(next.writer.beginNetwork(key)).rejects.toThrow()
  expect(next.fundingCalls.size).toBe(0)
})

it('requires an explicit archive source for a missing write and uses the exact confirmed single-store copy', async () => {
  const f = await trial()
  const { replica, target, reader, settings, checkpoint, service, store, lose, pending, recover } = f
  const { manifest, receipt } = await f.interrupt(false, false)
  lose()
  await expect(MillRetention.recreate(target, reader, settings, checkpoint, replica))
    .rejects.toThrow('missing-mill-replica-object')
  expect(existsSync(target)).toBe(false)
  expect(pending()).toBeInstanceOf(Uint8Array)
  const reads: string[] = []
  const retained = await recover(replica, {
    async get(name) {
      reads.push(name)
      expect(await service.replica.get(manifest)).toBeUndefined()
      return store.remote.get(name)
    },
  })
  expect(reads).toEqual([receipt.ciphertext])
  expect(retained.read(checkpoint, settings)).toMatchObject({ receipt, through: 1, recent: [] })
  expect(pending()).toBeUndefined()
})

it.each(['stale', 'offline', 'empty', 'other', 'missing', 'wrong', 'pins', 'owner', 'network', 'identity', 'policy',
  'decrypt', 'binding', 'packets', 'commitment', 'damaged', 'discarded', 'oversize'])(
  'never writes a manifest or creates a holder from %s evidence', async fault => {
    const f = await trial()
    const { service, replica, settings, checkpoint, reader, target, first, recover } = f
    const old = await f.publish()
    const { previous, manifest, receipt } = await f.interrupt()
    expect(old.ciphertext).not.toBe(receipt.ciphertext)
    f.lose()
    const port = { ...replica }
    const wallet: MillReader = { ...reader }
    const trust = structuredClone(settings)
    const archive = { ...f.archive }
    if (fault === 'stale') port.get = () => service.replica.get(previous)
    if (fault === 'offline') port.get = async () => { throw Error('read-failed') }
    if (fault === 'empty') port.get = async () => new Uint8Array()
    if (fault === 'other') port.signer = first.replica.signer
    if (fault === 'missing') archive.get = async () => undefined
    if (fault === 'wrong') archive.get = () => first.replica.get(old.ciphertext)
    if (fault === 'pins') trust.pins = []
    if (fault === 'owner') trust.owner += 'x'
    if (fault === 'network') wallet.getNetwork = async () => ({ network: 'mainnet' })
    if (fault === 'identity') wallet.getPublicKey = async () => ({ publicKey: first.replica.signer })
    if (fault === 'policy') trust.policy.maxAgeMs++
    if (fault === 'decrypt') {
      wallet.decrypt = args => args.keyID.startsWith('mill archive ') ? Promise.resolve({ plaintext: [] }) : reader.decrypt(args)
    }
    if (['binding', 'packets', 'commitment'].includes(fault)) {
      sql(checkpoint, db => db.exec("UPDATE retention SET " + fault + " = 'changed'"))
    }
    if (fault === 'damaged') sql(checkpoint, db => db.exec("UPDATE archive_sync SET packet = x'77'"))
    if (fault === 'oversize') sql(checkpoint, db => db.exec('UPDATE archive_sync SET packet = zeroblob(65537)'))
    if (fault === 'discarded') sql(checkpoint, db => db.exec('DROP TABLE archive_sync'))
    let writes = 0
    port.put = async () => { writes++ }
    await expect(recover(port, archive, trust, wallet)).rejects.toThrow()
    expect(writes).toBe(0)
    expect(existsSync(target)).toBe(false)
    expect(await replica.get(manifest)).toBeUndefined()
    expect(f.head()).toBe(manifest)
  })

it('checks the decrypted change digests before writing even when the count and ciphertext match', async () => {
  const { interrupt, reader, replica, archive, settings, target, recover, lose } = await trial()
  const { manifest } = await interrupt()
  lose()
  const plaintext = Array.from(gzipSync(JSON.stringify(['AQ=='])))
  await expect(recover(replica, archive, settings, {
    ...reader,
    decrypt: args => args.keyID.startsWith('mill archive ') ? Promise.resolve({ plaintext }) : reader.decrypt(args),
  })).rejects.toThrow('mill-checkpoint-mismatch')
  expect(await replica.get(manifest)).toBeUndefined()
  expect(existsSync(target)).toBe(false)
})

it.each(['unavailable', 'write', 'read', 'reply', 'replay', 'identity', 'cleanup'])(
  'keeps the exact publication for a fresh retry after failure at %s', async fault => {
    const f = await trial()
    const { service, replica, pending, target, recover, checkpoint, settings, first } = f
    const { manifest, receipt } = await f.interrupt()
    const initial = pending()
    f.lose()
    if (fault === 'cleanup') sql(checkpoint, db => db.exec(`CREATE TRIGGER stop BEFORE DELETE ON archive_sync
      BEGIN SELECT RAISE(ABORT, 'cleanup-failed'); END`))
    const writes: string[] = []
    const challenges = new Set<string>()
    let fail = true
    replica.put = async (name, bytes) => {
      writes.push(name)
      if (fail && fault === 'unavailable') throw Error('store-unavailable')
      await service.replica.put(name, bytes)
      if (fail && fault === 'write') throw Error('write-lost')
    }
    replica.get = async name => {
      const bytes = await service.replica.get(name)
      return fail && fault === 'read' && bytes ? bytes.slice(1) : bytes
    }
    replica.confirm = async (name, changes, challenge) => {
      expect(challenges.has(challenge)).toBe(false)
      challenges.add(challenge)
      const answer = await service.replica.confirm(name, changes, challenge)
      if (fail && fault === 'reply') throw Error('reply-lost')
      if (fail && fault === 'identity') replica.signer = first.replica.signer
      if (fail && fault === 'replay') return service.replica.confirm(name, changes, '0'.repeat(64))
      return answer
    }
    await expect(recover()).rejects.toThrow(
      /store-unavailable|write-lost|missing-mill-replica-object|reply-lost|invalid-mill-acknowledgement|stale-mill-replica|cleanup-failed/)
    expect(pending()).toEqual(initial)
    expect(existsSync(target)).toBe(false)
    if (fault === 'cleanup') sql(checkpoint, db => db.exec('DROP TRIGGER stop'))
    fail = false
    replica.signer = service.replica.signer
    const result = await recover()
    expect(result.read(checkpoint, settings).receipt).toEqual(receipt)
    expect(pending()).toBeUndefined()
    expect(writes).toEqual(fault === 'unavailable' ? [manifest, manifest] : [manifest])
  })

it('rolls back promotion and retirement if the protected device cannot hold the new manifest', async () => {
  const { publish, checkpoint, head, saved, mill, key, release, pending } = await trial()
  await publish()
  await mill.writer.sign(key, release)
  const before = saved()
  expect(before.recent).toHaveLength(2)
  const manifest = head()
  sql(checkpoint, db => db.exec(`CREATE TRIGGER stop BEFORE INSERT ON archive_sync
    BEGIN SELECT RAISE(ABORT, 'device-full'); END`))
  await expect(publish()).rejects.toThrow('device-full')
  expect(saved()).toEqual(before)
  expect(head()).toBe(manifest)
  expect(pending()).toBeUndefined()
  sql(checkpoint, db => db.exec('DROP TRIGGER stop'))
  const receipt = await publish()
  expect(saved()).toMatchObject({ receipt, through: 3, recent: [] })
  expect(pending()).toBeUndefined()
})

it('clears a completed retry and never repairs a later deletion using an acknowledged publication', async () => {
  const { interrupt, pending, mill, service, recover, target, lose } = await trial()
  const { manifest } = await interrupt()
  expect(pending()).toBeInstanceOf(Uint8Array)
  await mill.writer.replicateMill()
  expect(pending()).toBeUndefined()
  lose()
  unlinkSync(service.path(manifest))
  await expect(recover()).rejects.toThrow('missing-mill-replica-object')
  expect(existsSync(target)).toBe(false)
})

it.each(['edit', 'takeover'])('never covers an unreplicated %s with a prior complete receipt', async fault => {
  const f = await trial()
  const { interrupt, mill, pending, target, recover, store, key, settings, checkpoint } = f
  const { manifest } = await interrupt()
  if (fault === 'edit') mill.writer.cancel(key)
  else {
    mill.close()
    unlinkSync(mill.file)
    const retained = await MillRetention.open(store.file, millWallet(), settings, f.replica)
    const restored = await restoreRetainedMill(millWallet(), settings, checkpoint, retained, f.archive,
      join(store.packets, 'takeover'))
    const next = await riceTrial(undefined, new MillJournal(restored.files, 'rebuild', retained), settings)
    next.dispose()
  }
  expect(f.head()).not.toBe(manifest)
  expect(pending()).toBeUndefined()
  f.lose()
  await expect(recover()).rejects.toThrow('missing-mill-replica-object')
  expect(existsSync(target)).toBe(false)
})

it.each(['archive', 'write', 'confirmation'])(
  'cannot clear a later publication at the same height while waiting for %s', async stop => {
    const f = await trial()
    const { interrupt, replica, recover, target, pending, head, archive, publish, saved, settings, checkpoint } = f
    const first = await interrupt()
    const revision = saved().head
    const port = { ...replica }
    const source = { ...archive }
    const writes: string[] = []
    const supersede = async () => {
      replica.put = async () => { throw Error('new-replica-write-missing') }
      await expect(publish()).rejects.toThrow('new-replica-write-missing')
      replica.put = f.service.replica.put
    }
    if (stop === 'archive') source.get = async name => { await supersede(); return archive.get(name) }
    port.put = async (name, bytes) => {
      writes.push(name)
      await replica.put(name, bytes)
      if (stop === 'write') await supersede()
    }
    port.confirm = async (...args) => {
      const result = await replica.confirm(...args)
      if (stop === 'confirmation') await supersede()
      return result
    }
    await expect(recover(port, source)).rejects.toThrow(/stale-mill-replica|stale-mill-retention/)
    expect(writes).toEqual(stop === 'archive' ? [] : [first.manifest])
    expect(head()).not.toBe(first.manifest)
    expect(saved().head).toEqual(revision)
    expect(pending()).toBeInstanceOf(Uint8Array)
    expect(existsSync(target)).toBe(false)
    const second = saved().receipt
    expect(second).not.toEqual(first.receipt)
    f.lose()
    const result = await recover()
    expect(result.read(checkpoint, settings).receipt).toEqual(second)
    expect(pending()).toBeUndefined()
  })

it('does not consume an interrupted publication when the holder path already exists', async () => {
  const { interrupt, recover, pending, target, lose } = await trial()
  await interrupt(true)
  lose()
  sql(target, db => db.exec('CREATE TABLE existing (id INTEGER)'))
  const old = readFileSync(target)
  await expect(recover()).rejects.toThrow('EEXIST')
  expect(readFileSync(target)).toEqual(old)
  expect(pending()).toBeInstanceOf(Uint8Array)
  unlinkSync(target)
  await recover()
  expect(pending()).toBeUndefined()
})

it('downloads the intact replica without a publication record on an older checkpoint', async () => {
  const { interrupt, checkpoint, recover, lose, target } = await trial()
  await interrupt(true)
  sql(checkpoint, db => db.exec('DROP TABLE archive_sync'))
  lose()
  await recover()
  expect(existsSync(target)).toBe(true)
})

const from = '2026-12-21T10:00:00.000Z'
const until = '2026-12-21T10:10:00.000Z'
const now = () => from

it('clears the protected copy on a successful holder-approved replica replacement', async () => {
  const { interrupt, checkpoint, settings, replica, archive, store, pending, recover, lose } = await trial()
  const successor = millStore('successor')
  cleanup.push(successor.dispose)
  const { manifest } = await interrupt()
  const wallet = millWallet()
  const permit = await authoriseMillReplacement(wallet, settings, checkpoint,
    { retiring: replica.signer, successor: successor.replica.signer, from, until }, now)
  await replaceMillReplica(wallet, settings, checkpoint, permit, successor.replica, archive, store.file, now)
  expect(pending()).toBeUndefined()
  expect(replicaHead(checkpoint, successor.replica.signer)).toBe(manifest)
  lose()
  await expect(recover()).rejects.toThrow('wrong-mill-replica')
  await recover(successor.replica)
})

it('repairs a missing write after activation of the holder-approved first pair', async () => {
  const { first, second, replica, service, settings, mill, publish, checkpoint, saved, pending, recover, lose } = await trial()
  const successor = millStore('successor')
  cleanup.push(successor.dispose)
  const confirm = second.replica.confirm
  second.replica.confirm = async () => { throw Error('lost-reply') }
  await expect(publish()).rejects.toThrow('lost-reply')
  second.replica.confirm = confirm
  const wallet = millWallet()
  const permit = await authoriseFirstMillArchiveReplacement(wallet, mill.writer, settings, {
    retiring: first.replica.signer, survivor: second.replica.signer, successor: successor.replica.signer, from, until,
  }, now)
  const pair = new MillArchivePair([successor.replica.signer, second.replica.signer], [successor.replica, second.replica])
  replica.put = async () => { throw Error('replica-offline') }
  await expect(publishFirstMillArchiveReplacement(wallet, mill.writer, settings, permit, pair, now))
    .rejects.toThrow('replica-offline')
  const receipt = saved().receipt
  expect(receipt?.ciphertext).toBe(permit.change.ciphertext)
  expect(pending()).toBeInstanceOf(Uint8Array)
  lose()
  const retained = await recover(service.replica, successor.replica)
  expect(retained.read(checkpoint, settings)).toMatchObject({ receipt, through: 1, recent: [] })
  expect(pending()).toBeUndefined()
})
