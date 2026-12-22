// After the final retirement, lose the host with all the changes stored
// but no new index. Recover without a wallet response or another send.
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import type { MillPacketStore } from '../../../dpp-protocol/experimental/oneColor/millArchive.js'
import { MillRetention } from '../../../dpp-protocol/experimental/oneColor/millRetention.js'
import { millWallet } from '../../../dpp-protocol/test/oneColor/millWallet.js'
import { replace, type checkCompletion, type separateStore } from './millProcess.js'
import type { Start } from './millReplacement.js'
import { refuseChanges } from './millSuspensionTrial.js'
import { observeRepair } from './millTakeoverTrial.js'

export async function restoreClosure(work: string, stage: string, f: Parameters<typeof replace>[0], start: Start,
  service: Awaited<ReturnType<typeof separateStore>>, archive: MillPacketStore, packet: string, through: number,
  closing: NonNullable<Awaited<ReturnType<typeof replace>>['closing']>, complete: ReturnType<typeof checkCompletion>,
  acknowledged: number) {
  const { names, previous, selected, count } = closing
  const port = service.replica
  expect(count).toBe(stage === 'sign' ? 96 : 98)
  expect(names).toHaveLength(count)
  expect(count - acknowledged).toBe(8)
  expect(await port.get(previous)).toBeInstanceOf(Uint8Array)
  expect(await port.get(selected)).toBeUndefined()
  const stale = join(work, 'old-pins.sqlite')
  await expect(MillRetention.recreate(stale, millWallet(), start.settings, start.checkpoint, port, archive))
    .rejects.toThrow('wrong-mill-settings')
  expect(existsSync(stale)).toBe(false)

  // D was reserved after X2. Supply the final trust list independently.
  const fixture = new URL('../../../dpp-protocol/test/oneColor/allocation/sequence.json', import.meta.url)
  const pins = JSON.parse(readFileSync(fixture, 'utf8')).pins
  const approved = { ...start, settings: { ...start.settings, pins } }
  const refused = await refuseChanges(work, approved, port, archive, previous, selected, through, names, acknowledged)
  const observed = observeRepair(port, archive, packet, previous, selected, count, names)
  const dir = mkdtempSync(join(work, 'final-'))
  const final = await replace(f, dir, { ...approved, packets: dir, closure: 'restore' },
    undefined, undefined, { replica: observed.replica }, observed)
  expect(final.recovered).toEqual({ through, later: count })
  const txids = complete.actions.map(a => a.txid)
  expect(final.queries).toEqual([txids[0], ...txids])
  expect(final.report).toEqual({ checked: complete.actions.map(a => a.request), pending: undefined,
    split: f.split.digest, status: 'verified' })
  expect(final.complete).toEqual({ ...complete, actions: complete.actions.map(({ request, txid }) =>
    ({ request, txid, signatures: 0, fundingCalls: 0 })) })
  expect([...f.network.sent]).toEqual(txids.map(id => [id, 1]))
  const confirmations = service.confirmations.splice(0)
  expect(confirmations).toEqual([count, count + 26])
  return { through, copied: count, acknowledged, refused, events: observed.trace(), checked: final.report.checked,
    queries: final.queries, confirmations, complete: final.complete }
}
