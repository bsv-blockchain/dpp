import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { ProtoWallet, Transaction } from '@bsv/sdk'
import { jcsBytes } from '@bsv/dpp-credentials/epcis-lifecycle'
import { digest } from '../../oneColor/record.js'
import { photoPath, optionalPhoto, type Recipient } from '../../oneColor/handover.js'
import { grantInspection, publicManifest } from '../../experimental/oneColor/handover.js'
import { issuer, identity, publisher } from './bicycle.js'
import { branch, funded, inspected, keeper, states } from './inspection.js'
import { photo } from './photos.js'

const require = createRequire(import.meta.url)
const profile = (file: string) => readFileSync(require.resolve('@bsv/dpp-profiles/' + file))
const json = (value: unknown) => Uint8Array.from(jcsBytes(value))
export const checkedAt = '2026-12-19T12:30:00.000Z'
export const note = 'Workshop reading 12. The rear wheel ran true on the inspection stand.'

export async function handover(version = 1) {
  const { policy: inspection, evidence, headers } = await inspected()
  const { transactions, fundingTransactions, acceptances } = branch
  const proofs = transactions.map((hex, i) => headers.include(Transaction.fromHex(hex), [900000, 900001, 900020, 900030][i]))
  const files = new Map<string, Uint8Array>([
    ['history.json', json({ transactions, fundingTransactions })],
    ['proofs.json', json(proofs)],
    ['inspection/claim.json', evidence.claim],
    ['inspection/source.json', evidence.source],
    ['inspection/anchor.hex', Buffer.from(evidence.anchor)],
    ['inspection/anchor.proof', Buffer.from(evidence.proof)],
    ['profiles/general.json', profile('manifests/general@2.json')],
    ['profiles/public.schema.json', profile('generated/payload-schema/general@2.public.schema.json')],
    [photoPath(version), photo(version === 1 ? 'bicycle' : 'randonneur')],
    [optionalPhoto, photo('randonneur')],
  ])
  const target = states[3]
  const expected = {
    passport: funded.trust, inspection, transfer: target.recordId, exporter: identity(publisher), grantor: identity(keeper),
    cutoff: '2026-12-19T12:20:00.000Z', photoVersion: version,
  }
  const manifest = await publicManifest(files, expected, new ProtoWallet(publisher), { headers })
  files.set('manifest.json', manifest)
  const policy = { ...expected, manifestDigest: digest(Array.from(manifest)) }
  const scope = {
    assetId: funded.trust.assetId, transfer: target.recordId, recipient: target.body.controller,
    claimDigest: digest(Array.from(evidence.claim)),
  }
  const grant = await grantInspection(scope, { note, photo: photo('wheelset') }, identity(keeper),
    '2026-12-19T12:15:00.000Z', '2026-12-20T12:15:00.000Z', new ProtoWallet(keeper))
  const recipient: Recipient = { wallet: new ProtoWallet(issuer), grant, entitled: async () => 'allow' }
  return { policy, files, options: { headers, verifiedAt: checkedAt, acceptances, recipient } }
}
