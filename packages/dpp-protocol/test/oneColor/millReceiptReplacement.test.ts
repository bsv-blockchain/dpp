import { existsSync, readdirSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import {
  authoriseMillReplacement, millReplacementStatus, replaceMillReplica,
} from '../../experimental/oneColor/millReplacement.js'
import { replicaHead, type MillReplica } from '../../experimental/oneColor/millReplica.js'
import { cleanup, sql, trial } from './millReceipt.js'
import { millStore } from './millStore.js'
import { millWallet } from './millWallet.js'

const from = '2026-12-21T10:00:00.000Z'
const until = '2026-12-21T10:10:00.000Z'
const now = () => from

async function interrupted(after = false) {
  const f = await trial()
  const { checkpoint, settings, replica, reader, mill, key, release, second } = f
  const next = millStore('successor')
  cleanup.push(next.dispose)
  const old = await f.publish()
  await mill.writer.sign(key, release)
  const { manifest, through, receipt } = await f.interrupt(after)
  const packet = f.pending()
  f.lose()
  f.first.dispose()
  const choice = { retiring: replica.signer, successor: next.replica.signer, from, until }
  const approve = (successor = choice.successor) =>
    authoriseMillReplacement(millWallet(), settings, checkpoint, { ...choice, successor }, now)
  const permit = await approve()
  const status = () => millReplacementStatus(checkpoint)
  const move = (port: MillReplica = next.replica, approval = permit, clock = now) =>
    replaceMillReplica(reader, settings, checkpoint, approval, port, second.replica, undefined, clock)
  return { ...f, next, old, manifest, through, receipt, packet, approve, permit, status, move }
}

it.each(['write', 'reply'])('seeds an empty approved successor after losing the %s and both files', async stop => {
  const f = await interrupted(stop === 'reply')
  const { next, second, move, through, manifest, packet, pending, status, permit, checkpoint, settings, receipt } = f
  const events: string[] = []
  const get = second.replica.get
  second.replica.get = name => {
    expect(name).toBe(receipt.ciphertext)
    events.push('archive')
    return get(name)
  }
  const port: MillReplica = {
    ...next.replica,
    get(name) {
      expect(status()).toEqual({ pending: true, permit })
      expect(name).toBe(manifest)
      events.push('get')
      return next.replica.get(name)
    },
    put(name, bytes) {
      expect(name).toBe(manifest)
      expect(bytes).toEqual(packet)
      events.push('put')
      return next.replica.put(name, bytes)
    },
    confirm(name, changes, challenge) {
      expect([name, changes]).toEqual([manifest, []])
      events.push('confirm')
      return next.replica.confirm(name, changes, challenge)
    },
  }
  expect(await move(port)).toEqual({ through, later: 0 })
  expect(events).toEqual(['archive', 'get', 'put', 'get', 'confirm', 'archive'])
  expect(readdirSync(next.directory)).toEqual([manifest])
  expect(status()).toEqual({ pending: false, permit })
  expect(replicaHead(checkpoint, port.signer)).toBe(manifest)
  expect(pending()).toBeUndefined()
  await expect(f.recover()).rejects.toThrow('wrong-mill-replica')
  expect(existsSync(f.target)).toBe(false)
  const restored = await f.recover(next.replica)
  expect(restored.read(checkpoint, settings)).toMatchObject({ through, receipt, recent: [] })
})

it.each(['signature', 'successor', 'expired', 'settings', 'wallet', 'archive', 'older', 'history',
  'binding', 'commitment', 'packets', 'height', 'packet', 'oversize', 'manifest', 'revision', 'withdrawn'])(
  'withholds the manifest and decision before successor access on %s failure', async fault => {
    const f = await interrupted()
    const { checkpoint, next, manifest, permit, reader, settings, second, old, status } = f
    const trust = structuredClone(settings)
    const approval = structuredClone(permit)
    const wallet = { ...reader }
    const source = { ...second.replica }
    const events: string[] = []
    const port: MillReplica = {
      signer: next.replica.signer,
      async get() { events.push('get'); return undefined },
      async put() { events.push('put') },
      async confirm() { events.push('confirm'); throw Error('unexpected-confirm') },
    }
    if (fault === 'signature') approval.signature = '00'.repeat(64)
    if (fault === 'successor') port.signer = f.replica.signer
    if (fault === 'settings') trust.pins = []
    if (fault === 'wallet') wallet.getPublicKey = async () => ({ publicKey: port.signer })
    if (fault === 'archive') source.get = async () => undefined
    if (fault === 'older') source.get = () => second.replica.get(old.ciphertext)
    if (fault === 'history') {
      const plaintext = Array.from(gzipSync(JSON.stringify(Array(f.through).fill('AQ=='))))
      wallet.decrypt = args => args.keyID.startsWith('mill archive ') ? Promise.resolve({ plaintext }) : reader.decrypt(args)
    }
    if (['binding', 'commitment', 'packets'].includes(fault)) {
      sql(checkpoint, db => db.exec("UPDATE retention SET " + fault + " = 'changed'"))
    }
    if (fault === 'height') sql(checkpoint, db => db.exec('UPDATE checkpoint SET seq = seq + 1'))
    if (fault === 'packet') sql(checkpoint, db => db.exec("UPDATE archive_sync SET packet = x'78'"))
    if (fault === 'oversize') sql(checkpoint, db => db.exec('UPDATE archive_sync SET packet = zeroblob(65537)'))
    if (fault === 'manifest') sql(checkpoint, db => db.exec("UPDATE archive_sync SET manifest = 'other'"))
    if (fault === 'revision' || fault === 'withdrawn') source.get = async name => {
      sql(checkpoint, db => db.exec(fault === 'revision' ? "UPDATE checkpoint SET state = 'other'" : 'DELETE FROM archive_sync'))
      return second.replica.get(name)
    }
    await expect(replaceMillReplica(wallet, trust, checkpoint, approval, port, source, undefined,
      () => fault === 'expired' ? until : from)).rejects.toThrow()
    expect(events).toEqual([])
    expect(status()).toBeUndefined()
    expect(f.head()).toBe(manifest)
    expect(existsSync(f.target)).toBe(false)
  })

it('requires separate store identities and cannot seed from an acknowledged publication', async () => {
  const { checkpoint, approve, second, next, move, status } = await interrupted()
  await expect(approve(second.replica.signer)).rejects.toThrow('wrong-mill-archives')
  sql(checkpoint, db => db.exec('DELETE FROM archive_sync'))
  await expect(move()).rejects.toThrow('missing-mill-replica-object')
  expect(readdirSync(next.directory)).toEqual([])
  expect(status()).toBeUndefined()
})

it.each(['offline', 'conflict', 'empty', 'put', 'readback', 'reply', 'challenge', 'signer', 'archive', 'cleanup'])(
  'keeps the original decision and retries without rewriting a staged copy after %s', async fault => {
    const f = await interrupted(true)
    const { next, manifest, packet, permit, pending, status, move, second, checkpoint, through } = f
    const events: string[] = []
    const challenges = new Set<string>()
    const get = second.replica.get
    let reads = 0
    let fail = true
    if (fault === 'archive') second.replica.get = async name => ++reads === 2 ? undefined : get(name)
    if (fault === 'cleanup') sql(checkpoint, db => db.exec(`CREATE TRIGGER stop BEFORE DELETE ON archive_sync
      BEGIN SELECT RAISE(ABORT, 'cleanup-failed'); END`))
    const port: MillReplica = {
      ...next.replica,
      async get(name) {
        events.push('get')
        const bytes = await next.replica.get(name)
        if (fail && fault === 'offline') throw Error('store-offline')
        if (fail && fault === 'conflict') return second.replica.get(f.old.ciphertext)
        if (fail && fault === 'empty') return new Uint8Array()
        if (fail && fault === 'readback' && bytes) return bytes.slice(1)
        return bytes
      },
      async put(name, bytes) {
        events.push('put')
        await next.replica.put(name, bytes)
        if (fail && fault === 'put') throw Error('lost-write-reply')
      },
      async confirm(name, changes, challenge) {
        events.push('confirm')
        expect(challenges.has(challenge)).toBe(false)
        challenges.add(challenge)
        const reply = await next.replica.confirm(name, changes, challenge)
        if (fail && fault === 'reply') throw Error('lost-confirmation')
        if (fail && fault === 'challenge') return next.replica.confirm(name, changes, '0'.repeat(64))
        if (fail && fault === 'signer') port.signer = f.replica.signer
        return reply
      },
    }
    await expect(move(port)).rejects.toThrow(
      /store-offline|missing-mill-replica-object|lost-write-reply|lost-confirmation|invalid-mill-acknowledgement|stale-mill-replica|wrong-mill-archive|cleanup-failed/)
    expect(status()).toEqual({ pending: true, permit })
    expect(pending()).toEqual(packet)
    expect(sql(checkpoint, db => db.prepare('SELECT signer FROM replica').get()?.signer)).toBe(f.replica.signer)
    await expect(f.recover()).rejects.toThrow('mill-replacement-pending')
    await expect(f.recover(next.replica)).rejects.toThrow('mill-replacement-pending')
    expect(existsSync(f.target)).toBe(false)
    if (fault === 'cleanup') sql(checkpoint, db => db.exec('DROP TRIGGER stop'))
    const absent = ['offline', 'conflict', 'empty'].includes(fault)
    if (absent) expect(events).toEqual(['get'])
    const first = events.length
    fail = false
    port.signer = next.replica.signer
    expect(await move(port, status()!.permit)).toEqual({ through, later: 0 })
    expect(events.slice(first)).toEqual(absent ? ['get', 'put', 'get', 'confirm'] : ['get', 'confirm'])
    expect(events.filter(op => op === 'put')).toHaveLength(1)
    expect(Uint8Array.from((await next.replica.get(manifest))!)).toEqual(packet)
    expect(pending()).toBeUndefined()
    expect(status()).toEqual({ pending: false, permit })
  })

const steps = ['get', 'put', 'readback', 'confirm']
it.each(steps)('stops at %s when a permit expires during the transfer', async stop => {
  const { next, pending, packet, permit, move, status } = await interrupted()
  const events: string[] = []
  let time = from
  function wait(step: string) {
    events.push(step)
    if (step === stop) time = until
  }
  const port: MillReplica = {
    ...next.replica,
    get(name) { wait(events.length ? 'readback' : 'get'); return next.replica.get(name) },
    put(name, bytes) { wait('put'); return next.replica.put(name, bytes) },
    confirm(...args) { wait('confirm'); return next.replica.confirm(...args) },
  }
  await expect(move(port, permit, () => time)).rejects.toThrow('mill-permit-expired')
  expect(events).toEqual(steps.slice(0, steps.indexOf(stop) + 1))
  expect(status()).toEqual({ pending: true, permit })
  expect(pending()).toEqual(packet)
})

it.each(steps)('stops at %s when the holder chooses another empty successor', async stop => {
  const { next, approve, pending, packet, move, status, checkpoint, manifest, through } = await interrupted()
  const other = millStore('other')
  cleanup.push(other.dispose)
  const events: string[] = []
  async function wait(step: string) {
    events.push(step)
    if (step !== stop) return
    const newer = await approve(other.replica.signer)
    expect(newer.change.sequence).toBe(2)
    await expect(move({ ...other.replica, async get() { throw Error('temporarily-offline') } }, newer))
      .rejects.toThrow('temporarily-offline')
    expect(status()).toEqual({ pending: true, permit: newer })
  }
  const port: MillReplica = {
    ...next.replica,
    async get(name) { await wait(events.length ? 'readback' : 'get'); return next.replica.get(name) },
    async put(name, bytes) { await next.replica.put(name, bytes); await wait('put') },
    async confirm(...args) {
      const answer = await next.replica.confirm(...args)
      await wait('confirm')
      return answer
    },
  }
  await expect(move(port)).rejects.toThrow('stale-mill-permit')
  await expect(move(port)).rejects.toThrow('stale-mill-permit')
  expect(events).toEqual(steps.slice(0, steps.indexOf(stop) + 1))
  expect(pending()).toEqual(packet)
  expect(await move(other.replica, status()!.permit)).toEqual({ through, later: 0 })
  expect(replicaHead(checkpoint, other.replica.signer)).toBe(manifest)
  expect(() => replicaHead(checkpoint, next.replica.signer)).toThrow('wrong-mill-replica')
})

it('checks the protected state once more after the final archive read', async () => {
  const { checkpoint, move, second, packet, pending, status } = await interrupted()
  const get = second.replica.get
  let reads = 0
  second.replica.get = async name => {
    if (++reads === 2) sql(checkpoint, db => db.exec("UPDATE checkpoint SET generation = 'other'"))
    return get(name)
  }
  await expect(move()).rejects.toThrow('stale-mill-retention')
  expect(pending()).toEqual(packet)
  expect(status()?.pending).toBe(true)
})
