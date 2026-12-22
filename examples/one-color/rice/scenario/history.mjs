// The wallet kit supplies disposable identities, a simulated network and
// existing wallet and writer checks. No action may send a transaction.
import assert from 'node:assert/strict'
import { P2PKH, ProtoWallet, Transaction, Utils } from '@bsv/sdk'
import { canonicalJson } from '../../packages/dpp-protocol/src/canonicalJson.js'
import { FUNDED_FORMAT, publisherProof } from '../../packages/dpp-protocol/oneColor/record.js'
import { readHistory } from '../../packages/dpp-protocol/oneColor/reader.js'
import { confirmOrigin } from '../../packages/dpp-protocol/oneColor/branch.js'
import { signFundedIssue, confirmDirectIssue } from '../../packages/dpp-protocol/experimental/oneColor/directIssue.js'
import { fundLayout } from '../../packages/dpp-protocol/experimental/oneColor/funding.js'
import { acceptOffer, fundIssue, unsignedLayout } from '../../packages/dpp-protocol/experimental/oneColor/walletReview.js'
import { identity, issuer, publisher, receiver, senderSpend, recordScript, sign, envelope }
  from '../../packages/dpp-protocol/test/oneColor/bicycle.js'
import { action, destination, issueTerms, time } from '../../packages/dpp-protocol/test/oneColor/walletJourney.js'
import { inspected, TestHeaders } from '../../packages/dpp-protocol/test/oneColor/inspection.js'
import { Admission, TestHost, testWallet, local } from '../../packages/dpp-protocol/test/oneColor/walletHarness.js'
import { sandbox, reply, publish } from '../../packages/dpp-protocol/test/oneColor/recovery.js'
import { label } from './profile.mjs'

export const buyer = issuer.deriveChild(publisher.toPublicKey(), 'fictional domestic buyer')
const lock = key => new P2PKH().lock(key.toPublicKey().toHash())
const terms = (owner, step) => ({
  miningFee: { satoshis: 1, bytes: 1000 },
  changeScript: lock(owner.deriveChild(owner.toPublicKey(), 'pack change ' + step)).toHex(),
})
const out = record => ({ satoshis: 1, lockingScript: recordScript(record) })

async function commit(profile, now, draft, sign, previous) {
  const journal = sandbox(undefined, profile)
  try {
    journal.clock.time = now
    const writer = journal.open()
    const { key } = writer.reserve(draft)
    if (previous) writer.observe(key, previous, { a: 'offline', b: reply(previous, now) })
    await writer.sign(key, sign)
    publish(writer, key)
    return writer.restore(key).signed.atomicBeef
  } finally { journal.dispose() }
}

export async function handover({ publicProduct, subject, profile }, protectedDigest) {
  const initial = await issueTerms({ format: FUNDED_FORMAT, direct: true, passportId: label,
    fundingSatoshis: 1117, requestId: 'pack-0', protectedDigest })
  const wallet = new ProtoWallet(issuer)
  const trust = { ...initial.trust, subject, feeTerms: { 'pack-0': terms(issuer, 0) } }
  const offer = { ...initial.body, publicJSON: canonicalJson(publicProduct) }
  const { body, actorSignature } = await signFundedIssue(trust, offer, wallet, time(0, '01'), profile)
  const publisherSignature = await sign(publisher, publisherProof(body, actorSignature))
  const { tx } = fundLayout(out({ body, actorSignature, publisherSignature }), undefined, [initial.funding],
    trust.feeTerms['pack-0'], trust.feeLimitSatoshis)
  const unsigned = unsignedLayout(tx), custody = initial.first.custody
  const request = { requestId: body.requestId, assetId: '', originator: local }
  const history = [], receipts = new Map(), parents = {}
  const facts = () => ({ trust: structuredClone({ ...trust, fundingTransactions: parents }),
    history: [...history], acceptances: new Map(receipts) })
  const holder = new TestHost(facts(), time(0, '03'), local, profile)
  receipts.set(body.requestId, await acceptOffer(holder, new ProtoWallet(receiver), request, unsigned, custody))
  const source = new TestHost({ ...facts(), reservedLayout: unsigned }, time(0, '05'), local, profile)
  await commit(profile, source.time, { trust, unsigned, custody, history: [], acceptances: [...receipts] }, async () => {
    await fundIssue(source, wallet, request, unsigned, custody, async layout => {
      assert.equal(layout, unsignedLayout(tx))
      tx.inputs[0].unlockingScriptTemplate = new P2PKH().unlock(senderSpend, 'all', false)
      await tx.sign()
      return tx.toHex()
    })
    return Utils.toHex(tx.toAtomicBEEF())
  })
  history.push(tx.toHex())
  const confirmation = await confirmDirectIssue(history[0], { ...trust, assetId: tx.id('hex') + '_0' },
    receipts, wallet, undefined, profile)
  trust.assetId = confirmOrigin(history[0], trust, confirmation, pin => readHistory(history, pin, profile))
  const { assetId } = trust
  const retained = await destination(assetId, identity(receiver), receiver)
  const sold = await destination(assetId, identity(buyer), receiver)
  trust.destinations = { [identity(receiver)]: retained.script, [identity(buyer)]: sold.script }
  const provider = new Admission(tx)
  const read = () => {
    const result = readHistory(history, facts().trust, profile, receipts)
    assert.equal(result.continuity, 'verified', result.refusal)
    return result.history
  }
  holder.facts = { ...facts(), history: [] }
  const coins = new Map()
  function storage(owner) {
    return {
      prepare(layout) {
        const key = owner.deriveChild(owner.toPublicKey(), 'rice fee ' + history.length)
        const coin = new Transaction(1, [], [{ satoshis: 100, lockingScript: lock(key) }])
        const id = coin.id('hex')
        assert(!coins.has(id))
        coins.set(id, key)
        parents[id] = coin.toHex()
        const price = trust.feeTerms['pack-' + history.length]
        return fundLayout(layout.outputs[0], { tx: provider.current, index: 0, assetId },
          [{ tx: coin, index: 0 }], price, trust.feeLimitSatoshis).tx
      },
      async sign(layout) {
        assert.equal(layout.inputs.length, 2)
        const input = layout.inputs[1], key = coins.get(input.sourceTXID)
        assert(key && input.sourceOutputIndex === 0)
        input.unlockingScriptTemplate = new P2PKH().unlock(key, 'all', false)
        await layout.sign()
        coins.delete(input.sourceTXID)
      },
    }
  }

  const original = testWallet(receiver, provider, holder, local, storage(receiver))
  await original.receive(tx, custody)
  async function spend(i, key, host, device, to, reason) {
    const last = read().at(-1), transfer = reason === 'transfer'
    const event = { eventFormat: 'dpp-event@1', changeReason: reason }
    if (reason === 'release') event.references = [{ purpose: 'target', recordId: last.recordId }]
    const record = { ...body, assetId, previous: last.recordId, previousDigest: last.recordDigest,
      actor: identity(key), controller: identity(transfer ? buyer : key), requestId: 'pack-' + i,
      nonce: String(50 + i).repeat(32), timestamp: time(i), expiresAt: time(i, '10'),
      op: transfer ? 'TRANSFER' : 'UPDATE', status: reason === 'hold' ? 'inactive' : 'active',
      destinationScript: to.script, ...(transfer ? {} : { event }) }
    const output = { satoshis: 1, outputDescription: 'Rice pack',
      lockingScript: recordScript(await envelope(record, key)).toHex() }
    const { args } = action(record, [output], provider.current, transfer ? undefined : to.custody)
    args.description = 'Review rice pack ' + reason
    trust.feeTerms[record.requestId] = terms(key, i)
    host.time = time(i, '06')
    host.facts = facts()
    const { signableTransaction: pending } = await device.client.createAction(args)
    const layout = Transaction.fromAtomicBEEF(pending.tx).toHex()
    if (transfer) {
      const receiving = new TestHost(facts(), time(i, '05'), local, profile)
      const accept = () => acceptOffer(receiving, new ProtoWallet(buyer),
        { requestId: record.requestId, originator: local, assetId }, layout, to.custody)
      receiving.answer = 'decline'
      await assert.rejects(accept(), /declined/)
      assert.equal(device.counts.releases, 2)
      receiving.answer = undefined
      receipts.set(record.requestId, await accept())
    }
    host.facts = { ...facts(), reservedLayout: layout }
    const draft = { trust: host.facts.trust, history: [...history], acceptances: [...receipts],
      unsigned: layout, custody: to.custody }
    const packet = await commit(profile, host.time, draft, async () => {
      const result = await device.client.signAction({ reference: pending.reference, spends: {}, options: { noSend: true } })
      return Utils.toHex(result.tx)
    }, last.recordId)
    provider.current = Transaction.fromAtomicBEEF(Utils.toArray(packet, 'hex'))
    history.push(provider.current.toHex())
    assert.equal(read().at(-1).body.controller, record.controller)
    return packet
  }

  await spend(1, receiver, holder, original, retained, 'hold')
  const inspection = await inspected({}, { trust, states: read() })
  await spend(2, receiver, holder, original, retained, 'release')
  const packet = await spend(3, receiver, holder, original, sold, 'transfer')
  const headers = new TestHeaders()
  const proofs = history.map((raw, i) => headers.include(Transaction.fromHex(raw), 900000 + i * 8))
  const pins = { trust: structuredClone(trust), confirmation, pin: inspection.policy,
    roots: { ...headers.roots, ...inspection.headers.roots }, tip: read().at(-1).recordId }
  const branch = { transactions: [...history], fundingTransactions: structuredClone(parents) }
  const receipt = { acceptances: Object.fromEntries(receipts), packet, custody: sold.custody }

  async function continueFrom(copy, recovered, recoveredProfile) {
    // Recreate the buyer's local evidence from the recovered package.
    history.splice(0, history.length, ...recovered.transactions)
    receipts.clear()
    for (const [key, value] of Object.entries(copy.acceptances)) receipts.set(key, value)
    for (const key of Object.keys(parents)) delete parents[key]
    Object.assign(parents, recovered.fundingTransactions)
    profile = recoveredProfile
    assert.equal(read().at(-1).recordId, pins.tip)
    assert.equal(original.counts.releases, 3)
    const received = Transaction.fromAtomicBEEF(Utils.toArray(copy.packet, 'hex'))
    assert.equal(received.toHex(), provider.current.toHex())
    assert.deepEqual(copy.custody, sold.custody)
    const host = new TestHost({ ...facts(), history: history.slice(0, -1) }, time(3, '09'), local, profile)
    const device = testWallet(buyer, provider, host, local, storage(buyer))
    await device.receive(received, copy.custody)
    await spend(4, buyer, host, device, sold, 'hold')
    assert.equal(device.counts.releases, 1)
    assert.equal(coins.size, 0)
    return read().at(-1).recordId
  }
  return { pins, branch, receipt, proofs, inspection: inspection.evidence, continueFrom }
}
