// Reference issuer and authority side of the exchange. Only public keys,
// signed records, receipts and the specified test facts cross the boundary.
import assert from 'node:assert/strict'
import { P2PKH, ProtoWallet, PublicKey, Transaction, Utils } from '@bsv/sdk'
import { canonicalJson } from '../../../../packages/dpp-protocol/src/canonicalJson.ts'
import { ISSUE } from '@bsv/color-permission-module'
import { actorProof, publisherProof, verifies } from '../../../../packages/dpp-protocol/oneColor/record.ts'
import { confirmDirectIssue, signDirectIssue, signManagedIssue, signDelegableIssue,
  signRecoverableIssue, signFundedIssue } from '../../../../packages/dpp-protocol/experimental/oneColor/directIssue.ts'
import { fundIssue, unsignedLayout } from '../../../../packages/dpp-protocol/experimental/oneColor/walletReview.ts'
import { fundLayout } from '../../../../packages/dpp-protocol/experimental/oneColor/funding.ts'
import { envelope, identity, issuer, proposedSpend, publisher, receiver, recordScript, senderSpend, sign } from '../../../../packages/dpp-protocol/test/oneColor/bicycle.ts'
import { action, destination, issueFixture, issueTerms, time } from '../../../../packages/dpp-protocol/test/oneColor/walletJourney.ts'
import { Admission, local, TestHost, testWallet } from '../../../../packages/dpp-protocol/test/oneColor/walletHarness.ts'

export const approve = () => ({ answer: 'approve' })
export const decline = () => ({ answer: 'decline' })
export const miningFee = { satoshis: 1, bytes: 1000 }
export const wallet = new ProtoWallet(issuer)
export const packet = tx => Utils.toHex(tx.toAtomicBEEF())
export const format = version => 'dpp-1color@' + version

export async function countersign({ body, actorSignature, recoverySignature }) {
  assert(verifies(body.actor, actorProof(body), actorSignature))
  const publisherSignature = await sign(publisher, publisherProof(body, actorSignature, recoverySignature))
  return { body, actorSignature, publisherSignature, ...(recoverySignature && { recoverySignature }) }
}

export async function deploy(version, call, holder, receipts, refuse, product) {
  if (version < 4) {
    const { body, tx, trust, first, fund } = await issueFixture({ format: format(version) })
    const { assetId } = await fund()
    return { body, tx, trust: { ...trust, assetId }, first }
  }

  const managed = version === 5
  const { body: draft, funding, trust } = await issueTerms({ format: format(version), direct: true,
    passportId: product?.passportId, fundingSatoshis: product?.fundingSatoshis })
  if (product) {
    trust.subject = product.subject
    draft.publicJSON = canonicalJson(product.publicProduct)
  }
  const first = await destination(ISSUE, holder)
  trust.initialHolder = { controller: managed ? identity(receiver) : holder, destinationScript: first.script,
    ...(managed && { custodian: holder }) }
  const issue = [signDirectIssue, signManagedIssue, signDelegableIssue, signRecoverableIssue, signFundedIssue][version - 4]
  const record = await countersign(await issue(trust, draft, wallet, time(0, '01'), product?.profile))
  const { body } = record
  const effect = { satoshis: body.carrierSatoshis, lockingScript: recordScript(record) }
  let tx
  if (version === 8) {
    const terms = { miningFee, changeScript: trust.funding.lockingScript }
    trust.feeTerms = { [body.requestId]: terms }
    tx = fundLayout(effect, undefined, [funding], terms, trust.feeLimitSatoshis).tx
    tx.inputs[0].unlockingScriptTemplate = new P2PKH().unlock(senderSpend, 'all', false)
  } else {
    tx = proposedSpend(funding, senderSpend, [effect,
      { satoshis: 15, lockingScript: funding.tx.outputs[0].lockingScript }])
  }
  const unsigned = unsignedLayout(tx)
  const offer = { trust, unsigned, custody: first.custody, now: time(0, '03'), edition: product?.edition }
  if (product) {
    const mismatch = { ...trust, subject: 'item:CITY-01/BIKE-12' }
    await refuse('item instead of model or lot', call('acceptIssue', { ...offer, trust: mismatch }), /wrong-subject/)
  }
  if (product?.edition) {
    const { pin, files } = product.edition
    const attempt = edition => call('acceptIssue', { ...offer, edition })
    const { ['mass.schema.json']: mass, ...missing } = files
    await refuse('missing external approval', attempt(undefined), /untrusted-edition/)
    await refuse('missing mass definition', attempt({ pin, files: missing }), /artefact-unavailable/)
    await refuse('substituted mass definition', attempt({ pin, files: { ...files,
      'mass.schema.json': Buffer.alloc(mass.length) } }), /artefact-digest-mismatch/)
    await refuse('retired profile', attempt({ pin: { ...pin, state: 'retired' }, files }), /profile-retired/)
    await refuse('unapproved publisher', attempt({ pin: { ...pin, publisher: 'https://other.example' }, files }),
      /untrusted-edition/)
  }
  await refuse('wrong issue selector', call('acceptIssue', { ...offer,
    custody: { ...offer.custody, derivationSuffix: 'other' } }), /wrong-remittance/)
  await refuse('unexpected custody instruction', call('acceptIssue', { ...offer,
    custody: { ...offer.custody, version: 2 } }), /wrong-remittance/)
  await refuse('declined issue', call('acceptIssue', offer, decline), /declined/)
  const decision = await call('acceptIssue', offer, approve)
  receipts.set(body.requestId, decision)
  const host = new TestHost({ trust: structuredClone(trust), history: [], acceptances: new Map(receipts),
    reservedLayout: unsigned }, time(0, '05'), local, product?.profile)
  const request = { originator: local, assetId: '', requestId: body.requestId }
  const { assetId, signed } = await fundIssue(host, wallet, request, unsigned, first.custody, async approved => {
    assert.equal(approved, unsigned)
    await tx.sign()
    return tx.toHex()
  })
  trust.assetId = assetId
  const confirmation = await confirmDirectIssue(signed, trust, receipts, wallet, undefined, product?.profile)
  return { body, tx, trust, first, confirmation }
}

// In the first three editions the issuer holds the deployment and the
// independent holder accepts the first ordinary transfer.
export async function initialTransfer(deploy, point, holder, retained, call, receipts, refuse) {
  const { body: issue, trust, tx, first } = deploy
  const { assetId } = trust
  const facts = { trust, history: [], acceptances: receipts }
  const host = new TestHost(facts, time(0, '06'), local)
  const source = testWallet(issuer, new Admission(tx), host, local)
  await source.receive(tx, first.custody)
  host.time = time(1, '06')
  host.facts = { ...facts, history: [tx.toHex()] }
  const body = { ...issue, previous: point.recordId, previousDigest: point.recordDigest, assetId,
    op: 'TRANSFER', controller: holder, requestId: 'holder-1', nonce: '41'.repeat(32), timestamp: time(1),
    expiresAt: time(1, '10'), carrierSatoshis: 485, feeLimitSatoshis: 15,
    destinationScript: trust.destinations[holder] }
  const output = recordScript(await envelope(body))
  const { args } = action(body, [{ satoshis: 485, lockingScript: output.toHex(), outputDescription: 'Transfer' }], tx)
  const { signableTransaction } = await source.client.createAction(args)
  const { reference } = signableTransaction
  const unsigned = unsignedLayout(Transaction.fromAtomicBEEF(signableTransaction.tx))
  const offer = { unsigned, custody: retained }
  await refuse('declined receipt terms', call('accept', offer, decline), /declined/)
  receipts.set(body.requestId, await call('accept', offer, approve))
  const signed = await source.client.signAction({ reference, spends: {}, options: { noSend: true } })
  assert.equal(source.counts.signatures, 1)
  return Transaction.fromAtomicBEEF(signed.tx)
}

export function request(i, previous) {
  return { previous, requestId: 'step-' + i, nonce: (70 + i).toString().repeat(32),
    timestamp: time(i), expiresAt: time(i, '10') }
}

export async function closure(trust, state, i) {
  const { event, grantDigest, findingGrounds, recoveryAuthority, ...base } = state.body
  return envelope({ ...base, ...request(i, state.recordId), previousDigest: state.recordDigest,
    actor: trust.issuer, op: 'RETIRE', status: 'archived', units: 0, destinationScript: '', carrierSatoshis: 0,
    feeLimitSatoshis: base.format === format(8) ? 100 : 15,
    event: { eventFormat: 'dpp-event@1', changeReason: 'profile:voluntary-closure' } })
}

// Separate BRC-29 payments for the one-satoshi edition. The operator has
// only the public key of the holder. Each change key belongs to the wallet.
export async function funding(call, holder, trust, headers, buyer, to, correction = false) {
  const tag = n => Utils.toBase64(Array(16).fill(n))
  const inputs = []
  const outputs = []
  const amounts = correction ? [12, 8, 3, 7, 8] : [12, 3, 7, 8]
  for (const [i, satoshis] of amounts.entries()) {
    const prefix = tag(20), suffix = tag(21 + i)
    const { publicKey } = await wallet.getPublicKey({ protocolID: [2, '3241645161d8'],
      keyID: prefix + ' ' + suffix, counterparty: i === amounts.length - 1 ? to : holder })
    const lockingScript = new P2PKH().lock(PublicKey.fromString(publicKey).toHash())
    outputs.push({ satoshis, lockingScript })
    inputs.push({ prefix, suffix, index: i, sender: trust.issuer })
  }
  const parent = new Transaction(1, [], [{ satoshis: 130, lockingScript: new P2PKH().lock(senderSpend.toPublicKey().toHash()) }])
  const payment = proposedSpend({ tx: parent, index: 0 }, senderSpend, outputs)
  await payment.sign()
  headers.include(payment, 899900)
  const txid = payment.id('hex')
  trust.fundingTransactions = { [txid]: payment.toHex() }
  const deposit = inputs.map(c => ({ ...c, txid, beef: payment.toBEEF() }))
  const payments = {}, incoming = {}
  for (const [index, coin] of deposit.entries()) {
    const i = index + 1, coins = [coin]
    const name = 'step-' + i
    const change = { sender: 'self', prefix: tag(30), suffix: tag(30 + i) }
    const device = i === amounts.length ? buyer : call
    trust.feeTerms[name] = { miningFee, changeScript: await device('paymentLock', change) }
    if (i === amounts.length - 1) coins.unshift({ ...payments['step-1'].change, index: 1, changeFrom: 'step-1' })
    const owned = i === amounts.length ? incoming : payments
    owned[name] = { coins, change }
  }
  return { payments, incoming }
}
const expected = {
  1: ['ISSUE', 'TRANSFER', 'hold', 'release', 'RETIRE'],
  2: ['ISSUE', 'TRANSFER', 'hold', 'correction', 'release', 'RETIRE'],
  3: ['ISSUE', 'TRANSFER', 'hold', 'invalidation', 'invalidation-reversal', 'release', 'release', 'RETIRE'],
  4: ['ISSUE', 'hold', 'release', 'RETIRE'],
  5: ['ISSUE', 'hold', 'release', 'profile:managed-exit'],
  6: ['ISSUE', 'hold', 'correction', 'release', 'RETIRE'],
  7: ['ISSUE', 'hold', 'invalidation', 'invalidation-reversal', 'recovery', 'release', 'release', 'RETIRE'],
  8: ['ISSUE', 'hold', 'release', 'TRANSFER', 'RETIRE'],
  evidence: ['ISSUE', 'hold', 'release', 'TRANSFER'],
  model: ['ISSUE', 'hold', 'correction', 'release', 'TRANSFER', 'RETIRE'],
  operator: ['ISSUE', 'hold', 'release'],
}

export function verifySequence({ version, role, states, assetId, reviews, refusals }) {
  const sequence = expected[['operator', 'model', 'evidence'].includes(role) ? role : version]
  assert.deepEqual(states.map(s => s.op === 'RETIRE' ? s.op : s.reason ?? s.op), sequence)
  assert.equal(states[0].recordId.replace(':', '_'), assetId)
  assert.equal(new Set(states.map(s => s.recordId)).size, states.length)
  const signed = reviews.filter(p => ['update', 'spend', 'retire'].includes(p.operation) && p.answer === 'approve')
  assert.equal(signed.length, states.length - (version < 4 ? 2 : 1))
  const seen = new Set()
  for (const spend of signed) {
    assert(!seen.has(spend.recordId))
    seen.add(spend.recordId)
    const index = states.findIndex(s => s.recordId === spend.recordId)
    assert(index >= 0)
    const successor = states[index + 1]
    assert.equal(successor.op, spend.action)
    assert.equal(successor.reason ?? null, spend.reason)
    if (version === 8) assert.equal(successor.payment.feeSatoshis, spend.feeSatoshis)
  }
  assert(refusals.length > 0)
  return sequence
}
