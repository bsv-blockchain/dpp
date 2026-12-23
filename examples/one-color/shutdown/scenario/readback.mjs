import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ProtoWallet } from '@bsv/sdk'
import { identity, receiver } from '../packages/dpp-protocol/test/oneColor/bicycle.js'
import { readProvenance } from '../packages/dpp-protocol/experimental/oneColor/general.js'
import { generalItem } from '../packages/dpp-protocol/oneColor/general.js'
import { readHistory } from '../packages/dpp-protocol/oneColor/reader.js'
import { ownerView } from '../packages/dpp-protocol/experimental/oneColor/owner.js'

const data = value => Buffer.from(JSON.stringify(value))
const receiptKey = asset => ({ protocolID: [1, 'dpp retention v1'], keyID: 'receipt ' + asset, counterparty: 'self' })

export async function capture({ trial, installation, first, trust, sites, route, claim, delivery, sealed, product, optional }) {
  const { evidence, policy: pin } = claim
  const doc = name => readFileSync(join(installation, 'data', name))
  const tip = route.passport, last = route.report.history.at(-1)
  const files = delivery ? Object.fromEntries(delivery.files) : {
    'history.json': data({ transactions: route.history }), 'proofs.json': data(sites.proofs),
    'inspection/claim.json': evidence.claim, 'inspection/source.json': evidence.source,
    'inspection/anchor.hex': Buffer.from(evidence.anchor), 'inspection/anchor.proof': Buffer.from(evidence.proof),
    'profiles/general.json': doc('general.json'), 'profiles/public.schema.json': doc('public.schema.json'),
    'snapshot.json': data({ tip, points: route.report.history.map(state => state.recordId) }),
    'images/product-v1.webp': product, 'images/promotion.webp': optional,
  }
  assert(Buffer.from(files['images/product-v1.webp']).equals(product))
  files['authority.json'] = data({ issuer: trust.issuer, confirmation: first.confirmation })
  files['policies.json'] = data({ trust, pin })
  files['status.json'] = data({ trial, recordId: tip, status: last.body.status, anchor: pin.anchorPoint })
  const receipt = delivery ? Buffer.from(sealed) : Buffer.from((await new ProtoWallet(receiver).encrypt({
    ...receiptKey(trust.assetId), plaintext: [...data(first.receipts)],
  })).ciphertext)
  return { files, receipt, protectedBytes: data(delivery?.grant ?? first.disclosure) }
}

// Run each public read in a new process in the DPP-free installation.
// It gets no holder files, receipt, application account or write endpoint.
export async function publicRead(installation, copy, expected, peer) {
  assert(!Object.keys(copy.files).some(name => /receipt|grant|private|protected/.test(name)))
  const child = fork(join(installation, 'shutdown-reader.mjs'), [], { cwd: installation,
    execArgv: [], serialization: 'advanced', env: { PATH: process.env.PATH } })
  const exit = once(child, 'exit')
  try {
    const result = once(child, 'message', { signal: AbortSignal.timeout(20000) })
    child.send({ ...expected, files: copy.files, peer })
    const [reply] = await Promise.race([result, exit.then(() => { throw new Error('Public reader exited') })])
    if (reply.error) throw new Error(reply.error)
    return reply.result
  } finally { child.kill(); await exit }
}

export async function managedAccess(copy, trust, access, wallet, entitled) {
  access()
  if (!entitled || (await wallet.getPublicKey({ identityKey: true })).publicKey !== trust.initialHolder.controller) {
    return 'denied'
  }
  access()
  const { plaintext } = await wallet.decrypt({ ...receiptKey(trust.assetId), ciphertext: [...copy.parts.receipts] })
  access()
  const acceptances = new Map(Object.entries(JSON.parse(Buffer.from(plaintext))))
  const { transactions: history } = JSON.parse(copy.files['history.json'])
  const verified = readHistory(history, trust, generalItem, acceptances)
  assert.equal(verified.continuity, 'verified')
  const last = verified.history.at(-1)
  const view = ownerView({ trust, profile: generalItem, history, acceptances }, identity(receiver))
  assert(view.roles.controller && !view.roles.spender && view.heldBy === last.body.custodian)
  assert.equal(view.standing, 'offline')
  assert(!view.actions.transfer && !view.actions.exit)
  access()
  const document = await readProvenance(last, JSON.parse(copy.parts.protected), wallet)
  access()
  assert.equal(document.provenance, 'Assembled at the fictional Harbour workshop.')
  return 'granted'
}

export const authorised = (copy, trust, access) => managedAccess(copy, trust, access, new ProtoWallet(receiver), true)
export const inventoryFiles = copy => Object.fromEntries(Object.entries(copy.files).filter(([name]) =>
  !['authority.json', 'status.json', 'policies.json'].includes(name)))
export const walletCopy = copy => ({ files: inventoryFiles(copy), sealed: copy.parts.receipts.toString(),
  grant: JSON.parse(copy.parts.protected) })
