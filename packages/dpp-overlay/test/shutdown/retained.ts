import { readFileSync } from 'node:fs'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { PrivateKey, ProtoWallet, type WalletProtocol } from '@bsv/sdk'
import { canonicalJson } from '@bsv/dpp-protocol'
import {
  acknowledgeRetention, assessRecovery, checkRetention, checkRetentionContinuity, retentionReceiptDigest,
  type ReadRetained, type RecoveryInventory, type RetentionCheckpoint, type RetentionReceipt,
} from '../../src/retention.js'
import { type EvidencePackageEnvelope } from '../../src/evidenceExport.js'
import { checkedAt, holderWallet, managedWallet, passportId, trust, type makeHistory } from './lifecycle.js'

const start = Date.parse(checkedAt)
const day = 86_400_000
const terms = { service: 'recovery.example', acknowledgedAt: start, renewBy: start + day,
  retainUntil: start + 365 * day, maximumRestoreMs: day, maximumLoss: 0 }
const seal = { protocolID: [2, 'dpp test receipt backup'] as WalletProtocol, keyID: passportId }
const json = (value: unknown) => Buffer.from(JSON.stringify(value))
const parse = (bytes: Buffer) => JSON.parse(bytes.toString())
type History = Awaited<ReturnType<typeof makeHistory>>

export function profileDocuments(product?: unknown) {
  return { product, operator: readFileSync(new URL('../../../dpp-profiles/manifests/operator/single-operator@1.json', import.meta.url), 'utf8'),
      custody: readFileSync(new URL('../../../../spec/managed-custody.md', import.meta.url), 'utf8') }
}

/** Before shutdown, retain the public envelope and separately protected material at the second operator. */
export async function retain(envelope: EvidencePackageEnvelope, history: History, directory: string, verify: VerifyHeld, product?: unknown) {
  const files = (category: string) => json(Object.fromEntries(envelope.manifest.inventory
    .filter(entry => entry.category === category).map(entry => [entry.path, envelope.files[entry.path]])))
  const { ciphertext } = await managedWallet.encrypt({
    ...seal, plaintext: [...json(history.custody.receipts)], counterparty: (await holderWallet.getPublicKey({ identityKey: true })).publicKey,
  })
  const bundles = {
    states: json({ manifest: envelope.manifest, reports: parse(files('reports')) }),
    transactions: files('transactions'), proofs: files('proofs'), status: files('status'),
    attachments: Buffer.from(history.notes), anchors: Buffer.from(history.anchor.toBEEF()), claims: Buffer.from(history.body),
    receipts: Buffer.from(ciphertext), protected: json({ ciphertext: history.custody.ciphertext, counterparty: history.custody.counterparty }),
    policies: json([trust.publisherPolicy.chain, trust.extension]), authority: json(trust.authority),
    profiles: json(profileDocuments(product)),
  }
  const inventory: RecoveryInventory = {
    passportId, source: trust.exporter, snapshot: envelope.manifest.completeness.snapshots[0].snapshotId, purpose: 'holder', exclusions: {},
    required: Object.fromEntries(Object.entries(bundles).map(([name, bytes]) => [name, {
      sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length,
    }])),
  }
  const original = join(directory, 'initial')
  const successor = join(directory, 'replacement')
  await mkdir(original, { mode: 0o700 })
  for (const [kind, bytes] of Object.entries(bundles)) {
    await writeFile(join(original, kind), bytes, { mode: 0o600, flag: 'wx' })
  }
  const ids = history.states.map(tx => tx.id('hex'))
  const receipts: RetentionReceipt[] = []
  const checkpoints: RetentionCheckpoint[] = []
  async function inspect(path: string, wallet: ProtoWallet, service: string, at: number, expiresAt: number) {
    const { read } = await readBack(path, inventory, verify, history.roots, ids)
    const receipt = await acknowledgeRetention(wallet, inventory,
      { ...terms, service, acknowledgedAt: at, renewBy: at + day }, read)
    const policy = {
      replica: (await wallet.getPublicKey({ identityKey: true })).publicKey, source: trust.exporter,
      independentlyAdministered: true, service, earliestReceipt: at, maximumRestoreMs: day, minimumUntil: terms.retainUntil,
    }
    if (!checkRetention(receipt, inventory, policy, at + 1, read).acknowledged) throw new Error('Untrusted replica')
    receipts.push(receipt)
    checkpoints.push({ receiptSha256: retentionReceiptDigest(receipt), policy, inspectedAt: at + 1, expiresAt })
  }
  // These deadlines and administrative roles are simulated. Readback, signatures and key changes are exercised.
  const replica = new ProtoWallet(product ? PrivateKey.fromRandom() : PrivateKey.fromHex('14'.repeat(32)))
  const replacement = new ProtoWallet(product ? PrivateKey.fromRandom() : PrivateKey.fromHex('18'.repeat(32)))
  await inspect(original, replica, terms.service, start, start + day)
  await inspect(original, replica, terms.service, start + day / 2, start + day + 1000)
  await cp(original, successor, { recursive: true, force: false, errorOnExist: true })
  await inspect(successor, replacement, 'replacement.example', start + day, start + 2 * day)
  await rm(original, { recursive: true })
  return { successor, inventory, receipts, checkpoints }
}

type Copy = Record<keyof RecoveryInventory['required'], Buffer>
export type VerifyHeld = (data: Awaited<ReturnType<typeof open>>, roots: History['roots'], ids: string[]) => Promise<void>

type Inspect = (envelope: EvidencePackageEnvelope, documents: unknown) => Promise<void>

async function open(copy: Copy, inspect?: Inspect) {
  if (canonicalJson(parse(copy.authority)) !== canonicalJson(trust.authority) ||
    canonicalJson(parse(copy.policies)) !== canonicalJson([trust.publisherPolicy.chain, trust.extension])) throw new Error('Untrusted archive')
  const { manifest, reports } = parse(copy.states)
  const envelope = { manifest, files: { ...reports, ...parse(copy.transactions), ...parse(copy.proofs), ...parse(copy.status) } }
  if (inspect) await inspect(envelope, parse(copy.profiles))
  const { counterparty, ciphertext } = parse(copy.protected)
  const { plaintext } = await holderWallet.decrypt({ ...seal, counterparty, ciphertext: [...copy.receipts] })
  const receipts: History['custody']['receipts'] = parse(Buffer.from(plaintext))
  return {
    envelope, custody: { receipts, ciphertext, counterparty } as History['custody'],
    anchorBeef: [...copy.anchors], body: copy.claims.toString(), notes: [...copy.attachments],
  }
}

// Keep the test's explicit refusal separate from an unexpected failure in the recovery callback.
export class ArchiveCheckError extends Error {}

async function loadCopy(path: string, inventory: RecoveryInventory) {
  const copy = {} as Copy
  for (const kind of Object.keys(inventory.required) as Array<keyof Copy>) {
    if (!/^[a-z]+$/.test(kind)) throw new Error('Invalid retained class')
    const bytes = await readFile(join(path, kind))
    const pin = inventory.required[kind]!
    if (pin.bytes !== bytes.length || pin.sha256 !== createHash('sha256').update(bytes).digest('hex')) {
      throw new ArchiveCheckError('Changed retained class ' + kind)
    }
    copy[kind] = bytes
  }
  const read: ReadRetained = kind => ({ status: 'verified', bytes: copy[kind] })
  return { copy, read }
}

async function readBack(path: string, inventory: RecoveryInventory, verify: VerifyHeld, roots: History['roots'], ids: string[]) {
  const { copy, read } = await loadCopy(path, inventory)
  await verify(await open(copy), roots, ids)
  return { read }
}

/** Reopen only the replacement copy, trusted inventory, receipts, policy pins and the holder's existing wallet. */
export async function restore(saved: Awaited<ReturnType<typeof retain>>, verify: VerifyHeld, roots: History['roots'], ids: string[], inspect?: Inspect) {
  const began = performance.now()
  const { successor, inventory, receipts, checkpoints } = saved
  const now = start + day + 2000
  const recovered: { data?: Awaited<ReturnType<typeof open>>; read?: ReadRetained } = {}
  let failure: ArchiveCheckError | undefined
  const exercise = await assessRecovery({
    receipts, checkpoints, inventory, declaredAt: now, accessUntil: checkpoints.at(-1)!.expiresAt,
  }, async checkAccess => {
    try {
      const { copy, read } = await loadCopy(successor, inventory)
      checkAccess()
      const data = await open(copy, inspect)
      checkAccess()
      await verify(data, roots, ids)
      recovered.data = data
      recovered.read = read
      return read
    } catch (error) {
      if (error instanceof ArchiveCheckError) failure = error
      throw error
    }
  }, () => now + Math.ceil(performance.now() - began))
  if (!exercise.recovered && exercise.findings[0] === 'recovery-failed' && failure) throw failure
  const { read, data } = recovered
  if (!exercise.recovered || !read || !data) throw new Error('Untrusted recovery: ' + exercise.findings.join(', '))
  const continuity = checkRetentionContinuity(receipts, inventory, checkpoints, now, read)
  const receipt = receipts.at(-1)!
  const policy = checkpoints.at(-1)!.policy
  const result = checkRetention(receipt, inventory, policy, now, read)
  if (!continuity.continuous || !result.acknowledged) throw new Error('Untrusted recovery')
  const late = structuredClone(checkpoints)
  late[2].inspectedAt = late[1].expiresAt
  const missedRenewal = checkRetentionContinuity(receipts, inventory, late, now, read)
  const stale = checkRetention(receipt, inventory, policy, receipt.renewBy, read)
  const incomplete = checkRetention(receipt, inventory, policy, now, kind => {
    if (kind === 'claims') return undefined
    if (kind === 'proofs') return { status: 'unproved' }
    if (kind === 'status') return { status: 'expired' }
    if (kind === 'attachments') return { status: 'withheld' }
    return read(kind)
  })
  return {
    ...data,
    retention: { ...result, purpose: inventory.purpose, classes: Object.keys(inventory.required).length, stale, incomplete,
      continuity, missedRenewal, checkpoints, inventorySha256: receipt.inventorySha256, restoreMs: exercise.elapsedMs,
      recoveryTime: exercise.recoveryTime, zeroLoss: exercise.zeroLoss,
      measurement: 'local disk read through wallet decryption and verification with pre-provisioned keys and trust',
      independentAdministrationDemonstrated: false },
  }
}
