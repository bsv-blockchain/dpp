import { existsSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { publishMillArchive, restoreRetainedMill } from '../../experimental/oneColor/millArchive.js'
import { MillArchivePair } from '../../experimental/oneColor/millArchiveCopies.js'
import {
  authoriseMillArchiveReplacement, millArchiveReplacementStatus, replaceMillArchive, type MillArchivePermit,
} from '../../experimental/oneColor/millArchiveReplacement.js'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import { authoriseMillReplacement, replaceMillReplica } from '../../experimental/oneColor/millReplacement.js'
import type { MillReplica } from '../../experimental/oneColor/millReplica.js'
import { MillRetention } from '../../experimental/oneColor/millRetention.js'
import { retainedBackup } from './millRetained.js'
import { millStore, replicaIdentity } from './millStore.js'
import { millSettings, millWallet } from './millWallet.js'
import { riceTrial } from './rice.js'

const cleanup: (() => void)[] = []
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close() })
const from = '2026-12-21T10:00:00.000Z'
const until = '2026-12-21T10:10:00.000Z'
const now = () => from
const offline = async (): Promise<never> => { throw Error('offline') }

function edit(file: string, sql: string) {
  const db = new DatabaseSync(file)
  try { db.exec(sql) } finally { db.close() }
}

async function trial(replicated = true) {
  const first = millStore('archive one')
  const second = millStore('archive two')
  const next = millStore('archive three')
  const recent = millStore()
  cleanup.push(first.dispose, second.dispose, next.dispose, recent.dispose)
  const replica = replicated ? recent.replica : undefined
  const store = await retainedBackup(replica)
  cleanup.push(store.dispose)
  const mill = await riceTrial(undefined, store.journal('enrol'))
  cleanup.push(mill.dispose)
  const { draft, release } = await mill.build('A', mill.action('A', 0, 'ISSUE'))
  const { key } = mill.writer.reserve(draft)
  const settings = millSettings(mill, store.slot)
  const { checkpoint, file } = store
  const retained = await MillRetention.open(file, millWallet(), settings, replica)
  const snapshot = () => retained.read(checkpoint, settings)
  const choice = { retiring: replicaIdentity('archive one'), survivor: replicaIdentity('archive two'),
    successor: replicaIdentity('archive three'), from, until }
  const a = { ...first.replica }
  const b = { ...second.replica }
  const c = { ...next.replica }
  const pair = new MillArchivePair([choice.retiring, choice.survivor], [a, b])
  const publish = (stores = pair) => publishMillArchive(millWallet(), mill.writer, settings, stores)
  const status = () => millArchiveReplacementStatus(checkpoint)
  const permit = (review = choice, time = now) =>
    authoriseMillArchiveReplacement(millWallet(), settings, checkpoint, retained, review, time)
  const move = (approval: MillArchivePermit, source = b, target = c, time = now) =>
    replaceMillArchive(millWallet(), settings, checkpoint, retained, approval, source, target, time)
  return { mill, key, release, store, checkpoint, settings, retained, choice, a, b, c, first, second, next, recent,
    snapshot, publish, permit, status, move }
}

it.each([0, 1])('replaces only position %i and publishes later changes under the new pair', async position => {
  const { a, b, c, choice, mill, key, release, publish, permit, move, status, snapshot } = await trial(position === 0)
  const base = await publish()
  await mill.writer.sign(key, release)
  const before = snapshot()
  const review = position ? { ...choice, retiring: choice.survivor, survivor: choice.retiring } : choice
  const approval = await permit(review)
  const survivor = position ? a : b
  const retired = position ? b : a
  Object.assign(retired, { get: offline, put: offline, confirm: offline })
  expect(approval.change).toMatchObject({ ...review, position, sequence: 1, ciphertext: base.ciphertext, through: 1 })
  expect(await move(approval, survivor)).toEqual({ through: 1, later: 2 })
  expect(status()).toEqual({ permit: approval, pending: false })
  expect(snapshot()).toEqual(before)
  expect(await c.get(base.ciphertext)).toEqual(await survivor.get(base.ciphertext))
  await expect(publish()).rejects.toThrow('wrong-mill-archives')
  await expect(move(approval, survivor)).rejects.toThrow('wrong-mill-archives')
  const updated = await publish(position ? new MillArchivePair([a.signer, c.signer], [a, c])
    : new MillArchivePair([c.signer, b.signer], [c, b]))
  expect(updated.ciphertext).not.toBe(base.ciphertext)
  expect(await c.get(updated.ciphertext)).toEqual(await survivor.get(updated.ciphertext))
  expect(snapshot()).toMatchObject({ through: 3, receipt: updated, recent: [] })
})

it('requires an enrolled pair and a confirmed receipt before asking for a signature', async () => {
  const { b, permit, publish, status } = await trial()
  b.confirm = offline
  await expect(publish()).rejects.toThrow('offline')
  await expect(permit()).rejects.toThrow('missing-mill-archive')
  expect(status()).toBeUndefined()
  const single = await trial()
  await publishMillArchive(millWallet(), single.mill.writer, single.settings, single.store.remote)
  await expect(single.permit()).rejects.toThrow('missing-mill-archives')
})

it('rejects overlapping roles, different connections, changed terms and a replica approval', async () => {
  const { settings, checkpoint, choice, retained, permit, publish, move, status, a, b, c, next } = await trial()
  await publish()
  for (const successor of [a.signer, b.signer, settings.identityKey, 'malformed', replicaIdentity()]) {
    await expect(permit({ ...choice, successor })).rejects.toThrow(/wrong-mill-successor|wrong-mill-archives/)
  }
  await expect(permit({ ...choice, survivor: c.signer })).rejects.toThrow('wrong-mill-archives')
  const approval = await permit()
  for (const edit of [{ survivor: a.signer }, { position: 1 }, { successor: b.signer }, { ciphertext: '0'.repeat(64) },
    { sequence: 2 }, { until: from }, { revision: '1'.repeat(64) }, { through: 2 }]) {
    await expect(move({ ...approval, change: { ...approval.change, ...edit } })).rejects.toThrow('invalid-mill-permit')
  }
  const other = await authoriseMillReplacement(millWallet(), settings, checkpoint,
    { retiring: replicaIdentity(), successor: c.signer, from, until }, now)
  await expect(move({ ...approval, signature: other.signature })).rejects.toThrow('invalid-mill-permit')
  await expect(move(approval, a)).rejects.toThrow('wrong-mill-archives')
  await expect(move(approval, b, a)).rejects.toThrow('wrong-mill-archives')
  await expect(move(approval, b, c, () => until)).rejects.toThrow('mill-permit-expired')
  await expect(replaceMillArchive(millWallet(), { ...settings, pins: [] }, checkpoint, retained, approval, b, c, now))
    .rejects.toThrow('wrong-mill-settings')
  expect(status()).toBeUndefined()
  expect(readdirSync(next.directory)).toEqual([])
})

it.each(['network', 'identity', 'signature', 'expired', 'revised'])('checks the holder prompt on %s', async fault => {
  const { choice, settings, retained, checkpoint, publish, status } = await trial()
  await publish()
  const wallet = millWallet()
  let time = from
  await expect(authoriseMillArchiveReplacement({
    ...wallet,
    getNetwork: async () => ({ network: fault === 'network' ? 'mainnet' : 'testnet' }),
    getPublicKey: async args => fault === 'identity' ? { publicKey: choice.retiring } : wallet.getPublicKey(args),
    async createSignature(args) {
      const answer = await wallet.createSignature(args)
      if (fault === 'signature') answer.signature[0] ^= 1
      if (fault === 'expired') time = until
      if (fault === 'revised') await publish()
      return answer
    },
  }, settings, checkpoint, retained, choice, () => time)).rejects.toThrow(
    /wrong-network|wrong-mill-wallet|invalid-mill-permit|mill-permit-expired|stale-mill-permit/)
  expect(status()).toBeUndefined()
})

it.each(['missing', 'unconfirmed', 'signature', 'wallet', 'suffix', 'changed'])(
  'checks the complete source before giving the successor a packet on %s', async fault => {
    const { store, b, c, first, second, next, settings, checkpoint, retained, key, mill, release,
      publish, permit, status } = await trial()
    const base = await publish()
    await mill.writer.sign(key, release)
    const approval = await permit()
    if (fault === 'missing') unlinkSync(second.path(base.ciphertext))
    if (fault === 'unconfirmed') {
      b.confirm = offline
      await expect(publish()).rejects.toThrow('offline')
      const other = readdirSync(second.directory).find(name => name !== base.ciphertext)!
      b.get = () => second.replica.get(other)
    }
    if (fault === 'signature') b.confirm = first.replica.confirm
    if (fault === 'changed') b.confirm = async (...args) => {
      b.signer = c.signer
      return second.replica.confirm(...args)
    }
    if (fault === 'suffix') edit(store.file, "UPDATE recent SET packet = x'00'")
    const wallet = millWallet()
    if (fault === 'wallet') wallet.decrypt = offline
    await expect(replaceMillArchive(wallet, settings, checkpoint, retained, approval, b, c, now))
      .rejects.toThrow(/wrong-mill-archive|invalid-mill-acknowledgement|offline|invalid-retained-change/)
    expect(status()).toBeUndefined()
    expect(readdirSync(next.directory)).toEqual([])
  })

it.each(['write', 'read', 'proof', 'expiry', 'signer', 'commit'])(
  'preserves recovery, blocks publication and retries after a failed %s', async fault => {
    const { store, checkpoint, settings, retained, b, c, next, choice, key, mill, release, publish, snapshot, permit, status,
      move } = await trial()
    const base = await publish()
    await mill.writer.sign(key, release)
    const before = snapshot()
    const approval = await permit()
    let time = from
    const target: MillReplica = {
      ...c,
      async put(name, bytes) {
        await c.put(name, bytes)
        if (fault === 'write') throw Error('interrupted')
      },
      get: fault === 'read' ? async () => undefined : c.get,
      async confirm(...args) {
        const answer = await c.confirm(...args)
        if (fault === 'expiry') time = until
        if (fault === 'proof') return b.confirm(...args)
        if (fault === 'signer') target.signer = b.signer
        return answer
      },
    }
    if (fault === 'commit') edit(checkpoint, `CREATE TRIGGER stop BEFORE UPDATE ON archives
      BEGIN SELECT RAISE(ABORT, 'commit-failed'); END`)
    await expect(move(approval, b, target, () => time)).rejects.toThrow(
      /interrupted|wrong-mill-archive|mill-permit-expired|invalid-mill-acknowledgement|commit-failed/)
    expect(status()).toEqual({ pending: true, permit: approval })
    expect(snapshot()).toEqual(before)
    expect(readdirSync(next.directory)).toEqual([base.ciphertext])
    await expect(publish()).rejects.toThrow('mill-archive-replacement-pending')
    const targetDir = join(store.holder, 'recovered')
    const restored = await restoreRetainedMill(millWallet(), settings, checkpoint, retained, b, targetDir)
    expect(existsSync(targetDir)).toBe(true)
    expect([restored.through, restored.later]).toEqual([1, 2])
    if (fault === 'commit') edit(checkpoint, 'DROP TRIGGER stop')
    const retry = fault === 'expiry'
      ? await permit({ ...choice, from: time, until: '2026-12-21T10:20:00.000Z' }, () => time)
      : status()!.permit
    expect(await move(retry, b, c, () => time)).toEqual({ through: 1, later: 2 })
    expect(status()).toEqual({ pending: false, permit: retry })
    expect(snapshot()).toEqual(before)
  })

it('keeps a decision pending if a later change is damaged during read-back', async () => {
  const { store, b, c, mill, key, release, publish, permit, move, status } = await trial()
  await publish()
  await mill.writer.sign(key, release)
  const approval = await permit()
  await expect(move(approval, b, { ...c, async confirm(...args) {
    const reply = await c.confirm(...args)
    edit(store.file, "UPDATE recent SET packet = x'00' WHERE seq = 2")
    return reply
  } })).rejects.toThrow('invalid-retained-change')
  expect(status()).toEqual({ permit: approval, pending: true })
})

it.each(['survivor', 'successor'])('rejects a replayed %s acknowledgement after restart', async role => {
  const { b, c, second, next, publish, permit, status, move } = await trial()
  await publish()
  const approval = await permit()
  let first: Uint8Array
  const store = role === 'survivor' ? b : c
  const original = role === 'survivor' ? second.replica : next.replica
  store.confirm = async (...args) => {
    first = await original.confirm(...args)
    throw Error('lost-reply')
  }
  await expect(move(approval)).rejects.toThrow('lost-reply')
  store.confirm = async () => first
  await expect(move(approval)).rejects.toThrow('invalid-mill-acknowledgement')
  expect(status()?.pending).toBe(role === 'survivor' ? undefined : true)
  store.confirm = original.confirm
  await move(approval)
  expect(status()?.pending).toBe(false)
})

it('refuses the earlier permit after a new receipt at the same height or a new writer generation', async () => {
  const { mill, store, retained, settings, publish, permit, move, b, next } = await trial()
  const old = await publish()
  const first = await permit()
  expect((await publish()).root).toBe(old.root)
  await expect(move(first)).rejects.toThrow('stale-mill-permit')
  const second = await permit()
  const restored = await restoreRetainedMill(millWallet(), settings, store.checkpoint, retained, b, join(store.holder, 'new'))
  mill.close()
  const replacement = await riceTrial(undefined, new MillJournal(restored.files, 'rebuild', retained), settings)
  cleanup.push(replacement.dispose)
  await expect(move(second)).rejects.toThrow('stale-mill-permit')
  expect(readdirSync(next.directory)).toEqual([])
})

it('refuses a changed journal while the incoming store is signing and permits a fresh decision', async () => {
  const { key, mill, release, b, c, publish, permit, move, status, snapshot } = await trial()
  const base = await publish()
  const first = await permit()
  await expect(move(first, b, { ...c, async confirm(...args) {
    const reply = await c.confirm(...args)
    await mill.writer.sign(key, release)
    return reply
  } })).rejects.toThrow('stale-mill-permit')
  expect(status()?.pending).toBe(true)
  await expect(move(first)).rejects.toThrow('stale-mill-permit')
  const second = await permit()
  expect(second.change.sequence).toBe(2)
  expect(await move(second)).toEqual({ through: 1, later: 2 })
  expect(snapshot().receipt).toEqual(base)
  expect(mill.fundingCalls.size).toBe(1)
})

it('cannot restore an earlier choice after a newer approval or a separately authorised return', async () => {
  const { a, b, c, choice, permit, publish, move, status } = await trial()
  const other = millStore('archive four')
  cleanup.push(other.dispose)
  await publish()
  const first = await permit()
  const review = { ...choice, successor: other.replica.signer }
  const race = await permit(review)
  await expect(move(first, b, { ...c, async confirm(...args) {
    await expect(move(race, b, other.replica)).rejects.toThrow('stale-mill-permit')
    const second = await permit(review)
    expect(second.change.sequence).toBe(2)
    await move(second, b, other.replica)
    return c.confirm(...args)
  } })).rejects.toThrow('wrong-mill-archives')
  expect(status()?.permit.change.successor).toBe(review.successor)
  const reverse = await permit({ ...choice, retiring: review.successor, successor: a.signer })
  await move(reverse, b, a)
  await expect(move(first)).rejects.toThrow('stale-mill-permit')
  expect(status()).toEqual({ pending: false, permit: reverse })
})

it('suspends an upload in flight and discards its staged offer when repair commits', async () => {
  const { b, c, second, key, release, mill, publish, permit, move, snapshot } = await trial()
  const base = await publish()
  await mill.writer.sign(key, release)
  const approval = await permit()
  let staged = ''
  b.confirm = async (...args) => {
    staged = args[0]
    b.confirm = second.replica.confirm
    const reply = await b.confirm(...args)
    await expect(move(approval, b, { ...c, put: offline })).rejects.toThrow('offline')
    return reply
  }
  await expect(publish()).rejects.toThrow('mill-archive-replacement-pending')
  expect(snapshot().receipt).toEqual(base)
  await move(approval)
  expect(await c.get(staged)).toBeUndefined()
  const current = await publish(new MillArchivePair([c.signer, b.signer], [c, b]))
  expect(current.ciphertext).not.toBe(staged)
  expect(snapshot().recent).toEqual([])
})

it('prevents a pending archive destination from also taking over recent changes', async () => {
  const { checkpoint, store, b, c, settings, permit, move, publish } = await trial()
  await publish()
  const choice = { retiring: replicaIdentity(), successor: c.signer, from, until }
  const other = await authoriseMillReplacement(millWallet(), settings, checkpoint, choice, now)
  const approval = await permit()
  await expect(move(approval, b, { ...c, put: offline })).rejects.toThrow('offline')
  await expect(authoriseMillReplacement(millWallet(), settings, checkpoint, choice, now)).rejects.toThrow('wrong-mill-archives')
  await expect(replaceMillReplica(millWallet(), settings, checkpoint, other, c, b, store.file, now))
    .rejects.toThrow('wrong-mill-archives')
  await move(approval)
})

it('refuses a stale archive choice after its destination takes over recent changes', async () => {
  const { checkpoint, store, b, c, settings, permit, publish, status } = await trial()
  await publish()
  const choice = { retiring: replicaIdentity(), successor: c.signer, from, until }
  const approval = await permit()
  const other = await authoriseMillReplacement(millWallet(), settings, checkpoint, choice, now)
  await replaceMillReplica(millWallet(), settings, checkpoint, other, c, b, store.file, now)
  const retained = await MillRetention.open(store.file, millWallet(), settings, c)
  await expect(replaceMillArchive(millWallet(), settings, checkpoint, retained, approval, b, c, now))
    .rejects.toThrow('wrong-mill-archives')
  expect(status()).toBeUndefined()
})
