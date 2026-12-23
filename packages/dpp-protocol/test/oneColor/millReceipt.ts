import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect } from 'vitest'
import { publishMillArchive, type MillReader } from '../../experimental/oneColor/millArchive.js'
import { MillArchivePair, millArchiveSources } from '../../experimental/oneColor/millArchiveCopies.js'
import { replicaHead, type MillReplica } from '../../experimental/oneColor/millReplica.js'
import { MillRetention } from '../../experimental/oneColor/millRetention.js'
import { retainedBackup } from './millRetained.js'
import { millStore } from './millStore.js'
import { millSettings, millWallet } from './millWallet.js'
import { riceTrial } from './rice.js'

export const cleanup: (() => void)[] = []
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close() })

export function sql<T>(file: string, run: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(file)
  try { return run(db) } finally { db.close() }
}

export async function trial() {
  const service = millStore()
  const first = millStore('first')
  const second = millStore('second')
  cleanup.push(service.dispose, first.dispose, second.dispose)
  const replica = { ...service.replica }
  const store = await retainedBackup(replica)
  cleanup.push(store.dispose)
  const { checkpoint } = store
  const mill = await riceTrial(undefined, store.journal('enrol'))
  cleanup.push(mill.dispose)
  const { draft, release } = await mill.build('A', mill.action('A', 0, 'ISSUE'))
  const { key } = mill.writer.reserve(draft)
  const settings = millSettings(mill, store.slot)
  const pair = new MillArchivePair([first.replica.signer, second.replica.signer], [first.replica, second.replica])
  const archive = millArchiveSources(first.replica, second.replica)
  const publish = (both = true) => publishMillArchive(millWallet(), mill.writer, settings, both ? pair : store.remote)
  const head = () => replicaHead(checkpoint, service.replica.signer)
  const retained = await MillRetention.open(store.file, millWallet(), settings, replica)
  const saved = () => retained.read(checkpoint, settings)
  const pending = () => sql(checkpoint, db => {
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'archive_sync'").get()) {
      return db.prepare('SELECT packet FROM archive_sync WHERE id = 1').get()?.packet
    }
  })
  const target = join(service.directory, 'holder.sqlite')
  const { decrypt, getNetwork, getPublicKey } = millWallet()
  const reader = { decrypt, getNetwork, getPublicKey }
  const recover = (port: MillReplica = replica, source = archive, trust = settings, wallet: MillReader = reader) =>
    MillRetention.recreate(target, wallet, trust, checkpoint, port, source)
  const lose = () => {
    mill.dispose()
    store.loseArchive()
    rmSync(store.holder, { recursive: true, force: true })
  }
  async function interrupt(after = false, both = true) {
    await mill.writer.replicateMill()
    const previous = head()
    replica.put = async (name, bytes) => {
      if (!after) throw Error('write-missing')
      await service.replica.put(name, bytes)
    }
    replica.confirm = async (...args) => { await service.replica.confirm(...args); throw Error('reply-missing') }
    await expect(publish(both)).rejects.toThrow(after ? 'reply-missing' : 'write-missing')
    Object.assign(replica, service.replica)
    const manifest = head()
    const copy = saved()
    expect(copy.recent).toEqual([])
    expect(copy.through).toBe(copy.head.seq)
    expect(manifest).not.toBe(previous)
    expect(!!(await replica.get(manifest))).toBe(after)
    return { previous, manifest, receipt: copy.receipt!, through: copy.through }
  }
  return { replica, service, first, second, archive, publish, head, retained, store, checkpoint, mill, key, release,
    settings, target, reader, saved, pending, recover, lose, interrupt }
}
