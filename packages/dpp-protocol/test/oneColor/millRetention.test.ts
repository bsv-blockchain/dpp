import { copyFileSync, existsSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { publishMillArchive, restoreRetainedMill, type MillPacketStore } from '../../experimental/oneColor/millArchive.js'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import { MillRetention } from '../../experimental/oneColor/millRetention.js'
import { retainedBackup } from './millRetained.js'
import { millSettings, millWallet } from './millWallet.js'
import { riceTrial } from './rice.js'

const cleanup: (() => void)[] = []
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close() })

function change(file: string, sql: string) {
  const db = new DatabaseSync(file)
  try { db.exec(sql) } finally { db.close() }
}

async function reserved() {
  const store = await retainedBackup()
  cleanup.push(store.dispose)
  const mill = await riceTrial(undefined, store.journal('enrol'))
  cleanup.push(mill.dispose)
  const { draft, release } = await mill.build('A', mill.action('A', 0, 'ISSUE'))
  const { key } = mill.writer.reserve(draft)
  const settings = millSettings(mill, store.slot)
  const target = join(store.holder, 'new')
  const publish = (remote: MillPacketStore = store.remote) => publishMillArchive(millWallet(), mill.writer, settings, remote)
  async function load(remote = store.remote, trust = settings) {
    const wallet = millWallet()
    const retained = await MillRetention.open(store.file, wallet, settings)
    const restored = await restoreRetainedMill(wallet, trust, store.checkpoint, retained, remote, target)
    const next = await riceTrial(undefined, new MillJournal(restored.files, 'rebuild', retained), restored.settings)
    cleanup.push(next.dispose)
    return { ...restored, next }
  }
  function loseHost() {
    mill.dispose()
    store.loseArchive()
  }
  return { store, mill, key, release, settings, publish, load, target, loseHost }
}

it('rebuilds from enrolment even if no full archive ever reached the store', async () => {
  const { mill, store, key, release, loseHost, load } = await reserved()
  const txid = await mill.writer.sign(key, release)
  expect(statSync(store.file).mode & 0o777).toBe(0o600)
  expect(readFileSync(store.file).includes(key.passportId)).toBe(false)
  expect(readdirSync(store.packets)).toEqual([])
  loseHost()
  const { through, later, next } = await load()
  expect([through, later]).toEqual([0, 3])
  expect(next.writer.restore(key).signed!.txid).toBe(txid)
  next.tick(0)
  expect(next.writer.begin(key, 'network').ticket.txid).toBe(txid)
})

it.each(['put', 'reply', 'damaged', 'commit'])('keeps the previous receipt and every later change on failure at %s', async stage => {
  const { store, mill, key, release, publish, load, loseHost } = await reserved()
  const previous = await publish()
  const txid = await mill.writer.sign(key, release)
  if (stage === 'commit') change(store.file, `CREATE TRIGGER stop BEFORE DELETE ON recent
    BEGIN SELECT RAISE(ABORT, 'receipt-commit-lost'); END`)
  await expect(publish({
    async put(digest, packet) {
      if (stage === 'put') throw Error('no-storage')
      await store.remote.put(digest, packet)
      if (stage === 'reply') throw Error('lost-reply')
    },
    async get(digest) { return stage === 'damaged' ? new Uint8Array([1]) : store.remote.get(digest) },
  })).rejects.toThrow(({ put: 'no-storage', reply: 'lost-reply', damaged: 'wrong-mill-archive', commit: 'receipt-commit-lost' })[stage]!)
  if (stage === 'commit') change(store.file, 'DROP TRIGGER stop')
  loseHost()
  const { through, later, next } = await load({
    ...store.remote,
    async get(digest) { expect(digest).toBe(previous.ciphertext); return store.remote.get(digest) },
  })
  expect([through, later]).toEqual([1, 2])
  expect(next.writer.restore(key).signed!.txid).toBe(txid)
  await expect(next.writer.sign(key, release)).rejects.toThrow('signing-unavailable')
})

it('recovers after promotion without an acknowledgement reaching the old host', async () => {
  const { store, mill, key, release, publish, load, loseHost } = await reserved()
  const old = await publish()
  await mill.writer.sign(key, release)
  await publish()
  loseHost()
  unlinkSync(join(store.packets, old.ciphertext))
  const { through, later, next } = await load()
  expect([through, later]).toEqual([3, 0])
  expect(next.writer.status(key).phase).toBe('signed')
})

it('cannot fall back to a still-readable earlier packet if the confirmed one disappears', async () => {
  const { store, mill, key, release, publish, load, target } = await reserved()
  const old = await publish()
  await mill.writer.sign(key, release)
  unlinkSync(join(store.packets, (await publish()).ciphertext))
  await expect(load()).rejects.toThrow('wrong-mill-archive')
  await expect(load({ ...store.remote, get: () => store.remote.get(old.ciphertext) })).rejects.toThrow('wrong-mill-archive')
  expect(existsSync(target)).toBe(false)
})

it('rolls back the signing attempt and first send ticket if the holder cannot record them', async () => {
  const { store, mill, key, release } = await reserved()
  const stop = () => change(store.file, `CREATE TRIGGER stop BEFORE INSERT ON recent
    BEGIN SELECT RAISE(ABORT, 'holder-unavailable'); END`)
  stop()
  await expect(mill.writer.sign(key, release)).rejects.toThrow('holder-unavailable')
  expect(mill.fundingCalls.size).toBe(0)
  expect(mill.writer.status(key).phase).toBe('reserved')
  expect(store.changes()).toHaveLength(1)
  change(store.file, 'DROP TRIGGER stop')
  await mill.writer.sign(key, release)
  stop()
  expect(() => mill.writer.begin(key, 'network')).toThrow('holder-unavailable')
  expect(mill.writer.status(key).deliveries).toEqual([])
  expect(store.changes()).toHaveLength(3)
  change(store.file, 'DROP TRIGGER stop')
  expect(mill.writer.begin(key, 'network').ticket.sequence).toBe(1)
})

it('refuses to drop retention, continue on a detached file or silently replace its wrapped key', async () => {
  const { store, mill, key, release } = await reserved()
  renameSync(store.file, store.file + '.away')
  await expect(mill.writer.sign(key, release)).rejects.toThrow(/missing-mill-retention|readonly/)
  expect(mill.fundingCalls.size).toBe(0)
  renameSync(store.file + '.away', store.file)
  change(store.file, "UPDATE cover SET wrapped = x'00'")
  expect(() => mill.writer.requests()).toThrow('wrong-mill-retention')
  expect(() => mill.reopen(new MillJournal(store.files))).toThrow('mill-retention-required')
})

it('blocks the next wallet call on damaged retained bytes until a full verified publication repairs coverage', async () => {
  const { store, mill, key, release, publish, load } = await reserved()
  change(store.file, "UPDATE recent SET packet = x'00'")
  await expect(mill.writer.sign(key, release)).rejects.toThrow('invalid-retained-change')
  expect(mill.fundingCalls.size).toBe(0)
  await publish()
  const txid = await mill.writer.sign(key, release)
  const { next, through, later } = await load()
  expect([through, later]).toEqual([1, 2])
  expect(next.writer.restore(key).signed!.txid).toBe(txid)
})

it('holds the original request if the holder write fails after the wallet signs', async () => {
  const { store, mill, key, release, publish, loseHost, load } = await reserved()
  await publish()
  let answer = ''
  await expect(mill.writer.sign(key, async layout => {
    answer = await release(layout)
    change(store.file, `CREATE TRIGGER stop BEFORE INSERT ON recent
      BEGIN SELECT RAISE(ABORT, 'holder-unavailable'); END`)
    return answer
  })).rejects.toThrow('holder-unavailable')
  expect(mill.fundingCalls.get(key.requestId)).toBe(1)
  loseHost()
  change(store.file, 'DROP TRIGGER stop')
  const { next, through, later } = await load()
  expect([through, later]).toEqual([1, 1])
  expect(next.writer.status(key).phase).toBe('signing')
  await expect(next.writer.sign(key, release)).rejects.toThrow('signing-unavailable')
  expect(() => next.writer.cancel(key)).toThrow('cannot-cancel')
  const txid = next.writer.recover(key, answer)
  expect(next.writer.recover(key, answer)).toBe(txid)
  expect(mill.fundingCalls.get(key.requestId)).toBe(1)
})

it('checks the original holder configuration before encrypting or uploading a replacement packet', async () => {
  const { mill, settings, store } = await reserved()
  const wallet = millWallet()
  wallet.encrypt = async () => { throw Error('unexpected-encryption') }
  const approval = { ...settings.approval, publisher: 'https://another.example' }
  await expect(publishMillArchive(wallet, mill.writer, { ...settings, approval }, store.remote))
    .rejects.toThrow('wrong-mill-settings')
  expect(readdirSync(store.packets)).toEqual([])
})

it('detects rollback of just the receipt even at the same checkpoint height', async () => {
  const { store, mill, publish, load, target } = await reserved()
  await publish()
  copyFileSync(store.file, store.file + '.earlier')
  await publish()
  mill.close()
  renameSync(store.file + '.earlier', store.file)
  await expect(load()).rejects.toThrow('stale-mill-retention')
  expect(existsSync(target)).toBe(false)
})

it.each([
  ['DELETE FROM recent WHERE seq = 2', 'missing-retained-change'],
  ["UPDATE recent SET packet = x'00' WHERE seq = 2", 'invalid-retained-change'],
  ['UPDATE recent SET packet = (SELECT packet FROM recent WHERE seq = 3) WHERE seq = 2', 'mill-checkpoint-mismatch'],
])('rejects incomplete or substituted changes before preparing storage with %s', async (sql, reason) => {
  const { store, mill, key, release, publish, loseHost, load, target } = await reserved()
  await publish()
  await mill.writer.sign(key, release)
  loseHost()
  change(store.file, sql)
  await expect(load()).rejects.toThrow(reason)
  expect(existsSync(target)).toBe(false)
})

it('requires the original wallet and the independent current settings', async () => {
  const { store, settings, load, target } = await reserved()
  const wallet = millWallet()
  wallet.decrypt = async () => { throw Error('unexpected-decryption') }
  await expect(MillRetention.open(store.file, { ...wallet, getNetwork: async () => ({ network: 'mainnet' }) }, settings))
    .rejects.toThrow('wrong-network')
  await expect(MillRetention.open(store.file, { ...wallet, getPublicKey: async () => ({ publicKey: 'another' }) }, settings))
    .rejects.toThrow('wrong-mill-wallet')
  await expect(load(undefined, { ...settings, policy: { ...settings.policy, maxAgeMs: 1 } })).rejects.toThrow('wrong-mill-settings')
  await expect(load(undefined, { ...settings, pins: [{ ...settings.pins[0], feeLimitSatoshis: 200 }] }))
    .rejects.toThrow('wrong-mill-settings')
  expect(existsSync(target)).toBe(false)
})

it('rejects a slow upload when a later signing attempt has advanced the checkpoint', async () => {
  const { store, mill, key, release, publish, load } = await reserved()
  await expect(publish({ ...store.remote, async get(digest) {
    await mill.writer.sign(key, release)
    return store.remote.get(digest)
  } })).rejects.toThrow('stale-mill-retention')
  const { through, later } = await load()
  expect([through, later]).toEqual([0, 3])
})

it('rejects a slow upload and a slow import overtaken by a promotion at the same height', async () => {
  const { store, publish, load, target } = await reserved()
  const slow = { ...store.remote, async get(digest: string) {
    await publish()
    return store.remote.get(digest)
  } }
  await expect(publish(slow)).rejects.toThrow('stale-mill-retention')
  await expect(load(slow)).rejects.toThrow('stale-mill-retention')
  expect(existsSync(target)).toBe(false)
})
