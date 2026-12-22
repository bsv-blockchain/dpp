// This worker can open the retained objects and copy them to a reviewed
// store. The holder approves elsewhere. There is no signing callback here.
import { once } from 'node:events'
import type { MillSettings } from '../../../dpp-protocol/experimental/oneColor/millArchive.js'
import { millArchiveSources } from '../../../dpp-protocol/experimental/oneColor/millArchiveCopies.js'
import { millReplacementStatus, replaceMillReplica, type MillPermit } from '../../../dpp-protocol/experimental/oneColor/millReplacement.js'
import { packetStore } from '../../../dpp-protocol/test/oneColor/millRetained.js'
import { millWallet } from '../../../dpp-protocol/test/oneColor/millWallet.js'
import { storePort } from './millStorePort.js'

export type Transfer = {
  settings: MillSettings, checkpoint: string, packets: string, signer: string, file?: string, permit?: MillPermit
}

async function transfer({ settings, checkpoint, file, packets, signer, permit, mirror }: Transfer & { mirror: boolean }) {
  const approval = permit ?? millReplacementStatus(checkpoint)?.permit
  if (!approval) throw Error('missing-mill-permit')
  const { getNetwork, getPublicKey, decrypt } = millWallet()
  const store = storePort(signer, async request => {
    const reply = once(process, 'message')
    process.send!({ request })
    const [bytes] = await reply
    return bytes === false ? undefined : bytes
  })
  const local = packetStore(packets)
  const archive = mirror ? millArchiveSources(local, { async get(name) {
    const reply = once(process, 'message')
    process.send!({ archive: name })
    return (await reply)[0] || undefined
  } }) : local
  const result = await replaceMillReplica({ getNetwork, getPublicKey, decrypt }, settings, checkpoint,
    approval, store, archive, file, () => '2026-12-21T10:01:00.000Z')
  process.send!({ result })
}

process.once('message', transfer)
process.send!({ ready: true })
