// Modified for the DPP app General Mainnet pilot.
// Shared by the direct General v4 host and the receiving wallet. This
// supplements history, spend, signature, funding and destination checks.
import { PublicKey, Utils } from '@bsv/sdk'
import { decodeStrictCbor, encodeStrictCbor } from '@bsv/templates'
import { canonicalJson } from '../src/canonicalJson.js'
import { directStep, intentFrom, type DirectStep, type Previous } from './direct.js'
import { isPilotBranch, validPilotCorrection } from './mainnetSample.js'
import { readGeneralScope } from './generalScope.js'
import { livePayload } from './transaction.js'
import { actorProof, check, digest, DIRECT_FORMAT, isMap, pilotBody, PROCESSOR, publisherProof, verifies, type ProofBody } from './record.js'

export const generalManifest = '70bbcaa8d145dd8928dcc61fc5e44343784c97d71783695e2b46cf91531b1c7d'
export type DirectPermission = 'issue' | 'accept' | 'offer' | 'endorse' | 'spend' | 'retire'
type Network = 'test' | 'main'

// BRC-100 exposes no generic acknowledgement of an installed DPP handler.
// This is a minimum for a connected signing adapter, never certification.
export function checkSigningAdapter(wallet: object) {
  for (const method of ['getNetwork', 'getHeaderForHeight', 'getPublicKey', 'createSignature']) {
    check(typeof Reflect.get(wallet, method) === 'function', 'unsupported-wallet')
  }
}

export function checkDirectProfile(body: ProofBody, network: Network) {
  // Use the same strict decoder as the history reader, including exact req,
  // no extra roles and no fallback to unprofiled 1Color processing.
  pilotBody(decodeStrictCbor(encodeStrictCbor(body)), network)
  check(body.format === DIRECT_FORMAT && body.profile === 'general@2' &&
    body.profileDigest === generalManifest && body.outputIndex === 0, 'unsupported-direct-profile')
  const keys = [body.controller, body.issuer, body.publisher]
  check(new Set(keys).size === 3 && keys.every(k => /^0[23][0-9a-f]{64}$/.test(k) &&
    PublicKey.fromString(k).toString() === k), 'bad-identities')
  const product = JSON.parse(body.publicJSON)
  check(canonicalJson(product) === body.publicJSON, 'bad-product')
  // Older Testnet model fixtures predate the GS1 catalogue binding.
  if (body.subject.startsWith('lot:') || (body.subject.startsWith('model:') &&
      (network === 'main' || body.passportId.includes('/01/')))) {
    check(product.serialNumber === undefined, 'wrong-subject')
    readGeneralScope(network, body, product.modelIdentifier)
  }
  if (body.op === 'ISSUE') {
    check(body.actor === body.issuer && body.units === 1 && body.status === 'active' && !body.event &&
      body.carrierSatoshis > 0 && body.carrierSatoshis <= 500 && /^76a914[0-9a-f]{40}88ac$/.test(body.destinationScript), 'bad-direct-issue')
  }
}

// Require the exact deploy declaration or continuation envelope, including
// both signatures. A valid inner record cannot repair a stripped outer req.
export function checkDirectPayload(tip: Previous, payload: number[]) {
  const data = decodeStrictCbor(payload)
  const ext = isMap(data) && isMap(data.ext) && data.ext[PROCESSOR]
  check(ext && isMap(ext) && ext.actorSignature instanceof Uint8Array &&
    ext.publisherSignature instanceof Uint8Array, 'missing-signatures')
  const { body } = tip
  checkDirectProfile(body, body.network)
  const { actorSignature, publisherSignature } = ext
  const record = { body, actorSignature, publisherSignature }
  check(digest(encodeStrictCbor(record)) === tip.recordDigest &&
    Utils.toHex(livePayload(record)) === Utils.toHex(payload), 'changed-payload')
  check(verifies(body.actor, actorProof(body), actorSignature) &&
    verifies(body.publisher, publisherProof(body, actorSignature), publisherSignature), 'bad-signature')
}

/** Use a trusted clock, the wallet's own identity and a previously verified
 * predecessor. A review is deliberately not a reusable signing grant. */
export function reviewDirectPermission(input: {
  permission: DirectPermission, network: Network, identity: string, body: ProofBody, previous?: Previous, now: number
}) {
  const { permission, network, identity, body, previous, now } = input
  checkDirectProfile(body, network)
  const start = Date.parse(body.timestamp)
  const end = Date.parse(body.expiresAt)
  check(start <= now && now < end && end - start <= 600000, 'expired-review')
  check(body.feeLimitSatoshis <= 1000, 'unsafe-fee')
  if (body.op === 'ISSUE') {
    check(network !== 'main' || isPilotBranch(body), 'mainnet-pilot-item-required')
    check(!previous && (permission === 'issue' && identity === body.issuer ||
      permission === 'accept' && identity === body.controller), 'wrong-wallet-role')
  } else {
    check(previous && previous.body.timestamp < body.timestamp &&
      /^[0-9a-f]{64}:0$/.test(previous.recordId) && /^[0-9a-f]{64}$/.test(previous.recordDigest) &&
      /^[0-9a-f]{64}_0$/.test(previous.assetId), 'missing-history')
    checkDirectProfile(previous.body, network)
    const intent = intentFrom(body as DirectStep)
    if (network === 'main' && intent.change === 'correction') {
      check(validPilotCorrection(JSON.parse(previous.body.publicJSON), intent.careNote), 'mainnet-pilot-item-required')
    }
    const expected = directStep(previous, intent, body.feeLimitSatoshis)
    check(Utils.toHex(encodeStrictCbor(body)) === Utils.toHex(encodeStrictCbor(expected)), 'changed-transition')
    const holder = previous.body.controller
    check(permission === 'accept' && body.op === 'TRANSFER' && identity === body.controller ||
      permission === 'offer' && identity === holder && body.actor === holder ||
      permission === 'endorse' && identity === body.issuer && body.actor === body.issuer ||
      permission === 'spend' && identity === holder && body.op !== 'RETIRE' ||
      permission === 'retire' && identity === holder && body.op === 'RETIRE', 'wrong-wallet-role')
  }
  return {
    permission, network, identity, passportId: body.passportId, recipient: body.controller,
    operation: body.event?.changeReason ?? body.op, disclosure: body.publicJSON,
    feeLimitSatoshis: body.feeLimitSatoshis, irreversibleBurn: body.op === 'RETIRE',
    digest: digest(encodeStrictCbor({ permission, network, identity, body })),
  }
}
