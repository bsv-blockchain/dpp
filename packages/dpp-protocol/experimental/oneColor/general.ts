import { Utils, SymmetricKey, type WalletInterface } from '@bsv/sdk'
import { verifyOwnerBlob } from '../../src/blob.js'
import { canonicalJson } from '../../src/canonicalJson.js'
import { check, PROTOCOL } from './record.js'
import type { State } from './reader.js'
import { compiler, generalItem, pinned } from '../../oneColor/general.js'
export { generalFor, generalItem, generalModel } from '../../oneColor/general.js'

const restricted = compiler.compile(
  pinned('generated/payload-schema/general@2.restricted.schema.json', '4960025fb10a0fd274f9527ca1d0184adf22621d950a0a72dad6c339639c6c1f'))

export type Disclosure = { ciphertext: string, wrappedKey: string }

/** Only call for a verified state. A public reader needs neither this
 * disclosure nor a wallet. Releasing a wrapped key is a separate decision. */
export async function readProvenance(state: State, disclosure: Disclosure, wallet: Pick<WalletInterface, 'decrypt'>) {
  const { body } = state
  const ciphertext = Utils.toArray(disclosure.ciphertext, 'hex')
  check(body.profile === generalItem.edition && body.profileDigest === generalItem.manifestDigest &&
    verifyOwnerBlob(ciphertext, body.protectedDigest), 'wrong-evidence')
  const { plaintext } = await wallet.decrypt({
    protocolID: PROTOCOL, keyID: 'evidence ' + body.passportId,
    counterparty: body.issuer, ciphertext: Utils.toArray(disclosure.wrappedKey, 'hex'),
  })
  const bytes = new SymmetricKey(plaintext).decrypt(ciphertext) as number[]
  const json = Utils.toUTF8(bytes)
  const data = JSON.parse(json)
  check(restricted(data) && canonicalJson(data) === json, 'bad-evidence')
  return data
}
