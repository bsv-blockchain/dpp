import { PrivateKey, ProtoWallet, Utils } from '@bsv/sdk'
import { executionProof, grantDigest, type DelegationEvidence, type DelegationPolicy } from '../../oneColor/delegation.js'
import { DELEGATED_FORMAT, publisherProof } from '../../oneColor/record.js'
import { advanceStatus, appointCareDelegate, signGrantStatus } from '../../experimental/oneColor/delegation.js'
import { signDelegatedCorrection, type SigningWallet } from '../../experimental/oneColor/issuerUpdate.js'
import { identity, issuer, publisher, sign } from './bicycle.js'
import { correct, request } from './correction.js'
import { publish, reply, sandbox } from './recovery.js'
import { web } from './walletHarness.js'
import { time, transferred } from './walletJourney.js'

// Fictional identities used only in these offline signatures.
export const delegate = PrivateKey.fromHex('25'.repeat(32))
export const observer = PrivateKey.fromHex('26'.repeat(32))
export const proposedCare = 'Wipe the frame and dry it before storage.'
export const appointment = {
  delegate: identity(delegate), nonce: 'aa'.repeat(32), validFrom: time(3), validUntil: time(6),
}

export async function delegatedFlow(origin = web) {
  const f = await transferred(origin, DELEGATED_FORMAT)
  const { history, receipts, recipientHost: host } = f
  await (await (await f.prepare(2)).create()).release()
  host.facts.history = [...history]
  const delegation: DelegationPolicy = { observer: identity(observer), statusDigests: {}, maxAgeMs: 120_000 }
  const delegationEvidence: DelegationEvidence = { grants: {}, statuses: {}, executions: {} }
  const inputs = { delegation, delegationEvidence }
  const pins = Object.assign(f.pins, inputs)
  Object.assign(f.host.facts.trust, inputs)
  host.facts.trust = pins
  const issuing = new ProtoWallet(issuer)
  const grant = await appointCareDelegate(history, pins, receipts, appointment, issuing, time(2, '20'))
  const id = grantDigest(grant.statement)
  delegationEvidence.grants[id] = grant
  const status = (at: string, revokedAt: string | null = null) =>
    signGrantStatus(issuing, pins.issuer, grant, at, revokedAt)
  const update = async (at: string, revokedAt: string | null = null) =>
    advanceStatus(inputs, pins.issuer, await status(at, revokedAt))
  await update(time(3, '05'))
  const source = () => inputs
  const now = () => time(history.length, '05')
  const propose = (wallet: SigningWallet = new ProtoWallet(delegate), clock = now) =>
    signDelegatedCorrection(history, pins, receipts, request(f, { careNote: proposedCare }),
      wallet, { grantDigest: id, source, now: clock })

  async function prepare() {
    const { body, actorSignature } = await propose()
    const publisherSignature = await sign(publisher, publisherProof(body, actorSignature))
    const pending = await f.prepareRecord(history.length, { body, actorSignature, publisherSignature }).create()
    const draft = {
      trust: structuredClone(pins), history: [...history], acceptances: [...receipts],
      unsigned: pending.unsigned, custody: f.next.custody,
    }
    async function spend() {
      const tx = await pending.release()
      const recordId = tx.id('hex') + ':0'
      // The separately pinned witness observes approval and the resulting
      // signed output. No block time or transaction field supplies its clock.
      const statement = { recordId, grantDigest: id, approvedAt: time(3, '05'), spentAt: time(3, '06') }
      const signature = Utils.toHex(Array.from(await sign(observer, executionProof(statement))))
      delegationEvidence.executions[recordId] = { statement, signature }
      await update(statement.spentAt)
      host.facts.history = [...history]
      return Utils.toHex(tx.toAtomicBEEF())
    }
    return { pending, spend, draft, body }
  }
  return { ...f, pins, grant, id, inputs, status, update, propose, source, prepareCorrection: prepare }
}

export async function exerciseDelegation(origin: string) {
  const f = await delegatedFlow(origin)
  const { pins, recipientHost, history, receipts } = f
  const { draft, spend } = await f.prepareCorrection()
  const trial = sandbox()
  try {
    trial.clock.time = recipientHost.time
    const writer = trial.open('desktop', f.source)
    const { key } = writer.reserve(draft)
    const point = writer.status(key).point
    writer.observe(key, point, { a: reply(point, trial.clock.time), b: 'offline' })
    await writer.sign(key, spend)
    publish(writer, key)
  } finally {
    trial.dispose()
  }
  await f.update(time(4, '05'), time(4))
  // A withdrawn delegate cannot continue. The issuer retains its own
  // authority. Only the controller can release the independent hold.
  const { pending } = await correct(f, { careNote: 'Clean and dry the frame before storage.' })
  await pending.release()
  recipientHost.facts.history = [...history]
  await (await (await f.prepare(3, { carrierSatoshis: 100 })).create()).release()
  const { delegationEvidence, ...trust } = pins
  return {
    fixture: { transactions: history, trust, acceptances: Object.fromEntries(receipts), delegationEvidence },
    reviews: recipientHost.prompts, counts: f.recipient.counts,
  }
}
