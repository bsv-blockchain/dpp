import { readFileSync } from 'node:fs'
import {
  LockingScript, OP, ProtoWallet, PushDrop, StorageUtils, Transaction, Utils,
  UHRP_ADVERTISEMENT_KEY_ID, UHRP_ADVERTISEMENT_PROTOCOL, decodeAndVerifyUHRPAdvertisement,
} from '@bsv/sdk'
import { identity, publisher } from './bicycle.js'
import { separateSpend, TestHeaders } from './inspection.js'

const photos = {
  bicycle: './delivery/public/images/product-v1.webp',
  randonneur: './delivery/public/images/promotion.webp',
  wheelset: './photos/wheelset.webp',
}
export const photo = (name: keyof typeof photos) => readFileSync(new URL(photos[name], import.meta.url))

const protocol = '19HxigV4QyBv3tHpQVcUEQyq1pzZVdoAut'
const utf8 = (text: string) => Utils.toArray(text, 'utf8')
const integer = (n: number) => new Utils.Writer().writeVarIntNum(n).toArray()

/** Measure two independent, fully signed transactions for the same public image.
 * Never send either. The example hosts and lookup results are local fixtures. */
export async function comparePhotos(bytes: Uint8Array, version: number) {
  const id = StorageUtils.getURLForFile(bytes)
  const script = new LockingScript().writeOpCode(OP.OP_FALSE).writeOpCode(OP.OP_RETURN)
    .writeBin(utf8(protocol)).writeBin(Array.from(bytes)).writeBin(utf8('image/webp')).writeBin(utf8('binary'))
  const embedded = await separateSpend(script, 'embedded ' + version, 0)
  const locator = 'b://' + embedded.tx.id('hex')
  const headers = new TestHeaders()
  headers.include(embedded.tx, 900020)
  async function advertise(host: string, expiry: number) {
    const url = 'https://' + host + '.example/product/' + version
    const fields = [
      Utils.toArray(identity(publisher), 'hex'), StorageUtils.getHashFromURL(id), utf8(url),
      integer(expiry), integer(bytes.length),
    ]
    const lock = await new PushDrop(new ProtoWallet(publisher)).lock(
      fields, UHRP_ADVERTISEMENT_PROTOCOL, UHRP_ADVERTISEMENT_KEY_ID, 'anyone', true, true)
    const verified = await decodeAndVerifyUHRPAdvertisement(lock)
    if (verified.hostedFileLocation !== url || verified.fileSize !== bytes.length) throw new Error('Wrong advertisement')
    const { tx, cost } = await separateSpend(lock, host + version)
    headers.include(tx, 900021 + Object.keys(headers.roots).length)
    return { cost, output: { txid: tx.id('hex'), outputIndex: 0, beef: tx.toBEEF() } }
  }
  return { embedded, locator, headers, id, advertise }
}

export function fromEmbedded(locator: string, raw: string, id: string) {
  const tx = Transaction.fromHex(raw)
  // The SDK keeps the post-RETURN payload as one opaque byte string.
  const script = tx.outputs[0].lockingScript.toBinary()
  const fields = LockingScript.fromBinary(script.slice(2)).chunks
  if (locator !== 'b://' + tx.id('hex') || fields.length !== 4 || script[0] !== OP.OP_FALSE ||
    script[1] !== OP.OP_RETURN || Utils.toUTF8(fields[0].data!) !== protocol ||
    Utils.toUTF8(fields[2].data!) !== 'image/webp' || Utils.toUTF8(fields[3].data!) !== 'binary' ||
    StorageUtils.getURLForFile(fields[1].data!) !== id) throw new Error('Wrong transaction or image')
  return Uint8Array.from(fields[1].data!)
}
