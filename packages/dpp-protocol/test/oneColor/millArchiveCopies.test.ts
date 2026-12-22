import { existsSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { publishMillArchive, restoreRetainedMill, type MillWallet } from '../../experimental/oneColor/millArchive.js'
import { maxPacket, MillArchivePair, millArchiveSources } from '../../experimental/oneColor/millArchiveCopies.js'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import { authoriseMillReplacement, millReplacementStatus, replaceMillReplica } from '../../experimental/oneColor/millReplacement.js'
import { MillRetention } from '../../experimental/oneColor/millRetention.js'
import { retainedBackup } from './millRetained.js'
import { millStore, replicaIdentity } from './millStore.js'
import { millSettings, millWallet } from './millWallet.js'
import { riceTrial } from './rice.js'

const cleanup: (() => void)[] = []
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close() })

function edit(file: string, sql: string) {
  const db = new DatabaseSync(file)
  try { db.exec(sql) } finally { db.close() }
}

const offline = async (): Promise<never> => { throw Error('offline') }
const silent = () => new Promise<never>(() => {})
const missing = async () => undefined

async function trial() {
  const first = millStore('archive one')
  const second = millStore('archive two')
  const later = millStore()
  cleanup.push(first.dispose, second.dispose, later.dispose)
  const store = await retainedBackup(later.replica)
  cleanup.push(store.dispose)
  const mill = await riceTrial(undefined, store.journal('enrol'))
  cleanup.push(mill.dispose)
  const { draft, release } = await mill.build('A', mill.action('A', 0, 'ISSUE'))
  const { key } = mill.writer.reserve(draft)
  const settings = millSettings(mill, store.slot)
  const a = { ...first.replica }
  const b = { ...second.replica }
  const pins = [replicaIdentity('archive one'), replicaIdentity('archive two')] as const
  const pair = new MillArchivePair(pins, [a, b])
  const publish = (wallet: MillWallet = millWallet()) => publishMillArchive(wallet, mill.writer, settings, pair)
  const open = () => MillRetention.open(store.file, millWallet(), settings, later.replica)
  const snapshot = async () => (await open()).read(store.checkpoint, settings)
  const target = join(store.holder, 'recovered')
  const restore = async (budget = 1000) => restoreRetainedMill(millWallet(), settings, store.checkpoint, await open(),
    millArchiveSources(a, b, budget), target)
  return { a, b, first, second, later, pins, key, release, settings, store, mill, publish, open, snapshot, restore, target }
}

it.each(['first', 'second', 'reply', 'read', 'proof', 'changed', 'commit'])(
  'retains the previous receipt and retries identical bytes after failure at %s', async fault => {
    const { a, b, first, second, mill, key, release, store, publish, snapshot, open } = await trial()
    const prior = await publish()
    await mill.writer.sign(key, release)
    const before = await snapshot()
    const attempts: string[] = []
    a.put = async (digest, bytes) => {
      attempts.push(digest)
      await first.replica.put(digest, bytes)
      if (fault === 'first' && attempts.length === 1) throw Error('offline')
    }
    if (fault === 'second') b.put = offline
    if (fault === 'read') b.get = () => second.replica.get(prior.ciphertext)
    if (fault === 'commit') edit(store.file, `CREATE TRIGGER stop BEFORE DELETE ON recent
      BEGIN SELECT RAISE(ABORT, 'promotion-failed'); END`)
    const challenges: string[] = []
    b.confirm = async (digest, others, nonce) => {
      challenges.push(nonce)
      expect(others).toEqual([])
      const signature = await second.replica.confirm(digest, others, nonce)
      if (fault === 'reply') throw Error('lost-reply')
      if (fault === 'proof') return first.replica.confirm(digest, others, nonce)
      if (fault === 'changed') b.signer = a.signer
      return signature
    }
    await expect(publish()).rejects.toThrow(
      /offline|lost-reply|wrong-mill-archive|invalid-mill-acknowledgement|wrong-mill-archives|promotion-failed/)
    expect(await snapshot()).toEqual(before)
    expect(before.receipt).toEqual(prior)
    expect(before.recent).toHaveLength(2)
    if (fault === 'commit') edit(store.file, 'DROP TRIGGER stop')
    Object.assign(b, second.replica)
    b.confirm = async (...args) => {
      expect(challenges).not.toContain(args[2])
      return second.replica.confirm(...args)
    }
    mill.reopen(new MillJournal(store.files, 'open', await open()))
    const noReseal = { ...millWallet(), encrypt: async (): Promise<never> => { throw Error('unexpected-reseal') } }
    const confirmed = await publish(noReseal)
    expect(attempts).toEqual([confirmed.ciphertext, confirmed.ciphertext])
    expect(confirmed.ciphertext).not.toBe(prior.ciphertext)
    expect(await a.get(confirmed.ciphertext)).toEqual(await b.get(confirmed.ciphertext))
    expect(await snapshot()).toMatchObject({ through: 3, receipt: confirmed, recent: [] })
  })

it('requires fresh proof for an already stored packet after a lost acknowledgement', async () => {
  const { b, second, publish, snapshot } = await trial()
  let replay: Uint8Array
  b.confirm = async (...args) => {
    replay = await second.replica.confirm(...args)
    throw Error('lost-reply')
  }
  await expect(publish()).rejects.toThrow('lost-reply')
  b.confirm = async () => replay
  await expect(publish()).rejects.toThrow('invalid-mill-acknowledgement')
  expect(await snapshot()).toMatchObject({ through: 0, recent: [expect.anything()] })
  b.confirm = second.replica.confirm
  expect((await publish()).ciphertext).toHaveLength(64)
})

it.each(['offline', 'silent', 'missing', 'truncated', 'oversized', 'older', 'second'])(
  'recovers from the other store when one is %s and the writer is gone', async fault => {
    const { a, b, first, mill, key, release, store, publish, restore, open } = await trial()
    const previous = await publish()
    const base = await publish()
    expect(previous.root).toBe(base.root)
    expect(previous.ciphertext).not.toBe(base.ciphertext)
    const txid = await mill.writer.sign(key, release)
    mill.dispose()
    store.loseArchive()
    if (fault === 'second') b.get = offline
    else a.get = async name => {
      expect(name).toBe(base.ciphertext)
      if (fault === 'offline') return offline()
      if (fault === 'silent') return silent()
      if (fault === 'missing') return
      if (fault === 'truncated') return new Uint8Array([1])
      if (fault === 'oversized') return new Uint8Array(maxPacket + 1)
      return first.replica.get(previous.ciphertext)
    }
    const restored = await restore()
    expect([restored.through, restored.later]).toEqual([1, 2])
    const next = await riceTrial(undefined, new MillJournal(restored.files, 'rebuild', await open()), restored.settings)
    cleanup.push(next.dispose)
    expect(next.writer.restore(key).signed?.txid).toBe(txid)
    await expect(next.writer.sign(key, release)).rejects.toThrow('signing-unavailable')
    expect(next.fundingCalls.size).toBe(0)
  })

it('refuses an earlier packet and an unconfirmed newer packet when the exact one is lost', async () => {
  const { a, b, first, second, mill, key, release, publish, target, restore, snapshot } = await trial()
  const old = await publish()
  const base = await publish()
  await mill.writer.sign(key, release)
  b.confirm = offline
  await expect(publish()).rejects.toThrow('offline')
  const newer = readdirSync(second.directory).find(name => ![old.ciphertext, base.ciphertext].includes(name))!
  expect(newer).toHaveLength(64)
  for (const service of [first, second]) unlinkSync(service.path(base.ciphertext))
  const requested: string[] = []
  a.get = async name => { requested.push(name); return first.replica.get(old.ciphertext) }
  b.get = async name => { requested.push(name); return second.replica.get(newer) }
  await expect(restore()).rejects.toThrow('unavailable-mill-archive')
  expect(requested).toEqual([base.ciphertext, base.ciphertext])
  expect(existsSync(target)).toBe(false)
  expect(await snapshot()).toMatchObject({ through: 1, receipt: base })
})

it('stops recovery on timeout when neither store supplies usable evidence', async () => {
  const { a, b, publish, restore, target } = await trial()
  await publish()
  a.get = silent
  b.get = missing
  await expect(restore(20)).rejects.toThrow('unavailable-mill-archive')
  expect(existsSync(target)).toBe(false)
  expect(() => millArchiveSources(a, b, 0)).toThrow('invalid-mill-timeout')
})

it('cannot replace either pin, collapse storage roles or downgrade after an interrupted first copy', async () => {
  const { a, b, later, pins, settings, store, mill, publish } = await trial()
  expect(() => new MillArchivePair([pins[0], pins[0]], [a, a])).toThrow('wrong-mill-archives')
  expect(() => new MillArchivePair(pins, [b, a])).toThrow('wrong-mill-archives')
  for (const signer of [settings.identityKey, later.replica.signer]) {
    const pair = new MillArchivePair([pins[0], signer], [a, { ...b, signer }])
    await expect(publishMillArchive(millWallet(), mill.writer, settings, pair)).rejects.toThrow('wrong-mill-archives')
  }
  b.put = offline
  await expect(publish()).rejects.toThrow('offline')
  for (const candidate of [store.remote, new MillArchivePair([pins[1], pins[0]], [b, a])]) {
    await expect(publishMillArchive(millWallet(), mill.writer, settings, candidate)).rejects.toThrow('wrong-mill-archives')
  }
  const from = '2026-12-21T10:00:00.000Z'
  await expect(authoriseMillReplacement(millWallet(), settings, store.checkpoint, {
    retiring: later.replica.signer, successor: pins[1], from, until: '2026-12-21T10:10:00.000Z',
  }, () => from)).rejects.toThrow('wrong-mill-archives')
})

it('checks the staged ciphertext and original wallet before sending any retry', async () => {
  const { a, b, publish, store, snapshot } = await trial()
  b.put = offline
  await expect(publish()).rejects.toThrow('offline')
  a.put = async () => { throw Error('unexpected-copy') }
  await expect(publish({ ...millWallet(), getNetwork: async () => ({ network: 'mainnet' }) }))
    .rejects.toThrow('wrong-network')
  await expect(publish({ ...millWallet(), decrypt: async () => ({ plaintext: [] }) }))
    .rejects.toThrow('invalid-mill-archive')
  edit(store.file, "UPDATE upload SET packet = x'00'")
  await expect(publish()).rejects.toThrow('wrong-mill-archive')
  expect((await snapshot()).through).toBe(0)
})

it('supersedes an unfinished publication when the writer advances between stores', async () => {
  const { a, first, second, key, release, mill, publish, snapshot } = await trial()
  let earlier = ''
  a.confirm = async (...args) => {
    earlier = args[0]
    a.confirm = first.replica.confirm
    await mill.writer.sign(key, release)
    return a.confirm(...args)
  }
  await expect(publish()).rejects.toThrow('stale-mill-retention')
  expect((await snapshot()).recent).toHaveLength(3)
  expect(readdirSync(second.directory)).toEqual([])
  const latest = await publish()
  expect(latest.ciphertext).not.toBe(earlier)
  expect((await snapshot()).through).toBe(3)
})

it('cannot promote twice when another worker finishes the same staged packet first', async () => {
  const { b, second, publish, snapshot } = await trial()
  let promoted = ''
  b.confirm = async (...args) => {
    b.confirm = second.replica.confirm
    promoted = (await publish()).ciphertext
    expect(promoted).toBe(args[0])
    return b.confirm(...args)
  }
  await expect(publish()).rejects.toThrow('stale-mill-retention')
  expect((await snapshot()).receipt?.ciphertext).toBe(promoted)
})

it('rejects a slow recovery after a new receipt overtakes it at the same height', async () => {
  const { a, b, first, publish, restore, target } = await trial()
  await publish()
  let once = true
  a.get = async name => {
    if (once) { once = false; await publish() }
    return first.replica.get(name)
  }
  const second = b.get
  b.get = async () => { b.get = second; return missing() }
  await expect(restore()).rejects.toThrow('stale-mill-retention')
  expect(existsSync(target)).toBe(false)
})

it('keeps a replica replacement paused until the exact archive returns', async () => {
  const { a, b, second, mill, settings, store, key, release, publish } = await trial()
  const successor = millStore('successor')
  cleanup.push(successor.dispose)
  const base = await publish()
  await mill.writer.sign(key, release)
  const now = () => '2026-12-21T10:00:00.000Z'
  const approval = await authoriseMillReplacement(millWallet(), settings, store.checkpoint, {
    retiring: replicaIdentity(), successor: replicaIdentity('successor'), from: now(), until: '2026-12-21T10:10:00.000Z',
  }, now)
  a.get = offline
  b.get = missing
  const replace = () => replaceMillReplica(millWallet(), settings, store.checkpoint, approval, successor.replica,
    millArchiveSources(a, b), store.file, now)
  await expect(replace()).rejects.toThrow('unavailable-mill-archive')
  expect(millReplacementStatus(store.checkpoint)?.pending).toBe(true)
  await expect(mill.writer.beginNetwork(key)).rejects.toThrow('mill-replacement-pending')
  b.get = async name => { expect(name).toBe(base.ciphertext); return second.replica.get(name) }
  expect(await replace()).toEqual({ through: 1, later: 2 })
  expect(millReplacementStatus(store.checkpoint)?.pending).toBe(false)
  expect(mill.fundingCalls.size).toBe(1)
})

it('does not let an older single-store call retire changes after the pair is pinned', async () => {
  const { mill, store, settings, publish, b, snapshot } = await trial()
  b.put = offline
  await expect(publishMillArchive(millWallet(), mill.writer, settings, {
    ...store.remote,
    async get(name) {
      await expect(publish()).rejects.toThrow('offline')
      return store.remote.get(name)
    },
  })).rejects.toThrow('wrong-mill-archives')
  expect(await snapshot()).toMatchObject({ through: 0, recent: [expect.anything()] })
})

it('recovers the previous archive after both local copies and the staged packet are lost', async () => {
  const { mill, a, b, second, later, store, settings, key, release, pins, publish, target } = await trial()
  const base = await publish()
  const txid = await mill.writer.sign(key, release)
  b.confirm = offline
  await expect(publish()).rejects.toThrow('offline')
  mill.dispose()
  store.loseArchive()
  unlinkSync(store.file)
  const retained = await MillRetention.recreate(store.file, millWallet(), settings, store.checkpoint, later.replica)
  const restored = await restoreRetainedMill(millWallet(), settings, store.checkpoint, retained,
    millArchiveSources({ get: offline }, b), target)
  expect([restored.through, restored.later]).toEqual([1, 2])
  const next = await riceTrial(undefined, new MillJournal(restored.files, 'rebuild', retained), restored.settings)
  cleanup.push(next.dispose)
  expect(next.writer.restore(key).signed?.txid).toBe(txid)
  await expect(publishMillArchive(millWallet(), next.writer, settings, store.remote)).rejects.toThrow('wrong-mill-archives')
  const pair = new MillArchivePair(pins, [a, second.replica])
  const fresh = await publishMillArchive(millWallet(), next.writer, settings, pair)
  expect(fresh.ciphertext).not.toBe(base.ciphertext)
  expect(retained.read(store.checkpoint, settings).recent).toHaveLength(0)
})
