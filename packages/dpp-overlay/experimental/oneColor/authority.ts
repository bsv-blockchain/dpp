import { Utils, type ChainTracker, type LookupAnswer } from '@bsv/sdk'
import { canonicalJson } from '../../../dpp-protocol/src/canonicalJson.js'
import {
  EVIDENCE_PACKAGE_FORMAT, EVIDENCE_PACKAGE_VERSION, evidencePackageSigner, inspectEvidencePackage,
  inventoryEntry, signEvidenceManifest, type PackageSigner, type UnsignedEvidenceManifest,
} from '../../../dpp-protocol/src/evidencePackage.js'
import { policyDigest, type PublisherPolicy } from '../../../dpp-protocol/src/publisherPolicy.js'
import { generalItem } from '../../../dpp-protocol/experimental/oneColor/general.js'
import { check, digest, Refusal, utc } from '../../../dpp-protocol/experimental/oneColor/record.js'
import type { Expectations } from '../../../dpp-protocol/experimental/oneColor/reader.js'
import {
  currentPublisherPolicy, validatePublisherPolicy, type PublisherMandate, type PublisherObservation,
} from '../../../dpp-protocol/experimental/oneColor/publishers.js'
import { envelopeFiles, type EvidencePackageEnvelope } from '../../src/evidenceExport.js'
import { replayPassport, verifiedOutputs } from './verify.js'
import type { Selection } from './freshness.js'

type Passport = Pick<Expectations, 'passportId' | 'assetId'>
type Purpose = { recordId: string } | { challenge: string }
const file = 'authority/publisher-observation.json'

// One public statement per signed record, or a fresh response for a pending
// action. The signed observation explicitly names the time being attested.
// No execution time is inferred from an export, a block or an HTTP response.
function statement(target: Passport, observer: string, purpose: Purpose, observation: PublisherObservation) {
  const { assetId, passportId } = target
  const { at, digest } = observation
  check(/^[a-f0-9]{64}_0$/.test(assetId) && utc(at) && /^[a-f0-9]{64}$/.test(digest), 'bad-observation')
  const genesis = { txid: assetId.slice(0, 64), outputIndex: 0 }
  const historical = 'recordId' in purpose
  if (historical) check(/^[a-f0-9]{64}:[01]$/.test(purpose.recordId), 'bad-outpoint')
  const bytes = Utils.toArray(canonicalJson({
    format: 'dpp-1color-publisher-observation@1', network: 'test', topic: 'tm_dpp', at, digest,
    ...(historical ? { recordId: purpose.recordId } : { challenge: purpose.challenge }),
  }), 'utf8')
  const manifest: UnsignedEvidenceManifest = {
    format: EVIDENCE_PACKAGE_FORMAT, version: EVIDENCE_PACKAGE_VERSION,
    passportId, genesis, exportedAt: at, profiles: [generalItem.edition],
    ...(historical && { selectedTip: { txid: purpose.recordId.slice(0, 64), outputIndex: Number(purpose.recordId.slice(65)) } }),
    policyId: 'sha256:' + digest, exporter: { id: observer, role: 'other' },
    disclosure: { scope: 'public', recoveryBackup: false },
    completeness: { snapshots: [], withheld: [], absent: [] }, sources: [],
    inventory: [inventoryEntry(file, 'authority', 'application/json', bytes)],
    signature: { suite: 'bsv-ecdsa-der', signer: evidencePackageSigner(observer, passportId) },
  }
  return { manifest, files: { [file]: Utils.toBase64(bytes) } }
}

export async function attestPublisher(
  target: Passport, observer: string, purpose: Purpose, observation: PublisherObservation, signer: PackageSigner,
): Promise<EvidencePackageEnvelope> {
  const { manifest, files } = statement(target, observer, purpose, observation)
  return { manifest: await signEvidenceManifest(manifest, signer), files }
}

function inspect(
  pack: EvidencePackageEnvelope, target: Passport, observer: string, purpose: Purpose, now: string,
): PublisherObservation {
  try {
    const { manifest } = pack
    const files = envelopeFiles(pack)
    const report = inspectEvidencePackage(manifest, files, {
      expectedPassportId: target.passportId, expectedSigner: evidencePackageSigner(observer, target.passportId),
    })
    check(report.structureValid && report.inventoryVerified && report.signatureValid && !report.failures.length,
      'invalid-publisher-package')
    const { at, digest } = JSON.parse(Utils.toUTF8(files.get(file)!))
    // Enforce this trial's complete scope, including the network, deployment,
    // output index or challenge and the independently expected observer.
    const expected = statement(target, observer, purpose, { at, digest })
    const signed = { ...expected.manifest, signature: { ...expected.manifest.signature, value: manifest.signature.value } }
    check(canonicalJson(pack) === canonicalJson({ manifest: signed, files: expected.files }), 'wrong-publisher-observation')
    check(utc(now) && at <= now, 'future-publisher-observation')
    return { at, digest }
  } catch (error) {
    if (error instanceof Refusal) throw error
    throw new Refusal('invalid-publisher-package')
  }
}

// Hosts choose these service locations independently. Nothing fetched can
// provide a new destination, credential, signer, profile or approval rule.
export type AuthoritySources = {
  policyUrl: string
  archiveUrl: string
  checkpointUrl: string
}
export type AuthorityPins = Pick<PublisherMandate, 'operator' | 'identityKey' | 'maxAgeMs'> & {
  observer: string
}

/** A lower bound for a subsequent recovery. This cannot supply a missing
 * signature or confer authority to act. Retain it with the holder's copy. */
export type PublisherCheckpoint = {
  versions: number
  head: string
  records: number
  observations: string
  disputed: boolean
}

function observationDigest(mandate: PublisherMandate, count: number) {
  const prefix = Object.entries(mandate.observed).slice(0, count)
  check(prefix.length === count, 'publisher-history-rollback')
  return digest(Utils.toArray(canonicalJson(prefix), 'utf8'))
}

async function download<T>(url: string, limit: number): Promise<T> {
  try {
    const response = await fetch(url, {
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5_000),
    })
    const reader = response.body?.getReader()
    try {
      check(response.ok && reader, 'publisher-evidence-unavailable')
      const decoder = new TextDecoder('utf-8', { fatal: true })
      let json = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return JSON.parse(json + decoder.decode())
        limit -= value.byteLength
        check(limit >= 0, 'publisher-evidence-too-large')
        json += decoder.decode(value, { stream: true })
      }
    } finally {
      await reader?.cancel()
    }
  } catch (error) {
    if (error instanceof Refusal) throw error
    throw new Refusal('publisher-evidence-unavailable')
  }
}

/** One verifier per independently expected passport. Retain the accepted
 * prefix locally across retries. Never save a live approval in that prefix. */
export class PublisherRecovery {
  private verified?: PublisherMandate
  private checkedAt?: string
  private disputed = false
  private readonly independent = new Set<string>()

  constructor(
    private readonly target: Omit<Expectations, 'publisher'>,
    private readonly pins: AuthorityPins,
    private readonly sources: AuthoritySources,
    private readonly now: () => string,
  ) {}

  // An empty chain has no authority, including when the service is offline.
  initial(): Expectations {
    const { operator, identityKey, maxAgeMs } = this.pins
    return { ...this.target, publisher: { operator, identityKey, maxAgeMs, chain: [], observed: {} } }
  }

  // A storage witness or dispute referee may never appoint itself, act as
  // the historical observer or become a publisher in a later policy.
  requireIndependent(keys: readonly string[], holder: string) {
    const reserved = [holder, this.target.issuer, this.pins.identityKey, this.pins.observer]
    check(new Set(keys).size === keys.length && keys.every(k => !reserved.includes(k)), 'backup-role-conflict')
    for (const key of keys) this.independent.add(key)
  }

  private async policy(): Promise<PublisherMandate> {
    const { operator, identityKey, observer, maxAgeMs } = this.pins
    const chain = await download<PublisherPolicy[]>(this.sources.policyUrl, 1_048_576)
    const mandate = { operator, identityKey, maxAgeMs, chain, observed: {} }
    validatePublisherPolicy(mandate)
    check(observer !== identityKey && chain.every(v => v.publishers.every(p => p.key !== observer)),
      'observer-role-conflict')
    check(chain.every(v => v.publishers.every(p => !this.independent.has(p.key))), 'backup-role-conflict')
    const now = this.now()
    check(utc(now) && Date.parse(chain.at(-1)!.issuedAt) <= Date.parse(now), 'future-publisher-policy')
    return mandate
  }

  checkpoint(): PublisherCheckpoint {
    const known = this.verified
    check(known, 'missing-publisher-evidence')
    const records = Object.keys(known.observed).length
    return {
      versions: known.chain.length, head: policyDigest(known.chain.at(-1)!), records,
      observations: observationDigest(known, records), disputed: this.disputed,
    }
  }

  private requirePrefix(next: PublisherMandate, saved: PublisherCheckpoint) {
    check(next.chain.length >= saved.versions, 'publisher-policy-rollback')
    // The head commits to all previous versions. Check the ordered evidence
    // separately because even one observer can report incompatible times.
    const policy = policyDigest(next.chain[saved.versions - 1]) === saved.head
    const observations = observationDigest(next, saved.records) === saved.observations
    if (!policy || !observations) this.disputed = true
    check(policy, 'conflicting-publisher-policy')
    check(observations, 'conflicting-publisher-observation')
  }

  private remember(next: PublisherMandate) {
    if (this.verified) this.requirePrefix(next, this.checkpoint())
    this.verified = structuredClone(next)
    delete this.verified.current
  }

  /** Reconstruct from signed files and independently replay the returned
   * transactions before allowing a peer or wallet to use the observations. */
  async recover(
    answer: LookupAnswer, headers: ChainTracker, saved?: PublisherCheckpoint | Selection,
  ): Promise<Expectations> {
    if (saved && 'disputed' in saved && saved.disputed) this.disputed = true
    check(!this.disputed, 'publisher-reconciliation-required')
    const records = await verifiedOutputs(answer, headers)
    check(records.size > 0, 'missing-history')
    const publisher = await this.policy()
    for (const recordId of records.keys()) {
      check(/^[a-f0-9]{64}:[01]$/.test(recordId), 'bad-outpoint')
      const url = this.sources.archiveUrl + '/' + encodeURIComponent(recordId)
      const pack = await download<EvidencePackageEnvelope>(url, 16_384)
      publisher.observed[recordId] = inspect(pack, this.target, this.pins.observer, { recordId }, this.now())
    }
    const trust = { ...this.target, publisher }
    replayPassport(records, trust)
    // Only the configured host's selection can present a fresh ruling.
    // Every prefix still has to match the independently replayed evidence.
    if (saved) {
      const checkpoints = 'confirm' in saved ? await saved.confirm() : [saved]
      for (const checkpoint of checkpoints) this.requirePrefix(publisher, checkpoint)
    }
    check(!this.disputed, 'publisher-reconciliation-required')
    this.remember(publisher)
    return trust
  }

  /** A current decision requires a fresh response to this verifier's
   * challenge. A copy of yesterday's archive can only support history. */
  async forApproval(): Promise<PublisherMandate> {
    check(this.verified, 'missing-publisher-evidence')
    check(!this.disputed, 'publisher-reconciliation-required')
    const challenge = crypto.randomUUID()
    const url = this.sources.checkpointUrl + '/' + challenge
    const [next, pack] = await Promise.all([this.policy(), download<EvidencePackageEnvelope>(url, 16_384)])
    const now = this.now()
    const observed = inspect(pack, this.target, this.pins.observer, { challenge }, now)
    check(!this.checkedAt || observed.at >= this.checkedAt, 'publisher-checkpoint-rollback')
    next.current = observed
    currentPublisherPolicy(next, now)
    next.observed = structuredClone(this.verified.observed)
    this.remember(next)
    check(!this.disputed, 'publisher-reconciliation-required')
    this.checkedAt = observed.at
    return next
  }
}
