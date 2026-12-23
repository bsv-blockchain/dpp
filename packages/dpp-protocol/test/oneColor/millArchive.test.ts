import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { afterEach, expect, it } from 'vitest'
import { importMillArchive, sealMillArchive } from '../../experimental/oneColor/millArchive.js'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import { millBackup } from './millBackup.js'
import { millSettings, millWallet } from './millWallet.js'
import { riceTrial } from './rice.js'

const cleanup: (() => void)[] = []
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close() })

async function reserved() {
  const store = millBackup(true)
  cleanup.push(store.dispose)
  const mill = await riceTrial(undefined, store.journal('enrol'))
  cleanup.push(mill.dispose)
  const { draft, release } = await mill.build('A', mill.action('A', 0, 'ISSUE'))
  const { key } = mill.writer.reserve(draft)
  const { slot, checkpoint } = store.files.protection!
  const target = join(dirname(store.files.witness), 'replacement')
  const trust = millSettings(mill, slot)
  const seal = (wallet = millWallet()) => sealMillArchive(wallet, mill.writer, trust)
  const saved = await seal()
  const load = (wallet: Parameters<typeof importMillArchive>[0] = millWallet(), settings = trust, transfer = saved, dir = target) =>
    importMillArchive(wallet, settings, transfer.receipt, checkpoint, transfer.packet, dir)
  async function takeover() {
    const { files, settings } = await load(millWallet(), trust, saved, target + '.other')
    const next = await riceTrial(undefined, new MillJournal(files, 'rebuild'), settings)
    cleanup.push(next.dispose)
    return next
  }
  return { store, mill, key, release, trust, checkpoint, saved, target, seal, load, takeover }
}

it('restores a reservation with independently retained settings and an empty witness path', async () => {
  const { saved, seal, key, load, target, mill } = await reserved()
  const second = await seal()
  expect(second.receipt.root).toBe(saved.receipt.root)
  expect(second.receipt.ciphertext).not.toBe(saved.receipt.ciphertext)
  expect(Buffer.from(saved.packet).includes(key.passportId)).toBe(false)
  const { files, settings } = await load()
  expect(existsSync(files.witness)).toBe(false)
  expect(statSync(target).mode & 0o777).toBe(0o700)
  expect(statSync(files.protection.index).mode & 0o777).toBe(0o600)
  expect(readdirSync(files.archive)).toHaveLength(1)
  await expect(load()).rejects.toThrow('EEXIST')
  const next = await riceTrial(undefined, new MillJournal(files, 'rebuild'), settings)
  cleanup.push(next.dispose)
  expect(next.writer.requests()).toEqual([key])
  expect(next.writer.status(key).phase).toBe('reserved')
  expect(() => next.pin('B')).toThrow('missing-mill-pin')
  // The replacement uses its own catalogue. The old one still records
  // the previous generation even if it holds the same number of changes.
  expect(() => mill.writer.requests()).toThrow('mill-checkpoint-mismatch')
})

it('checks the original network and wallet identity before requesting any plaintext', async () => {
  const { load, target } = await reserved()
  const wallet = millWallet()
  wallet.decrypt = async () => { throw Error('unexpected-decryption') }
  await expect(load({ ...wallet, getNetwork: async () => ({ network: 'mainnet' as const }) }))
    .rejects.toThrow('wrong-network')
  await expect(load({ ...wallet, getPublicKey: async () => ({ publicKey: 'another' }) }))
    .rejects.toThrow('wrong-mill-wallet')
  expect(existsSync(target)).toBe(false)
})

it('refuses missing pins, changed approval, policy, owner or slot and leaves the device unchanged', async () => {
  const { trust, load, checkpoint, target } = await reserved()
  const before = readFileSync(checkpoint)
  await expect(load(undefined, { ...trust, pins: [] })).rejects.toThrow('missing-mill-settings')
  for (const setting of [
    { slot: 'another' }, { owner: 'another' }, { policy: { required: 1 as const, maxAgeMs: 60000 } },
    { approval: { ...trust.approval, publisher: 'https://another.example' } },
    { pins: [{ ...trust.pins[0], feeLimitSatoshis: 200 }] },
  ]) await expect(load(undefined, { ...trust, ...setting })).rejects.toThrow('wrong-mill-settings')
  expect(readFileSync(checkpoint).equals(before)).toBe(true)
  expect(existsSync(target)).toBe(false)
})

it('will not seal a backup under a different policy, edition or fee limit from the active writer', async () => {
  const { mill, trust } = await reserved()
  for (const change of [
    { policy: { ...trust.policy, required: 1 as const } },
    { approval: { ...trust.approval, bindingDigest: 'ab'.repeat(32) } },
    { pins: [{ ...trust.pins[0], feeLimitSatoshis: 200 }] },
  ]) {
    await expect(sealMillArchive(millWallet(), mill.writer, { ...trust, ...change }))
      .rejects.toThrow('wrong-mill-settings')
  }
})

it('requires both the latest receipt and the independent checkpoint even with valid older copies', async () => {
  const { mill, key, release, checkpoint, saved, load, seal, store, target } = await reserved()
  mill.close()
  copyFileSync(checkpoint, checkpoint + '.old')
  mill.reopen(store.journal())
  await mill.writer.sign(key, release)
  const latest = await seal()
  await expect(load()).rejects.toThrow('stale-mill-archive')
  mill.close()
  renameSync(checkpoint, checkpoint + '.new')
  await expect(load()).rejects.toThrow('missing-mill-protection')
  renameSync(checkpoint + '.old', checkpoint)
  await expect(load(undefined, undefined, { ...latest, packet: saved.packet })).rejects.toThrow('wrong-mill-archive')
  await expect(load(undefined, undefined, latest)).rejects.toThrow('stale-mill-archive')
  expect(existsSync(target)).toBe(false)
})

it('rejects damaged ciphertext and checks readable bytes against the committed order before writing', async () => {
  const { saved, load, target, mill, key, release, seal } = await reserved()
  const packet = saved.packet.slice()
  packet[0] ^= 1
  await expect(load(undefined, undefined, { ...saved, packet })).rejects.toThrow('wrong-mill-archive')
  await mill.writer.sign(key, release)
  const latest = await seal()
  const wallet = millWallet()
  const decrypt = wallet.decrypt
  wallet.decrypt = async args => {
    const { plaintext } = await decrypt(args)
    const rows = JSON.parse(gunzipSync(Buffer.from(plaintext)).toString())
    return { plaintext: Array.from(gzipSync(JSON.stringify(rows.reverse()))) }
  }
  await expect(load(wallet, undefined, latest)).rejects.toThrow('mill-checkpoint-mismatch')
  wallet.decrypt = async () => ({ plaintext: [0] })
  await expect(load(wallet, undefined, latest)).rejects.toThrow('invalid-mill-archive')
  await expect(seal(wallet)).rejects.toThrow('unreadable-mill-archive')
  expect(existsSync(target)).toBe(false)
})

it('detects a takeover during decryption even when the sequence count stays the same', async () => {
  const { load, takeover, target } = await reserved()
  const wallet = millWallet()
  const decrypt = wallet.decrypt
  wallet.decrypt = async args => { await takeover(); return decrypt(args) }
  await expect(load(wallet)).rejects.toThrow('stale-mill-archive')
  expect(existsSync(target)).toBe(false)
})

it('cannot activate a prepared directory after the original worker starts signing', async () => {
  const { load, mill, key, release } = await reserved()
  const { files, settings } = await load()
  await mill.writer.sign(key, release)
  await expect(riceTrial(undefined, new MillJournal(files, 'rebuild'), settings)).rejects.toThrow('mill-checkpoint-mismatch')
  expect(mill.fundingCalls.get(key.requestId)).toBe(1)
})

it('discards an export if the checkpoint advanced during wallet encryption', async () => {
  const { seal, mill, key, release } = await reserved()
  const wallet = millWallet()
  const encrypt = wallet.encrypt
  wallet.encrypt = async args => { await mill.writer.sign(key, release); return encrypt(args) }
  await expect(seal(wallet)).rejects.toThrow('stale-mill-archive')
})

it('checks the independent pins again if they change without advancing the journal during a wallet call', async () => {
  const { mill, seal } = await reserved()
  const wallet = millWallet()
  const decrypt = wallet.decrypt
  wallet.decrypt = async args => {
    mill.pin('B')
    return decrypt(args)
  }
  await expect(seal(wallet)).rejects.toThrow('wrong-mill-settings')
})

it('requires the SDK wallet to authenticate the packet even if its receipt digest is replaced', async () => {
  const { saved, load, target } = await reserved()
  const packet = saved.packet.slice()
  packet[packet.length - 1] ^= 1
  const ciphertext = createHash('sha256').update(packet).digest('hex')
  const receipt = { ...saved.receipt, ciphertext }
  await expect(load(undefined, undefined, { packet, receipt })).rejects.toThrow()
  expect(existsSync(target)).toBe(false)
})
