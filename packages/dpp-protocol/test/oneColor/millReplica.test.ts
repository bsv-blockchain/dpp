import { existsSync, readdirSync, readFileSync, rmSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { publishMillArchive, restoreRetainedMill } from '../../experimental/oneColor/millArchive.js'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import { type MillReplica } from '../../experimental/oneColor/millReplica.js'
import { MillRetention } from '../../experimental/oneColor/millRetention.js'
import { identity, publisher } from './bicycle.js'
import { retainedBackup } from './millRetained.js'
import { millStore } from './millStore.js'
import { millSettings, millWallet } from './millWallet.js'
import { riceTrial } from './rice.js'

const cleanup: (() => void)[] = []
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close() })

async function trial() {
  const service = millStore()
  cleanup.push(service.dispose)
  const log: { manifest: string, changes: string[], challenge: string, signature: Uint8Array }[] = []
  const replica: MillReplica = {
    ...service.replica,
    async confirm(manifest, changes, challenge) {
      const signature = await service.replica.confirm(manifest, changes, challenge)
      log.push({ manifest, changes, challenge, signature })
      return signature
    },
  }
  const store = await retainedBackup(replica)
  cleanup.push(store.dispose)
  const mill = await riceTrial(undefined, store.journal('enrol'))
  cleanup.push(mill.dispose)
  const { draft, release } = await mill.build('A', mill.action('A', 0, 'ISSUE'))
  const { key } = mill.writer.reserve(draft)
  const settings = millSettings(mill, store.slot)
  const target = join(service.directory, 'replacement.sqlite')
  const publish = () => publishMillArchive(millWallet(), mill.writer, settings, store.remote)
  const recreate = (remote = replica, trust = settings) =>
    MillRetention.recreate(target, millWallet(), trust, store.checkpoint, remote)
  async function rebuild() {
    const retained = await recreate()
    const restored = await restoreRetainedMill(millWallet(), settings, store.checkpoint, retained, store.remote,
      join(service.directory, 'reconstructed'))
    const next = await riceTrial(undefined, new MillJournal(restored.files, 'rebuild', retained), restored.settings)
    cleanup.push(next.dispose)
    next.tick(0)
    return { ...restored, next }
  }
  function lose() {
    mill.dispose()
    store.loseArchive()
    rmSync(store.holder, { recursive: true, force: true })
  }
  return { mill, key, release, service, store, replica, log, settings, target, publish, recreate, rebuild, lose }
}

it('covers the signing attempt and exact send ticket before release, without a full archive', async () => {
  const { mill, key, release, service, log, lose, rebuild } = await trial()
  const txid = await mill.writer.sign(key, async layout => {
    expect(log.map(row => row.changes.length)).toEqual([2])
    return release(layout)
  })
  expect(() => mill.writer.begin(key, 'network')).toThrow('mill-replica-required')
  const { ticket } = await mill.writer.beginNetwork(key)
  expect(log.map(row => row.changes.length)).toEqual([2, 3, 4])
  expect(log[1].changes.slice(0, 2)).toEqual(log[0].changes)
  expect(ticket.txid).toBe(txid)
  for (const file of readdirSync(service.directory)) {
    const data = readFileSync(join(service.directory, file))
    expect(data.includes(key.passportId) || data.includes(txid)).toBe(false)
  }
  lose()
  const { next, through, later } = await rebuild()
  expect([through, later]).toEqual([0, 4])
  expect(next.writer.status(key).deliveries[0]).toMatchObject(ticket)
  expect(next.writer.restore(key).signed!.txid).toBe(txid)
  expect(next.fundingCalls.size).toBe(0)
})

it('reconstructs an uncertain signing attempt with the confirmed base and one encrypted change', async () => {
  const { mill, key, release, log, publish, lose, rebuild } = await trial()
  await publish()
  let answer = ''
  await expect(mill.writer.sign(key, async layout => {
    answer = await release(layout)
    throw Error('reply-lost')
  })).rejects.toThrow('reply-lost')
  expect(log.map(row => row.changes.length)).toEqual([0, 1])
  lose()
  const { next, through, later } = await rebuild()
  expect([through, later]).toEqual([1, 1])
  expect(next.writer.status(key).phase).toBe('signing')
  await expect(next.writer.sign(key, release)).rejects.toThrow('signing-unavailable')
  const id = next.writer.recover(key, answer)
  expect(next.writer.recover(key, answer)).toBe(id)
  expect(mill.fundingCalls.get(key.requestId)).toBe(1)
  expect(next.fundingCalls.size).toBe(0)
})

it.each(['write', 'manifest', 'read', 'reply', 'invalid', 'replay', 'order'])('withholds wallet funding on failure at %s', async fault => {
  const { mill, key, release, log, replica, service } = await trial()
  await mill.writer.replicateMill()
  const { put, confirm } = service.replica
  let writes = 0
  replica.put = async (name, bytes) => {
    if (fault === 'write' || fault === 'manifest' && ++writes === 3) throw Error('store-offline')
    await put(name, bytes)
  }
  if (fault === 'read') replica.get = async () => undefined
  replica.confirm = async (manifest, changes, challenge) => {
    if (fault === 'invalid') return new Uint8Array()
    if (fault === 'replay') return log[0].signature
    const sig = await confirm(manifest, fault === 'order' ? changes.reverse() : changes, challenge)
    if (fault === 'reply') throw Error('reply-lost')
    return sig
  }
  await expect(mill.writer.sign(key, release)).rejects.toThrow(
    /store-offline|missing-mill-replica-object|reply-lost|invalid-mill-acknowledgement/)
  expect(mill.fundingCalls.size).toBe(0)
  expect(mill.writer.status(key).deliveries).toEqual([])
  expect(mill.writer.status(key).phase).toBe('reserved')
})

it('allows the originating writer to retry an unchanged reservation only before funding', async () => {
  const { mill, key, release, replica, rebuild, lose } = await trial()
  const confirm = replica.confirm
  replica.confirm = async (...args) => { await confirm(...args); throw Error('reply-lost') }
  await expect(mill.writer.sign(key, release)).rejects.toThrow('reply-lost')
  expect(mill.fundingCalls.size).toBe(0)
  replica.confirm = confirm
  const txid = await mill.writer.sign(key, release)
  expect(mill.signatures.get(key.requestId)).toBe(1)
  expect(mill.fundingCalls.get(key.requestId)).toBe(1)
  lose()
  const { next } = await rebuild()
  expect(next.writer.restore(key).signed!.txid).toBe(txid)
  await expect(next.writer.sign(key, release)).rejects.toThrow('signing-unavailable')
})

it('refuses a replay even for identical bytes and permits a fresh acknowledgement', async () => {
  const { mill, log, replica } = await trial()
  await mill.writer.replicateMill()
  const confirm = replica.confirm
  replica.confirm = async () => log[0].signature
  await expect(mill.writer.replicateMill()).rejects.toThrow('invalid-mill-acknowledgement')
  replica.confirm = confirm
  await mill.writer.replicateMill()
  expect(log[0].manifest).toBe(log[1].manifest)
  expect(log[0].challenge).not.toBe(log[1].challenge)
})

it('withholds the network hand-off when its acknowledgement is lost and keeps the original ticket', async () => {
  const { mill, key, release, replica, lose, rebuild } = await trial()
  const txid = await mill.writer.sign(key, release)
  const confirm = replica.confirm
  replica.confirm = async (...args) => { await confirm(...args); throw Error('reply-lost') }
  await expect(mill.writer.beginNetwork(key)).rejects.toThrow('reply-lost')
  replica.confirm = confirm
  lose()
  const { next } = await rebuild()
  expect(next.writer.status(key).deliveries).toMatchObject([{ target: 'network', sequence: 1, txid, answer: 'requested' }])
  await expect(next.writer.beginNetwork(key)).rejects.toThrow()
  expect(next.fundingCalls.size).toBe(0)
})

it('refuses to reconstruct an unreplicated wallet result even when the previous attempt is readable', async () => {
  const { mill, key, release, publish, lose, recreate, target, replica } = await trial()
  await publish()
  await expect(mill.writer.sign(key, async layout => {
    const answer = await release(layout)
    replica.put = async () => { throw Error('store-offline') }
    return answer
  })).rejects.toThrow('store-offline')
  expect(mill.writer.status(key).phase).toBe('signed')
  await expect(mill.writer.sign(key, release)).rejects.toThrow('signing-unavailable')
  lose()
  await expect(recreate()).rejects.toThrow('missing-mill-replica-object')
  expect(existsSync(target)).toBe(false)
})

it.each(['manifest', 'change', 'substitution', 'signature'])('refuses loss or substitution of the %s', async fault => {
  const { mill, log, replica, service, lose, recreate, target } = await trial()
  await mill.writer.replicateMill()
  const { manifest, changes } = log[0]
  lose()
  if (fault === 'change') unlinkSync(service.path(changes[0]))
  if (fault === 'manifest') unlinkSync(service.path(manifest))
  if (fault === 'substitution') replica.get = () => service.replica.get(manifest)
  if (fault === 'signature') replica.confirm = async () => log[0].signature
  await expect(recreate()).rejects.toThrow(/missing-mill-replica-object|invalid-mill-acknowledgement/)
  expect(existsSync(target)).toBe(false)
})

it('rejects a different signer, a missing replica, changed pins and replacement of an existing holder', async () => {
  const { mill, store, settings, recreate, replica, target } = await trial()
  await mill.writer.replicateMill()
  await expect(recreate({ ...replica, signer: identity(publisher) })).rejects.toThrow('wrong-mill-replica')
  await expect(recreate(replica, { ...settings, pins: [] })).rejects.toThrow('wrong-mill-settings')
  expect(existsSync(target)).toBe(false)
  await recreate()
  const prior = readFileSync(target)
  await expect(recreate()).rejects.toThrow('EEXIST')
  expect(readFileSync(target).equals(prior)).toBe(true)
  const absent = await MillRetention.open(store.file, millWallet(), settings)
  expect(() => mill.reopen(new MillJournal(store.files, 'open', absent))).toThrow('mill-replica-required')
})

it('will not release after an archive promotion supersedes the awaited signing attempt at the same height', async () => {
  const { mill, key, release, publish, replica } = await trial()
  const confirm = replica.confirm
  replica.confirm = async (...args) => {
    replica.confirm = confirm
    await publish()
    return confirm(...args)
  }
  await expect(mill.writer.sign(key, release)).rejects.toThrow('stale-mill-replica')
  expect(mill.fundingCalls.size).toBe(0)
})

it('will not create a stale holder when the working mill advances during retrieval', async () => {
  const { mill, key, release, recreate, replica, target } = await trial()
  await mill.writer.replicateMill()
  const get = replica.get
  replica.get = async name => {
    replica.get = get
    await mill.writer.sign(key, release)
    return get(name)
  }
  await expect(recreate()).rejects.toThrow('stale-mill-replica')
  expect(existsSync(target)).toBe(false)
})

it('checks the funding window again after waiting for storage', async () => {
  const { mill, key, release, replica } = await trial()
  const confirm = replica.confirm
  replica.confirm = async (...args) => { mill.tick(1000); return confirm(...args) }
  await expect(mill.writer.sign(key, release)).rejects.toThrow('outside-window')
  expect(mill.fundingCalls.size).toBe(0)
})

it('refuses to release a send ticket if independent pins change during the acknowledgement', async () => {
  const { mill, key, release, replica } = await trial()
  await mill.writer.sign(key, release)
  const confirm = replica.confirm
  replica.confirm = async (...args) => { mill.pin('B'); return confirm(...args) }
  await expect(mill.writer.beginNetwork(key)).rejects.toThrow('wrong-mill-settings')
  expect(mill.writer.status(key).deliveries).toMatchObject([{ target: 'network', answer: 'requested' }])
})
