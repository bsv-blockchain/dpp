import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { ProtoWallet } from '@bsv/sdk'
import { jcsBytes } from '@bsv/dpp-credentials/epcis-lifecycle'
import { digest } from '../../../../packages/dpp-protocol/oneColor/record.ts'
import { publicManifest, grantInspection } from '../../../../packages/dpp-protocol/experimental/oneColor/handover.ts'
import { identity, publisher } from '../../../../packages/dpp-protocol/test/oneColor/bicycle.ts'
import { workshop } from './workshop.mjs'
import { keeper } from '../../../../packages/dpp-protocol/test/oneColor/inspection.ts'
import { photo } from '../../../../packages/dpp-protocol/test/oneColor/photos.ts'

const require = createRequire(import.meta.url)
const profile = name => readFileSync(require.resolve('@bsv/dpp-profiles/' + name))

// The keeper issues a separate permit for each exact transfer. Only public
// material is covered by the publisher's inventory.
export async function deliver(trust, sites, inspection, route, cutoff) {
  const { evidence } = inspection
  const tip = route.report.history.at(-1)
  const files = new Map([
    ['history.json', Uint8Array.from(jcsBytes({ transactions: route.history }))],
    ['proofs.json', Uint8Array.from(jcsBytes(sites.proofs))],
    ['inspection/claim.json', evidence.claim], ['inspection/source.json', evidence.source],
    ['inspection/anchor.hex', Buffer.from(evidence.anchor)], ['inspection/anchor.proof', Buffer.from(evidence.proof)],
    ['profiles/general.json', profile('manifests/general@2.json')],
    ['profiles/public.schema.json', profile('generated/payload-schema/general@2.public.schema.json')],
    ['images/product-v1.webp', photo('bicycle')], ['images/promotion.webp', photo('randonneur')],
  ])
  const expected = { passport: trust, exporter: identity(publisher), inspection: inspection.policy,
    transfer: tip.recordId, grantor: identity(keeper), cutoff, photoVersion: 1 }
  const manifest = await publicManifest(files, expected, new ProtoWallet(publisher), { headers: sites.headers })
  files.set('manifest.json', manifest)
  const policy = { ...expected, manifestDigest: digest(Array.from(manifest)) }
  const { note, closeUp } = await workshop()
  const grant = await grantInspection({ assetId: trust.assetId, transfer: tip.recordId,
    recipient: tip.body.controller, claimDigest: digest(Array.from(evidence.claim)) },
  { note, photo: closeUp }, identity(keeper), cutoff, '2026-12-20T12:15:00.000Z', new ProtoWallet(keeper))
  return { policy, files, grant }
}
