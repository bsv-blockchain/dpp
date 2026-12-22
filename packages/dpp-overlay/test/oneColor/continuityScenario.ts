import { DatabaseSync } from 'node:sqlite'
import { Utils } from '@bsv/sdk'
import { expect } from 'vitest'
import { canonicalJson } from '../../../dpp-protocol/src/canonicalJson.js'
import { PROTOCOL } from '../../../dpp-protocol/experimental/oneColor/record.js'
import { at } from '../../../dpp-protocol/test/oneColor/appointments.js'
import { replacementProof } from '../../experimental/oneColor/backupContinuity.js'
import type { Replacement } from '../../experimental/oneColor/backupJournal.js'
import { fingerprint, locate, type BackupAnchor, type Dispute } from '../../experimental/oneColor/freshness.js'
import { sealCopy } from '../../experimental/oneColor/recovery.js'
import { scenario } from './authorityScenario.js'
import { cleanup } from './recoveryScenario.js'
import { referee } from './referee.js'
import type { Installation } from './toolbox.js'

export async function discard(wallet: Installation) {
  const i = cleanup.indexOf(wallet.close)
  expect(i).toBeGreaterThanOrEqual(0)
  cleanup.splice(i, 1)
  await wallet.close()
}

export function edit(file: string, sql: string) {
  const db = new DatabaseSync(file)
  try { db.exec(sql) } finally { db.close() }
}

export async function permit(wallet: Installation, change: Replacement) {
  const { signature } = await wallet.wallet.createSignature({
    ...replacementProof(change), protocolID: PROTOCOL, counterparty: 'anyone',
  })
  return { change, signature: Utils.toHex(signature) }
}

type Setup = Awaited<ReturnType<typeof scenario>>
type HolderScenario = Pick<Setup, 'f' | 'live' | 'empty'> & {
  now(): string
  target: Setup['f']['trust']
  original: Awaited<ReturnType<Setup['empty']>>
  holder: Installation['wallet']
  slot: string
  judge: ReturnType<typeof referee>
  first: Uint8Array
  next(confirmed: BackupAnchor, kind?: 'dispute' | 'clean'): Promise<{ second: Uint8Array, resolve(entry: string): void }>
}

export async function prepareHolder(): Promise<HolderScenario> {
  const { f, empty, live, archive, mandate, sign: observe, transfer } = await scenario()
  const now = () => live.time
  const target = f.trust
  const original = await empty()
  const { copy } = await original.restore()
  const holder = original.wallet.wallet
  const slot = await locate(holder, target)
  const judge = referee(now)
  const first = await sealCopy(holder, f.asset, { ...copy, checkpoint: original.authority.checkpoint() })

  async function next(confirmed: BackupAnchor, kind: 'dispute' | 'clean' = 'dispute') {
    live.time = at(11, '01')
    if (kind === 'dispute') {
      const earlier = archive.get(transfer)!
      const change = await observe(f.trust, { recordId: transfer }, { ...mandate.observed[transfer], at: at(10, '08') })
      archive.set(transfer, JSON.stringify(change))
      await expect(original.authority.recover(await f.b.lookup(), f.headers)).rejects.toThrow('conflicting-publisher-observation')
      archive.set(transfer, earlier)
    }
    const disputed = original.authority.checkpoint()
    expect(disputed.disputed).toBe(kind === 'dispute')
    const second = await sealCopy(holder, f.asset, { ...copy, checkpoint: disputed })
    const resolve = (entry: string) => {
      const dispute: Dispute = {
        entry, previous: confirmed.entry, recordId: copy.recordId, assetId: f.asset,
        passportId: target.passportId, checkpoint: disputed, packet: fingerprint(second),
      }
      judge.state.approved.add(canonicalJson(dispute))
    }
    return { second, resolve }
  }
  return { f, empty, live, now, target, original, holder, slot, judge, first, next }
}
