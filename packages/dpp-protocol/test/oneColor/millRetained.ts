import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type MillPacketStore } from '../../experimental/oneColor/millArchive.js'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import { MillRetention } from '../../experimental/oneColor/millRetention.js'
import type { MillReplica } from '../../experimental/oneColor/millReplica.js'
import { millBackup } from './millBackup.js'
import { millConfiguration, millWallet } from './millWallet.js'

// Separate temporary directories model the original host, protected
// checkpoint, holder store and immutable archive under one administrator.
export function packetStore(directory: string): MillPacketStore {
  function path(digest: string) {
    if (!/^[0-9a-f]{64}$/.test(digest)) throw Error('invalid-packet-name')
    return join(directory, digest)
  }
  return {
    async put(digest, packet) {
      writeFileSync(path(digest), packet, { flag: 'wx', mode: 0o600, flush: true })
    },
    async get(digest) {
      const file = path(digest)
      return existsSync(file) ? readFileSync(file) : undefined
    },
  }
}

export async function retainedBackup(replica?: MillReplica) {
  const store = millBackup(true)
  const holder = mkdtempSync(join(tmpdir(), 'mill-holder-'))
  const packets = mkdtempSync(join(tmpdir(), 'mill-packets-'))
  const file = join(holder, 'retained.sqlite')
  const { slot, checkpoint } = store.files.protection!
  function dispose() {
    store.dispose()
    for (const dir of [holder, packets]) rmSync(dir, { recursive: true, force: true })
  }
  try {
    const retained = await MillRetention.create(file, millWallet(), millConfiguration(slot), replica)
    const journal = (mode?: Parameters<typeof store.journal>[0]) => new MillJournal(store.files, mode, retained)
    return { ...store, journal, dispose, file, holder, slot, checkpoint, packets, remote: packetStore(packets) }
  } catch (error) { dispose(); throw error }
}
