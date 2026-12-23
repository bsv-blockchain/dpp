// The holder reviews the change outside the copy workers. Keep the
// ciphertext, permits, settings and random challenges out of the report.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { publishMillArchive, restoreRetainedMill, type MillSettings } from '../../../dpp-protocol/experimental/oneColor/millArchive.js'
import { MillArchivePair } from '../../../dpp-protocol/experimental/oneColor/millArchiveCopies.js'
import {
  authoriseMillArchiveReplacement, millArchiveReplacementStatus,
} from '../../../dpp-protocol/experimental/oneColor/millArchiveReplacement.js'
import { MillJournal } from '../../../dpp-protocol/experimental/oneColor/millJournal.js'
import { MillRetention } from '../../../dpp-protocol/experimental/oneColor/millRetention.js'
import type { retainedBackup } from '../../../dpp-protocol/test/oneColor/millRetained.js'
import { replicaIdentity } from '../../../dpp-protocol/test/oneColor/millStore.js'
import { millWallet } from '../../../dpp-protocol/test/oneColor/millWallet.js'
import { riceTrial } from '../../../dpp-protocol/test/oneColor/rice.js'
import { archiveWorker, type archiveTrial } from './millArchiveTrial.js'
import type { Repair } from './millArchiveWorker.js'
import { separateStore } from './millProcess.js'

type Site = Awaited<ReturnType<typeof separateStore>>
type Archives = Awaited<ReturnType<typeof archiveTrial>>

export async function repairTrial(cwd: string, stage: string, mill: Awaited<ReturnType<typeof riceTrial>>,
  store: Awaited<ReturnType<typeof retainedBackup>>, settings: MillSettings, archives: Archives,
  recent: Site, incoming: Site) {
  const { checkpoint, file } = store
  const { survivor, base } = archives
  const retained = await MillRetention.open(file, millWallet(), settings, recent.replica)
  const saved = retained.read(checkpoint, settings)
  const from = '2026-12-21T10:00:00.000Z'
  const review = {
    retiring: replicaIdentity('archive one'), survivor: replicaIdentity('archive two'),
    successor: replicaIdentity('archive three'), from, until: '2026-12-21T10:10:00.000Z',
  }
  const permit = await authoriseMillArchiveReplacement(millWallet(), settings, checkpoint, retained, review, () => from)
  expect(permit.change.ciphertext).toBe(base.ciphertext)
  const ports = { first: incoming.replica, second: survivor.replica, recent: recent.replica }
  const start: Repair = {
    settings, checkpoint, holder: file, signers: [review.successor, review.survivor],
    replica: recent.replica.signer, recreate: false,
  }
  const stop = stage === 'sign' ? 'put' : 'confirm'
  const first = await archiveWorker(cwd, { ...start, permit }, ports, { role: 'first', op: stop })
  expect(first.digest).toBe(base.ciphertext)
  expect(first.coverage).toBeUndefined()
  expect(millArchiveReplacementStatus(checkpoint)).toEqual({ permit, pending: true })
  expect(retained.read(checkpoint, settings)).toEqual(saved)

  // Recover from the survivor before the switch, without taking over the
  // writer generation. A takeover would require a fresh holder decision.
  const test = join(cwd, 'while-pending')
  const pending = await restoreRetainedMill(millWallet(), settings, checkpoint, retained, survivor.replica, test)
  expect([pending.through, pending.later]).toEqual([saved.through, saved.recent.length])
  rmSync(test, { recursive: true })
  const returned = await separateStore(cwd, 'archive one')
  try {
    const old = new MillArchivePair([review.retiring, review.survivor], [returned.replica, survivor.replica])
    const useOld = () => publishMillArchive(millWallet(), mill.writer, settings, old)
    await expect(useOld()).rejects.toThrow('mill-archive-replacement-pending')
    mill.close()
    const recreate = stop === 'confirm'
    if (recreate) rmSync(file)
    const retry = await archiveWorker(cwd, { ...start, recreate }, ports)
    expect(retry.digest).toBe(base.ciphertext)
    const operations = ['survivor.get', 'survivor.confirm', 'successor.put', 'successor.get', 'successor.confirm']
    expect(first.operations).toEqual(stop === 'put' ? operations.slice(0, 3) : operations)
    expect(retry.operations).toEqual(operations)
    expect(retry.coverage).toEqual({ through: pending.through, later: pending.later })
    expect(millArchiveReplacementStatus(checkpoint)).toEqual({ permit, pending: false })
    const rebuilt = await MillRetention.open(file, millWallet(), settings, recent.replica)
    expect(rebuilt.read(checkpoint, settings)).toEqual(saved)
    expect(recent.confirmations.splice(0)).toEqual(recreate ? [pending.later] : [])
    mill.reopen(new MillJournal(store.files, 'open', rebuilt))
    await expect(useOld()).rejects.toThrow('wrong-mill-archives')
    expect(returned.confirmations).toEqual([])
    return {
      sequence: permit.change.sequence, stop, first: first.operations, retry: retry.operations, recreatedHolder: recreate,
      pendingRecovery: { through: pending.through, later: pending.later }, returnedConfirmations: returned.confirmations.length,
    }
  } finally { await returned.close() }
}

// Lose the completed host. Rebuild with the incoming archive alone and
// the latest replica, publish a full packet and then lose the survivor too.
export async function republish(cwd: string, checkpoint: string, settings: MillSettings, archives: Archives,
  recent: Site, incoming: Site, txids: string[], split: string) {
  const fixture = new URL('../../../dpp-protocol/test/oneColor/allocation/sequence.json', import.meta.url)
  const trust = { ...settings, pins: JSON.parse(readFileSync(fixture, 'utf8')).pins }
  const { survivor, base } = archives
  const wallet = millWallet()
  const restore = async () => {
    const dir = mkdtempSync(join(cwd, 'after-repair-'))
    const retained = await MillRetention.recreate(join(dir, 'holder.sqlite'), wallet, trust, checkpoint, recent.replica)
    const { head: before, receipt: selected } = retained.read(checkpoint, trust)
    const restored = await restoreRetainedMill(wallet, trust, checkpoint, retained, incoming.replica, join(dir, 'archive'))
    const host = await riceTrial(undefined, new MillJournal(restored.files, 'rebuild', retained), trust)
    const close = () => { host.dispose(); rmSync(dir, { recursive: true }) }
    try {
      const keys = host.writer.requests()
      const ids = keys.map(key => host.writer.restore(key).signed!.txid)
      expect(ids).toEqual(txids)
      expect([host.signatures.size, host.fundingCalls.size]).toEqual([0, 0])
      // Only the first suspension edits the requests. Publishing it leaves
      // all checks pending across the next change of writer generation.
      expect(host.writer.resumeAllocation(split)).toEqual({ step: 'reconcile', pending: keys })
      const { head } = retained.read(checkpoint, trust)
      const takeover = head.seq - restored.through - restored.later
      expect(head.generation).not.toBe(before.generation)
      expect(head.root).not.toBe(before.root)
      if (takeover === 0) expect(head.state).toBe(before.state)
      else expect(head.state).not.toBe(before.state)
      return { close, retained, selected, writer: host.writer,
        recovered: { through: restored.through, later: restored.later, takeover, pending: keys.length } }
    } catch (error) { close(); throw error }
  }
  const first = await restore()
  let receipt
  let archiveConfirmations
  try {
    expect(first.selected).toEqual(base)
    expect(first.recovered).toEqual({ through: 97, later: 77, takeover: 1, pending: 12 })
    const pair = new MillArchivePair([replicaIdentity('archive three'), replicaIdentity('archive two')],
      [incoming.replica, survivor.replica])
    const counts = [incoming.confirmations.length, survivor.confirmations.length]
    receipt = await publishMillArchive(wallet, first.writer, trust, pair)
    expect(receipt.ciphertext).not.toBe(base.ciphertext)
    archiveConfirmations = [incoming, survivor].map((store, i) => store.confirmations.slice(counts[i]))
    expect(archiveConfirmations).toEqual([[0], [0]])
    const stored = first.retained.read(checkpoint, trust)
    expect(stored).toMatchObject({ receipt, through: 175, recent: [] })
  } finally { first.close() }
  await survivor.close()
  const last = await restore()
  try {
    expect(last.selected).toEqual(receipt)
    expect(last.recovered).toEqual({ through: 175, later: 0, takeover: 0, pending: 12 })
    expect(recent.confirmations).toEqual([77, 0, 0])
    return { before: first.recovered, after: last.recovered, archiveConfirmations, replicaConfirmations: recent.confirmations,
      verifiedTransactions: txids.length }
  } finally { last.close() }
}
