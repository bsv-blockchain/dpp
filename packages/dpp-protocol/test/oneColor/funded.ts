// Disposable funding inputs, scripted wallet decisions and a simulated network.
import { P2PKH, ProtoWallet, Transaction, Utils, type PrivateKey } from '@bsv/sdk'
import { readHistory, type Profile } from '../../oneColor/reader.js'
import { canonicalJson } from '../../src/canonicalJson.js'
import { generalItem } from '../../oneColor/general.js'
import { FUNDED_FORMAT, publisherProof, type Acceptance, type Body } from '../../oneColor/record.js'
import { verifyDirectIssueOrigin, type FeeTerms } from '../../oneColor/index.js'
import { signFundedIssue, confirmDirectIssue } from '../../experimental/oneColor/directIssue.js'
import { signGeneralCorrection } from '../../experimental/oneColor/issuerUpdate.js'
import { fundLayout, type Coin } from '../../experimental/oneColor/funding.js'
import { acceptOffer, fundIssue, unsignedLayout } from '../../experimental/oneColor/walletReview.js'
import type { Draft } from '../../experimental/oneColor/writer.js'
import { envelope, identity, issuer, publisher, receiver, receiverSpend, recordScript, senderSpend, sign } from './bicycle.js'
import { Admission, TestHost, testWallet, web } from './walletHarness.js'
import { action, destination, issueTerms, time } from './walletJourney.js'
import { publish, reply, sandbox } from './recovery.js'

const lock = (key: PrivateKey) => new P2PKH().lock(key.toPublicKey().toHash())
export const miningFee = { satoshis: 1, bytes: 1000 }
export type TrialProduct = {
  subject: string
  passportId: string
  publicProduct: object
  profile: Profile
  fundingSatoshis: number
  correction?: string
  verifyOrigin?: typeof verifyDirectIssueOrigin
}

function changeFor(scope: string) {
  const keys = [senderSpend, receiverSpend, receiverSpend, receiverSpend, senderSpend, receiverSpend]
    .map((key, i) => key.deriveChild(key.toPublicKey(), scope + 'offline-change-' + i))
  const terms = (i: number): FeeTerms => ({ miningFee: { ...miningFee }, changeScript: lock(keys[i]).toHex() })
  return { keys, terms }
}

type TestCoin = Coin & { key: PrivateKey }
async function signCoins(tx: Transaction, coins: TestCoin[], start: number) {
  for (const [i, coin] of coins.entries()) {
    const input = tx.inputs[start + i]
    if (input.sourceTXID !== coin.tx.id('hex') || input.sourceOutputIndex !== coin.index ||
      coin.tx.outputs[coin.index].lockingScript.toHex() !== lock(coin.key).toHex()) throw new Error('Wrong wallet coin')
    input.unlockingScriptTemplate = new P2PKH().unlock(coin.key, 'all', false)
  }
  await tx.sign()
}

export async function fundedIssue(origin = web, split?: [number, number], product?: TrialProduct,
  confirm?: TestHost['confirm']) {
  const initial = await issueTerms({
    format: FUNDED_FORMAT, direct: true, fundingSatoshis: split?.[0] ?? product?.fundingSatoshis, passportId: product?.passportId,
  })
  const profile = product?.profile ?? generalItem
  const { keys, terms } = changeFor(product?.subject ?? '')
  if (product) {
    initial.trust.subject = product.subject
    initial.body.publicJSON = canonicalJson(product.publicProduct)
  }
  const wallet = new ProtoWallet(issuer)
  const { body, actorSignature } = await signFundedIssue(initial.trust, initial.body, wallet, time(0, '01'), profile)
  const publisherSignature = await sign(publisher, publisherProof(body, actorSignature))
  const effect = { satoshis: 1, lockingScript: recordScript({ body, actorSignature, publisherSignature }) }
  const funding = { ...initial.funding, key: senderSpend }
  const coins = [funding]
  const parents: Record<string, string> = {}
  if (split) {
    const key = senderSpend.deriveChild(senderSpend.toPublicKey(), 'second-funding-coin')
    const parent = new Transaction(1, [], [{ satoshis: split[1], lockingScript: lock(key) }])
    parents[parent.id('hex')] = parent.toHex()
    coins.push({ key, tx: parent, index: 0 })
  }
  const trust = { ...initial.trust, feeTerms: { [body.requestId]: terms(0) } }
  const { tx } = fundLayout(effect, undefined, coins, terms(0), trust.feeLimitSatoshis)
  const unsigned = unsignedLayout(tx)
  const request = { requestId: body.requestId, originator: origin, assetId: '' }
  const receipts = new Map<string, Acceptance>()
  const evidence = split ? { ...trust, fundingTransactions: parents } : trust
  const facts = () => ({ trust: structuredClone(evidence), history: [], acceptances: new Map(receipts) })
  const host = new TestHost(facts(), time(0, '05'), origin, profile)
  const recipient = new TestHost(facts(), time(0, '03'), origin, profile)
  if (confirm) host.confirm = recipient.confirm = confirm
  const custody = initial.first.custody
  receipts.set(body.requestId, await acceptOffer(recipient, new ProtoWallet(receiver), request, unsigned, custody))
  host.facts = { ...facts(), reservedLayout: unsigned }
  recipient.facts = facts()
  const draft: Draft = { trust: evidence, history: [], acceptances: [...receipts], unsigned, custody }
  const release = async () => {
    await fundIssue(host, wallet, request, unsigned, custody, async layout => {
      if (unsignedLayout(tx) !== layout) throw new Error('Layout changed')
      await signCoins(tx, coins, 0)
      return tx.toHex()
    })
    return Utils.toHex(tx.toAtomicBEEF())
  }
  return { wallet, host, recipient, tx, profile, keys, terms, funding, parents, effect, body, trust, draft, receipts, release, custody }
}

export async function fundedJourney(origin = web, product?: TrialProduct, confirm?: TestHost['confirm']) {
  const issue = await fundedIssue(origin, undefined, product, confirm)
  const { tx, receipts, host, recipient, profile, terms, keys } = issue
  const trial = sandbox(undefined, profile)
  try {
    const writer = trial.open()
    const { key } = writer.reserve(issue.draft)
    await writer.sign(key, issue.release)
    publish(writer, key)
  } finally {
    trial.dispose()
  }
  const confirmation = await confirmDirectIssue(tx.toHex(),
    { ...issue.trust, assetId: tx.id('hex') + '_0' }, receipts, issue.wallet, undefined, profile)
  const verify = product?.verifyOrigin ?? verifyDirectIssueOrigin
  const assetId = verify(tx.toHex(), issue.trust, confirmation)
  const next = await destination(assetId, identity(receiver), receiver)
  const back = await destination(assetId, identity(issuer), receiver)
  const trust = {
    ...issue.trust, assetId, destinations: { [identity(receiver)]: next.script, [identity(issuer)]: back.script },
  }
  // The holder has a separate wallet balance. The second coin exactly
  // covers the release. A transfer combines change with a third coin.
  const holderKey = product ? receiverSpend.deriveChild(receiverSpend.toPublicKey(), product.subject) : receiverSpend
  const amounts = product?.correction ? [12, 3, 7, 8] : [12, 3, 7]
  const balance = new Transaction(1, [], amounts.map(satoshis => ({ satoshis, lockingScript: lock(holderKey) })))
  const coin = (index: number) => ({ tx: balance, index, key: holderKey })
  const parents = { [balance.id('hex')]: balance.toHex() }
  const provider = new Admission(tx)
  const history: Transaction[] = [tx]
  function facts() {
    return { trust: structuredClone({ ...trust, fundingTransactions: parents }), history: history.map(t => t.toHex()),
      acceptances: new Map(receipts) }
  }
  recipient.facts.trust = facts().trust
  const fundingSignatures: string[] = []
  let coins: TestCoin[] = []
  let price: FeeTerms
  const storage = {
    prepare(layout: Transaction) {
      if (layout.outputs.length !== 1) throw new Error('Unexpected wallet payment')
      return fundLayout(layout.outputs[0], { tx: provider.current, index: 0, assetId }, coins,
        price, trust.feeLimitSatoshis).tx
    },
    async sign(layout: Transaction) {
      fundingSignatures.push(unsignedLayout(layout))
      await signCoins(layout, coins, 1)
    },
  }
  const owner = testWallet(receiver, provider, recipient, origin, storage)
  const other = testWallet(issuer, provider, host, origin, storage)
  await owner.receive(tx, issue.custody)
  async function prepare(i: 1 | 2 | 3 | 4 | 'correct', app = origin) {
    const current = facts()
    const branch = readHistory(current.history, current.trust, profile, receipts)
    const state = branch.history.at(-1)!
    const transfer = i === 3
    const closing = i === 4
    const to = transfer ? back : next
    let record
    if (i === 'correct') {
      if (!product?.correction) throw new Error('Missing correction')
      const instruction = await signGeneralCorrection(current.history, current.trust, receipts, {
        previous: state.recordId, requestId: 'correct-care', nonce: '45'.repeat(32), fee: trust.feeLimitSatoshis,
        timestamp: time(1, '20'), expiresAt: time(1, '30'), careNote: product.correction, target: branch.history[0].recordId,
      }, issue.wallet, time(1, '21'))
      const publisherSignature = await sign(publisher, publisherProof(instruction.body, instruction.actorSignature))
      record = { ...instruction, publisherSignature }
      coins = [coin(3)]
      price = terms(5)
    } else {
      const body: Body = {
        ...issue.body, publicJSON: state.body.publicJSON, assetId, previous: state.recordId, previousDigest: state.recordDigest,
        actor: identity(closing ? issuer : receiver), controller: identity(i >= 3 ? issuer : receiver),
        requestId: 'wallet-' + i, nonce: String(40 + i).repeat(32), timestamp: time(i), expiresAt: time(i, '10'),
        op: closing ? 'RETIRE' : transfer ? 'TRANSFER' : 'UPDATE',
        status: closing ? 'archived' : i === 1 ? 'inactive' : 'active',
        destinationScript: closing ? '' : to.script, units: closing ? 0 : 1, carrierSatoshis: closing ? 0 : 1,
      }
      if (i === 1) body.event = { eventFormat: 'dpp-event@1', changeReason: 'hold' }
      if (i === 2) body.event = {
        eventFormat: 'dpp-event@1', changeReason: 'release', references: [{ purpose: 'target', recordId: state.holds[0] }],
      }
      if (closing) body.event = { eventFormat: 'dpp-event@1', changeReason: 'profile:voluntary-closure' }
      record = await envelope(body, closing ? issuer : receiver)
      coins = closing ? [{ tx, index: 1, key: keys[0] }]
        : transfer ? [{ tx: history[1], index: 1, key: keys[1] }, coin(2)] : [coin(i - 1)]
      price = terms(i)
    }
    const { body } = record
    const output = { satoshis: body.carrierSatoshis, lockingScript: recordScript(record).toHex(), outputDescription: 'Record' }
    const { args } = action(body, [output], provider.current, body.op === 'UPDATE' ? to.custody : undefined)
    const spending = closing ? other : owner
    const sender = closing ? host : recipient
    trust.feeTerms[body.requestId] = price
    sender.time = i === 'correct' ? time(1, '26') : time(i, '06')
    sender.facts = facts()
    const client = app === origin ? spending.client : spending.connect(app)
    const { signableTransaction } = await client.createAction(args)
    if (!signableTransaction) throw new Error('Missing unsigned transaction')
    const { reference } = signableTransaction
    const unsigned = Transaction.fromAtomicBEEF(signableTransaction.tx).toHex()
    if (transfer) {
      host.time = time(i, '05')
      host.facts = facts()
      try {
        receipts.set(body.requestId, await acceptOffer(host, new ProtoWallet(issuer),
          { originator: app, requestId: body.requestId, assetId }, unsigned, to.custody))
      } catch (error) {
        await client.abortAction({ reference })
        throw error
      }
      sender.facts = facts()
      host.facts = facts()
    }
    const draft: Draft = { trust: facts().trust, history: current.history, acceptances: [...receipts],
      unsigned, custody: closing ? null : to.custody }
    sender.facts.reservedLayout = unsigned
    async function release() {
      const result = await client.signAction({ reference, spends: {}, options: { noSend: true } })
      return Utils.toHex(result.tx!)
    }
    async function receive(packet: string) {
      provider.current = Transaction.fromAtomicBEEF(Utils.toArray(packet, 'hex'))
      history.push(provider.current)
      if (transfer) await other.receive(provider.current, back.custody, app)
    }
    return { body, draft, release, receive, sender, spending, coins, reference, client }
  }
  return { issue, history, receipts, prepare, owner, other, trust, parents, confirmation, fundingSignatures }
}

export async function exerciseFunding(origin: string, product?: TrialProduct) {
  const flow = await fundedJourney(origin, product)
  const trial = sandbox(undefined, flow.issue.profile)
  try {
    const writer = trial.open()
    const sequence = product?.correction ? [1, 'correct', 2, 3, 4] as const : [1, 2, 3, 4] as const
    for (const i of sequence) {
      const step = await flow.prepare(i)
      trial.clock.time = step.sender.time
      const { key } = writer.reserve(step.draft)
      const point = step.body.previous!
      writer.observe(key, point, { a: reply(point, trial.clock.time), b: 'offline' })
      await writer.sign(key, step.release)
      publish(writer, key)
      await step.receive(writer.restore(key).signed!.atomicBeef)
    }
  } finally {
    trial.dispose()
  }
  const fixture = {
    trust: flow.trust, transactions: flow.history.map(t => t.toHex()), acceptances: Object.fromEntries(flow.receipts),
    fundingTransactions: flow.parents, confirmation: flow.confirmation,
  }
  return { fixture, flow }
}
