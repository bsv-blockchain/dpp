import { Utils, type WalletInterface } from '@bsv/sdk'
import { jcsBytes, parseCanonicalJcs } from '@bsv/dpp-credentials/epcis-lifecycle'
import { digest, message, PROTOCOL, utc, verifies } from './record.js'

export type Access = 'granted' | 'denied' | 'unavailable' | 'failed'
export type EvidenceGrant = {
  permit: {
    format: 'dpp-inspection-grant@1'
    assetId: string
    transfer: string
    claimDigest: string
    recipient: string
    validFrom: string
    validUntil: string
    ciphertextDigest: string
  }
  ciphertext: string
  signature: string
}
export type Recipient = {
  wallet: Pick<WalletInterface, 'getPublicKey' | 'decrypt'>
  grant: EvidenceGrant
  // Current entitlement is a separate decision from possession of the token.
  entitled: (request: Readonly<EvidenceGrant['permit']>) => Promise<'allow' | 'deny' | 'unknown'>
}
export type RestrictedEvidence = { note: string, photo: Uint8Array }
export type GrantScope = Pick<EvidenceGrant['permit'], 'assetId' | 'transfer' | 'claimDigest' | 'recipient'>

export function permitProof(permit: EvidenceGrant['permit']) {
  return message('inspection-grant', 'grant ' + permit.claimDigest, jcsBytes(permit))
}

export const evidenceKey = (scope: GrantScope) => 'inspection ' + scope.transfer + ' ' + scope.claimDigest

// Only the bounded, lossy WebP container used in the fixtures. Decoding and
// display belong to a media viewer. Never infer a type from a file suffix.
export function webPhoto(data: Uint8Array) {
  if (data.length < 30 || data.length > 262144) return false
  const view = Buffer.from(data)
  return view.toString('latin1', 0, 4) === 'RIFF' && view.readUInt32LE(4) + 8 === data.length &&
    view.toString('latin1', 8, 16) === 'WEBPVP8 ' && 20 + view.readUInt32LE(16) + (view.readUInt32LE(16) % 2) === data.length &&
    view.toString('hex', 23, 26) === '9d012a'
}

export async function openGrant(
  scope: GrantScope, grantor: string, now: string, recipient: Recipient,
): Promise<{ access: Access, document?: RestrictedEvidence }> {
  const failed = { access: 'failed' } as const
  const denied = { access: 'denied' } as const
  let permit: EvidenceGrant['permit'], encrypted: number[]
  try {
    const { ciphertext, signature } = recipient.grant
    permit = Object.freeze({ ...recipient.grant.permit })
    if (Object.keys(permit).length !== 8 || permit.format !== 'dpp-inspection-grant@1' || permit.transfer !== scope.transfer ||
      permit.claimDigest !== scope.claimDigest || permit.assetId !== scope.assetId ||
      permit.recipient !== scope.recipient || !utc(permit.validFrom) || !utc(permit.validUntil) ||
      permit.validUntil <= permit.validFrom || typeof signature !== 'string' || !/^(?:[a-f0-9]{2}){1,72}$/.test(signature) ||
      !verifies(grantor, permitProof(permit), Uint8Array.from(Utils.toArray(signature, 'hex'))) ||
      typeof ciphertext !== 'string' || ciphertext.length > 800000 || !/^[a-f0-9]+$/.test(ciphertext) ||
      ciphertext.length % 2 !== 0) return failed
    encrypted = Utils.toArray(ciphertext, 'hex')
    if (digest(encrypted) !== permit.ciphertextDigest) return failed
    if (!utc(now) || now < permit.validFrom || now >= permit.validUntil) return denied
  } catch { return failed }
  try {
    const { publicKey } = await recipient.wallet.getPublicKey({ identityKey: true })
    if (publicKey !== scope.recipient) return denied
    const decision = await recipient.entitled(permit)
    if (decision !== 'allow') return { access: decision === 'deny' ? 'denied' : 'unavailable' }
  } catch { return { access: 'unavailable' } }
  try {
    const { plaintext } = await recipient.wallet.decrypt({
      protocolID: PROTOCOL, counterparty: grantor, keyID: evidenceKey(scope), ciphertext: encrypted,
    })
    const data = parseCanonicalJcs(plaintext, { maxBytes: 400000, maxDepth: 4 }) as Record<string, unknown>
    if (Object.keys(data).length !== 5 || data.format !== 'dpp-inspection-document@1' ||
      data.claimDigest !== scope.claimDigest || typeof data.note !== 'string' || !data.note.trim() ||
      data.note.length > 2048 || data.mediaType !== 'image/webp' || typeof data.photo !== 'string') return failed
    const photo = Buffer.from(data.photo, 'base64')
    if (!webPhoto(photo) || photo.toString('base64') !== data.photo) return failed
    return { access: 'granted', document: { note: data.note, photo } }
  } catch { return failed }
}
