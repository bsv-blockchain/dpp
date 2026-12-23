// Interrupt the replica update after the archive receipt has committed.
// Both host recoveries must select that exact packet on the surviving store.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import type { MillSettings } from '../../../dpp-protocol/experimental/oneColor/millArchive.js'
import { replicaHead, type MillReplica } from '../../../dpp-protocol/experimental/oneColor/millReplica.js'
import { MillRetention } from '../../../dpp-protocol/experimental/oneColor/millRetention.js'
import type { retainedBackup } from '../../../dpp-protocol/test/oneColor/millRetained.js'
import { replicaIdentity } from '../../../dpp-protocol/test/oneColor/millStore.js'
import { millWallet } from '../../../dpp-protocol/test/oneColor/millWallet.js'
import type { interrupted } from './allocationTrial.js'
import { archiveWorker } from './millArchiveTrial.js'
import { separateStore } from './millProcess.js'

export async function receiptTrial(cwd: string, stage: string, { mill }: Awaited<ReturnType<typeof interrupted>>,
  store: Awaited<ReturnType<typeof retainedBackup>>, recent: Awaited<ReturnType<typeof separateStore>>,
  settings: MillSettings) {
  const { file, files, checkpoint } = store
  const first = await separateStore(cwd, 'archive one')
  const second = await separateStore(cwd, 'archive two')
  const close = () => Promise.all([first.close(), second.close()])
  try {
    const port = recent.replica
    const retained = await MillRetention.open(file, millWallet(), settings, port)
    const before = retained.read(checkpoint, settings)
    const previous = replicaHead(checkpoint, port.signer)
    const stop = stage === 'sign' ? 'before-put' : 'confirm'
    mill.close()
    const attempt = await archiveWorker(cwd, {
      settings, files, writer: mill.file, holder: file, replica: port.signer,
      signers: [replicaIdentity('archive one'), replicaIdentity('archive two')], retry: false,
    }, { first: first.replica, second: second.replica, recent: port }, { role: 'recent', op: stop })
    expect(attempt.receipt).toBeUndefined()
    expect(attempt.confirmed).toEqual(['first', 'second'])
    const committed = retained.read(checkpoint, settings)
    const through = before.through + before.recent.length
    expect(committed).toMatchObject({ through, receipt: { ciphertext: attempt.digest }, recent: [], head: before.head })
    expect(committed.receipt!.ciphertext).not.toBe(before.receipt!.ciphertext)
    const manifest = replicaHead(checkpoint, port.signer)
    expect(manifest).not.toBe(previous)
    expect(await port.get(previous)).toBeInstanceOf(Uint8Array)
    const present = !!(await port.get(manifest))
    expect(present).toBe(stop === 'confirm')
    const confirmations = recent.confirmations.splice(0)
    expect(confirmations).toEqual(present ? [0] : [])
    await first.close()

    const recovery: string[] = []
    let staleReads = 0
    const replica: MillReplica = {
      signer: port.signer,
      async get(name) {
        if (name === manifest) recovery.push('get')
        return port.get(name)
      },
      async put(name, bytes) {
        if (name === manifest) recovery.push('put')
        await port.put(name, bytes)
      },
      async confirm(name, changes, challenge) {
        if (name === manifest) {
          expect(changes).toEqual([])
          recovery.push('confirm')
        }
        return port.confirm(name, changes, challenge)
      },
    }
    const survivor = {
      get(name: string) {
        expect(name).toBe(attempt.digest)
        return second.replica.get(name)
      },
    }
    return {
      close, through, replica, manifest, survivor,
      async rejectPrevious() {
        expect(existsSync(file)).toBe(false)
        const target = join(cwd, 'stale-holder.sqlite')
        const stale = { ...replica, async get(name: string) {
          expect(name).toBe(manifest)
          staleReads++
          return port.get(previous)
        } }
        await expect(MillRetention.recreate(target, millWallet(), settings, checkpoint, stale, second.replica))
          .rejects.toThrow('missing-mill-replica-object')
        expect(staleReads).toBe(1)
        expect(existsSync(target)).toBe(false)
        expect(recovery).toEqual([])
      },
      async get(name: string) {
        recovery.push('archive')
        return survivor.get(name)
      },
      report(replaced: boolean) {
        expect(staleReads).toBe(replaced ? 0 : 1)
        const publication = replaced ? [] : present ? ['get', 'confirm'] : ['get', 'archive', 'put', 'get', 'confirm']
        // Both workers rebuild. The second first verifies the entire
        // unacknowledged copy, including any unavailable network answer.
        expect(recovery).toEqual([...publication, 'archive', 'archive', 'archive'])
        return {
          stop, present, confirmations, copies: attempt.confirmed, staleReads,
          before: { through: before.through, later: before.recent.length },
          committed: { through: committed.through, later: committed.recent.length }, recovery,
        }
      },
    }
  } catch (error) { await close(); throw error }
}
