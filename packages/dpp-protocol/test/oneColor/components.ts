import { P2PKH, Transaction, Utils } from '@bsv/sdk'
import { canonicalJson } from '../../src/canonicalJson.js'
import { generalItem } from '../../oneColor/general.js'
import { FUNDED_FORMAT, PROCESSOR, processors, digest, type Body } from '../../oneColor/record.js'
import { componentProof, type Association, type ComponentChange } from '../../oneColor/components.js'
import { fundLayout } from '../../experimental/oneColor/funding.js'
import { bicycle, envelope, identity, issuer, publisher, recordScript, sign, sourceOf } from './bicycle.js'

const names = ['Bicycle', 'Wheel-1', 'Wheel-2']
const key = (i: number) => issuer.deriveChild(publisher.toPublicKey(), 'assembly ' + i)
const time = (n: number) => new Date(Date.UTC(2026, 11, 19, 9, n)).toISOString()

async function item(name: string, i: number) {
  const owner = key(i)
  const wallet = identity(owner)
  const script = new P2PKH().lock(owner.toPublicKey().toHash())
  const tx = new Transaction(1, [], [{ satoshis: 1000, lockingScript: script }])
  const passportId = 'https://passports.example/assembly/' + name
  const subject = 'item:CITY-01/' + name
  const requestId = 'assembly-' + i
  const product = { ...bicycle, name, category: i ? 'wheel' : 'bicycle', serialNumber: name }
  const body: Body = {
    format: FUNDED_FORMAT, network: 'test', profileUri: PROCESSOR, req: processors[FUNDED_FORMAT],
    profile: generalItem.edition, profileDigest: generalItem.manifestDigest, passportId, subject,
    issuer: wallet, controller: wallet, actor: wallet, publisher: identity(publisher),
    publicJSON: canonicalJson(product), protectedDigest: digest([i]), op: 'ISSUE', status: 'active',
    requestId, nonce: digest([i, 1]), timestamp: time(0), expiresAt: time(5),
    destinationScript: script.toHex(), units: 1, carrierSatoshis: 1, outputIndex: 0, feeLimitSatoshis: 100,
  }
  const terms = { miningFee: { satoshis: 1, bytes: 1000 }, changeScript: script.toHex() }
  const coin = { tx, index: 0 }
  const signed = fundLayout({ satoshis: 1, lockingScript: recordScript(await envelope(body, owner)) },
    undefined, [coin], terms, 100).tx
  signed.inputs[0].unlockingScriptTemplate = new P2PKH().unlock(owner, 'all', false)
  await signed.sign()
  const genesis = signed.id('hex') + ':0'
  return {
    pin: { passportId, subject, assetId: signed.id('hex') + '_0', issuer: wallet, publisher: body.publisher,
      destinations: { [wallet]: script.toHex() }, funding: sourceOf(coin), feeTerms: { [requestId]: terms }, feeLimitSatoshis: 100 },
    branch: { passportId, transactions: [signed.toHex()] },
    endpoint: { passportId, genesis, recordId: genesis },
  }
}

export async function assembly() {
  const items = await Promise.all(names.map(item))
  async function decide(n: number, parent: number, part: number, installation?: string): Promise<Association> {
    const change: ComponentChange = {
      format: 'dpp-component@1', network: 'test', parent: items[parent].endpoint, component: items[part].endpoint,
      ...(installation && { installation }),
      event: { type: 'AssociationEvent', eventID: 'https://events.example/assembly/' + n, eventTime: time(n),
        eventTimeZoneOffset: '+00:00', action: installation ? 'DELETE' : 'ADD',
        parentID: items[parent].pin.subject, childEPCs: [items[part].pin.subject] },
    }
    const signature = async (i: number, role: 'parent' | 'component') =>
      Utils.toHex(Array.from(await sign(key(i), componentProof(change, role))))
    return { change, parentSignature: await signature(parent, 'parent'), componentSignature: await signature(part, 'component') }
  }
  const first = await decide(10, 0, 1)
  const changes = [first, await decide(20, 0, 1, first.change.event.eventID), await decide(21, 0, 2)]
  const policy = { items: items.map(i => i.pin), eventIds: changes.map(d => d.change.event.eventID) }
  return { policy, histories: items.map(i => i.branch), changes, decide }
}
