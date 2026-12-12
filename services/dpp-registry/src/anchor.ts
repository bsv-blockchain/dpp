import { isDeepStrictEqual } from 'node:util'
import {
  EPCIS_LIFECYCLE_REPRESENTATION, epcisLifecycleAnchorMetadata, parseEpcisLifecycleClaim,
} from '@bsv/dpp-credentials/epcis-lifecycle'
import {
  ATTESTATION_ANCHOR_PREFIX, LIFECYCLE_MEDIA_TYPE, LIFECYCLE_REPRESENTATION, RECORD_ID_PATTERN,
  assertSignedLifecycleClaim, buildAttestationAnchor, decodeAttestationAnchor, lifecycleClaimBytes,
  verifyLifecycleClaim, type AnchorMetadata, type AnchorSigner,
} from '@bsv/dpp-protocol'
import { PublicKey, Transaction } from '@bsv/sdk'
import type { Anchoring, SecuredClaim } from './model.js'
import { instant, MAX_SUBJECTS, Problem, readObject, sha256 } from './util.js'

const prefix = Buffer.from(ATTESTATION_ANCHOR_PREFIX)
export const MAX_TRANSACTION_BYTES = 2 * 1024 * 1024

// Reconstruct the expected outputs from signed bytes, independently of both
// the stored projection and the transaction supplied by the operator.
function metadata(claim: SecuredClaim, identity: string): AnchorMetadata[] {
  if (typeof identity !== 'string' || !/^0[23][0-9a-f]{64}$/.test(identity)) throw new Error('Invalid anchoring key')
  const digest = sha256(claim.securedBytes)
  let fields: AnchorMetadata[]
  let timestamp: string
  let tokenRecordId: string | undefined

  if (claim.representation === LIFECYCLE_REPRESENTATION) {
    const signed = readObject(Buffer.from(claim.securedBytes), 65_536)
    assertSignedLifecycleClaim(signed)
    if (!RECORD_ID_PATTERN.test(signed.recordId) || Number(signed.recordId.slice(65)) > 0xffff_ffff ||
        verifyLifecycleClaim(signed).signature !== 'verified' ||
        Buffer.from(lifecycleClaimBytes(signed)).toString('utf8') !== claim.securedBytes) {
      throw new Error('Invalid signed native claim')
    }
    timestamp = signed.timestamp
    tokenRecordId = signed.recordId
    fields = [{
      digest, attestationId: 'urn:sha256:' + digest, issuer: signed.issuer, subject: signed.passportId,
      attestationType: signed.eventType, representation: LIFECYCLE_REPRESENTATION,
      mediaType: LIFECYCLE_MEDIA_TYPE, anchoredBy: identity,
    }]
  } else if (claim.representation === EPCIS_LIFECYCLE_REPRESENTATION) {
    const signed = parseEpcisLifecycleClaim(claim.securedBytes)
    timestamp = signed.issuedAt
    fields = epcisLifecycleAnchorMetadata(signed, identity)
  } else throw new Error('Unsupported anchor representation')

  const first = fields[0]
  if (!first || fields.length > MAX_SUBJECTS || first.digest !== digest || digest !== claim.digest ||
      first.attestationId !== claim.attestationId || first.issuer !== claim.issuer ||
      first.attestationType !== claim.attestationType || first.mediaType !== claim.mediaType ||
      timestamp !== claim.timestamp || tokenRecordId !== claim.tokenRecordId ||
      !isDeepStrictEqual(fields.map(field => field.subject), claim.subjects)) {
    throw new Error('Anchor metadata does not match the secured claim')
  }
  return fields
}

/** Ask the delegated signer for scripts only. Funding and broadcast stay with the operator. */
export async function buildScripts(claim: SecuredClaim, identity: string, wallet: AnchorSigner) {
  const outputs: { subject: string, lockingScript: string }[] = []
  for (const field of metadata(claim, identity)) {
    const script = await buildAttestationAnchor(field, wallet)
    outputs.push({ subject: field.subject, lockingScript: script.toHex() })
  }
  return outputs
}

// Public keys used solely for checking previously signed transactions. A
// retained key confers no submit, sign or export authority.
export function assertAnchorKeys(value: unknown): asserts value is string[] {
  if (!Array.isArray(value) || value.length > 64 || new Set(value).size !== value.length)
    throw new Error('Expected up to 64 distinct historical anchor keys')
  for (const raw of value) {
    if (typeof raw !== 'string' || !/^0[23][0-9a-f]{64}$/.test(raw))
      throw new Error('Invalid historical anchor key')
    const key = PublicKey.fromString(raw)
    if (!key.validate() || key.toString() !== raw) throw new Error('Invalid historical anchor key')
  }
}

/** Verify the signed outputs. The broadcast time is an operator assertion, independent of inclusion. */
export function readAnchor(claim: SecuredClaim, rawTransaction: string, trustedKey: string, broadcastAt: string): Anchoring {
  if (typeof trustedKey !== 'string' || !/^0[23][0-9a-f]{64}$/.test(trustedKey)) throw new Error('Invalid anchoring key')
  return readTrustedAnchor(claim, rawTransaction, [trustedKey], broadcastAt)
}

export function readTrustedAnchor(
  claim: SecuredClaim, rawTransaction: string, trustedKeys: readonly string[], broadcastAt: string,
): Anchoring {
  if (typeof broadcastAt !== 'string') throw new Problem(400, 'time-invalid')
  instant(broadcastAt)
  if (typeof rawTransaction !== 'string' || !rawTransaction.length || rawTransaction.length % 2 ||
      rawTransaction.length > MAX_TRANSACTION_BYTES * 2 || /[^0-9a-f]/.test(rawTransaction)) {
    throw new Error('Expected bounded lowercase transaction hex')
  }
  const tx = Transaction.fromHex(rawTransaction)
  if (!tx.inputs.length || !tx.outputs.length) throw new Error('Expected transaction inputs and outputs')
  // Check what can be established without the previous outputs. A duplicate
  // spend or a coinbase input cannot fund an operator's ordinary transaction.
  const inputs = new Set<string>()
  for (const input of tx.inputs) {
    const outpoint = input.sourceTXID + ':' + input.sourceOutputIndex
    if (inputs.has(outpoint) || (input.sourceTXID === '0'.repeat(64) && input.sourceOutputIndex === 0xffff_ffff)) {
      throw new Error('Invalid funding input')
    }
    inputs.add(outpoint)
  }
  let expected: Map<string, AnchorMetadata> | undefined
  let identity: string | undefined
  const outputs: Anchoring['outputs'] = []
  for (const [outputIndex, { lockingScript }] of tx.outputs.entries()) {
    // Ignore change. A malformed extra anchor must never pass as change.
    const bytes = Buffer.from(lockingScript.toUint8Array())
    if (!bytes.includes(prefix)) continue
    if (bytes.length > 4096) throw new Error('Oversized anchor script')
    const decoded = decodeAttestationAnchor(lockingScript)
    if (!decoded) throw new Error('Invalid anchor script, locking key or signature')
    const { lockingKey, signature, ...actual } = decoded
    // Choose only among independently trusted keys. The first signed output
    // fixes the identity for every subject of this claim.
    if (!expected) {
      identity = actual.anchoredBy
      if (!trustedKeys.includes(identity)) throw new Error('Unexpected anchoring key')
      expected = new Map(metadata(claim, identity).map(field => [field.subject, field]))
    }
    if (!isDeepStrictEqual(actual, expected.get(actual.subject))) {
      throw new Error('Unexpected or duplicate anchor output')
    }
    expected.delete(actual.subject)
    outputs.push({ subject: actual.subject, outputIndex, lockingScript: bytes.toString('hex') })
  }
  if (!identity || !expected || expected.size) throw new Error('Missing subject anchor')
  return { recordId: tx.id('hex'), rawTransaction, outputs, anchoredBy: identity, broadcastAt }
}

export function checkAnchor(claim: SecuredClaim, anchor: Anchoring, trustedKey: string | readonly string[]): void {
  const keys = typeof trustedKey === 'string' ? [trustedKey] : trustedKey
  const derived = readTrustedAnchor(claim, anchor.rawTransaction, keys, anchor.broadcastAt)
  if (!isDeepStrictEqual(anchor, derived)) throw new Error('Anchor evidence differs from the transaction')
}
