import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { join } from 'node:path'
import { PrivateKey, ProtoWallet, Transaction, Utils } from '@bsv/sdk'
import { identity, publisher, sign } from '../../../../packages/dpp-protocol/test/oneColor/bicycle.ts'
import { managedDeployment } from '../../../../packages/dpp-protocol/test/oneColor/managed.ts'
import { inspected } from '../../../../packages/dpp-protocol/test/oneColor/inspection.ts'
import { time } from '../../../../packages/dpp-protocol/test/oneColor/walletJourney.ts'
import { local, TestHost } from '../../../../packages/dpp-protocol/test/oneColor/walletHarness.ts'
import { generalItem } from '../../../../packages/dpp-protocol/oneColor/general.ts'
import { ownerView } from '../../../../packages/dpp-protocol/experimental/oneColor/owner.ts'
import { acceptOffer } from '../../../../packages/dpp-protocol/experimental/oneColor/walletReview.ts'
import { actorProof, publisherProof, verifies } from '../../../../packages/dpp-protocol/oneColor/record.ts'
import { receiver } from './receiver.mjs'
import { publish } from './publish.mjs'
import { deliver } from './delivery.mjs'
import { openDevice, provision } from './client.mjs'
import { limits, trial } from './report.mjs'
import { operators } from './operators.mjs'

const approve = () => ({ answer: 'approve' })
const decline = () => ({ answer: 'decline' })
const cancel = () => ({ answer: 'cancel' })
const changed = () => ({ answer: 'approve', digest: '00'.repeat(32) })
const { offline, refuse, measure, finish } = trial()
const workspace = mkdtempSync(join(tmpdir(), 'dpp-external-holder-'))
const timeline = [], reviews = []
let device, sites
try {
  const dependencies = provision(workspace, offline)
  device = openDevice(workspace, reviews)
  const { call } = device
  const holder = await call('identity')
  const managed = await managedDeployment(local, undefined, undefined, holder)
  const { assetId, confirmation, receipts, personal, managerHost } = managed
  const buyer = PrivateKey.fromRandom()
  const to = identity(buyer)
  const custody = { assetId, senderIdentityKey: holder, derivationPrefix: 'controller', derivationSuffix: 'onward' }
  const destinationScript = await call('destination', { custody, to })
  const trust = { ...managed.pins, destinations: { ...managed.pins.destinations, [to]: destinationScript } }
  const config = { trust: { ...trust, nextHolder: to }, confirmation, recipient: custody, declaration: managed.body }
  for (const change of [{ req: {} }, { network: 'main' }, { format: 'dpp-1color@8' }]) {
    const declaration = { ...config.declaration, ...change }
    await refuse('unsupported ' + Object.keys(change)[0], call('configure', { ...config, declaration }),
      /unsupported-requirements/)
  }
  await call('configure', config)
  sites = operators(trust, receipts, timeline)
  const observe = (i, minute = '05', inventory) => call('observe', { ...sites.settings(), now: time(i, minute), inventory })
  await sites.start('A')
  await sites.start('B')
  await sites.add('A', managed.provider.current, 900000)
  await sites.sync('B', 'A')
  await observe(0)
  assert.equal(await call('bootstrap', Object.fromEntries(receipts)), managed.current().recordId)
  console.log('Independent wallet verified the original managed issuance.')
  function request(i, operation, previous, extra = {}) {
    return { previous, operation, timestamp: time(i), expiresAt: time(i, '10'), requestId: 'holder-' + i,
      nonce: String(60 + i).repeat(32), ...extra }
  }
  async function instruct(i, operation, extra) {
    await observe(i)
    const change = request(i, operation, managed.current().recordId, extra)
    const record = await call('instruct', change, approve)
    if (i === 1) {
      const edited = { ...record, body: { ...record.body, nonce: '0b'.repeat(32) } }
      await refuse('changed instruction', managed.prepareSigned(edited), /Invalid external instruction/)
    }
    return managed.prepareSigned(record)
  }
  const hold = await instruct(1, 'hold')
  await hold.commit(false)
  const held = await sites.add('A', managed.provider.current, 900001)
  await sites.sync('B', 'A')
  const inspection = await inspected({}, { trust, states: held.report.history })
  await sites.claim('B', inspection.tx)
  await sites.sync('A', 'B')
  await refuse('unrecognised header', call('view'), /unverified-beef/)
  await observe(2)
  await refuse('exit while held', call('instruct', request(2, 'exit', held.passport)), /open-restriction/)
  const release = await instruct(2, 'release', { target: held.passport })
  await release.commit(false)
  await sites.add('A', managed.provider.current, 900020)
  await sites.sync('B', 'A')
  const exit = await instruct(3, 'exit')
  const offer = { unsigned: exit.unsigned, custody: personal.custody }
  const wrong = { ...personal.custody, derivationSuffix: 'wrong' }
  await refuse('wrong exit remittance', call('accept', { ...offer, custody: wrong }), /wrong-remittance/)
  await refuse('declined receipt terms', call('accept', offer, decline), /declined/)
  await refuse('changed approval', call('accept', offer, changed), /review-changed/)
  const tampered = Transaction.fromHex(offer.unsigned)
  tampered.lockTime = 1
  await refuse('altered exit transaction', call('accept', { ...offer, unsigned: tampered.toHex() }), /changed-offer/)
  const decision = await call('accept', offer, approve)
  await exit.accept(decision)
  await exit.commit(false)
  const exitTx = managed.provider.current
  const packet = Utils.toHex(exitTx.toAtomicBEEF())
  const accepted = await sites.add('A', exitTx, 900030)
  await sites.sync('B', 'A')
  await observe(3, '07')
  const receipt = { point: accepted.passport, packet }
  await refuse('cancelled credit', call('receive', receipt, cancel), /cancelled/)
  assert.equal((await call('status')).stored, false)
  const first = await call('receive', receipt, approve)
  assert.equal(first.receipts, 1)
  await refuse('duplicate credit', call('receive', receipt), /duplicate-credit/)
  assert.equal((await call('view')).current, true)
  await compare(accepted, 3, true)
  managerHost.available = managed.host.available = false
  console.log('Managed exit credited once by the independent wallet.')
  const interrupted = request(3, 'transfer', accepted.passport, {
    timestamp: time(3, '08'), requestId: 'interrupted', nonce: '7f'.repeat(32), to,
  })
  await refuse('outage during approval', call('instruct', interrupted, async () => {
    await sites.stop('A')
    return approve()
  }), /fetch failed/)
  assert.equal((await call('status')).signatures, 0)
  await refuse('original provider lost', call('view'), /fetch failed/)
  const restoreTime = measure('Holder on B')
  assert.equal(await call('reinstall'), holder)
  await call('configure', config)
  await observe(3, '08')
  assert.equal((await call('status')).stored, false)
  await refuse('corrupted backup', call('restore', first.sealed.slice(2)), /invalid-backup/)
  const restored = await call('restore', first.sealed, approve)
  assert.equal(restored.point, first.point)
  restoreTime()
  console.log('Fresh installation recovered custody from provider B.')

  const delivery = await deliver(trust, sites, inspection, accepted, time(3, '20'))
  const copy = { files: Object.fromEntries(delivery.files), grant: delivery.grant }
  const inventory = { policy: delivery.policy, allowed: false }
  await observe(3, '30', inventory)
  const denied = await call('evidence', copy, approve)
  assert.equal(denied.access, 'denied')
  await observe(3, '31', { ...inventory, allowed: true })
  const publicRead = await call('evidence', { files: copy.files })
  assert.equal(publicRead.access, 'unavailable')
  const forged = structuredClone(copy)
  forged.grant.permit.validUntil = '2027-01-01T00:00:00.000Z'
  await refuse('modified document grant', call('evidence', forged), /bad-permit-signature/)
  const missing = structuredClone(copy)
  const image = 'images/product-v1.webp'
  delete missing.files[image]
  const absent = await call('evidence', missing)
  assert.equal(absent.photo, 'unknown')
  missing.files[image] = copy.files[image].map(byte => byte ^ 1)
  const tamperedPhoto = await call('evidence', missing)
  assert.equal(tamperedPhoto.photo, 'failed')
  assert.equal(absent.access, 'unavailable')
  assert.equal(tamperedPhoto.access, 'unavailable')
  await refuse('document declined', call('evidence', copy, decline), /declined/)
  const opened = await call('evidence', copy, approve)
  assert.equal(opened.access, 'granted')
  assert.equal(opened.delivery, 'complete')
  assert.equal(opened.claim, 'verified')
  console.log('The recipient verified the signed inspection, inventory and restricted evidence.')
  await observe(4, '01')
  const onward = request(4, 'transfer', accepted.passport, { to })
  await refuse('wrong recipient', call('instruct', { ...onward, to: trust.publisher }), /unsupported-action/)
  await refuse('declined proposal', call('instruct', onward, decline), /declined/)
  await refuse('unapproved field', call('instruct', { ...onward, fee: 0 }), /unexpected-fields/)
  await refuse('burn', call('instruct', request(4, 'retire', accepted.passport)), /unsupported-action/)
  await refuse('expired proposal', call('instruct', { ...onward, expiresAt: time(4, '01') }), /outside-window/)
  const record = await call('instruct', onward, approve)
  assert(verifies(holder, actorProof(record.body), record.actorSignature))
  const counter = await sign(publisher, publisherProof(record.body, record.actorSignature))
  await refuse('invalid publisher', call('build', record.actorSignature), /bad-publisher-signature/)
  const transfer = await call('build', counter)
  assert.deepEqual(transfer.custody, custody)
  const host = new TestHost({ trust, history: accepted.history, acceptances: new Map(receipts) }, time(4, '04'), local)
  const req = { originator: local, assetId, requestId: onward.requestId }
  const acknowledge = () => acceptOffer(host, new ProtoWallet(buyer), req, transfer.unsigned, custody)
  host.answer = 'decline'
  await refuse('declined by buyer', acknowledge(), /declined/)
  host.answer = undefined
  const acceptance = await acknowledge()
  await observe(4)
  const send = { unsigned: transfer.unsigned, acceptance }
  const altered = Transaction.fromHex(send.unsigned)
  altered.outputs[0].satoshis--
  await refuse('altered value', call('send', { ...send, unsigned: altered.toHex() }), /changed-offer/)
  await refuse('missing recipient consent', call('send', { unsigned: send.unsigned }), /missing-acceptance/)
  await refuse('reused consent', call('send', { ...send, acceptance: decision }), /bad-acceptance|bad-decision/)
  await refuse('declined spend', call('send', send, decline), /declined/)
  assert.equal((await call('status')).signatures, 0)
  assert.equal((await call('status')).reserved, false)
  receipts.set(onward.requestId, acceptance)

  const draft = { trust, unsigned: transfer.unsigned, custody, history: accepted.history, acceptances: [...receipts] }
  const next = await publish(sites, 'B', draft, time(4, '06'), 900040, async hex => {
    assert.equal(hex, send.unsigned)
    const result = await call('send', send, approve)
    const status = await call('status')
    assert.equal(status.signatures, 1)
    assert(status.spent && !status.reserved)
    await refuse('repeat spend', call('send', send, approve), /no-free-unit/)
    return result
  }, async point => {
    assert.equal(await call('restart'), holder)
    await call('configure', config)
    await observe(4, '06')
    return call('retry', point)
  }, async () => {
    await refuse('late inclusion proof', call('sync', Object.fromEntries(receipts)), /missing-proof/)
  })
  assert.equal(next.report.history.at(-1).body.controller, to)
  console.log('Reference writer recovered the exact signed transfer after a lost reply.')

  await observe(4, '07')
  assert.equal(await call('sync', Object.fromEntries(receipts)), next.passport)
  assert.equal((await call('view')).current, false)
  await refuse('former holder document', call('evidence', copy), /wrong-owner/)
  await refuse('former holder transfer', call('instruct', onward), /no-control/)
  const decisions = []
  const second = receiver(buyer, trust, custody, receipts, sites, decisions)
  const newDelivery = await deliver(trust, sites, inspection, next, time(4, '20'))
  const heldAgain = await second.update('B', next.passport, 5, newDelivery, delivery.grant)
  assert.equal(heldAgain.report.history.at(-1).body.status, 'inactive')
  console.log('Second owner recovered the image, opened a new grant and signed a hold using B alone.')

  async function compare(route, i, initial = false) {
    await observe(i, '08')
    const view = await call('view')
    const current = await sites.check()
    const app = ownerView({ trust, profile: generalItem, history: current.history, acceptances: receipts },
      initial ? holder : to, [current])
    assert(app.standing === 'current' && app.roles.spender && app.roles.controller && !app.roles.issuer)
    assert.equal(app.actions.transfer, !app.holds.length)
    assert.equal(app.actions.retire, false)
    assert.equal(app.recordId, route.passport)
    assert.equal(view.point, app.recordId)
    assert.equal(view.current, initial)
    const project = ({ recordId, recordDigest, body, holds, findings }) => ({ recordId, recordDigest, body, holds, findings })
    assert.deepEqual(view.history.map(project), structuredClone(app.history))
  }

  const aTime = measure('New A from B')
  await sites.start('A')
  await sites.sync('A', 'B', 'passport')
  await observe(5, '07')
  await refuse('interrupted synchronisation', call('view'), /missing-discovery|missing-colour-history/)
  await sites.sync('A', 'B')
  await compare(heldAgain, 5)
  aTime()
  console.log('After interrupted synchronisation both readers agreed on six states.')

  await sites.stop('B')
  const released = await second.update('A', heldAgain.passport, 6)
  const bTime = measure('New B from A')
  await sites.start('B')
  await sites.sync('B', 'A')
  await compare(released, 6)
  bTime()
  const alternate = await second.update('B', released.passport, 7)
  await observe(7, '06')
  await refuse('providers diverge', call('view'), /provider-disagreement/)
  assert.equal(await call('restart'), holder)
  await call('configure', config)
  const one = sites.settings()
  await call('observe', { ...one, now: time(7, '07'), sites: one.sites.slice(-1) })
  await refuse('discarding a provider after restart', call('sync', Object.fromEntries(receipts)), /reconcile-providers/)
  await sites.sync('A', 'B')
  await observe(7, '08')
  await call('sync', Object.fromEntries(receipts))
  await compare(alternate, 7)
  const final = await second.update('A', alternate.passport, 8)
  await sites.sync('B', 'A')
  await compare(final, 8)
  assert.equal(final.report.history.at(-1).body.status, 'active')
  const since = performance.now()
  await delay(limits.stableMs)
  await compare(final, 8)
  const stableMs = Math.round(performance.now() - since)
  assert(stableMs >= limits.stableMs)
  console.log('Both providers and both readers agreed after nine states and alternate writes.')

  assert.equal(await call('reinstall'), holder)
  await call('configure', config)
  await observe(8, '09')
  await refuse('obsolete recovery copy', call('restore', first.sealed), /unverified-passport|wrong-owner/)
  assert.equal((await call('status')).stored, false)

  finish({ dependencies, sites, trust, history: final.report.history, timeline, reviews, decisions, stableMs,
    issuer: managed.host.prompts.map(p => p.approval), manager: managerHost.prompts.map(p => p.approval),
    evidence: { publicRead, denied, absent, tamperedPhoto, opened } })

} finally {
  try { await Promise.all([sites?.close(), device?.close()]) }
  finally { rmSync(workspace, { recursive: true, force: true }) }
}
