// Recover the example once with its original, published test identity.
// Every new transfer still needs its own grant and recipient approval.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { inventory, recoverHandover } from '../../../../packages/dpp-protocol/oneColor/handover.ts'
import { funded, prepareGs1 } from '../../../../packages/dpp-protocol/test/oneColor/inspection.ts'

const base = new URL('../../../../packages/dpp-protocol/test/oneColor/delivery/', import.meta.url)
let example
export async function workshop() {
  if (example) return example
  await prepareGs1()
  const { policy, verifiedAt, roots } = JSON.parse(readFileSync(new URL('expectations.json', base)))
  const headers = {
    currentHeight: async () => 900100,
    isValidRootForHeight: async (root, height) => roots[height] === root,
  }
  const files = new Map(['manifest.json', ...Object.keys(inventory(1))].map(path =>
    [path, readFileSync(new URL('public/' + path, base))]))
  const grant = JSON.parse(readFileSync(new URL('grant.json', base)))
  const wallet = new ProtoWallet(PrivateKey.fromHex('12'.repeat(32)))
  const { report, document } = await recoverHandover(files, policy, {
    verifiedAt, headers, acceptances: funded.acceptances, recipient: { grant, wallet, entitled: async () => 'allow' },
  })
  assert.equal(report.delivery, 'complete')
  example = { note: document.note, closeUp: Buffer.from(document.photo) }
  return example
}
