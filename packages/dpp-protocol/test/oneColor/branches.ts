import { LockingScript } from '@bsv/sdk'
import { OneColor } from '@bsv/templates'
import { canonicalJson } from '../../src/canonicalJson.js'
import type { Body, RecordEnvelope } from '../../experimental/oneColor/record.js'
import { bicycle, envelope, makeExample, proposedSpend, receiverSpend, recordScript, senderSpend } from './bicycle.js'

type Journey = Awaited<ReturnType<typeof makeExample>>

/** Spend the same real parent with a freshly signed alternative. No mutation
 * of the accepted path, its signatures or its transaction IDs. */
export async function alternative(
  journey: Journey, offset: number, script: LockingScript, change = 0,
) {
  const parent = journey.points[offset - 1] ?? journey.funding
  const original = journey.points[offset]
  const outputs = original.tx.outputs.map(({ lockingScript, satoshis }, i) => ({
    lockingScript: i === original.index ? script : lockingScript,
    satoshis: satoshis! + (i === original.index ? 0 : change),
  }))
  const tx = proposedSpend(parent, offset === 4 ? receiverSpend : senderSpend, outputs)
  await tx.sign()
  return tx.toHex()
}

export async function signedAlternative(journey: Journey, offset: number, edit: Partial<Body>,
  sign: (body: Body) => Promise<RecordEnvelope> = envelope) {
  const record = await sign({ ...journey.records[offset].body, ...edit })
  return alternative(journey, offset, recordScript(record))
}

export async function branches(journey: Journey) {
  const { points, example: { trust } } = journey
  const change = LockingScript.fromHex(trust.destinations[trust.issuer])
  const tokenOnly = OneColor.lockRemainder(trust.assetId, 1n, change)
  const burn = proposedSpend(points[3], receiverSpend, [points[4].tx.outputs[0] as { lockingScript: LockingScript, satoshis: number }])
  await burn.sign()
  return {
    tokenOnly: await alternative(journey, 1, tokenOnly),
    differentItem: await signedAlternative(journey, 1, {
      publicJSON: canonicalJson({ ...bicycle, serialNumber: 'BIKE-02' }),
    }),
    accidentalBurn: burn.toHex(),
  }
}
