import { ProtoWallet, Transaction, Utils } from '@bsv/sdk'
import { verifyDirectIssueOrigin } from '../../oneColor/index.js'
import { generalItem } from '../../oneColor/general.js'
import { readHistory } from '../../oneColor/reader.js'
import { fixedPublisher } from '../../oneColor/publishers.js'
import {
  DELEGATED_FORMAT, DIRECT_FORMAT, MANAGED_FORMAT, RECOVERY_FORMAT, publisherProof, type Acceptance, type Body,
} from '../../oneColor/record.js'
import {
  confirmDirectIssue, signDelegableIssue, signDirectIssue, signManagedIssue, signRecoverableIssue,
} from '../../experimental/oneColor/directIssue.js'
import { acceptOffer, fundIssue, unsignedLayout } from '../../experimental/oneColor/walletReview.js'
import {
  envelope, identity, issuer, proposedSpend, publisher, receiver, recordScript, senderSpend, sign,
} from './bicycle.js'
import { publish, reply, sandbox } from './recovery.js'
import { action, destination, issueTerms, time } from './walletJourney.js'
import { Admission, TestHost, testWallet, web } from './walletHarness.js'

export type OptionalFormat = typeof DELEGATED_FORMAT | typeof RECOVERY_FORMAT

export async function directOffer(origin = web, protectedDigest?: string, custodian?: typeof receiver, format?: OptionalFormat,
  controller?: string) {
  const { body: terms, funding, first, trust } = await issueTerms({
    format: format ?? (custodian ? MANAGED_FORMAT : DIRECT_FORMAT),
    direct: true, protectedDigest, custodian: custodian && identity(custodian),
  })
  // An external controller supplies only its public key. The custodian
  // still derives and accepts the original managed output.
  if (controller) {
    if (!custodian || !trust.initialHolder) throw new Error('Expected managed issuance')
    trust.initialHolder.controller = terms.controller = controller
  }
  const issuerWallet = new ProtoWallet(issuer)
  const offer = format === RECOVERY_FORMAT ? signRecoverableIssue
    : format === DELEGATED_FORMAT ? signDelegableIssue : custodian ? signManagedIssue : signDirectIssue
  const { body, actorSignature } = await offer(trust, terms, issuerWallet, time(0, '01'))
  const publisherSignature = await sign(publisher, publisherProof(body, actorSignature))
  const token = recordScript({ body, actorSignature, publisherSignature })
  const layout = (change = 15, input = funding) => proposedSpend(input, senderSpend, [
    { satoshis: body.carrierSatoshis, lockingScript: token },
    { satoshis: change, lockingScript: input.tx.outputs[input.index].lockingScript },
  ])
  const tx = layout()
  const unsigned = unsignedLayout(tx)
  const request = { requestId: body.requestId, originator: origin, assetId: '' }
  const receipts = new Map<string, Acceptance>()
  const facts = () => ({ trust: structuredClone(trust), history: [], acceptances: new Map(receipts) })
  const host = new TestHost(facts(), time(0, '05'), origin)
  const recipientHost = new TestHost(facts(), time(0, '03'), origin)
  const accept = async () => {
    const proof = await acceptOffer(recipientHost, new ProtoWallet(custodian ?? receiver), request, unsigned, first.custody)
    receipts.set(body.requestId, proof)
    host.facts.acceptances = structuredClone(receipts)
    recipientHost.facts.acceptances = structuredClone(receipts)
    return proof
  }
  let calls = 0
  const release = async () => {
    calls++
    await tx.sign()
    return tx.toHex()
  }
  const fund = (signer = release) => fundIssue(host, issuerWallet, request, unsigned, first.custody, signer)
  const draft = () => ({ trust, history: [], unsigned, acceptances: [...receipts], custody: first.custody })
  return {
    host, recipientHost, issuerWallet, trust, first, request, unsigned, tx, layout, funding, body,
    receipts, accept, fund, release, calls: () => calls, draft,
  }
}

// Use the writer's signed result to obtain a portable issuer confirmation.
// The receiving wallet starts with its own offer details and no asset ID.
export async function directDeployment(origin = web, protectedDigest?: string, custodian?: typeof receiver, format?: OptionalFormat,
  controller?: string) {
  const offer = await directOffer(origin, protectedDigest, custodian, format, controller)
  const { tx, trust, receipts, issuerWallet, recipientHost } = offer
  const trial = sandbox()
  try {
    await offer.accept()
    const writer = trial.open()
    const { key } = writer.reserve(offer.draft())
    const txid = await writer.sign(key, async () => {
      await offer.fund()
      return Utils.toHex(tx.toAtomicBEEF())
    })
    publish(writer, key)
    const signed = tx.toHex()
    const confirmation = await confirmDirectIssue(signed, { ...trust, assetId: txid + '_0' }, receipts, issuerWallet)
    const expected = recipientHost.facts.trust
    const offerPins = { ...expected, publisher: fixedPublisher(expected.publisher) }
    const assetId = verifyDirectIssueOrigin(signed, offerPins, confirmation)
    const firstWallet = custodian ?? receiver
    const other = controller ?? identity(custodian ? receiver : issuer)
    const next = await destination(assetId, identity(firstWallet), firstWallet)
    const back = await destination(assetId, other, firstWallet)
    const pins = { ...offerPins, assetId, destinations: { [identity(firstWallet)]: next.script, [other]: back.script } }
    recipientHost.facts.trust = structuredClone(pins)
    return { ...offer, signed, assetId, confirmation, pins, next, back }
  } finally {
    trial.dispose()
  }
}

// Credit the deploy to the first holder. Spend that ISSUE key in the first
// update. A later transfer back requires its own approval from the new holder.
export async function exerciseDirectIssue(origin: string) {
  const f = await directDeployment(origin)
  const { host, recipientHost, tx, receipts, assetId, pins, next, back } = f
  const provider = new Admission(tx)
  const owner = testWallet(receiver, provider, recipientHost, origin)
  const other = testWallet(issuer, provider, host, origin)
  const history = [f.signed]
  await owner.receive(tx, f.first.custody)
  const trial = sandbox()
  try {
    const writer = trial.open()
    for (const i of [1, 2, 3]) {
      const state = readHistory(history, pins, generalItem, receipts).history.at(-1)!
      const transfer = i === 3
      const destination = transfer ? back : next
      const body: Body = {
        ...f.body, op: transfer ? 'TRANSFER' : 'UPDATE', assetId,
        actor: identity(receiver), controller: transfer ? identity(issuer) : identity(receiver),
        destinationScript: destination.script, previous: state.recordId, previousDigest: state.recordDigest,
        nonce: String(40 + i).repeat(32), requestId: 'wallet-' + i, timestamp: time(i), expiresAt: time(i, '10'),
        carrierSatoshis: 500 - 100 * i, status: i === 1 ? 'inactive' : 'active',
      }
      if (i === 1) body.event = { eventFormat: 'dpp-event@1', changeReason: 'hold' }
      if (i === 2) body.event = {
        eventFormat: 'dpp-event@1', changeReason: 'release', references: [{ purpose: 'target', recordId: state.recordId }],
      }
      const record = await envelope(body, receiver)
      const { args } = action(body, [{
        satoshis: body.carrierSatoshis, lockingScript: recordScript(record).toHex(), outputDescription: 'Passport',
      }], provider.current, transfer ? undefined : next.custody)
      recipientHost.time = time(i, '06')
      recipientHost.facts.history = [...history]
      const { signableTransaction } = await owner.client.createAction(args)
      if (!signableTransaction) throw new Error('Expected a pending wallet action')
      const { reference } = signableTransaction
      const unsigned = Transaction.fromAtomicBEEF(signableTransaction.tx).toHex()
      if (transfer) {
        host.time = time(i, '05')
        host.facts = { trust: structuredClone(pins), history: [...history], acceptances: new Map(receipts) }
        receipts.set(body.requestId, await acceptOffer(host, new ProtoWallet(issuer),
          { originator: origin, requestId: body.requestId, assetId }, unsigned, back.custody))
        host.facts.acceptances = new Map(receipts)
        recipientHost.facts.acceptances = new Map(receipts)
      }
      trial.clock.time = recipientHost.time
      const { key } = writer.reserve({
        trust: pins, history, acceptances: [...receipts], unsigned, custody: destination.custody,
      })
      writer.observe(key, state.recordId, { a: reply(state.recordId, trial.clock.time), b: 'offline' })
      await writer.sign(key, async () => {
        const result = await owner.client.signAction({ reference, spends: {}, options: { noSend: true } })
        provider.current = Transaction.fromAtomicBEEF(result.tx!)
        history.push(provider.current.toHex())
        return Utils.toHex(result.tx!)
      })
      publish(writer, key)
      if (transfer) await other.receive(provider.current, back.custody)
    }
  } finally {
    trial.dispose()
  }
  return {
    fixture: { transactions: history, trust: pins, acceptances: Object.fromEntries(receipts), confirmation: f.confirmation },
    holder: { reviews: recipientHost.prompts, counts: owner.counts },
    issuer: { reviews: host.prompts, counts: other.counts, fundingSignatures: f.calls() },
  }
}
