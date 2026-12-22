// Reopen the same writer generation. The relay can terminate this process
// after either full archive store has acted but before the reply arrives.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import {
  publishFirstMillArchiveReplacement, publishMillArchive, type MillSettings,
} from '../../../dpp-protocol/experimental/oneColor/millArchive.js'
import { MillArchivePair } from '../../../dpp-protocol/experimental/oneColor/millArchiveCopies.js'
import {
  millArchiveReplacementStatus, replaceMillArchive, type MillArchivePermit,
} from '../../../dpp-protocol/experimental/oneColor/millArchiveReplacement.js'
import { MillJournal, type MillStorage } from '../../../dpp-protocol/experimental/oneColor/millJournal.js'
import { MillRetention } from '../../../dpp-protocol/experimental/oneColor/millRetention.js'
import { Writer } from '../../../dpp-protocol/experimental/oneColor/writer.js'
import { openAllocationProfile, type AllocationView } from '../../../dpp-protocol/oneColor/allocation.js'
import { millWallet } from '../../../dpp-protocol/test/oneColor/millWallet.js'
import { allocationFiles } from '../../../dpp-protocol/test/oneColor/rice.js'
import { storePort } from './millStorePort.js'

export type Upload = {
  settings: MillSettings, files: MillStorage, writer: string, holder: string, replica: string,
  signers: [string, string], retry: boolean, initial?: boolean
}
export type Repair = Pick<Upload, 'settings' | 'holder' | 'replica' | 'signers'> & {
  checkpoint: string, permit?: MillArchivePermit, recreate: boolean
}

function port(role: string, signer: string) {
  return storePort(signer, async request => {
    const reply = once(process, 'message')
    process.send!({ role, request })
    return (await reply)[0]
  })
}

async function publish(start: Upload) {
  const { settings, files, holder, replica, signers } = start
  const wallet = millWallet()
  if (start.retry) wallet.encrypt = async () => { throw Error('unexpected-reseal') }
  const retained = await MillRetention.open(holder, wallet, settings, port('recent', replica))
  const pair = new MillArchivePair(signers, [port('first', signers[0]), port('second', signers[1])])
  const { profile, edition } = await openAllocationProfile(settings.approval, allocationFiles())
  assert.equal(edition.status, 'verified')
  const view = (): AllocationView => ({ pins: settings.pins, evidence: writer.lotEvidence() })
  const writer = new Writer(start.writer, settings.owner, profile, settings.policy, () => new Date().toISOString(),
    undefined, undefined, view, new MillJournal(files, 'open', retained))
  try {
    if (!start.initial) return await publishMillArchive(wallet, writer, settings, pair)
    const saved = millArchiveReplacementStatus(files.protection!.checkpoint)
    assert(saved?.pending)
    const { getNetwork, getPublicKey, decrypt } = wallet
    return await publishFirstMillArchiveReplacement({ getNetwork, getPublicKey, decrypt }, writer, settings,
      saved.permit, pair, () => '2026-12-21T10:01:00.000Z')
  } finally { writer.close() }
}

async function repair({ settings, checkpoint, permit, holder, replica, signers, recreate }: Repair) {
  const approval = permit ?? millArchiveReplacementStatus(checkpoint)?.permit
  if (!approval) throw Error('missing-mill-permit')
  const { getNetwork, getPublicKey, decrypt } = millWallet()
  const reader = { getNetwork, getPublicKey, decrypt }
  const recent = port('recent', replica)
  const retained = recreate ? await MillRetention.recreate(holder, reader, settings, checkpoint, recent)
    : await MillRetention.open(holder, reader, settings, recent)
  return replaceMillArchive(reader, settings, checkpoint, retained, approval,
    port('second', signers[1]), port('first', signers[0]), () => '2026-12-21T10:01:00.000Z')
}

const ready = once(process, 'message')
process.send!({ ready: true })
const start: Upload | Repair = (await ready)[0]
if ('checkpoint' in start) process.send!({ coverage: await repair(start) })
else process.send!({ receipt: await publish(start) })
process.disconnect!()
