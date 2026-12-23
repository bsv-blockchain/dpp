import assert from 'node:assert/strict'
import { P2PKH, PublicKey, Transaction, Utils } from '@bsv/sdk'
import { envelope, identity, issuer, proposedSpend, receiver, receiverSpend, recordScript } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import { action, time } from '../../../dpp-protocol/test/oneColor/walletJourney.js'
import { unsignedLayout } from '../../../dpp-protocol/experimental/oneColor/walletReview.js'
import type { Body } from '../../../dpp-protocol/oneColor/record.js'
import type { FundingTransactions, GeneralExpectations } from '../../../dpp-protocol/oneColor/index.js'
import type { Installation } from './toolbox.js'

type Funded = GeneralExpectations & { fundingTransactions: FundingTransactions }
type Prepared = {
  active: Funded
  pins: GeneralExpectations
  parents: FundingTransactions
  unsigned: string
  reference: string
}
type Proofs = { include(tx: Transaction, height: number): void }

async function paymentLock({ wallet }: Installation, prefix: string, suffix: string, counterparty: string) {
  const { publicKey } = await wallet.getPublicKey({
    protocolID: [2, '3241645161d8'], keyID: prefix + ' ' + suffix, counterparty, forSelf: true,
  })
  return new P2PKH().lock(PublicKey.fromString(publicKey).toHash())
}

// A separate, ordinary BRC-29 receipt. Storage chooses its own inputs,
// derives its change and signs its own coins in the real signAction path.
async function deposit(owner: Installation, headers: Proofs) {
  const derivationPrefix = Utils.toBase64(Array(16).fill(1))
  const derivationSuffix = Utils.toBase64(Array(16).fill(2))
  const senderIdentityKey = identity(receiver)
  const lockingScript = await paymentLock(owner, derivationPrefix, derivationSuffix, senderIdentityKey)
  const parent = new Transaction(1, [], [{ lockingScript: new P2PKH().lock(receiverSpend.toPublicKey().toHash()), satoshis: 10_100 }])
  const payment = proposedSpend({ tx: parent, index: 0 }, receiverSpend, [{ lockingScript, satoshis: 10_000 }])
  await payment.sign()
  headers.include(payment, 900_005)
  await owner.rememberProof(payment)
  const result = await owner.wallet.internalizeAction({
    tx: payment.toAtomicBEEF(), description: 'Receive test wallet payment',
    outputs: [{ outputIndex: 0, protocol: 'wallet payment',
      paymentRemittance: { derivationPrefix, derivationSuffix, senderIdentityKey } }],
  })
  assert.equal(result.accepted, true)
  return payment
}

export async function prepareWalletHold(
  owner: Installation, headers: Proofs, trust: Funded,
  { last, tx, copy: { custody } }: Awaited<ReturnType<Installation['restore']>>,
): Promise<Prepared> {
  const payment = await deposit(owner, headers)
  const body: Body = {
    ...last.body, actor: identity(issuer), op: 'UPDATE', status: 'inactive',
    previous: last.recordId, previousDigest: last.recordDigest, requestId: 'wallet-funded-hold',
    nonce: '55'.repeat(32), timestamp: time(4), expiresAt: time(4, '10'),
    event: { eventFormat: 'dpp-event@1', changeReason: 'hold' },
  }
  const output = recordScript(await envelope(body))
  const { args } = action(body, [{ satoshis: 1, lockingScript: output.toHex(), outputDescription: 'Hold passport' }],
    tx, custody)
  const { signableTransaction } = await owner.client.createAction(args)
  const { reference, tx: beef } = signableTransaction!
  const draft = Transaction.fromAtomicBEEF(beef)
  assert.deepEqual(draft.inputs.map(i => i.sourceTXID), [tx.id('hex'), payment.id('hex')])

  // Read the wallet's own remittance independently of the proposal.
  const { dcr } = owner.wallet.pendingSignActions[reference]
  const changes = dcr.outputs.filter(o => o.providedBy === 'storage' && o.purpose === 'change')
  assert.equal(changes.length, 1)
  const [change] = changes
  assert.equal(change.vout, 1)
  const changeScript = (await paymentLock(owner, dcr.derivationPrefix, change.derivationSuffix!, 'self')).toHex()
  assert.deepEqual(draft.outputs.map(o => o.lockingScript.toHex()), [output.toHex(), changeScript])
  const terms = { miningFee: { satoshis: 1, bytes: 1000 }, changeScript }
  const { fundingTransactions, ...expectations } = trust
  const pins = { ...expectations, feeTerms: { ...trust.feeTerms, [body.requestId]: terms } }
  const parents = { ...fundingTransactions, [payment.id('hex')]: payment.toHex() }
  const active = { ...pins, fundingTransactions: parents }
  const unsigned = unsignedLayout(draft)
  owner.host.facts = { ...owner.host.facts, trust: active, reservedLayout: unsigned }
  return { active, pins, parents, unsigned, reference }
}
