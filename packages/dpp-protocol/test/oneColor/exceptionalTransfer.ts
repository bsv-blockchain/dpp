import { ProtoWallet, Transaction, Utils } from '@bsv/sdk'
import { generalItem } from '../../oneColor/general.js'
import { readHistory } from '../../oneColor/reader.js'
import { publisherProof, RECOVERY_FORMAT, type RecordEnvelope } from '../../oneColor/record.js'
import { approveRecoveryTransfer, signRecoveryInstruction } from '../../experimental/oneColor/exceptionalTransfer.js'
import { signInheritedRelease } from '../../experimental/oneColor/issuerUpdate.js'
import { identity, publisher, receiver, recordScript, sign } from './bicycle.js'
import { applyDecision, decide, duplicate, point, release, reverse } from './findings.js'
// Reuse fictional test identities. Neither role has a prior appointment on BIKE-11.
import { custodian as incoming } from './managed.js'
import { observer as authority } from './delegation.js'
import { publish, reply, sandbox } from './recovery.js'
import { TestHost, testWallet, web } from './walletHarness.js'
import { action, destination, time, transferred } from './walletJourney.js'

export { incoming, authority }
export const pin = identity(authority)
export const recipient = identity(incoming)

export async function counterSign(proposal: Omit<RecordEnvelope, 'publisherSignature'>) {
  const { body, actorSignature, recoverySignature } = proposal
  const publisherSignature = await sign(publisher, publisherProof(body, actorSignature, recoverySignature))
  return { ...proposal, publisherSignature }
}

export async function exceptionalFlow(origin = web, stage: 'active' | 'hold' | 'invalid' | 'review' = 'review',
  protectedDigest?: string) {
  const f = await transferred(origin, RECOVERY_FORMAT, protectedDigest)
  const { history, receipts, recipientHost: outgoingHost, provider, assetId } = f
  const next = await destination(assetId, recipient, receiver)
  const pins = Object.assign(f.pins, {
    recoveryAuthority: pin, destinations: { ...f.pins.destinations, [recipient]: next.script },
  })
  const facts = () => ({ history: [...history], acceptances: structuredClone(receipts), trust: structuredClone(pins) })
  outgoingHost.facts = facts()
  if (stage !== 'active') await (await (await f.prepare(2)).create()).release()
  outgoingHost.facts = facts()
  if (stage === 'invalid' || stage === 'review') {
    const finding = await applyDecision(f, duplicate)
    if (stage === 'review') await applyDecision(f, reverse(finding))
  }
  const current = () => readHistory(history, pins, generalItem, receipts).history.at(-1)!
  const i = history.length
  const request = {
    recipient, holds: [...current().holds], previous: point(f), fee: 15, requestId: 'recovery-' + i,
    nonce: 'bc'.repeat(32), timestamp: time(i), expiresAt: time(i, '10'),
  }
  const sender = new ProtoWallet(receiver)
  const reviewer = new ProtoWallet(authority)
  const incomingHost = new TestHost(facts(), time(i, '05'), origin)
  const holder = testWallet(incoming, provider, incomingHost, origin)
  const instruct = () => signRecoveryInstruction(history, pins, receipts, request, sender, () => time(i, '01'))
  const approve = async () => {
    const instruction = await instruct()
    return counterSign(await approveRecoveryTransfer(history, structuredClone(pins), receipts, request, instruction,
      reviewer, () => time(i, '03')))
  }
  async function prepare() {
    const record = await approve()
    const pending = await f.prepareRecord(i, record).create()
    const accept = () => pending.accept(incomingHost, incoming, next.custody)
    const draft = () => ({
      trust: structuredClone(pins), history: [...history], acceptances: [...receipts],
      unsigned: pending.unsigned, custody: next.custody,
    })
    const spend = async () => Utils.toHex((await pending.release()).toAtomicBEEF())
    const receive = () => holder.receive(provider.current, next.custody)
    return { ...pending, record, accept, draft, spend, receive }
  }

  async function releaseHold(record: RecordEnvelope) {
    incomingHost.time = time(history.length, '06')
    incomingHost.facts = facts()
    const { args } = action(record.body, [{
      satoshis: record.body.carrierSatoshis, lockingScript: recordScript(record).toHex(), outputDescription: 'Passport',
    }], provider.current, next.custody)
    const { signableTransaction } = await holder.client.createAction(args)
    if (!signableTransaction) throw new Error('Expected a pending wallet action')
    const result = await holder.client.signAction({ reference: signableTransaction.reference, spends: {}, options: { noSend: true } })
    provider.current = Transaction.fromAtomicBEEF(result.tx!)
    history.push(provider.current.toHex())
  }
  return { ...f, pins, current, request, sender, reviewer, outgoingHost, incomingHost, holder, prepareRecovery: prepare,
    instruct, approve, releaseHold, destination: next }
}

export async function exerciseRecoveryTransfer(origin: string) {
  const f = await exceptionalFlow(origin)
  const { history, receipts, pins, request, incomingHost, outgoingHost } = f
  const pending = await f.prepareRecovery()
  await pending.accept()
  const trial = sandbox()
  try {
    trial.clock.time = outgoingHost.time
    const writer = trial.open('desktop', undefined, () => pin)
    const { key } = writer.reserve(pending.draft())
    writer.observe(key, request.previous, { a: reply(request.previous, trial.clock.time), b: 'offline' })
    await writer.sign(key, pending.spend)
    publish(writer, key)
  } finally {
    trial.dispose()
  }
  await pending.receive()
  outgoingHost.available = false
  const [voluntary, review] = request.holds
  await f.releaseHold(await decide(f, release(review)))
  // The old controller signs just the original hold's release. The new
  // controller's wallet independently approves and spends the current input.
  const i = history.length
  const decision = await signInheritedRelease(history, pins, receipts, {
    target: voluntary, previous: point(f), requestId: 'release-' + i, nonce: 'bd'.repeat(32),
    timestamp: time(i), expiresAt: time(i, '10'), fee: 15,
  }, f.sender, time(i, '02'))
  await f.releaseHold(await counterSign(decision))
  return {
    fixture: { transactions: history, trust: pins, acceptances: Object.fromEntries(receipts) },
    sending: outgoingHost.prompts.at(-1)!, receiving: incomingHost.prompts, counts: f.holder.counts,
  }
}
