import { ProtoWallet, Utils } from '@bsv/sdk'
import { signGeneralDecision, type Decision, type DecisionRequest } from '../../experimental/oneColor/issuerUpdate.js'
import { FINDING_FORMAT, publisherProof, type RecordEnvelope } from '../../oneColor/record.js'
import type { WalletReview } from '../../experimental/oneColor/walletReview.js'
import { issuer, publisher, sign } from './bicycle.js'
import { publish, reply, sandbox } from './recovery.js'
import { time, transferred } from './walletJourney.js'

type Flow = Awaited<ReturnType<typeof transferred>>
export const point = (f: Flow) => f.provider.current.id('hex') + ':0'

export function request(f: Flow, decision: Decision): DecisionRequest {
  const i = f.history.length
  return {
    previous: point(f), fee: 15, timestamp: time(i), expiresAt: time(i, '10'),
    requestId: 'decision-' + i, nonce: i.toString(16).padStart(2, '0').repeat(32),
    ...decision,
  }
}

export async function decide(f: Flow, decision: Decision): Promise<RecordEnvelope> {
  const proposal = await signGeneralDecision(
    f.history, f.pins, f.receipts, request(f, decision), new ProtoWallet(issuer), time(f.history.length, '05'),
  )
  const publisherSignature = await sign(publisher, publisherProof(proposal.body, proposal.actorSignature))
  return { ...proposal, publisherSignature }
}

export const duplicate = { changeReason: 'invalidation', grounds: 'duplicate-issuance' } as const
export const mismatch = { changeReason: 'invalidation', grounds: 'subject-mismatch' } as const
export const reverse = (target: string, grounds = 'duplicate-ruled-out') =>
  ({ changeReason: 'invalidation-reversal', target, grounds } as const)
export const release = (target: string) => ({ changeReason: 'release', target } as const)

export async function applyDecision(f: Flow, decision: Decision) {
  const pending = await f.prepareRecord(f.history.length, await decide(f, decision)).create()
  await pending.release()
  f.recipientHost.facts.history = [...f.history]
  return point(f)
}

/** Run all seven updates through one journal. Network and overlay answers
 * are simulated, the signatures and transaction bytes are real. */
export async function exerciseFindings(origin: string) {
  const f = await transferred(origin, FINDING_FORMAT)
  const { history, pins, receipts, recipientHost } = f
  const trial = sandbox()
  const reviews: Readonly<WalletReview>[] = []
  try {
    const writer = trial.open()
    async function update(plan: ReturnType<typeof f.prepareRecord>) {
      const pending = await plan.create()
      trial.clock.time = recipientHost.time
      const { key } = writer.reserve({
        trust: pins, history: [...history], acceptances: [...receipts],
        unsigned: pending.unsigned, custody: f.next.custody,
      })
      const input = point(f)
      writer.observe(key, input, { a: reply(input, trial.clock.time), b: 'offline' })
      await writer.sign(key, async () => Utils.toHex((await pending.release()).toAtomicBEEF()))
      publish(writer, key)
      recipientHost.facts.history = [...history]
      reviews.push(recipientHost.prompts.at(-1)!)
      return point(f)
    }
    async function decision(action: Decision) {
      return update(f.prepareRecord(history.length, await decide(f, action)))
    }
    await update(await f.prepare(2))
    const first = await decision(duplicate)
    const second = await decision(mismatch)
    await decision(reverse(first))
    const review = await decision(reverse(second, 'subject-confirmed'))
    await decision(release(review))
    await update(await f.prepare(3))
  } finally {
    trial.dispose()
  }
  return { fixture: { trust: pins, transactions: history, acceptances: Object.fromEntries(receipts) }, reviews }
}
