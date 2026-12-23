import { ProtoWallet, Utils } from '@bsv/sdk'
import { signGeneralCorrection, type CorrectionRequest } from '../../experimental/oneColor/correction.js'
import { CORRECTION_FORMAT, FORMAT, publisherProof } from '../../experimental/oneColor/record.js'
import { bicycle, issuer, publisher, sign } from './bicycle.js'
import { reply, sandbox } from './recovery.js'
import { transferred, time } from './walletJourney.js'

export const updatedCare = bicycle.careNote

export async function correctionFlow(origin: string, corrections = true) {
  return transferred(origin, corrections ? CORRECTION_FORMAT : FORMAT)
}

type Flow = Awaited<ReturnType<typeof correctionFlow>>

export function request(f: Flow, change?: Partial<CorrectionRequest>): CorrectionRequest {
  const i = f.history.length
  return {
    previous: f.provider.current.id('hex') + ':0', careNote: updatedCare, fee: 50,
    timestamp: time(i), expiresAt: time(i, '10'), requestId: 'correct-' + i, nonce: 'a' + i + 'ab'.repeat(31),
    ...change,
  }
}

export async function correct(f: Flow, change?: Partial<CorrectionRequest>) {
  const proposal = await signGeneralCorrection(
    f.history, f.pins, f.receipts, request(f, change), new ProtoWallet(issuer), time(f.history.length, '05'),
  )
  const publisherSignature = await sign(publisher, publisherProof(proposal.body, proposal.actorSignature))
  const record = { ...proposal, publisherSignature }
  const pending = await f.prepareRecord(f.history.length, record).create()
  const draft = {
    trust: f.pins, history: [...f.history], acceptances: [...f.receipts],
    unsigned: pending.unsigned, custody: f.next.custody,
  }
  return { record, pending, draft }
}

export async function exercise(origin: string) {
  const f = await correctionFlow(origin)
  const { recipientHost, history, receipts, pins } = f
  await (await (await f.prepare(2)).create()).release()
  recipientHost.facts.history = [...history]
  const { pending, draft } = await correct(f, { target: f.tx.id('hex') + ':0' })
  const trial = sandbox()
  try {
    trial.clock.time = recipientHost.time
    const writer = trial.open()
    const { key } = writer.reserve(draft)
    const point = writer.status(key).point
    writer.observe(key, point, { a: reply(point, trial.clock.time), b: 'offline' })
    await writer.sign(key, async () => Utils.toHex((await pending.release()).toAtomicBEEF()))
  } finally {
    trial.dispose()
  }
  const review = recipientHost.prompts.at(-1)!
  for (const i of [3, 4] as const) {
    recipientHost.facts.history = [...history]
    const action = await (await f.prepare(i)).create()
    await action.release()
  }
  const fixture = { trust: pins, transactions: history, acceptances: Object.fromEntries(receipts) }
  return { fixture, review }
}
