/** Optional operator evidence for portable-evidence section 3. No package or state format changes. */
import { createHash } from 'node:crypto'
import { CachedKeyDeriver, PublicKey, Signature, Utils, type WalletInterface, type WalletProtocol } from '@bsv/sdk'
import { canonicalJson } from '@bsv/dpp-protocol'

const protocolID: WalletProtocol = [1, 'dpp retention v1']
const core = ['states', 'transactions', 'proofs', 'authority', 'policies', 'profiles', 'status'] as const
const kinds = [...core, 'claims', 'anchors', 'receipts', 'attachments', 'protected', 'anchorProofs'] as const
type Kind = typeof kinds[number]
type Bundle = { sha256: string; bytes: number }

/** Supplied independently of the receipt. Each entry pins one entire class, including its member inventory. */
export interface RecoveryInventory {
  passportId: string
  source: string
  snapshot: string
  purpose: 'reader' | 'holder' | 'successor'
  required: Partial<Record<Kind, Bundle>>
  exclusions: Partial<Record<Kind, 'not-applicable' | 'outside-disclosure'>>
}

interface RetentionTerms {
  service: string
  acknowledgedAt: number
  renewBy: number
  retainUntil: number
  maximumRestoreMs: number
  maximumLoss: number
}

export interface RetentionReceipt extends RetentionTerms {
  inventorySha256: string
  signature: string
}

/** Local trust inputs. Different public keys alone cannot establish administrative independence. */
export interface RetentionPolicy {
  replica: string
  source: string
  independentlyAdministered: boolean
  service: string
  minimumUntil: number
  maximumRestoreMs: number
  earliestReceipt: number
}

/** Reads the replica, with the result of the caller's semantic checks on the exact bytes. */
export type ReadRetained = (kind: Kind) => { status: 'verified'; bytes: Uint8Array } |
  { status: 'missing' | 'withheld' | 'expired' | 'unproved' | 'invalid' } | undefined

const sha256 = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const positive = (value: number) => Number.isSafeInteger(value) && value > 0
const named = (s: unknown) => typeof s === 'string' && s.trim() !== ''
const preimage = (value: Omit<RetentionReceipt, 'signature'>) => Utils.toArray(canonicalJson(value), 'utf8')

function validTerms(t: RetentionTerms) {
  return named(t.service) && t.maximumLoss === 0 && positive(t.maximumRestoreMs) &&
    positive(t.acknowledgedAt) && positive(t.renewBy) && positive(t.retainUntil) &&
    t.acknowledgedAt < t.renewBy && t.renewBy <= t.retainUntil
}

function inventoryEntries(inventory: RecoveryInventory): [Kind, Bundle][] | undefined {
  const { required, exclusions, purpose } = inventory
  if (Object.keys(inventory).sort().join(',') !== 'exclusions,passportId,purpose,required,snapshot,source' ||
    Array.isArray(required) || Array.isArray(exclusions) ||
    !/^0[23][a-f0-9]{64}$/.test(inventory.source) || PublicKey.fromString(inventory.source).toString() !== inventory.source ||
    !named(inventory.passportId) || !named(inventory.snapshot) || !['reader', 'holder', 'successor'].includes(purpose) ||
    [...Object.keys(required), ...Object.keys(exclusions)].some(key => !kinds.some(kind => key === kind)) ||
    core.some(kind => !Object.hasOwn(required, kind)) ||
    (purpose === 'reader' && (Object.hasOwn(required, 'protected') || Object.hasOwn(required, 'receipts')))) return undefined
  // Validate the whole declaration before asking storage for any class.
  const requested: [Kind, Bundle][] = []
  for (const kind of kinds) {
    const included = Object.hasOwn(required, kind)
    const excluded = Object.hasOwn(exclusions, kind)
    if (kind === 'anchorProofs') {
      // Earlier inventories had no separate class for registry Merkle paths.
      if (!included && !excluded) continue
      if (purpose !== 'reader' || !required.anchors || !required.claims) return undefined
    }
    if (included === excluded) return undefined
    if (excluded) {
      if (exclusions[kind] !== 'not-applicable' && !(purpose === 'reader' && exclusions[kind] === 'outside-disclosure')) return undefined
      continue
    }
    const expected = required[kind]
    if (!expected || Object.keys(expected).sort().join(',') !== 'bytes,sha256' ||
        !positive(expected.bytes) || typeof expected.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(expected.sha256)) return undefined
    requested.push([kind, expected])
  }
  return requested
}

function coverage(inventory: RecoveryInventory, read: ReadRetained): string[] {
  const requested = inventoryEntries(inventory)
  if (!requested) return ['inventory']
  const findings: string[] = []
  for (const [kind, expected] of requested) {
    try {
      const copy = read(kind)
      if (!copy) findings.push(kind + ':missing')
      else if (copy.status !== 'verified') {
        const reason = ['missing', 'withheld', 'expired', 'unproved', 'invalid'].includes(copy.status) ? copy.status : 'invalid'
        findings.push(kind + ':' + reason)
      } else if (!(copy.bytes instanceof Uint8Array) || copy.bytes.byteLength !== expected.bytes || sha256(copy.bytes) !== expected.sha256) {
        findings.push(kind + ':digest')
      }
    } catch {
      // An inaccessible class cannot hide the condition of the remaining evidence.
      findings.push(kind + ':unreadable')
    }
  }
  return findings
}

/** Call only after storage has committed and the independent operator has read back its copy. */
export async function acknowledgeRetention(wallet: Pick<WalletInterface, 'createSignature'>, inventory: RecoveryInventory,
  terms: RetentionTerms, read: ReadRetained): Promise<RetentionReceipt> {
  if (!validTerms(terms)) throw new Error('Invalid retention terms')
  // Pin the statement before invoking storage. A read callback must not move the expected digests.
  const expected = structuredClone(inventory)
  const inventorySha256 = sha256(canonicalJson(expected))
  const { service, acknowledgedAt, renewBy, retainUntil, maximumRestoreMs, maximumLoss } = terms
  const gaps = coverage(expected, read)
  if (gaps.length) throw new Error('Incomplete retained evidence ' + gaps.join(', '))
  const statement = { service, acknowledgedAt, renewBy, retainUntil, maximumRestoreMs, maximumLoss, inventorySha256 }
  const { signature } = await wallet.createSignature({
    protocolID, keyID: inventorySha256, counterparty: 'anyone', data: preimage(statement),
  })
  return { ...statement, signature: Utils.toHex(signature) }
}

function statementFindings(receipt: RetentionReceipt | undefined, inventory: RecoveryInventory, policy: RetentionPolicy,
  now: number, inventorySha256: string): string[] {
  if (!receipt) return ['no-receipt']
  const findings: string[] = []
  const { signature, ...statement } = receipt
  if (Object.keys(receipt).sort().join(',') !== 'acknowledgedAt,inventorySha256,maximumLoss,maximumRestoreMs,renewBy,retainUntil,service,signature') {
    findings.push('format')
  }
  if (policy.source !== inventory.source || policy.independentlyAdministered !== true || PublicKey.fromString(policy.source).toString() ===
    PublicKey.fromString(policy.replica).toString()) findings.push('independence')
  if (!validTerms(receipt) || !positive(policy.earliestReceipt) || !positive(policy.minimumUntil) ||
    !positive(policy.maximumRestoreMs) || receipt.service !== policy.service ||
    receipt.retainUntil < policy.minimumUntil || receipt.maximumRestoreMs > policy.maximumRestoreMs) findings.push('terms')
  if (!positive(now) || receipt.acknowledgedAt < policy.earliestReceipt || receipt.acknowledgedAt > now ||
    now >= receipt.renewBy || now >= receipt.retainUntil) findings.push('window')
  if (statement.inventorySha256 !== inventorySha256) findings.push('scope')
  const key = new CachedKeyDeriver('anyone').derivePublicKey(protocolID, inventorySha256, policy.replica)
  if (typeof signature !== 'string' || !/^(?:[a-f0-9]{2}){8,72}$/.test(signature) ||
    !key.verify(preimage(statement), Signature.fromDER(Utils.toArray(signature, 'hex')))) findings.push('signature')
  return findings
}

/** A positive result concerns only this inventory, this trust decision and this inspection time. */
export function checkRetention(receipt: RetentionReceipt | undefined, inventory: RecoveryInventory, policy: RetentionPolicy,
  now: number, read: ReadRetained) {
  const findings: string[] = []
  try {
    inventory = structuredClone(inventory)
    policy = structuredClone(policy)
    receipt = structuredClone(receipt)
    const inventorySha256 = sha256(canonicalJson(inventory))
    findings.push(...statementFindings(receipt, inventory, policy, now, inventorySha256))
    if (!findings.length) findings.push(...coverage(inventory, read))
  } catch {
    findings.push('invalid-or-unreadable')
  }
  return { acknowledged: findings.length === 0, findings }
}

/** Local controls, retained outside the replica after successful signature, access and readback checks. */
export interface RetentionCheckpoint {
  policy: RetentionPolicy
  receiptSha256: string
  inspectedAt: number
  /** Earliest access or mandate expiry, revocation time or next required inspection. Exclusive. */
  expiresAt: number
}

export function retentionReceiptDigest(receipt: RetentionReceipt): string {
  return sha256(canonicalJson(receipt))
}

function retentionWindow(receipts: readonly RetentionReceipt[], inventory: RecoveryInventory,
  checkpoints: readonly RetentionCheckpoint[], now: number) {
  const findings: string[] = []
  try {
    if (!Array.isArray(receipts) || !Array.isArray(checkpoints) || !checkpoints.length ||
        receipts.length !== checkpoints.length) return { findings: ['history'] }
    const digest = sha256(canonicalJson(inventory))
    let nextCheckBy = 0
    for (let i = 0; i < checkpoints.length; i++) {
      const { policy, inspectedAt, expiresAt, receiptSha256 } = checkpoints[i]
      const item = receipts[i]
      const at = 'inspection-' + (i + 1) + ':'
      if (receiptSha256 !== retentionReceiptDigest(item)) findings.push(at + 'digest')
      for (const finding of statementFindings(item, inventory, policy, inspectedAt, digest)) findings.push(at + finding)
      if (!positive(expiresAt) || inspectedAt >= expiresAt || inspectedAt > now) findings.push(at + 'access')
      if (i > 0) {
        if (inspectedAt <= checkpoints[i - 1].inspectedAt || item.acknowledgedAt <= receipts[i - 1].acknowledgedAt) {
          findings.push(at + 'order')
        }
        if (inspectedAt >= nextCheckBy) findings.push(at + 'gap')
      }
      nextCheckBy = Math.min(item.renewBy, item.retainUntil, expiresAt)
    }
    if (!positive(now) || now >= nextCheckBy) findings.push('expired')
    if (!findings.length && !inventoryEntries(inventory)) findings.push('inventory')
    if (!findings.length) return { findings, nextCheckBy }
  } catch {
    findings.push('invalid-or-unreadable')
  }
  return { findings }
}

/**
 * Recheck the original signatures against the trusted inspection log and read the current copy once.
 * This evaluates overlap of the recorded commitments from the first inspection. It cannot prove uptime.
 */
export function checkRetentionContinuity(receipts: readonly RetentionReceipt[], inventory: RecoveryInventory,
  checkpoints: readonly RetentionCheckpoint[], now: number, read: ReadRetained) {
  try {
    const copy = structuredClone(inventory)
    const { findings, nextCheckBy } = retentionWindow(structuredClone(receipts), copy, structuredClone(checkpoints), now)
    if (nextCheckBy !== undefined) {
      findings.push(...coverage(copy, read))
      if (!findings.length) return { continuous: true, findings, nextCheckBy }
    }
    return { continuous: false, findings }
  } catch {
    return { continuous: false, findings: ['invalid-or-unreadable'] }
  }
}

export { readRetainedStateExport, type RetainedStatePins } from './retainedStates.js'

export interface RecoveryExercise {
  /** Trusted independently of the copy being tested. Includes every inspection up to the loss. */
  inventory: RecoveryInventory
  checkpoints: readonly RetentionCheckpoint[]
  receipts: readonly RetentionReceipt[]
  /** Time the outage was declared, including any delay before this check started. */
  declaredAt: number
  /** Exclusive expiry of the recipient's current retrieval authority. */
  accessUntil: number
}

/**
 * Measure a single shutdown exercise against the signer's actual promise. The
 * caller must reacquire access, retrieve and verify the copy inside restore.
 * Call checkAccess before each protected operation and after awaiting it.
 */
export async function assessRecovery(exercise: RecoveryExercise,
  restore: (checkAccess: () => void) => Promise<ReadRetained>, clock: () => number = Date.now) {
  const refused = (findings: string[]) => ({
    recovered: false as const, findings, recoveryTime: 'unproved' as const, zeroLoss: 'unproved' as const,
  })
  try {
    const { receipts, inventory, checkpoints, declaredAt, accessUntil } = structuredClone(exercise)
    // A receipt obtained after the outage cannot backdate a publication promise.
    const { findings, nextCheckBy } = retentionWindow(receipts, inventory, checkpoints, declaredAt)
    if (nextCheckBy === undefined) return refused(findings)
    if (!positive(accessUntil)) return refused(['access'])
    const expiresAt = Math.min(nextCheckBy, accessUntil)
    const { maximumRestoreMs } = receipts[receipts.length - 1]
    let last = declaredAt
    let refusal: 'clock' | 'expired' | undefined
    function checkAccess() {
      let at: number
      try { at = clock() } catch { at = NaN }
      if (!positive(at) || at < last) refusal = 'clock'
      else if (at >= expiresAt) refusal = 'expired'
      if (refusal) throw new Error('Invalid recovery window')
      last = at
    }
    try {
      checkAccess()
      const read = await restore(checkAccess)
      checkAccess()
      findings.push(...coverage(inventory, kind => {
        checkAccess()
        return read(kind)
      }))
      checkAccess()
    } catch {
      return refused([refusal ?? 'recovery-failed'])
    }
    const elapsedMs = last - declaredAt
    const late = elapsedMs > maximumRestoreMs
    const complete = findings.length === 0
    if (late) findings.push('recovery-time')
    return {
      recovered: complete && !late, findings, declaredAt, finishedAt: last, elapsedMs, maximumRestoreMs,
      recoveryTime: late ? 'missed' as const : complete ? 'met' as const : 'unproved' as const,
      zeroLoss: complete ? 'observed' as const : 'unproved' as const,
    }
  } catch {
    return refused(['invalid-or-unreadable'])
  }
}
