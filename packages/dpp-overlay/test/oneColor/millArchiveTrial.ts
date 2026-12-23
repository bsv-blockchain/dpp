// Two full archive processes and a separate store for recent changes.
// The relay terminates one publisher before returning a signed response.
import { fork } from 'node:child_process'
import { on, once } from 'node:events'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import {
  authoriseFirstMillArchiveReplacement, publishMillArchive, restoreRetainedMill, type MillReceipt, type MillSettings,
} from '../../../dpp-protocol/experimental/oneColor/millArchive.js'
import { MillArchivePair, millArchiveSources } from '../../../dpp-protocol/experimental/oneColor/millArchiveCopies.js'
import { millArchiveReplacementStatus } from '../../../dpp-protocol/experimental/oneColor/millArchiveReplacement.js'
import { MillJournal } from '../../../dpp-protocol/experimental/oneColor/millJournal.js'
import type { MillReplica } from '../../../dpp-protocol/experimental/oneColor/millReplica.js'
import { MillRetention } from '../../../dpp-protocol/experimental/oneColor/millRetention.js'
import type { retainedBackup } from '../../../dpp-protocol/test/oneColor/millRetained.js'
import { replicaIdentity } from '../../../dpp-protocol/test/oneColor/millStore.js'
import { millWallet } from '../../../dpp-protocol/test/oneColor/millWallet.js'
import type { interrupted } from './allocationTrial.js'
import type { Repair, Upload } from './millArchiveWorker.js'
import { separateStore } from './millProcess.js'
import { serve } from './millStorePort.js'

type Stores = { first: MillReplica, second: MillReplica, recent: MillReplica }

export async function archiveWorker(cwd: string, start: Upload | Repair, stores: Stores,
  stop?: { role: 'first' | 'second', op: 'put' | 'confirm' } | { role: 'recent', op: 'before-put' | 'confirm' }) {
  const child = fork(new URL('./millWorker.mjs', import.meta.url), ['archive'], {
    cwd, env: { TMPDIR: cwd }, serialization: 'advanced', execArgv: ['--experimental-transform-types'], timeout: 30000,
  })
  const exit = once(child, 'exit')
  const objects = new Set<string>()
  const confirmed: string[] = []
  const operations: string[] = []
  let receipt: MillReceipt | undefined
  let coverage: { through: number, later: number } | undefined
  try {
    for await (const [message] of on(child, 'message', { close: ['disconnect'] })) {
      if (message.ready) { child.send(start); continue }
      if (message.receipt) { receipt = message.receipt; break }
      if (message.coverage) { coverage = message.coverage; break }
      const { role, request } = message
      if (role === 'recent' && stop?.role === 'recent' && request.op === 'put' && stop.op === 'before-put') {
        child.kill('SIGTERM')
        break
      }
      const reply = await serve(stores[role as keyof Stores], request)
      if (role !== 'recent') {
        if ('checkpoint' in start || start.initial) {
          operations.push((role === 'first' ? 'successor.' : 'survivor.') + request.op)
        }
        objects.add(request.name ?? request.manifest)
        if (request.op === 'confirm') {
          expect(request.changes).toEqual([])
          confirmed.push(role)
        }
      }
      if (role === stop?.role && request.op === stop?.op) { child.kill('SIGTERM'); break }
      child.send(reply ?? false)
    }
    expect(await exit).toEqual(stop ? [null, 'SIGTERM'] : [0, null])
  } finally {
    if (child.exitCode === null && !child.signalCode) child.kill()
    await exit
  }
  expect(objects.size).toBe(1)
  return { digest: [...objects][0], confirmed, operations, receipt, coverage }
}

export async function archiveTrial(cwd: string, stage: string, { mill, pinsAtIssue }: Awaited<ReturnType<typeof interrupted>>,
  store: Awaited<ReturnType<typeof retainedBackup>>, recent: MillReplica, settings: MillSettings, through: number,
  replaceFirst = false) {
  const first = await separateStore(cwd, 'archive one')
  const second = await separateStore(cwd, 'archive two')
  let primary = first
  const close = () => Promise.all([primary.close(), second.close()])
  try {
    const stores = { first: first.replica, second: second.replica, recent }
    const start: Upload = {
      settings, writer: mill.file, files: store.files, holder: store.file, replica: recent.signer,
      signers: [replicaIdentity('archive one'), replicaIdentity('archive two')], retry: false,
    }
    const stop = stage === 'sign' ? 'first' : 'second'
    let retained = await MillRetention.open(store.file, millWallet(), settings, recent)
    const original = { ...settings, pins: pinsAtIssue }
    const revision = retained.revision(store.checkpoint)
    if (replaceFirst) await mill.writer.replicateMill()
    mill.close()
    const attempt = await archiveWorker(cwd, start, stores, { role: stop, op: 'confirm' })
    expect(attempt.confirmed).toEqual(stop === 'first' ? ['first'] : ['first', 'second'])
    expect(attempt.receipt).toBeUndefined()
    const before = retained.read(store.checkpoint, original)
    expect(before.revision).toBe(revision)
    expect(() => retained.read(store.checkpoint, settings)).toThrow('wrong-mill-settings')
    expect(before.through).toBe(0)
    expect(before.receipt).toBeUndefined()
    expect(before.recent).toHaveLength(through)
    let initial
    if (replaceFirst) {
      // Discard the first store entirely. Even a readable candidate on
      // the other store must confer no coverage without a holder receipt.
      const prior = new MillArchivePair(start.signers, [stores.first, stores.second])
      await first.close()
      const survivorHasPacket = !!(await second.replica.get(attempt.digest))
      expect(survivorHasPacket).toBe(stage === 'send')
      const recreate = stage === 'send'
      if (recreate) {
        rmSync(store.file)
        retained = await MillRetention.recreate(store.file, millWallet(), original, store.checkpoint, recent)
      }
      expect(retained.read(store.checkpoint, original)).toEqual(before)
      mill.reopen(new MillJournal(store.files, 'open', retained))
      primary = await separateStore(cwd, 'archive three')
      const from = '2026-12-21T10:00:00.000Z'
      const permit = await authoriseFirstMillArchiveReplacement(millWallet(), mill.writer, settings, {
        retainedPins: pinsAtIssue, retiring: prior.signers[0], survivor: prior.signers[1],
        successor: primary.replica.signer, from, until: '2026-12-21T10:10:00.000Z',
      }, () => from)
      expect(permit.change.ciphertext).not.toBe(attempt.digest)
      await expect(publishMillArchive(millWallet(), mill.writer, settings, prior))
        .rejects.toThrow('mill-archive-replacement-pending')
      mill.close()
      stores.first = primary.replica
      start.signers = [primary.replica.signer, prior.signers[1]]
      start.initial = true
      const op = stage === 'sign' ? 'put' : 'confirm'
      const stopped = await archiveWorker(cwd, start, stores, { role: stop, op })
      expect(stopped.receipt).toBeUndefined()
      expect(stopped.digest).toBe(permit.change.ciphertext)
      expect(stopped.confirmed).toEqual(stage === 'sign' ? [] : ['first', 'second'])
      expect(millArchiveReplacementStatus(store.checkpoint)).toEqual({ permit, pending: true })
      expect(retained.read(store.checkpoint, original)).toEqual(before)
      const recovered = await restoreRetainedMill(millWallet(), original, store.checkpoint, retained,
        { async get() { throw Error('unexpected-archive-read') } }, join(cwd, 'no-receipt'))
      expect(recovered).toMatchObject({ through: 0, later: through })
      initial = { prior, permit, recreate, survivorHasPacket, stopped, recovered }
    }
    const retry = await archiveWorker(cwd, { ...start, retry: true }, stores)
    expect(retry.confirmed).toEqual(['first', 'second'])
    const base = retry.receipt!
    expect([initial?.stopped.digest ?? attempt.digest, retry.digest]).toEqual([base.ciphertext, base.ciphertext])
    const saved = retained.read(store.checkpoint, settings)
    expect(saved).toMatchObject({ through, receipt: base, recent: [] })
    mill.reopen(new MillJournal(store.files, 'open', retained))
    let report
    if (initial) {
      const { prior, permit, recreate, survivorHasPacket, stopped, recovered } = initial
      expect(millArchiveReplacementStatus(store.checkpoint)).toEqual({ permit, pending: false })
      await expect(publishMillArchive(millWallet(), mill.writer, settings, prior)).rejects.toThrow('wrong-mill-archives')
      report = {
        survivorHasPacket, recreatedHolder: recreate, sequence: permit.change.sequence, position: permit.change.position,
        priorCoverage: permit.change.through, freshPacket: attempt.digest !== base.ciphertext,
        interrupted: stopped.operations, confirmations: stopped.confirmed,
        recovered: { through: recovered.through, later: recovered.later },
        retry: retry.operations, approvedPacket: retry.digest === permit.change.ciphertext,
        confirmed: { through: saved.through, later: saved.recent.length },
      }
    }
    const reads: string[] = []
    return {
      base, close, survivor: second, initial: report,
      async losePrimary(current: MillSettings, later: number) {
        // Both stores receive a newer packet. The final response is lost,
        // so it cannot displace the confirmed packet or retire any changes.
        let other = ''
        const pair = new MillArchivePair(start.signers, [stores.first, { ...second.replica,
          async confirm(...args) {
            other = args[0]
            await second.replica.confirm(...args)
            throw Error('lost-archive-reply')
          },
        }])
        await expect(publishMillArchive(millWallet(), mill.writer, current, pair)).rejects.toThrow('lost-archive-reply')
        expect(other).not.toBe(base.ciphertext)
        const saved = retained.read(store.checkpoint, current)
        expect(saved.receipt).toEqual(base)
        expect(saved.recent).toHaveLength(later)
        await primary.close()
        const target = join(cwd, 'incomplete')
        const wrong = millArchiveSources(store.remote, { get: () => second.replica.get(other) })
        await expect(restoreRetainedMill(millWallet(), current, store.checkpoint, retained, wrong, target))
          .rejects.toThrow('unavailable-mill-archive')
        expect(existsSync(target)).toBe(false)
      },
      async get(name: string) {
        expect(name).toBe(base.ciphertext)
        reads.push(name)
        return second.replica.get(name)
      },
      report() {
        // One transfer, two rebuilds and proof of the unacknowledged
        // rechecks or network answer before the second rebuild.
        expect(reads).toEqual(Array(4).fill(base.ciphertext))
        return {
          stoppedAfter: stop, firstConfirmations: attempt.confirmed, retainedBeforeRetry: before.recent.length,
          retryConfirmations: retry.confirmed, through, readsFromSecond: reads.length,
        }
      },
    }
  } catch (error) { await close(); throw error }
}
