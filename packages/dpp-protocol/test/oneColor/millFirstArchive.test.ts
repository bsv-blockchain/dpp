import { readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import {
  authoriseFirstMillArchiveReplacement, publishFirstMillArchiveReplacement, publishMillArchive, restoreRetainedMill,
} from '../../experimental/oneColor/millArchive.js'
import { MillArchivePair } from '../../experimental/oneColor/millArchiveCopies.js'
import {
  authoriseMillArchiveReplacement, millArchiveReplacementStatus, replaceMillArchive, type MillArchivePermit,
} from '../../experimental/oneColor/millArchiveReplacement.js'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import { authoriseMillReplacement } from '../../experimental/oneColor/millReplacement.js'
import { MillRetention } from '../../experimental/oneColor/millRetention.js'
import { retainedBackup } from './millRetained.js'
import { millStore, replicaIdentity } from './millStore.js'
import { millSettings, millWallet } from './millWallet.js'
import { riceTrial } from './rice.js'

const from = '2026-12-21T10:00:00.000Z'
const until = '2026-12-21T10:10:00.000Z'
const now = () => from
const offline = async (): Promise<never> => { throw Error('offline') }
const cleanup: (() => void)[] = []
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close() })

function sql<T>(file: string, run: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(file)
  try { return run(db) } finally { db.close() }
}
const edit = (file: string, statement: string) => sql(file, db => db.exec(statement))

async function trial(replicated = true) {
  const first = millStore('archive one')
  const second = millStore('archive two')
  const third = millStore('archive three')
  const recent = millStore()
  cleanup.push(first.dispose, second.dispose, third.dispose, recent.dispose)
  const replica = replicated ? recent.replica : undefined
  const store = await retainedBackup(replica)
  cleanup.push(store.dispose)
  const mill = await riceTrial(undefined, store.journal('enrol'))
  cleanup.push(mill.dispose)
  const { draft, release } = await mill.build('A', mill.action('A', 0, 'ISSUE'))
  const { key } = mill.writer.reserve(draft)
  const settings = millSettings(mill, store.slot)
  const { file, checkpoint } = store
  const retained = await MillRetention.open(file, millWallet(), settings, replica)
  const snapshot = () => retained.read(checkpoint, settings)
  const a = { ...first.replica }
  const b = { ...second.replica }
  const c = { ...third.replica }
  const choice = { retiring: replicaIdentity('archive one'), survivor: replicaIdentity('archive two'),
    successor: replicaIdentity('archive three'), from, until }
  const original = new MillArchivePair([choice.retiring, choice.survivor], [a, b])
  const updated = new MillArchivePair([choice.successor, choice.survivor], [c, b])
  const publish = (pair = original) => publishMillArchive(millWallet(), mill.writer, settings, pair)
  const approve = (review = choice) => authoriseFirstMillArchiveReplacement(millWallet(), mill.writer, settings, review, now)
  const finish = (permit: MillArchivePermit, pair = updated, time = now) =>
    publishFirstMillArchiveReplacement(millWallet(), mill.writer, settings, permit, pair, time)
  const status = () => millArchiveReplacementStatus(checkpoint)
  const signers = () => sql(checkpoint, db => {
    const row = db.prepare('SELECT first, second FROM archives').get()!
    return [row.first, row.second]
  })
  async function interrupt() {
    b.confirm = offline
    await expect(publish()).rejects.toThrow('offline')
    b.confirm = second.replica.confirm
    return readdirSync(first.directory)[0]
  }
  return { store, mill, key, release, settings, checkpoint, file, retained, recent, choice, first, second, third,
    a, b, c, original, updated, publish, approve, finish, snapshot, interrupt, status, signers }
}

it.each([0, 1])('changes position %i only with the first receipt and both fresh responses', async position => {
  const f = await trial(!position)
  const { mill, settings, store, choice, a, c, signers, original, publish, approve, finish, status, snapshot } = f
  const abandoned = await f.interrupt()
  const before = snapshot()
  const pair = position ? new MillArchivePair([a.signer, c.signer], [a, c]) : f.updated
  const review = position ? { ...choice, retiring: choice.survivor, survivor: choice.retiring } : choice
  const approval = await approve(review)
  expect(approval.change).toMatchObject({ ...review, through: 0, sequence: 1, position })
  expect(approval.change.ciphertext).not.toBe(abandoned)
  expect(status()).toEqual({ pending: true, permit: approval })
  expect(signers()).toEqual(original.signers)
  expect(snapshot()).toEqual(before)
  expect(readdirSync(f.third.directory)).toEqual([])
  await expect(publish()).rejects.toThrow('mill-archive-replacement-pending')
  await expect(publish(pair)).rejects.toThrow('mill-archive-replacement-pending')
  await expect(publishMillArchive(millWallet(), mill.writer, settings, store.remote))
    .rejects.toThrow('mill-archive-replacement-pending')
  const receipt = await finish(approval, pair)
  expect(receipt.ciphertext).toBe(approval.change.ciphertext)
  expect(await c.get(receipt.ciphertext)).toEqual(await (position ? a : f.b).get(receipt.ciphertext))
  expect(signers()).toEqual(pair.signers)
  expect(status()).toEqual({ pending: false, permit: approval })
  expect(snapshot()).toMatchObject({ through: 1, recent: [], receipt })
  await expect(publish()).rejects.toThrow('wrong-mill-archives')
  await expect(finish(approval, pair)).rejects.toThrow(/stale-mill-permit|wrong-mill-archives/)
  await expect(approve(review)).rejects.toThrow(/first-mill-archive-required|wrong-mill-archives/)
  const later = await authoriseMillArchiveReplacement(millWallet(), settings, f.checkpoint, f.retained,
    { ...review, retiring: review.successor, successor: review.retiring }, now)
  expect(later.change).toMatchObject({ sequence: 2, through: 1 })
  await expect(finish(later, original)).rejects.toThrow('invalid-mill-permit')
  await replaceMillArchive(millWallet(), settings, f.checkpoint, f.retained, later, position ? a : f.b, position ? f.b : a, now)
  expect(signers()).toEqual(original.signers)
  await expect(finish(approval, pair)).rejects.toThrow('stale-mill-permit')
})

it('refuses unpinned stores, a confirmed prefix and a missing holder decision', async () => {
  const { interrupt, approve, publish, status, updated, signers, original } = await trial()
  await expect(approve()).rejects.toThrow('missing-mill-archives')
  await interrupt()
  await expect(publish(updated)).rejects.toThrow('wrong-mill-archives')
  await publish()
  await expect(approve()).rejects.toThrow('first-mill-archive-required')
  expect(signers()).toEqual(original.signers)
  expect(status()).toBeUndefined()
})

it.each(['missing', 'corrupt', 'reordered', 'stale', 'pins', 'null', 'overlap', 'replica'])(
  'refuses %s evidence or identities before a signing request', async fault => {
    const f = await trial()
    const { file, mill, key, release, settings, checkpoint, choice, status } = f
    await mill.writer.sign(key, release)
    await f.interrupt()
    if (fault === 'missing') edit(file, 'DELETE FROM recent WHERE seq = 2')
    if (fault === 'corrupt') edit(file, "UPDATE recent SET packet = x'00' WHERE seq = 2")
    if (fault === 'reordered') edit(file, 'UPDATE recent SET packet = (SELECT packet FROM recent WHERE seq = 1) WHERE seq = 3')
    if (fault === 'stale') edit(checkpoint, "UPDATE retention SET packets = '0'")
    const wallet = millWallet()
    let prompts = 0
    const review = { ...choice, retainedPins: fault === 'pins' ? [] : settings.pins }
    if (fault === 'null') Reflect.set(review, 'retainedPins', null)
    if (fault === 'overlap') review.successor = choice.survivor
    if (fault === 'replica') review.successor = replicaIdentity()
    await expect(authoriseFirstMillArchiveReplacement({ ...wallet, async createSignature(args) {
      prompts++
      return wallet.createSignature(args)
    } }, mill.writer, settings, review, now)).rejects.toThrow(
      /missing-retained-change|invalid-retained-change|wrong-mill-settings|wrong-mill-archives|wrong-mill-successor/)
    expect(prompts).toBe(0)
    expect(status()).toBeUndefined()
    expect(readdirSync(f.third.directory)).toEqual([])
  })

it.each(['network', 'identity', 'expired', 'changed', 'older', 'signature', 'stage'])(
  'does not install a decision after a failed holder review at %s', async fault => {
    const { mill, key, release, settings, choice, file, interrupt, publish, status, signers, original } = await trial()
    const abandoned = await interrupt()
    const wallet = millWallet()
    let time = from
    if (fault === 'stage') edit(file, `CREATE TRIGGER stop BEFORE INSERT ON upload
      BEGIN SELECT RAISE(ABORT, 'staging-failed'); END`)
    await expect(authoriseFirstMillArchiveReplacement({
      ...wallet,
      getNetwork: async () => ({ network: fault === 'network' ? 'mainnet' : 'testnet' }),
      getPublicKey: async args => fault === 'identity' ? { publicKey: choice.retiring } : wallet.getPublicKey(args),
      async createSignature(args) {
        const result = await wallet.createSignature(args)
        if (fault === 'expired') time = until
        if (fault === 'changed') await mill.writer.sign(key, release)
        if (fault === 'older') await publish()
        if (fault === 'signature') result.signature[0] ^= 1
        return result
      },
    }, mill.writer, settings, choice, () => time)).rejects.toThrow(
      /wrong-network|wrong-mill-wallet|mill-permit-expired|stale-mill-permit|invalid-mill-permit|staging-failed/)
    expect(status()).toBeUndefined()
    expect(signers()).toEqual(original.signers)
    if (fault === 'stage') {
      edit(file, 'DROP TRIGGER stop')
      expect((await publish()).ciphertext).toBe(abandoned)
    }
  })

it('rejects altered approvals, changed ports, the other signing domain and conflicting replica appointments', async () => {
  const f = await trial()
  const { mill, status, settings, checkpoint, retained, choice, a, b, c, original, approve, finish, third } = f
  await f.interrupt()
  const permit = await approve()
  for (const change of [{ through: 1 }, { position: 1 }, { survivor: a.signer }, { until: from },
    { ciphertext: '0'.repeat(64) }, { sequence: 4 }, { revision: '1'.repeat(64) }]) {
    await expect(finish({ ...permit, change: { ...permit.change, ...change } })).rejects.toThrow('invalid-mill-permit')
  }
  await expect(finish(permit, original)).rejects.toThrow('wrong-mill-archives')
  await expect(finish(permit, new MillArchivePair([b.signer, c.signer], [b, c]))).rejects.toThrow('wrong-mill-archives')
  await expect(finish(permit, f.updated, () => until)).rejects.toThrow('mill-permit-expired')
  await expect(replaceMillArchive(millWallet(), settings, checkpoint, retained, permit, b, c, now))
    .rejects.toThrow('invalid-mill-permit')
  await expect(authoriseMillReplacement(millWallet(), settings, checkpoint, {
    retiring: replicaIdentity(), successor: choice.successor, from, until,
  }, now)).rejects.toThrow('wrong-mill-archives')
  await expect(publishFirstMillArchiveReplacement({ ...millWallet(), decrypt: offline }, mill.writer, settings,
    permit, f.updated, now)).rejects.toThrow('offline')
  expect(readdirSync(third.directory)).toEqual([])
  expect(status()).toEqual({ pending: true, permit })
})

it.each(['write', 'wrong-packet', 'first-reply', 'second-reply', 'signature', 'identity', 'commit', 'retirement'])(
  'keeps the original pins and every change after %s fails, then resumes without sealing', async fault => {
    const f = await trial()
    const { file, checkpoint, a, b, c, second, third, mill, key, release, settings, approve, finish, signers, status } = f
    const abandoned = await f.interrupt()
    await mill.writer.sign(key, release)
    const before = f.snapshot()
    const permit = await approve()
    const attempts: string[] = []
    const challenges = new Set<string>()
    c.put = async (name, bytes) => {
      attempts.push(name)
      await third.replica.put(name, bytes)
      if (fault === 'write' && attempts.length === 1) throw Error('write-lost')
    }
    if (fault === 'wrong-packet') c.get = () => a.get(abandoned)
    for (const [port, real] of [[c, third.replica], [b, second.replica]]) {
      port.confirm = async (...args) => {
        expect(challenges.has(args[2])).toBe(false)
        challenges.add(args[2])
        const result = await real.confirm(...args)
        if (attempts.length === 1) {
          if (fault === 'first-reply' && port === c || fault === 'second-reply' && port === b) throw Error('reply-lost')
          if (fault === 'signature' && port === b) return third.replica.confirm(...args)
          if (fault === 'identity' && port === b) port.signer = a.signer
        }
        return result
      }
    }
    if (fault === 'commit') edit(checkpoint, `CREATE TRIGGER stop BEFORE UPDATE OF pending ON archive_handover
      BEGIN SELECT RAISE(ABORT, 'commit-failed'); END`)
    if (fault === 'retirement') edit(file, `CREATE TRIGGER stop BEFORE DELETE ON recent
      BEGIN SELECT RAISE(ABORT, 'retirement-failed'); END`)
    await expect(finish(permit)).rejects.toThrow(
      /write-lost|wrong-mill-archive|reply-lost|invalid-mill-acknowledgement|commit-failed|retirement-failed/)
    expect(status()).toEqual({ permit, pending: true })
    expect(signers()).toEqual(f.original.signers)
    expect(f.snapshot()).toEqual(before)
    expect(before.recent).toHaveLength(3)
    if (fault === 'commit') edit(checkpoint, 'DROP TRIGGER stop')
    if (fault === 'retirement') edit(file, 'DROP TRIGGER stop')
    b.signer = second.replica.signer
    c.get = third.replica.get
    const { getNetwork, getPublicKey, decrypt } = millWallet()
    mill.reopen(f.store.journal())
    const receipt = await publishFirstMillArchiveReplacement({ getNetwork, getPublicKey, decrypt }, mill.writer,
      settings, status()!.permit, f.updated, now)
    expect(attempts).toEqual([permit.change.ciphertext, permit.change.ciphertext])
    expect(f.snapshot()).toMatchObject({ through: 3, receipt, recent: [] })
    expect(signers()).toEqual(f.updated.signers)
    expect(mill.fundingCalls.size).toBe(1)
  })

it.each(['upload', 'history'])('detects damage to the %s during the last store response', async fault => {
  const { file, b, second, original, approve, finish, signers, status, interrupt } = await trial()
  await interrupt()
  const permit = await approve()
  b.confirm = async (...args) => {
    const signature = await second.replica.confirm(...args)
    edit(file, "UPDATE " + (fault === 'upload' ? 'upload' : 'recent') + " SET packet = x'00'")
    return signature
  }
  await expect(finish(permit)).rejects.toThrow(fault === 'upload' ? 'wrong-mill-archive' : 'invalid-retained-change')
  expect(signers()).toEqual(original.signers)
  expect(status()).toEqual({ permit, pending: true })
  expect(sql(file, db => db.prepare('SELECT through, receipt FROM cover').get())).toMatchObject({ through: 0, receipt: null })
})

it('rejects a replayed signature and requires both stores to confirm in the same attempt', async () => {
  const { third, c, b, finish, approve, interrupt, snapshot } = await trial()
  await interrupt()
  const permit = await approve()
  let reply: Uint8Array
  c.confirm = async (...args) => {
    reply = await third.replica.confirm(...args)
    throw Error('reply-lost')
  }
  await expect(finish(permit)).rejects.toThrow('reply-lost')
  c.confirm = async () => reply
  b.put = offline
  await expect(finish(permit)).rejects.toThrow('invalid-mill-acknowledgement')
  expect(snapshot()).toMatchObject({ through: 0, recent: [expect.anything()] })
})

it('stops before the second write when a later signed choice supersedes the first', async () => {
  const { a, b, c, choice, second, third, approve, finish, interrupt, status } = await trial()
  const fourth = millStore('archive four')
  cleanup.push(fourth.dispose)
  const earlier = await interrupt()
  const permit = await approve()
  const review = { ...choice, successor: fourth.replica.signer }
  c.confirm = async (...args) => {
    const answer = await third.replica.confirm(...args)
    await approve(review)
    return answer
  }
  await expect(finish(permit)).rejects.toThrow('stale-mill-permit')
  expect(readdirSync(second.directory)).toEqual([earlier])
  const next = status()!.permit
  expect(next.change).toMatchObject({ sequence: 2, retiring: a.signer, successor: review.successor })
  await expect(finish(permit)).rejects.toThrow('stale-mill-permit')
  await finish(next, new MillArchivePair([fourth.replica.signer, b.signer], [fourth.replica, b]))
  expect(status()).toEqual({ permit: next, pending: false })
})

it.each(['put', 'get'])('stops immediately after expiry during the successor %s', async fault => {
  const { c, third, approve, finish, interrupt, snapshot, updated } = await trial()
  await interrupt()
  const permit = await approve()
  let time = from
  const calls: string[] = []
  c.put = async (...args) => {
    calls.push('put')
    await third.replica.put(...args)
    if (fault === 'put') time = until
  }
  c.get = async name => {
    calls.push('get')
    time = until
    return third.replica.get(name)
  }
  c.confirm = offline
  await expect(finish(permit, updated, () => time)).rejects.toThrow('mill-permit-expired')
  expect(calls).toEqual(fault === 'put' ? ['put'] : ['put', 'get'])
  expect(snapshot()).toMatchObject({ through: 0, recent: [expect.any(Uint8Array)] })
})

it.each(['expiry', 'edit'])('rejects %s during the last response and requires a new holder decision', async fault => {
  const { b, mill, key, release, second, settings, choice, updated, approve, finish, interrupt, snapshot } = await trial()
  await interrupt()
  const permit = await approve()
  let time = from
  b.confirm = async (...args) => {
    const signature = await second.replica.confirm(...args)
    b.confirm = second.replica.confirm
    if (fault === 'expiry') time = until
    else await mill.writer.sign(key, release)
    return signature
  }
  await expect(finish(permit, updated, () => time)).rejects.toThrow(
    fault === 'expiry' ? 'mill-permit-expired' : 'stale-mill-permit')
  expect(snapshot().through).toBe(0)
  const fresh = await authoriseFirstMillArchiveReplacement(millWallet(), mill.writer, settings,
    { ...choice, from: time, until: '2026-12-21T10:20:00.000Z' }, () => time)
  expect(fresh.change.sequence).toBe(2)
  expect(fresh.change.ciphertext).not.toBe(permit.change.ciphertext)
  await finish(fresh, updated, () => time)
  expect(snapshot().through).toBe(fault === 'edit' ? 3 : 1)
})

it('requires a new decision if only the staged packet is lost, even at the same revision', async () => {
  const { file, third, interrupt, approve, finish, snapshot, status } = await trial()
  await interrupt()
  const first = await approve()
  edit(file, 'DROP TABLE upload')
  await expect(finish(first)).rejects.toThrow('missing-mill-archive')
  expect(status()).toEqual({ permit: first, pending: true })
  expect(readdirSync(third.directory)).toEqual([])
  const next = await approve()
  expect(next.change).toMatchObject({ sequence: 2, revision: first.change.revision })
  expect(next.change.ciphertext).not.toBe(first.change.ciphertext)
  await expect(finish(first)).rejects.toThrow('stale-mill-permit')
  await finish(next)
  expect(snapshot().receipt?.ciphertext).toBe(next.change.ciphertext)
})

it('rebuilds without an archive after losing the host and holder, then requires a fresh permit', async () => {
  const { mill, store, key, release, settings, choice, recent, checkpoint, file, interrupt, approve, updated } = await trial()
  const txid = await mill.writer.sign(key, release)
  await interrupt()
  const first = await approve()
  mill.dispose()
  store.loseArchive()
  unlinkSync(file)
  const wallet = millWallet()
  const retained = await MillRetention.recreate(file, wallet, settings, checkpoint, recent.replica)
  const restored = await restoreRetainedMill(wallet, settings, checkpoint, retained, { get: offline }, join(store.holder, 'new'))
  expect([restored.through, restored.later]).toEqual([0, 3])
  const next = await riceTrial(undefined, new MillJournal(restored.files, 'rebuild', retained), settings)
  cleanup.push(next.dispose)
  expect(next.writer.restore(key).signed!.txid).toBe(txid)
  await expect(publishFirstMillArchiveReplacement(wallet, next.writer, settings, first, updated, now))
    .rejects.toThrow('stale-mill-permit')
  const fresh = await authoriseFirstMillArchiveReplacement(wallet, next.writer, settings, choice, now)
  await publishFirstMillArchiveReplacement(wallet, next.writer, settings, fresh, updated, now)
  expect(retained.read(checkpoint, settings).receipt?.ciphertext).toBe(fresh.change.ciphertext)
  expect([next.signatures.size, next.fundingCalls.size]).toEqual([0, 0])
})

it('keeps the new receipt when the subsequent replica reply is lost', async () => {
  const { recent, mill, updated, approve, finish, status, signers, snapshot, interrupt } = await trial()
  await interrupt()
  const permit = await approve()
  const confirm = recent.replica.confirm
  recent.replica.confirm = async (...args) => { await confirm(...args); throw Error('lost-replica-reply') }
  await expect(finish(permit)).rejects.toThrow('lost-replica-reply')
  const saved = snapshot()
  expect(saved).toMatchObject({ through: 1, receipt: { ciphertext: permit.change.ciphertext }, recent: [] })
  expect(signers()).toEqual(updated.signers)
  expect(status()).toEqual({ pending: false, permit })
  recent.replica.confirm = confirm
  await mill.writer.replicateMill()
  expect(snapshot()).toEqual(saved)
})
