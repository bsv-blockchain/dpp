// Recreate the portable refusal inputs against the fixed BIKE-01 parent.
// Only the signed alternatives go in the public reproduction materials.
import { readFileSync } from 'node:fs'
import { LockingScript } from '@bsv/sdk'
import { OneColor } from '@bsv/templates'
import { canonicalJson } from '../../src/canonicalJson.js'
import { livePayload } from '../../oneColor/transaction.js'
import { type Body } from '../../oneColor/record.js'
import { bicycle, envelope, identity, makeExample, receiver } from './bicycle.js'
import { alternative, signedAlternative } from './branches.js'

export async function signedAlternatives() {
  const example = await makeExample(JSON.parse(readFileSync(new URL('./holder.json', import.meta.url), 'utf8')))
  const hold = example.records[1]
  const prefix = (units: bigint, data = livePayload(hold)) => alternative(example, 1,
    OneColor.lockRemainder(example.example.trust.assetId, units,
      LockingScript.fromHex(hold.body.destinationScript), data))
  return {
    malformedPayload: await prefix(1n, [0xa1]),
    extraUnit: await prefix(2n),
    mintAuthority: await prefix(0n),
    unsupportedVersion: await signedAlternative(example, 1, { format: 'dpp-1color@9' as Body['format'] }),
    unsupportedEdition: await signedAlternative(example, 1, { profile: 'general@1' }),
    unauthorisedActor: await signedAlternative(example, 1, { actor: identity(receiver) }, body => envelope(body, receiver)),
    badPublisher: await signedAlternative(example, 1, {}, body => envelope(body, undefined, receiver)),
    privateField: await signedAlternative(example, 1, {
      publicJSON: canonicalJson({ ...bicycle, provenance: 'Withheld test value' }),
    }),
  }
}
