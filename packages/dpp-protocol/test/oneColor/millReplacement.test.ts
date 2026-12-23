import { existsSync, readdirSync, rmSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { publishMillArchive, restoreRetainedMill } from '../../experimental/oneColor/millArchive.js'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import {
  authoriseMillReplacement, millReplacementStatus, replaceMillReplica, type MillPermit,
} from '../../experimental/oneColor/millReplacement.js'
import { replicaHead, type MillReplica } from '../../experimental/oneColor/millReplica.js'
import { MillRetention } from '../../experimental/oneColor/millRetention.js'
import { identity, publisher } from './bicycle.js'
import { retainedBackup } from './millRetained.js'
import { millStore, replicaIdentity } from './millStore.js'
import { millSettings, millWallet } from './millWallet.js'
import { riceTrial } from './rice.js'

const cleanup: (() => void)[] = []
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close() })
const from = '2026-12-21T10:00:00.000Z'
const until = '2026-12-21T10:10:00.000Z'
const now = () => from

function sql<T>(path: string, run: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(path)
  try { return run(db) } finally { db.close() }
}

async function trial() {
  const original = millStore()
  const target = millStore('successor')
  cleanup.push(original.dispose, target.dispose)
  const old = { ...original.replica }
  const store = await retainedBackup(old)
  cleanup.push(store.dispose)
  const mill = await riceTrial(undefined, store.journal('enrol'))
  cleanup.push(mill.dispose)
  const { draft, release } = await mill.build('A', mill.action('A', 0, 'ISSUE'))
  const { key } = mill.writer.reserve(draft)
  const settings = millSettings(mill, store.slot)
  const { checkpoint, file, remote } = store
  const choice = { retiring: replicaIdentity(), successor: replicaIdentity('successor'), from, until }
  const permit = (review = choice, time = now) => authoriseMillReplacement(millWallet(), settings, checkpoint, review, time)
  const move = (approval: MillPermit, to = target.replica, time = now) =>
    replaceMillReplica(millWallet(), settings, checkpoint, approval, to, remote, file, time)
  const status = () => millReplacementStatus(checkpoint)
  const publish = () => publishMillArchive(millWallet(), mill.writer, settings, remote)
  const pinned = () => sql(checkpoint, db => db.prepare('SELECT signer FROM replica').get()!.signer)
  return { old, original, target, store, mill, key, release, settings, checkpoint, choice, permit, move, status, publish, pinned }
}

it.each(['network', 'identity', 'signature', 'late', 'revised'])('rejects the holder prompt on %s', async fault => {
  const { choice, settings, checkpoint, publish, status } = await trial()
  const wallet = millWallet()
  let time = from
  await expect(authoriseMillReplacement({
    ...wallet,
    getNetwork: async () => ({ network: fault === 'network' ? 'mainnet' : 'testnet' }),
    getPublicKey: async args => fault === 'identity' ? { publicKey: identity(publisher) } : wallet.getPublicKey(args),
    async createSignature(args) {
      const answer = await wallet.createSignature(args)
      if (fault === 'signature') answer.signature[0] ^= 1
      if (fault === 'late') time = until
      if (fault === 'revised') await publish()
      return answer
    },
  }, settings, checkpoint, choice, () => time)).rejects.toThrow(
    /wrong-network|wrong-mill-wallet|invalid-mill-permit|mill-permit-expired|stale-mill-permit/)
  expect(status()).toBeUndefined()
})

it('refuses role overlap, altered approvals, wrong settings and unapproved destinations before copying', async () => {
  const { choice, settings, checkpoint, target, permit, move, status, store } = await trial()
  for (const successor of [choice.retiring, settings.identityKey, 'unknown']) {
    await expect(permit({ ...choice, successor })).rejects.toThrow('wrong-mill-successor')
  }
  const approval = await permit()
  for (const change of [{ until: from }, { manifest: '0'.repeat(64) }, { successor: identity(publisher) }, { sequence: 2 }]) {
    await expect(move({ ...approval, change: { ...approval.change, ...change } })).rejects.toThrow('invalid-mill-permit')
  }
  await expect(move(approval, { ...target.replica, signer: identity(publisher) })).rejects.toThrow('wrong-mill-successor')
  await expect(move(approval, target.replica, () => until)).rejects.toThrow('mill-permit-expired')
  await expect(replaceMillReplica(millWallet(), { ...settings, pins: [] }, checkpoint, approval, target.replica,
    store.remote, store.file, now)).rejects.toThrow('stale-mill-permit')
  expect(status()).toBeUndefined()
  expect(readdirSync(target.directory)).toEqual([])
})

it('rejects a valid signature from a different slot and a superseded receipt at the same height', async () => {
  const first = await trial()
  const second = await trial()
  const permit = await first.permit()
  await expect(second.move(permit)).rejects.toThrow('stale-mill-permit')
  await first.publish()
  expect((await first.permit()).change.root).toBe(permit.change.root)
  await expect(first.move(permit)).rejects.toThrow('stale-mill-permit')
  expect(first.status()).toBeUndefined()
  expect(readdirSync(first.target.directory)).toEqual([])
})

it.each(['write', 'manifest', 'object', 'signature', 'order', 'signer', 'expiry', 'commit'])(
  'keeps the old pin suspended over a failed %s and retries the same decision', async fault => {
    const { checkpoint, target, original, choice, permit, move, status, pinned, mill, key, release } = await trial()
    const txid = await mill.writer.sign(key, release)
    const approval = await permit()
    const good = target.replica
    let time = from
    const candidate: MillReplica = {
      ...good,
      async put(name, bytes) {
        if (fault === 'write' && readdirSync(target.directory).length) throw Error('interrupted')
        await good.put(name, bytes)
      },
      async get(name) {
        if (fault === 'manifest' && name === approval.change.manifest) return
        if (fault === 'object' && name !== approval.change.manifest) return good.get(approval.change.manifest)
        return good.get(name)
      },
      async confirm(manifest, changes, challenge) {
        if (fault === 'signature') return original.replica.confirm(manifest, changes, challenge)
        if (fault === 'order') changes.reverse()
        if (fault === 'signer') candidate.signer = choice.retiring
        if (fault === 'expiry') time = until
        return good.confirm(manifest, changes, challenge)
      },
    }
    if (fault === 'commit') sql(checkpoint, db => db.exec(`CREATE TRIGGER stop AFTER UPDATE OF signer ON replica
      BEGIN SELECT RAISE(ABORT, 'commit-interrupted'); END`))
    await expect(move(approval, candidate, () => time)).rejects.toThrow(
      /interrupted|missing-mill-replica-object|invalid-mill-acknowledgement|stale-mill-replica|mill-permit-expired/)
    expect(pinned()).toBe(choice.retiring)
    expect(status()).toEqual({ pending: true, permit: approval })
    await expect(mill.writer.beginNetwork(key)).rejects.toThrow('mill-replacement-pending')
    for (const signer of [choice.retiring, choice.successor]) {
      expect(() => replicaHead(checkpoint, signer)).toThrow('mill-replacement-pending')
    }
    if (fault === 'commit') sql(checkpoint, db => db.exec('DROP TRIGGER stop'))
    const retry = fault === 'expiry'
      ? await permit({ ...choice, from: until, until: '2026-12-21T10:20:00.000Z' }, () => time)
      : status()!.permit
    await expect(move(retry, good, () => time)).resolves.toEqual({ through: 0, later: 3 })
    expect(pinned()).toBe(choice.successor)
    expect(status()).toEqual({ pending: false, permit: retry })
    await expect(mill.writer.replicateMill()).rejects.toThrow('wrong-mill-replica')
    expect(mill.fundingCalls.get(key.requestId)).toBe(1)
    expect(txid).toHaveLength(64)
  })

it('can finish a fully staged transfer after losing the host, holder file and first reply', async () => {
  const { checkpoint, target, old, store, settings, mill, key, release, permit, move, status, publish } = await trial()
  await publish()
  const txid = await mill.writer.sign(key, release)
  const approval = await permit()
  const { replica } = target
  let previous: Uint8Array
  await expect(move(approval, { ...replica, async confirm(...args) {
    previous = await replica.confirm(...args)
    throw Error('reply-lost')
  } })).rejects.toThrow('reply-lost')
  mill.dispose()
  store.loseArchive()
  rmSync(store.holder, { recursive: true })
  const retry = (candidate: MillReplica) =>
    replaceMillReplica(millWallet(), settings, checkpoint, status()!.permit, candidate, store.remote, undefined, now)
  await expect(retry({ ...replica, confirm: async () => previous })).rejects.toThrow('invalid-mill-acknowledgement')
  expect(await retry(replica)).toEqual({ through: 1, later: 2 })
  const file = join(target.directory, 'fresh.sqlite')
  await expect(MillRetention.recreate(file, millWallet(), settings, checkpoint, old)).rejects.toThrow('wrong-mill-replica')
  expect(existsSync(file)).toBe(false)
  const retained = await MillRetention.recreate(file, millWallet(), settings, checkpoint, replica)
  const restored = await restoreRetainedMill(millWallet(), settings, checkpoint, retained, store.remote,
    join(target.directory, 'rebuilt'))
  const next = await riceTrial(undefined, new MillJournal(restored.files, 'rebuild', retained), restored.settings)
  cleanup.push(next.dispose)
  expect(next.writer.restore(key).signed?.txid).toBe(txid)
  expect(next.fundingCalls.size).toBe(0)
  await expect(next.writer.sign(key, release)).rejects.toThrow('signing-unavailable')
})

it('keeps the mill suspended if the separate archive is missing, unreadable or incomplete', async () => {
  const { publish, store, choice, permit, move, pinned, status, target } = await trial()
  const base = await publish()
  const bytes = (await store.remote.get(base.ciphertext))!
  const approval = await permit()
  unlinkSync(join(store.packets, base.ciphertext))
  await expect(move(approval)).rejects.toThrow('wrong-mill-archive')
  expect(readdirSync(target.directory)).toEqual([approval.change.manifest])
  expect(pinned()).toBe(choice.retiring)
  expect(status()?.pending).toBe(true)
  const get = store.remote.get
  store.remote.get = async () => new Uint8Array([1])
  await expect(move(approval)).rejects.toThrow('wrong-mill-archive')
  store.remote.get = get
  await store.remote.put(base.ciphertext, bytes)
  expect(await move(approval)).toEqual({ through: 1, later: 0 })
})

it('cannot activate a partial destination after the last local change disappears', async () => {
  const { store, permit, target, move, checkpoint, settings, pinned, choice, status } = await trial()
  const approval = await permit()
  await expect(move(approval, { ...target.replica, async put(name, packet) {
    if (name === approval.change.manifest) throw Error('interrupted')
    await target.replica.put(name, packet)
  } })).rejects.toThrow('interrupted')
  sql(store.file, db => db.exec('DELETE FROM recent'))
  await expect(move(approval)).rejects.toThrow('missing-retained-change')
  await expect(replaceMillReplica(millWallet(), settings, checkpoint, approval, target.replica, store.remote,
    undefined, now)).rejects.toThrow('missing-mill-replica-object')
  expect(pinned()).toBe(choice.retiring)
  expect(status()?.pending).toBe(true)
})

it('cannot undo a newer holder decision while an earlier acknowledgement is in flight', async () => {
  const { target, permit, move, status, pinned, choice } = await trial()
  const other = millStore('other')
  cleanup.push(other.dispose)
  const first = await permit()
  const stale = await permit({ ...choice, successor: other.replica.signer })
  await expect(move(first, { ...target.replica, async confirm(...args) {
    await expect(move(stale, other.replica)).rejects.toThrow('stale-mill-permit')
    const second = await permit({ ...choice, successor: other.replica.signer })
    expect(second.change.sequence).toBe(2)
    await move(second, other.replica)
    return target.replica.confirm(...args)
  } })).rejects.toThrow('wrong-mill-replica')
  expect(status()?.pending).toBe(false)
  expect(pinned()).toBe(other.replica.signer)
})

it('requires a fresh permit even if the holder later restores the original signer for identical bytes', async () => {
  const { permit, move, choice, old, pinned, status } = await trial()
  const first = await permit()
  await move(first)
  const reverse = await permit({ ...choice, retiring: choice.successor, successor: choice.retiring })
  await move(reverse, old)
  expect(pinned()).toBe(choice.retiring)
  await expect(move(first)).rejects.toThrow('stale-mill-permit')
  expect(status()).toEqual({ pending: false, permit: reverse })
})

it('stops a superseded transfer before sending another object or the manifest', async () => {
  const { target, permit, move, choice, pinned, mill, key, release } = await trial()
  const other = millStore('other')
  cleanup.push(other.dispose)
  await mill.writer.sign(key, release)
  const first = await permit()
  await expect(move(first, { ...target.replica, async put(name, bytes) {
    await target.replica.put(name, bytes)
    const second = await permit({ ...choice, successor: other.replica.signer })
    await move(second, other.replica)
  } })).rejects.toThrow('stale-mill-permit')
  expect(pinned()).toBe(other.replica.signer)
  expect(readdirSync(target.directory)).toHaveLength(1)
  expect(await target.replica.get(first.change.manifest)).toBeUndefined()
})

it('requires a new connection before reusing an intact holder file with the new signer', async () => {
  const { target, permit, move, old, choice, store, settings, mill, key, release } = await trial()
  await move(await permit())
  Object.assign(old, target.replica)
  await expect(mill.writer.sign(key, release)).rejects.toThrow('wrong-mill-replica')
  expect(mill.fundingCalls.size).toBe(0)
  const retained = await MillRetention.open(store.file, millWallet(), settings, target.replica)
  mill.reopen(new MillJournal(store.files, 'open', retained))
  await mill.writer.sign(key, release)
  expect(mill.fundingCalls.get(key.requestId)).toBe(1)
  expect(replicaHead(store.checkpoint, choice.successor)).toHaveLength(64)
})

it('withholds funding if a pending replacement overtakes the original acknowledgement', async () => {
  const { old, original, target, mill, key, release, move, permit, status } = await trial()
  old.confirm = async (...args) => {
    const signature = await original.replica.confirm(...args)
    const candidate = { ...target.replica, async put() { throw Error('interrupted') } }
    await expect(move(await permit(), candidate)).rejects.toThrow('interrupted')
    return signature
  }
  await expect(mill.writer.sign(key, release)).rejects.toThrow('mill-replacement-pending')
  expect(status()?.pending).toBe(true)
  expect(mill.fundingCalls.size).toBe(0)
})
