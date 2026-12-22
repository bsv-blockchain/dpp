// Lose an entire replacement before its new generation reaches the store.
// Keep the previous writer open to prove it cannot resume after the loss.
import { fork } from 'node:child_process'
import { on, once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { restoreRetainedMill, type MillPacketStore } from '../../../dpp-protocol/experimental/oneColor/millArchive.js'
import { readHead } from '../../../dpp-protocol/experimental/oneColor/millCheckpoint.js'
import { MillJournal } from '../../../dpp-protocol/experimental/oneColor/millJournal.js'
import { device } from '../../../dpp-protocol/experimental/oneColor/millPermit.js'
import { replicaHead, type MillReplica } from '../../../dpp-protocol/experimental/oneColor/millReplica.js'
import { MillRetention } from '../../../dpp-protocol/experimental/oneColor/millRetention.js'
import { millWallet } from '../../../dpp-protocol/test/oneColor/millWallet.js'
import { riceTrial } from '../../../dpp-protocol/test/oneColor/rice.js'
import type { separateStore } from './millProcess.js'
import type { Answer, Reply, Start } from './millReplacement.js'
import type { LocalNetwork } from './network.js'
import { serve } from './millStorePort.js'

export type Checks = {
  network: LocalNetwork, queries: string[], replies: Reply[],
  interrupt?: { wallet?: () => string, unknown?: string }, answer?: Answer,
}
export async function stopAfterTakeover(work: string, start: Start, replica: MillReplica,
  copy?: { count: number, names: string[], rechecks?: Checks }) {
  const cwd = mkdtempSync(join(work, 'takeover-'))
  const checks = copy?.rechecks
  const mode = checks?.interrupt ? 'answers' : checks ? 'rechecks' : 'takeover'
  const child = fork(new URL('./millWorker.mjs', import.meta.url), [mode], {
    cwd, env: { TMPDIR: cwd }, serialization: 'advanced', execArgv: ['--experimental-transform-types'], timeout: 30000,
  })
  const exit = once(child, 'exit')
  let phase: string | undefined
  try {
    for await (const [message] of on(child, 'message', { close: ['disconnect'] })) {
      const { op, value } = message
      if (op === 'start') {
        child.send(start)
        continue
      }
      if (op === 'replica' && !phase) {
        expect(value.op).not.toBe('put')
        child.send(await serve(replica, value) ?? false)
        continue
      }
      if (op === 'wallet' && checks?.interrupt?.wallet && !phase) {
        expect(value).toBe('x2-13')
        child.send(checks.interrupt.wallet())
        continue
      }
      if (op === 'status' && checks && !phase) {
        checks.network.state = checks.queries.length && value !== checks.interrupt?.unknown ? 'SEEN_ON_NETWORK' : 'UNKNOWN'
        checks.queries.push(value)
        child.send(await checks.network.status(value))
        continue
      }
      if (op === 'takeover') {
        expect(phase).toBeUndefined()
        phase = checks ? value.phase : value
        if (checks) {
          checks.replies.push(...value.replies)
          checks.answer = value.answer
        }
        expect(existsSync(join(cwd, 'holder.sqlite'))).toBe(true)
        if (copy) {
          child.send('copy')
          continue
        }
      } else {
        if (!copy || !phase || op !== 'replica' || value.op !== 'put') throw Error('unexpected-takeover-request')
        expect(value.name).not.toBe(replicaHead(start.checkpoint, replica.signer))
        expect(copy.names).not.toContain(value.name)
        await serve(replica, value)
        const stored = await replica.get(value.name)
        expect(stored && Buffer.from(stored).equals(value.bytes)).toBe(true)
        copy.names.push(value.name)
        if (copy.names.length < copy.count) {
          child.send(false)
          continue
        }
        // The last change is durable. Withhold its reply so the worker
        // cannot submit the manifest before it is stopped.
      }
      child.kill('SIGTERM')
      expect(await exit).toEqual([null, 'SIGTERM'])
      return phase
    }
    throw Error('takeover-worker-exited')
  } finally {
    if (child.exitCode === null && !child.signalCode) child.kill()
    await exit
    rmSync(cwd, { recursive: true, force: true })
  }
}

export async function takeoverTrial(work: string, stage: string, start: Start,
  service: Awaited<ReturnType<typeof separateStore>>, archive: MillPacketStore, through: number, later: number) {
  const { checkpoint, settings } = start
  const port = service.replica
  const wallet = millWallet()
  const manifest = () => replicaHead(checkpoint, port.signer)
  const current = () => device(checkpoint, false, db => readHead(db, settings.slot, settings.owner))
  const before = current()
  const old = manifest()
  const dir = mkdtempSync(join(work, 'prior-'))
  const retained = await MillRetention.recreate(join(dir, 'holder.sqlite'), wallet, settings, checkpoint, port, archive)
  const { receipt } = retained.read(checkpoint, settings)
  expect(receipt).toBeDefined()
  const restored = await restoreRetainedMill(wallet, settings, checkpoint, retained, archive, join(dir, 'storage'))
  expect([restored.through, restored.later]).toEqual([through, later])
  const prior = await riceTrial(undefined, new MillJournal(restored.files, 'rebuild', retained), settings)
  const suspended = current()
  const previous = manifest()
  const events: string[] = []
  let phase
  try {
    // Arming the first recovery checks changes the requests. An earlier
    // complete copy cannot cover that extra change, even at the same store.
    expect(suspended.seq).toBe(before.seq + 1)
    expect(suspended.state).not.toBe(before.state)
    expect(await port.get(old)).toBeInstanceOf(Uint8Array)
    const missing = join(work, 'missing.sqlite')
    await expect(MillRetention.recreate(missing, wallet, settings, checkpoint, port, archive))
      .rejects.toThrow('missing-mill-replica-object')
    expect(existsSync(missing)).toBe(false)
    expect(await port.get(previous)).toBeUndefined()
    events.push('missing-change-refused')
    await prior.writer.replicateMill()
    phase = await stopAfterTakeover(work, start, port)
    expect(phase).toBe(stage === 'sign' ? 'signing' : 'signed')
    const next = current()
    expect(next).toEqual({ ...suspended, generation: expect.any(String), root: expect.any(String) })
    expect(next.generation).not.toBe(suspended.generation)
    expect(next.root).not.toBe(suspended.root)
    events.push('generation-changed')
    expect(() => prior.writer.requests()).toThrow('mill-checkpoint-mismatch')
    await expect(prior.writer.replicateMill()).rejects.toThrow('mill-checkpoint-mismatch')
    expect(prior.fundingCalls.size).toBe(0)
    events.push('old-writer-refused')
  } finally {
    prior.dispose()
    rmSync(dir, { recursive: true, force: true })
  }

  const selected = manifest()
  expect(selected).not.toBe(previous)
  const confirmations = service.confirmations.splice(0)
  expect(confirmations).toEqual([later, later + 1, later + 1])
  const observed = observeRepair(port, archive, receipt!.ciphertext, previous, selected, later + 1)
  return {
    ...observed,
    report() {
      expect(events).toEqual(['missing-change-refused', 'generation-changed', 'old-writer-refused'])
      return { phase, through, before: before.seq, after: suspended.seq, confirmations,
        events: [...events, ...observed.trace()] }
    },
  }
}

export function observeRepair(port: MillReplica, archive: MillPacketStore, packet: string,
  previous: string, selected: string, later: number, copied?: string[]) {
  const events: string[] = []
  const seen: string[] = []
  let done = false
  const replica: MillReplica = {
    signer: port.signer,
    async get(name) {
      const value = await port.get(name)
      if (!done) {
        if (name === selected) events.push(value === undefined ? 'absent' : 'read-back')
        else if (name === previous) events.push('previous')
        else { seen.push(name); events.push('change') }
      }
      return value
    },
    async put(name, bytes) {
      if (!done) {
        expect(name).toBe(selected)
        events.push('write')
      }
      await port.put(name, bytes)
    },
    async confirm(name, changes, challenge) {
      if (!done) {
        expect(name).toBe(selected)
        expect(changes).toEqual(seen)
        if (copied) expect(changes).toEqual(copied)
        events.push('confirm')
        done = true
      }
      return port.confirm(name, changes, challenge)
    },
  }
  return {
    replica, later,
    async get(name: string) {
      expect(name).toBe(packet)
      events.push('archive')
      return archive.get(name)
    },
    trace() {
      expect(events).toEqual(['absent', 'previous', ...Array(later).fill('change'),
        'archive', 'write', 'read-back', 'confirm', 'archive'])
      return events
    },
  }
}
