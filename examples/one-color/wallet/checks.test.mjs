import assert from 'node:assert/strict'
import test from 'node:test'
import { ProtoWallet, Transaction } from '@bsv/sdk'
import { sealCopy } from '../../../packages/dpp-overlay/experimental/oneColor/recovery.ts'
import { prepareWalletHold } from '../../../packages/dpp-overlay/test/oneColor/holderFunding.ts'
import { readGeneralPassport } from '../../../packages/dpp-protocol/oneColor/index.ts'
import { install } from '../../../packages/dpp-overlay/test/oneColor/toolbox.ts'
import { identity, issuer, receiver } from '../../../packages/dpp-protocol/test/oneColor/bicycle.ts'
import { destination, time } from '../../../packages/dpp-protocol/test/oneColor/walletJourney.ts'
import { local } from '../../../packages/dpp-protocol/test/oneColor/walletHarness.ts'
import { general } from '../../../conformance/one-color/profiles.mjs'
import { readBranch } from '../../../conformance/one-color/reader.mjs'
import { approvalFor, ownerFiles, ownerView } from '../../../packages/dpp-protocol/experimental/oneColor/owner.ts'
import { startOwner, startManaged, startInstruction } from './session.ts'

const allow = async () => 'approve'
const decline = async () => 'decline'

// The receiving installation has its own empty Wallet Toolbox storage. Only
// the sealed remittance, public proofs, fixture key and policy cross over.
async function restoreRecipient({ flow, delivery, routes }, view) {
  const trust = { ...flow.trust, fundingTransactions: flow.parents }
  const { headers, survivor } = routes
  const { colour: provider, passport } = survivor
  const now = time(4, '05')
  const owner = await install(issuer, trust, provider, headers, now, local, 1)
  try {
    const balance = Transaction.fromHex(Object.values(flow.parents)[0])
    headers.include(balance, 899990)
    const source = {
      trust, headers, provider, lookup: () => passport.lookup({ passportId: trust.passportId }),
      now: () => now, policy: { required: 1, maxAgeMs: 60_000 },
      funding: async id => {
        assert.equal(id, balance.id('hex'))
        return balance.toAtomicBEEF()
      },
    }
    const { custody } = await destination(trust.assetId, identity(issuer), receiver)
    const packet = await sealCopy(new ProtoWallet(issuer), trust.assetId, {
      recordId: view.recordId, custody, acceptances: flow.receipts,
    })
    assert.equal((await owner.inventory()).totalOutputs, 0)
    const restored = await owner.restore(packet, source)
    const key = (await owner.wallet.getPublicKey({ identityKey: true })).publicKey
    const shown = ownerView({ trust, profile: flow.issue.profile, history: restored.history,
      acceptances: restored.copy.acceptances }, key, await routes.verify(restored.history))
    assert.deepEqual(shown, view)
    const independent = { ...delivery, files: structuredClone(delivery.files), options: {
      ...delivery.options, headers, recipient: { ...delivery.options.recipient, wallet: owner.wallet },
    } }
    const opened = await ownerFiles(shown, independent, true)
    assert.equal(opened.report.access, 'granted')
    assert.match(opened.document.note, /rear wheel/)
    assert(opened.inspection && opened.photo && opened.optional && opened.document.photo)
    assert.equal((await owner.inventory()).totalOutputs, 1)
    await assert.rejects(owner.restore(packet, source), /wallet-not-empty/)
    assert.equal((await owner.inventory()).totalOutputs, 1)
    assert.deepEqual(owner.host.prompts.map(p => p.approval), ['restore'])
    // This is a separate run from the retirement scenario. The fresh
    // installation can spend without the sender, with its own fee payment.
    const { reference, pins, parents } = await prepareWalletHold(owner, headers, trust, restored)
    const result = await owner.client.signAction({ reference, spends: {}, options: { noSend: true } })
    const update = Transaction.fromAtomicBEEF(result.tx)
    const report = readGeneralPassport([...restored.history, update.toHex()], pins,
      Object.fromEntries(restored.copy.acceptances), undefined, parents)
    assert.equal(report.continuity, 'verified')
    assert.equal(report.history.at(-1).body.previous, view.recordId)
    assert.equal(report.history.at(-1).body.status, 'inactive')
    assert.equal(report.checks.at(-1).funding.feeSatoshis, 3)
    assert.deepEqual(owner.host.prompts.map(p => p.approval), ['restore', 'hold'])
    assert.equal(owner.submissions(), 0)
  } finally {
    await owner.close()
  }
}

async function replay({ flow, delivery, routes }, view) {
  const { files } = delivery
  const rules = general(files.get('profiles/general.json'), files.get('profiles/public.schema.json'))
  const trust = structuredClone(flow.trust)
  const result = await routes.survivor.passport.exportPassport({
    trust: { ...trust, fundingTransactions: flow.parents }, profile: flow.issue.profile,
  }, routes.headers, 2)
  const separate = await readBranch({ transactions: result.history, trust,
    fundingTransactions: flow.parents, acceptances: Object.fromEntries(flow.receipts),
    confirmation: flow.confirmation,
  }, rules)
  const ids = r => [r.recordId, r.recordDigest, r.body.status]
  assert.equal(separate.continuity, 'verified')
  assert.deepEqual(separate.history.map(ids), view.history.map(ids))
  assert.equal(separate.spendability, 'unknown')
}

test('a new Wallet Toolbox installation recovers from B, checks entitlement and funds its own next hold', async t => {
  const wallet = await startOwner('desktop')
  t.after(wallet.close)
  for (const op of ['hold', 'release', 'transfer']) {
    await wallet.act((await wallet.read()).view.recordId, op, allow)
  }
  const accepted = await wallet.read()
  assert.equal(accepted.primary, false)
  await restoreRecipient(wallet.test, accepted.view)
})

test('the origin, evidence and recipient survive provider loss and a deferred receipt', async t => {
  const issue = []
  const wallet = await startOwner('mobile', async review => { issue.push(review.approval); return 'approve' })
  t.after(wallet.close)
  assert.deepEqual(issue, ['accept-issue', 'fund-direct-issue', 'receive'])
  const { flow, routes, counts, sender, current, delivery } = wallet.test
  const first = await wallet.read()
  const origin = first.view.recordId
  const before = counts()
  await assert.rejects(wallet.act(origin, 'hold', async () => 'cancel'), /cancelled/)
  assert.deepEqual(counts(), before)
  await assert.rejects(wallet.act(origin, 'retire', allow), /action-unavailable/)
  flow.issue.recipient.network = 'mainnet'
  await assert.rejects(wallet.act(origin, 'hold', allow), /wrong-network/)
  flow.issue.recipient.network = 'testnet'
  await wallet.act(origin, 'hold', async review => {
    await assert.rejects(wallet.act(origin, 'hold', allow), /wallet-busy/)
    const permit = approvalFor(review)
    await assert.rejects(permit({ ...review, feeSatoshis: 999 }), /review-changed/)
    await assert.rejects(permit(review), /approval-used/)
    return 'approve'
  })
  await assert.rejects(wallet.act(origin, 'hold', allow), /refresh-required/)
  const held = await wallet.read()
  assert.equal(held.observation.outcome, 'verified')
  assert.equal(held.view.actions.transfer, false)
  assert.equal(held.view.holds.length, 1)
  await wallet.act(held.view.recordId, 'release', allow)
  const ready = await wallet.read()
  const at = ready.view.recordId
  await assert.rejects(wallet.act(at, 'transfer', decline), /declined/)
  await assert.rejects(wallet.act(at, 'transfer', async r => r.approval === 'transfer' ? 'decline' : 'approve'), /declined/)
  assert.equal(flow.receipts.size, 1)
  assert.equal(counts().spent, 2)
  await assert.rejects(wallet.act(at, 'transfer', async r => r.approval === 'receive' ? 'decline' : 'approve'), /declined/)
  const pending = await wallet.read()
  assert.equal(pending.next, 'receive')
  assert.equal(pending.canOpen, false)
  assert.equal(pending.primary, false)
  const transfer = pending.view.recordId
  await assert.rejects(wallet.document(transfer), /refresh-required/)
  assert.deepEqual(counts(), { sent: 3, spent: 3, credited: 0 })
  await wallet.act(transfer, 'receive', allow)
  await assert.rejects(wallet.act(transfer, 'receive', allow), /action-unavailable/)
  assert.deepEqual(counts(), { sent: 3, spent: 3, credited: 1 })
  const accepted = await wallet.read()
  assert.equal(accepted.image, first.image)
  assert(accepted.delivery.optional && accepted.inspection.claim && accepted.inspection.source)
  assert.equal(accepted.delivery.report.access, 'unavailable')
  assert.equal(accepted.view.roles.spender, true)
  const previous = await current(sender)
  assert.equal(previous.roles.spender, false)
  assert.equal(previous.actions.retire, false)
  await assert.rejects(ownerFiles(previous, delivery, true), /access-denied/)
  await replay(wallet.test, accepted.view)
  const opened = await wallet.document(transfer)
  assert.match(opened.note, /rear wheel/)
  assert.match(opened.photo, /^data:image\/webp/)
  const shared = await wallet.preview(transfer, ['serialNumber', 'name'])
  assert.deepEqual(Object.keys(shared.fields), ['serialNumber', 'name'])
  await assert.rejects(wallet.preview(transfer, ['document']), /bad-selection/)
  const publicBytes = JSON.stringify([shared, accepted])
  for (const secret of [opened.note, opened.photo, delivery.options.recipient.grant.ciphertext]) {
    assert(!publicBytes.includes(secret))
  }
  const now = delivery.options.verifiedAt
  delivery.options.verifiedAt = delivery.options.recipient.grant.permit.validUntil
  await assert.rejects(wallet.document(transfer), /document-denied/)
  delivery.options.verifiedAt = now
  const extra = delivery.files.get('images/promotion.webp')
  delivery.files.delete('images/promotion.webp')
  const partial = await wallet.read()
  assert.equal(partial.delivery.report.optionalPhoto, 'unknown')
  assert.equal(partial.delivery.optional, undefined)
  assert.equal(partial.image, first.image)
  assert.deepEqual(await wallet.document(transfer), opened)
  delivery.files.set('images/promotion.webp', extra)
  let checks = 0
  delivery.options.recipient.entitled = async () => ++checks === 1 ? 'allow' : 'deny'
  await assert.rejects(wallet.document(transfer), /access-denied/)
  assert.equal(checks, 2)
  delivery.options.recipient.entitled = async () => 'deny'
  await assert.rejects(wallet.document(transfer), /document-denied/)
  delivery.options.recipient.entitled = async () => 'unknown'
  await assert.rejects(wallet.document(transfer), /document-unavailable/)
  assert.deepEqual(counts(), { sent: 3, spent: 3, credited: 1 })
  const path = 'images/product-v1.webp', original = delivery.files.get(path)
  delivery.files.delete(path)
  const missing = await wallet.read()
  assert.equal(missing.delivery.report.photo, 'unknown')
  assert.equal(missing.image, undefined)
  delivery.files.set(path, original.map(x => x ^ 1))
  const broken = await wallet.read()
  assert.equal(broken.delivery.report.photo, 'failed')
  assert.equal(broken.image, undefined)
  delivery.files.set(path, original)
  await wallet.act(transfer, 'retire', allow)
  const archived = await wallet.read()
  assert.equal(archived.view.status, 'archived')
  assert.equal(archived.view.heldBy, null)
  await assert.rejects(wallet.document(archived.view.recordId), /access-denied/)
  await replay(wallet.test, archived.view)
  await wallet.recover()
  assert.equal((await wallet.read()).primary, true)
  assert.deepEqual([...routes.network.sent.values()], [1, 1, 1, 1])
  assert.deepEqual((await wallet.read()).view, archived.view)
})

test('a public, offline, incomplete or disputed view cannot authorise a spend', async t => {
  const wallet = await startOwner('desktop')
  t.after(wallet.close)
  const { flow, sender } = wallet.test
  const { view } = await wallet.read()
  const data = { history: flow.history.map(t => t.toHex()), trust: flow.trust,
    acceptances: flow.receipts, profile: flow.issue.profile }
  const good = { passport: view.recordId, spendable: view.recordId, admissionComplete: true }
  for (const [id, source, observations, standing] of [
    [undefined, data, [good], 'current'], [sender, data, [], 'offline'],
    [sender, data, [good, { ...good, spendable: null }], 'disputed'],
    [sender, { ...data, acceptances: undefined }, [good], 'incomplete'],
    [sender, data, [{ ...good, admissionComplete: false }], 'incomplete'],
  ]) {
    const snapshot = ownerView(source, id, observations)
    assert.equal(snapshot.standing, standing)
    assert.equal(snapshot.actions.hold, false)
    assert.equal(snapshot.actions.transfer, false)
  }
  await assert.rejects(wallet.act(view.recordId, 'hold', allow, 'web'), /unpaired-application/)
  const { passport } = wallet.test.routes.survivor
  const lookup = passport.lookup
  passport.lookup = async () => { throw new Error('offline') }
  const historical = await wallet.read()
  assert.equal(historical.view.standing, 'offline')
  assert.deepEqual(historical.view.history, view.history)
  assert.equal(historical.next, undefined)
  await assert.rejects(wallet.act(view.recordId, 'hold', allow), /offline/)
  passport.lookup = lookup
  flow.issue.recipient.available = false
  await assert.rejects(wallet.act(view.recordId, 'hold', allow), /evidence-unavailable/)
  assert.equal(wallet.test.counts().spent, 0)
  flow.issue.recipient.available = true
  await wallet.act(view.recordId, 'hold', allow)
})

test('managed exit needs a separate approval, credit can resume, the former custodian is offline', async () => {
  const wallet = await startManaged('desktop')
  const { manager, holder, managerHost } = wallet.test
  const run = (op, decide = allow) => wallet.act(wallet.read().view.recordId, op, decide)
  assert.equal(wallet.read().view.roles.spender, false)
  await run('hold')
  await run('release')
  await assert.rejects(run('exit', decline), /declined/)
  await assert.rejects(run('exit', async r => r.approval === 'receive-exit' ? 'decline' : 'approve'), /declined/)
  assert.equal(managerHost.available, false)
  assert.equal(wallet.read().next, 'receive')
  await run('receive')
  assert.equal(holder.counts.credits, 1)
  assert.equal(manager.counts.releases, 3)
  await assert.rejects(run('hold', decline), /declined/)
  assert.equal(holder.counts.releases, 0)
  await run('hold')
  assert.equal(holder.counts.releases, 1)
  assert.equal(wallet.read().view.status, 'inactive')
})

test('an unaccepted issue stops before funding and a rejected instruction can be rechecked', async () => {
  const prompts = []
  await assert.rejects(startOwner('web', async review => {
    prompts.push(review.approval)
    return 'decline'
  }), /declined/)
  assert.deepEqual(prompts, ['accept-issue'])
  for (const operation of ['correct', 'recover']) {
    const wallet = await startInstruction('mobile', operation)
    const before = wallet.read().view
    await assert.rejects(wallet.act(before.recordId, operation, decline), /declined/)
    assert.deepEqual(wallet.read().view, before)
    await wallet.act(before.recordId, operation, allow)
    const after = wallet.read()
    assert.equal(after.next, undefined)
    assert.equal(after.view.history.length, before.history.length + 1)
    assert.deepEqual(after.view.holds, before.holds)
    assert.equal(after.view.actions.transfer, false)
  }
})

test('missing GS1 files stop the trial before prompting a wallet', async t => {
  const previous = process.env.DPP_GS1_ARTEFACTS_DIR
  t.after(() => { process.env.DPP_GS1_ARTEFACTS_DIR = previous })
  process.env.DPP_GS1_ARTEFACTS_DIR = import.meta.dirname
  await assert.rejects(startOwner('web', () => assert.fail('unexpected prompt')), /gs1-artefacts-unavailable/)
})
