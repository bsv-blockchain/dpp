import { Utils, type WalletInterface } from '@bsv/sdk'
import { EPCIS_LIFECYCLE_REPRESENTATION, jcsBytes } from '@bsv/dpp-credentials/epcis-lifecycle'
import {
  EVIDENCE_PACKAGE_FORMAT, EVIDENCE_PACKAGE_PROTOCOL, EVIDENCE_PACKAGE_VERSION, evidencePackageSigner,
  inventoryEntry, signEvidenceManifest,
} from '../../src/evidencePackage.js'
import { readGeneralPassport } from '../../oneColor/index.js'
import { generalItem, publicSchemaDigest } from '../../oneColor/general.js'
import type { Verifier } from '../../oneColor/inspection.js'
import { inclusion, inspectFiles, inventory, policyId, readBranch, type HandoverPolicy } from '../../oneColor/handover.js'
import {
  evidenceKey, permitProof, webPhoto, type EvidenceGrant, type GrantScope, type RestrictedEvidence,
} from '../../oneColor/evidenceGrant.js'
import { check, digest, PROTOCOL, utc } from './record.js'

type Signer = Pick<WalletInterface, 'getPublicKey' | 'createSignature'>

/** Check the public files before requesting the exporter's signature. */
export async function publicManifest(
  files: ReadonlyMap<string, Uint8Array>, expected: Omit<HandoverPolicy, 'manifestDigest'>, wallet: Signer,
  verifier: Verifier,
) {
  const { passport, exporter, transfer, cutoff, photoVersion } = expected
  const { passportId, assetId } = passport
  const contents = new Map<string, number[]>()
  const items = Object.entries(inventory(photoVersion)).map(([path, [category, type]]) => {
    const data = files.get(path)
    check(data && data.length <= 524288 && (type !== 'image/webp' || webPhoto(data)), 'missing-evidence')
    const bytes = Array.from(data)
    contents.set(path, bytes)
    return inventoryEntry(path, category, type, bytes,
      path === 'inspection/claim.json' ? { representation: EPCIS_LIFECYCLE_REPRESENTATION } : {})
  })
  check(files.size === items.length && utc(cutoff) && Number.isSafeInteger(photoVersion) && photoVersion > 0,
    'invalid-inventory')
  check(digest(contents.get('profiles/general.json')!) === generalItem.manifestDigest &&
    digest(contents.get('profiles/public.schema.json')!) === publicSchemaDigest, 'invalid-profile')
  const branch = readBranch(contents.get('history.json')!)
  const history = readGeneralPassport(branch.transactions, passport, {}, undefined, branch.fundingTransactions)
  const tip = history.history.at(-1)
  check(!history.refusal && tip?.recordId === transfer && tip.body.op === 'TRANSFER' &&
    tip.body.status === 'active' && tip.body.timestamp <= cutoff, 'invalid-transfer')
  check(await inclusion(branch.transactions, contents.get('proofs.json'), verifier.headers) === 'verified', 'invalid-proofs')
  const observation = await inspectFiles(branch, expected, contents, verifier)
  check(observation.outcome === 'verified', 'invalid-inspection')
  check((await wallet.getPublicKey({ identityKey: true })).publicKey === exporter, 'wrong-exporter')
  const manifest = await signEvidenceManifest({
    format: EVIDENCE_PACKAGE_FORMAT, version: EVIDENCE_PACKAGE_VERSION, passportId,
    genesis: { txid: assetId.split('_')[0], outputIndex: 0 },
    selectedTip: { txid: transfer.split(':')[0], outputIndex: 0 },
    exportedAt: cutoff, exporter: { id: exporter, role: 'writer' }, profiles: ['general@2'], policyId,
    disclosure: { scope: 'public', recoveryBackup: false },
    completeness: {
      snapshots: [{ source: 'holder-copy', snapshotId: transfer, completeForSnapshot: true, scope: 'public' }],
      withheld: [], absent: [],
    },
    sources: [], inventory: items,
    signature: { suite: 'bsv-ecdsa-der', signer: evidencePackageSigner(exporter, passportId) },
  }, {
    async sign(data) {
      const { signature } = await wallet.createSignature({
        data, protocolID: EVIDENCE_PACKAGE_PROTOCOL, keyID: passportId, counterparty: 'anyone',
      })
      return signature
    },
  })
  return Uint8Array.from(jcsBytes(manifest))
}

/** Call only after a separate, authenticated decision to share with this
 * recipient. The keeper's signature binds the ciphertext and access window. */
export async function grantInspection(
  scope: GrantScope, evidence: RestrictedEvidence, grantor: string, validFrom: string, validUntil: string,
  wallet: Signer & Pick<WalletInterface, 'encrypt'>,
): Promise<EvidenceGrant> {
  check(utc(validFrom) && utc(validUntil) && validFrom < validUntil, 'bad-grant-window')
  check(webPhoto(evidence.photo) && evidence.note.trim() && evidence.note.length <= 2048, 'bad-document')
  const target = { ...scope }
  const plaintext = jcsBytes({
    format: 'dpp-inspection-document@1', claimDigest: target.claimDigest,
    note: evidence.note, mediaType: 'image/webp', photo: Buffer.from(evidence.photo).toString('base64'),
  })
  check((await wallet.getPublicKey({ identityKey: true })).publicKey === grantor, 'wrong-grantor')
  const { ciphertext } = await wallet.encrypt({
    protocolID: PROTOCOL, counterparty: target.recipient, keyID: evidenceKey(target), plaintext,
  })
  const permit: EvidenceGrant['permit'] = {
    format: 'dpp-inspection-grant@1', ...target, validFrom, validUntil, ciphertextDigest: digest(ciphertext),
  }
  const { signature } = await wallet.createSignature({
    ...permitProof(permit), protocolID: PROTOCOL, counterparty: 'anyone',
  })
  return { permit, ciphertext: Utils.toHex(ciphertext), signature: Utils.toHex(signature) }
}
