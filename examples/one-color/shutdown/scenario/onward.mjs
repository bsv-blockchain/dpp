// The independent publisher and buyer survive the original platform.
// Use the same signed writer, local network and receiver as the wallet kit.
import assert from 'node:assert/strict'
import { ProtoWallet, Transaction } from '@bsv/sdk'
import { identity, publisher, sign } from '../packages/dpp-protocol/test/oneColor/bicycle.js'
import { actorProof, publisherProof, verifies } from '../packages/dpp-protocol/oneColor/record.js'
import { local, TestHost } from '../packages/dpp-protocol/test/oneColor/walletHarness.js'
import { time } from '../packages/dpp-protocol/test/oneColor/walletJourney.js'
import { acceptOffer } from '../packages/dpp-protocol/experimental/oneColor/walletReview.js'
import { deliver } from '../examples/one-color/wallet/interop/delivery.mjs'
import { publish } from '../examples/one-color/wallet/interop/publish.mjs'
import { receiver } from '../examples/one-color/wallet/interop/receiver.mjs'

export const approve = () => ({ answer: 'approve' })
export const request = (i, operation, previous, extra = {}) => ({
  operation, previous, requestId: 'shutdown-' + i, nonce: String(60 + i).repeat(32),
  timestamp: time(i), expiresAt: time(i, '10'), ...extra,
})

export async function onwards({ trust, buyer, custody, sites, receipts, claim, call, pastGrant, config, tip }) {
  const { assetId } = trust, to = identity(buyer)
  const observe = minute => call('observe', { ...sites.settings(), now: time(4, minute) })
  const route = await sites.check(['B'])
  assert.equal(route.passport, tip)
  await observe('01')
  const instruction = request(4, 'transfer', tip, { to })
  const authorised = await call('instruct', instruction, approve)
  assert(verifies(trust.initialHolder.controller, actorProof(authorised.body), authorised.actorSignature))
  const counter = await sign(publisher, publisherProof(authorised.body, authorised.actorSignature))
  await assert.rejects(call('build', authorised.actorSignature), /bad-publisher-signature/)
  const { unsigned } = await call('build', counter)
  const host = new TestHost({ trust, history: route.history, acceptances: new Map(receipts) }, time(4, '04'), local)
  const acceptance = await acceptOffer(host, new ProtoWallet(buyer), {
    originator: local, assetId, requestId: instruction.requestId,
  }, unsigned, custody)
  await observe('05')
  const send = { unsigned, acceptance }
  await assert.rejects(call('send', { unsigned }), /missing-acceptance/)
  assert.equal((await call('status')).signatures, 0)
  receipts.set(instruction.requestId, acceptance)
  const draft = { trust, unsigned, custody, history: route.history, acceptances: [...receipts] }
  let sends = 0
  const next = await publish(sites, 'B', draft, time(4, '06'), 900040, async hex => {
    assert.equal(hex, unsigned)
    const result = await call('send', send, approve)
    sends++
    assert.equal((await call('status')).signatures, 1)
    await assert.rejects(call('send', send, approve), /no-free-unit/)
    return result
  }, async point => {
    await call('restart')
    await call('configure', config)
    await observe('06')
    return call('retry', point)
  }, async () => {
    await assert.rejects(call('sync', Object.fromEntries(receipts)), /missing-proof/)
  })
  assert.equal(sends, 1)
  assert.equal(next.report.history.at(-1).body.controller, to)
  await observe('07')
  assert.equal(await call('sync', Object.fromEntries(receipts)), next.passport)
  assert.equal((await call('view')).current, false)
  await assert.rejects(call('instruct', instruction), /no-control/)
  const newDelivery = await deliver(trust, sites, claim, next, time(4, '20'))
  const recipient = receiver(buyer, trust, custody, receipts, sites, [])
  const held = await recipient.update('B', next.passport, 5, newDelivery, pastGrant)
  assert.equal(held.report.history.at(-1).body.status, 'inactive')
  const ids = held.report.history.map(s => s.recordId)
  assert.deepEqual(ids.slice(-3), [tip, next.passport, held.passport])
  for (const [i, raw] of held.history.entries()) {
    if (i) assert.equal(Transaction.fromHex(raw).inputs[0].sourceTXID + ':0', ids[i - 1])
  }
  return { transfer: next.passport, action: held.passport, transferSignatures: sends,
    simulatedSubmissions: 2, formerHolder: 'refused', buyerDocument: 'verified', nextAction: 'hold' }
}
