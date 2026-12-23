// Stop after suspension, the provider rechecks or the original X2 answer.
// Lose its host after copying the changes, before the encrypted index.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import type { MillPacketStore } from '../../../dpp-protocol/experimental/oneColor/millArchive.js'
import { readHead } from '../../../dpp-protocol/experimental/oneColor/millCheckpoint.js'
import { device } from '../../../dpp-protocol/experimental/oneColor/millPermit.js'
import { replicaHead, type MillReplica } from '../../../dpp-protocol/experimental/oneColor/millReplica.js'
import { MillRetention } from '../../../dpp-protocol/experimental/oneColor/millRetention.js'
import type { Writer } from '../../../dpp-protocol/experimental/oneColor/writer.js'
import { millWallet } from '../../../dpp-protocol/test/oneColor/millWallet.js'
import type { separateStore } from './millProcess.js'
import type { Start } from './millReplacement.js'
import type { LocalNetwork } from './network.js'
import { observeRepair, stopAfterTakeover, type Checks } from './millTakeoverTrial.js'

export async function interruptSuspension(work: string, stage: string, start: Start, prior: Writer,
  service: Awaited<ReturnType<typeof separateStore>>, archive: MillPacketStore,
  packet: string, through: number, later: number, network?: LocalNetwork, walletFile?: string) {
  const { checkpoint, settings } = start
  const port = service.replica
  const current = () => device(checkpoint, false, db => readHead(db, settings.slot, settings.owner))
  const previous = replicaHead(checkpoint, port.signer)
  const before = current()
  const rechecks: Checks | undefined = network && { network, queries: [], replies: [] }
  let walletDigest: string | undefined
  if (rechecks && walletFile) {
    if (stage === 'sign') {
      rechecks.interrupt = { wallet() {
        const answer = readFileSync(walletFile, 'utf8')
        walletDigest = createHash('sha256').update(answer).digest('hex')
        unlinkSync(walletFile)
        return answer
      } }
    } else rechecks.interrupt = { unknown: [...rechecks.network.sent.keys()][9] }
  }
  // One unanswered read, then a read and a decision for each of nine requests.
  const extra = rechecks ? 1 + 9 * 2 + Number(!!rechecks.interrupt) : 0
  const copy = { count: later + 1 + extra, names: [] as string[], rechecks }
  const phase = await stopAfterTakeover(work, start, port, copy)
  const selected = replicaHead(checkpoint, port.signer)
  const after = current()
  expect(phase).toBe(stage === 'sign' ? 'signing' : 'signed')
  expect(copy.names).toHaveLength(copy.count)
  expect(before.seq).toBe(through + later)
  expect(after.seq).toBe(before.seq + 1 + extra)
  if (rechecks) {
    const earlier = [...rechecks.network.sent.keys()].slice(0, 9)
    const unknown = rechecks.interrupt?.unknown
    expect(rechecks.queries).toEqual([earlier[0], ...earlier, ...unknown ? [unknown] : []])
    expect(rechecks.replies.map(r => r.read.txid)).toEqual(earlier)
    expect(rechecks.replies.every(r => r.read.generation === after.generation && r.answer.networkSeen)).toBe(true)
    if (walletFile) {
      expect(existsSync(walletFile)).toBe(false)
      expect(rechecks.answer).toMatchObject(unknown
        ? { txid: unknown, network: 'unavailable', sequence: 1 }
        : { walletDigest, network: 'unsent', sequence: null })
    }
  }
  expect(after.generation).not.toBe(before.generation)
  expect(after.root).not.toBe(before.root)
  expect(after.state).not.toBe(before.state)
  expect(await port.get(previous)).toBeInstanceOf(Uint8Array)
  expect(await port.get(selected)).toBeUndefined()
  expect(() => prior.requests()).toThrow('mill-checkpoint-mismatch')
  await expect(prior.replicateMill()).rejects.toThrow('mill-checkpoint-mismatch')
  const confirmations = service.confirmations.splice(0)
  expect(confirmations).toEqual([later])

  // The caller also removes the previous host and its holder file before
  // running any of the following recovery attempts.
  return async () => {
    expect(current()).toEqual(after)
    const refused = await refuseChanges(work, start, port, archive, previous, selected, through, copy.names)
    const observed = observeRepair(port, archive, packet, previous, selected, copy.count, copy.names)
    const answer = rechecks?.answer
    const event = answer ? 'answer-copied' : rechecks ? 'rechecks-copied' : 'suspension-copied'
    return {
      ...observed,
      answer,
      priorReplies: rechecks?.replies,
      report(staleRejected?: string[]) {
        const checked = rechecks?.replies.map(r => r.request)
        if (rechecks) expect(staleRejected).toEqual(checked)
        return { phase, through, before: before.seq, after: after.seq, confirmations, copied: copy.names.length,
          ...(rechecks && { checked, queries: rechecks.queries, staleRejected }),
          ...(answer && { answer }), refused, events: [event, 'worker-stopped',
            'old-writer-refused', ...observed.trace()] }
      },
    }
  }
}

export async function refuseChanges(work: string, { checkpoint, settings }: Start, port: MillReplica,
  archive: MillPacketStore, previous: string, selected: string, through: number, names: string[], from = 0) {
  const current = () => device(checkpoint, false, db => readHead(db, settings.slot, settings.owner))
  const after = current()
  const target = join(work, 'refused.sqlite')
  const refused: { change: number, fault: string }[] = []
  for (const [index, name] of names.entries()) {
    if (index < from) continue
    for (const fault of ['missing', 'substitution']) {
      const reads: string[] = []
      const broken: MillReplica = {
        ...port,
        async get(digest) {
          reads.push(digest)
          if (digest !== name) return port.get(digest)
          if (fault === 'substitution') return port.get(names[(index + 1) % names.length])
        },
        async put() { throw Error('unexpected-repair') },
        async confirm() { throw Error('unexpected-confirmation') },
      }
      await expect(MillRetention.recreate(target, millWallet(), settings, checkpoint, broken, archive))
        .rejects.toThrow('missing-mill-replica-object')
      expect(reads).toEqual([selected, previous, ...names.slice(0, index + 1)])
      expect(existsSync(target)).toBe(false)
      expect(current()).toEqual(after)
      expect(await port.get(selected)).toBeUndefined()
      refused.push({ change: through + index + 1, fault })
    }
  }
  return refused
}
