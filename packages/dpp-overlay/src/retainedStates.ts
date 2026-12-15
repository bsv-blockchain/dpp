/** Independently replay a retained, single-lineage /evidence-export before acknowledging its state material. */
import { createHash } from 'node:crypto'
import { Beef, type ChainTracker, type Transaction } from '@bsv/sdk'
import {
  canonicalJson, evidencePackageSigner, findDppOutputs, inspectChain, MANAGED_CUSTODY_EXPORT_PROFILE, PUBLISHER_POLICY_FORMAT,
  type Outpoint, type PublisherPolicy,
} from '@bsv/dpp-protocol'
import { IMPLICIT_POLICY_VERSION } from './capabilities.js'
import { exportCoverageOf, joinEvidenceExport, type EvidenceExportPart } from './evidenceExport.js'
import { DPP_SERVICE } from './lsDpp.js'
import { loadPublisherPolicyJson, newestPolicy, policyKeysFor } from './policyConfig.js'
import { DPP_TOPIC } from './tmDpp.js'
import type { ReadRetained, RecoveryInventory } from './retention.js'

/** Pin these from the selected source and disclosure agreement, independently of the retained copy. */
export interface RetainedStatePins extends Pick<RecoveryInventory, 'passportId' | 'source' | 'snapshot'> {
  partCount: number
  stateCount: number
  profiles: string[]
  genesis: Outpoint
  tip: Outpoint
  publisher: string | { chain: PublisherPolicy[]; operatorIdentityKeys: Record<string, string> }
  controlAuthorities?: string[]
  managedAcceptance?: boolean
  /** A separately trusted header source for the expected network. For offline use supply retained headers. */
  chainTracker: ChainTracker
}

const classes = ['states', 'transactions', 'proofs', 'status'] as const
type StateClass = typeof classes[number]
type Observation = Outpoint & { spent: boolean; spendingTxid: string; sequence: number }
const positive = (v: number) => Number.isSafeInteger(v) && v > 0
const encoded = (value: unknown) => Buffer.from(canonicalJson(value))
const same = (a: Outpoint | undefined, b: Outpoint) => a?.txid === b.txid && a.outputIndex === b.outputIndex
const policyFile = 'authority/publisher-policy.json'

function publisher(pins: RetainedStatePins, files: Map<string, number[]>) {
  const claim = files.get(policyFile)
  if (typeof pins.publisher === 'string') {
    if (claim || !/^0[23][a-f0-9]{64}$/.test(pins.publisher)) throw new Error('Unexpected retained publisher policy')
    return { policyId: IMPLICIT_POLICY_VERSION, serverIdentityKey: pins.publisher }
  }
  const { chain, operatorIdentityKeys } = pins.publisher
  if (!claim || !encoded(chain).equals(Buffer.from(claim))) throw new Error('Missing or changed publisher policy')
  const verified = loadPublisherPolicyJson(Buffer.from(claim).toString('utf8'), operatorIdentityKeys)
  return { policyId: PUBLISHER_POLICY_FORMAT + ':' + newestPolicy(verified).policyVersion, publisherPolicy: verified.chain }
}

function observations(page: EvidenceExportPart, path: string): Observation[] {
  const { manifest, files } = page.package
  const text = Buffer.from(files[path], 'base64').toString('utf8')
  const record = JSON.parse(text)
  const rows: Observation[] = record.states
  const { from, to } = page.part.sequenceRange
  if (record.source !== DPP_SERVICE || record.snapshotId !== page.snapshot.id ||
    record.part !== page.part.index || record.observedAt !== manifest.exportedAt ||
    !Array.isArray(rows) || !rows.length || rows.length !== page.part.states ||
    !positive(from) || !positive(to) || !rows.every((row, i) => positive(row.sequence) && row.sequence >= from &&
      row.sequence <= to && (!i || rows[i - 1].sequence < row.sequence))) throw new Error('Invalid retained spend observations')
  const source = manifest.sources[0]
  if (manifest.sources.length !== 1 || source.id !== DPP_SERVICE || source.kind !== 'spend-status' ||
    source.observedAt !== record.observedAt || source.result !== (rows.at(-1)!.spent ? 'spent' : 'unspent')) {
    throw new Error('Contradictory retained spend summary')
  }
  return rows
}

/**
 * Read numbered parts from the replica without relying on the original service or resumption cursors.
 * Throws on unavailable or inconsistent evidence. The four verified classes only cover this source's
 * state snapshot. The caller still supplies the other classes and checks current spend status separately.
 */
export async function readRetainedStateExport(input: RetainedStatePins,
  readPart: (index: number) => Promise<EvidenceExportPart | undefined>) {
  const { chainTracker, ...scope } = input
  const pins = { ...structuredClone(scope), chainTracker }
  if (!positive(pins.stateCount) || !positive(pins.partCount) || pins.partCount > pins.stateCount || !pins.profiles?.length ||
    !pins.passportId?.trim() || !pins.snapshot?.trim()) throw new Error('Invalid retained state scope')
  const pages: EvidenceExportPart[] = []
  for (let i = 1; i <= pins.partCount; i++) {
    const page = structuredClone(await readPart(i))
    if (!page || page.part.index !== i) throw new Error('Missing or misplaced retained part ' + i)
    pages.push(page)
  }
  const joined = joinEvidenceExport(pages, {
    expectedPassportId: pins.passportId, expectedSigner: evidencePackageSigner(pins.source, pins.passportId),
    requiredCustodyProfile: pins.profiles.includes(MANAGED_CUSTODY_EXPORT_PROFILE) ? MANAGED_CUSTODY_EXPORT_PROFILE : undefined,
  })
  if (!joined.complete) throw new Error('Invalid retained state export ' + joined.problems.join(', '))
  const { policyId, ...keys } = publisher(pins, joined.files)
  const records: Record<Exclude<StateClass, 'states'>, Record<string, string>> = { transactions: {}, proofs: {}, status: {} }
  const history: Transaction[] = []
  const rows: Observation[] = []
  const withheld = new Set<string>()
  for (const page of pages) {
    const { files, manifest } = page.package
    const { snapshots } = manifest.completeness
    if (page.snapshot.source !== DPP_SERVICE || page.snapshot.id !== pins.snapshot ||
      snapshots.length !== 1 || snapshots[0].source !== DPP_SERVICE ||
      manifest.exporter.id !== pins.source || manifest.exporter.role !== 'overlay' ||
      canonicalJson(manifest.profiles) !== canonicalJson(pins.profiles) ||
      manifest.policyId !== policyId || manifest.disclosure.scope !== 'public' ||
      (page.part.index === 1 ? !same(manifest.genesis, pins.genesis) : manifest.genesis != null) ||
      (page.final ? !same(manifest.selectedTip, pins.tip) : manifest.selectedTip != null)) {
      throw new Error('Retained state export differs from the expected snapshot or endpoints')
    }
    for (const item of manifest.completeness.withheld) withheld.add(item)
    const inventory = new Map(manifest.inventory.map(item => [item.path, item]))
    const take = (path: string, category: Exclude<StateClass, 'states'>, represents?: string) => {
      const item = inventory.get(path)
      const value = files[path]
      if (item?.category !== category || item.encrypted || records[category][path] != null ||
          (category === 'transactions' && item.representation !== 'raw-transaction') ||
          (category === 'proofs' && item.representation !== 'beef') ||
          (represents != null && item.represents !== represents) || typeof value !== 'string' ||
          Buffer.from(value, 'base64').toString('base64') !== value) throw new Error('Missing or repeated retained file ' + path)
      inventory.delete(path)
      records[category][path] = value
      return Buffer.from(value, 'base64')
    }
    const path = 'status/spend-observations-part-' + page.part.index + '.json'
    take(path, 'status')
    const absent = new Set<string>()
    for (const row of observations(page, path)) {
      const { txid, outputIndex } = row
      if (!/^[a-f0-9]{64}$/.test(txid) || !Number.isSafeInteger(outputIndex) || outputIndex < 0) {
        throw new Error('Invalid retained outpoint')
      }
      const ref = txid + ':' + outputIndex
      const raw = take('transactions/' + txid + '.tx', 'transactions', ref)
      const proof = take('proofs/' + txid + '.beef', 'proofs', ref)
      const beef = Beef.fromBinaryStrict(proof)
      const tx = beef.findAtomicTransaction(txid)
      if (!tx || tx.id('hex') !== txid || tx.toHex() !== raw.toString('hex') ||
        (beef.atomicTxid != null && beef.atomicTxid !== txid)) throw new Error('Retained transaction differs from proof ' + ref)
      if (!tx.merklePath) throw new Error('Unproved retained state ' + ref)
      const outputs = findDppOutputs(tx)
      if (outputs.length !== 1 || outputs[0].outputIndex !== outputIndex ||
        outputs[0].state.passportId !== pins.passportId) throw new Error('Mismatched retained state ' + ref)
      const { state } = outputs[0]
      if (keys.publisherPolicy && !policyKeysFor(keys.publisherPolicy, state.timestamp, 'state-publisher', DPP_TOPIC)) {
        throw new Error('Retained policy does not govern passport states')
      }
      if (state.version === '2' && state.op === 'TRANSFER' && state.authorisationCommitment) {
        absent.add('acceptance:sha256:' + state.authorisationCommitment)
      }
      rows.push(row)
      history.push(tx)
    }
    if (typeof pins.publisher !== 'string') {
      if (inventory.get(policyFile)?.category !== 'authority') throw new Error('Missing retained publisher policy')
      inventory.delete(policyFile)
    }
    if (inventory.size || !manifest.completeness.absent.every(item => absent.delete(item)) || absent.size) {
      throw new Error('Incomplete or unexpected retained state inventory')
    }
  }
  if (history.length !== pins.stateCount || !same(rows[0], pins.genesis) || !same(rows.at(-1), pins.tip) ||
    rows.some((row, i) => row.spent !== (i + 1 < rows.length) || row.spendingTxid !== (rows[i + 1]?.txid ?? ''))) {
    throw new Error('Retained spend observations disagree with the supplied history')
  }
  const inspection = await inspectChain(history, { ...keys, chainTracker,
    controlAuthorities: pins.controlAuthorities, managedAcceptance: pins.managedAcceptance })
  if (!inspection.complete || inspection.failure) throw new Error('Invalid retained history ' + inspection.failure?.message)
  if (inspection.anyPending) throw new Error('Unproved retained history')
  // Bind the signed coverage and exact per-path bytes. The unsigned cursor is not a retained credential.
  const bundles = {
    states: encoded(pages.map(page => ({ ...exportCoverageOf(page), signature: page.signature, manifest: page.package.manifest }))),
    transactions: encoded(records.transactions), proofs: encoded(records.proofs), status: encoded(records.status),
  }
  const required: RecoveryInventory['required'] = {}
  for (const kind of classes) {
    const bytes = bundles[kind]
    required[kind] = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
  }
  const read: ReadRetained = kind => Object.hasOwn(bundles, kind)
    ? { status: 'verified', bytes: Buffer.from(bundles[kind as StateClass]) } : undefined
  return { history, required, read, withheld: [...withheld], absent: joined.absent }
}
