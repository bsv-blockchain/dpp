/** Read-only operator check. GASP inventories omit spent outputs. Walk both the engine and lookup stores. */
import { createHash } from 'node:crypto'
import { comparisonEvidence } from './comparisonEvidence.js'
import { ComparisonHistory } from './comparisonHistory.js'
import type { DppRecord } from './storage.js'
import { checkSelectors } from './comparisonSelectors.js'
import { canonicalJson } from '@bsv/dpp-protocol'
import type { Db } from 'mongodb'
import { BASELINE_ID, implementationIdentity, type CapabilityDocument } from './capabilities.js'
import type { StoredOutput } from './engineStorage.js'
import { DPP_SERVICE } from './lsDpp.js'
import { ATTESTATION_SERVICE } from './lsAttestation.js'
import { UORA_SERVICE, UORA_TOPIC } from './lsUoraDpp.js'
import { ATTESTATION_TOPIC } from './tmAttestation.js'
import { DPP_TOPIC } from './tmDpp.js'

const collections = { [DPP_TOPIC]: 'dppRecords', [ATTESTATION_TOPIC]: 'attestationAnchorsV1', [UORA_TOPIC]: 'uoraAnchors' }
const services = { [DPP_TOPIC]: DPP_SERVICE, [ATTESTATION_TOPIC]: ATTESTATION_SERVICE, [UORA_TOPIC]: UORA_SERVICE }
type Topic = keyof typeof collections
type Peer = { db: Db; url: string; capabilities: CapabilityDocument }
type Outpoint = Pick<StoredOutput, 'txid' | 'outputIndex'>
type Scan = { seen: Map<string, boolean>; history: Map<string, string>; current: Map<string, string>; invalid: string[]; unproved: number }

function id(row: Outpoint): string {
  if (!/^[0-9a-f]{64}$/.test(row.txid) || !Number.isSafeInteger(row.outputIndex) || row.outputIndex < 0) throw new Error('Invalid outpoint')
  return row.txid + '.' + row.outputIndex
}

const digest = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex')

async function scan(db: Db, topic: Topic): Promise<Scan> {
  const history = new Map<string, string>()
  const current = new Map<string, string>()
  const invalid = new Set<string>()
  const selectors = new Map<string, { digest: string; row: Outpoint; passport?: DppRecord }>()
  const chain = new Map<string, DppRecord>()
  const seen = new Map<string, boolean>()
  let unproved = 0
  // Local insertion order, IDs and timestamps are not shared evidence.
  const projection = { _id: 0, createdAt: 0 }
  if (topic === DPP_TOPIC) {
    const sequenceIds = new Map<number, string>()
    for await (const row of db.collection<DppRecord>(collections[topic]).find({}, { projection })) {
      const key = id(row)
      const { sequence, ...shared } = row
      const other = sequenceIds.get(sequence)
      if (other) invalid.add(other)
      if (other || chain.has(row.txid) || !Number.isSafeInteger(sequence) || sequence < 1) invalid.add(key)
      sequenceIds.set(sequence, key)
      chain.set(row.txid, row)
      selectors.set(key, { digest: digest(shared), row, passport: row })
    }
    // Read the pagination bound directly. The store's normal read path can run migrations.
    const counter = await db.collection<{ _id: string; value: number }>('dppCounters').findOne({ _id: 'dppRecords' })
    for (const row of chain.values()) {
      const previous = chain.get(row.previousTxid)
      const next = chain.get(row.spendingTxid)
      if (!counter || !Number.isSafeInteger(counter.value) || counter.value < row.sequence ||
        !row.passportId || (previous && previous.sequence >= row.sequence) ||
        row.spent !== (row.spendingTxid !== '') ||
        (row.previousTxid !== '' && (previous?.passportId !== row.passportId || previous?.spendingTxid !== row.txid)) ||
        (row.spendingTxid !== '' && (next?.passportId !== row.passportId || next?.previousTxid !== row.txid))) {
        invalid.add(id(row))
      }
    }
  } else {
    for await (const row of db.collection<Outpoint>(collections[topic]).find({}, { projection })) {
      const key = id(row)
      if (selectors.has(key)) invalid.add(key)
      selectors.set(key, { digest: digest(row), row })
    }
  }

  const outputs = db.collection('overlayOutputs').aggregate<StoredOutput & { evidence: { beef: string }[] }>([
    { $match: { topic } },
    { $lookup: { from: 'overlayTransactions', localField: 'txid', foreignField: 'txid', as: 'evidence' } },
  ])
  for await (const row of outputs) {
    const key = id(row)
    const lookup = selectors.get(key)
    selectors.delete(key)
    if (history.has(key) || typeof row.spent !== 'boolean') invalid.add(key)
    let fingerprint = 'invalid'
    try {
      if (!lookup) throw new Error('Missing lookup entry')
      const record = lookup.passport
      const previous = record && chain.get(record.previousTxid)
      const next = record && chain.get(record.spendingTxid)
      checkSelectors(row, lookup.row, previous?.outputIndex)
      if (record && (record.spent !== row.spent ||
        row.outputsConsumed.length !== (previous ? 1 : 0) || row.consumedBy.length !== (next ? 1 : 0) ||
        (previous && !row.outputsConsumed.some(input => id(input) === id(previous))) ||
        (next && !row.consumedBy.some(output => id(output) === id(next))))) invalid.add(key)
      if (row.evidence.length !== 1) throw new Error('Expected one BEEF')
      const { raw, proof: path } = comparisonEvidence(row, row.evidence[0].beef)
      if (!path) unproved++
      seen.set(key, !!path)
      fingerprint = digest({
        raw, proof: path, selectors: lookup.digest,
        spent: row.spent, inputs: row.outputsConsumed.map(id).sort(), spenders: row.consumedBy.map(id).sort(),
      })
    } catch {
      invalid.add(key)
    }
    history.set(key, fingerprint)
    if (row.spent === false) current.set(key, fingerprint)
  }
  for (const key of selectors.keys()) invalid.add(key)
  for (const key of invalid) seen.delete(key)
  return { seen, history, current, invalid: [...invalid].sort(), unproved }
}

function difference(left: Map<string, string>, right: Map<string, string>) {
  const missingRight = [...left.keys()].filter(key => !right.has(key)).sort()
  const missingLeft = [...right.keys()].filter(key => !left.has(key)).sort()
  const changed = [...left.keys()].filter(key => right.has(key) && left.get(key) !== right.get(key)).sort()
  return { left: left.size, right: right.size, missingRight, missingLeft, changed,
    equal: !missingRight.length && !missingLeft.length && !changed.length }
}

// Check the pulling peer separately. A matching snapshot cannot establish
// that another round is configured, or that it will include historical anchors.
function replicaIssues(replica: CapabilityDocument, source: string): string[] {
  const issues: string[] = []
  const operators = replica.profiles.filter(p => p.kind === 'operator')
  const options = operators.length === 1 ? operators[0].options : undefined
  const sync = replica.synchronisation
  const peerSet = (value: unknown) => Array.isArray(value) && value.every(p => typeof p === 'string' && p.length > 0)
    ? new Set<string>(value) : undefined
  const peers = peerSet(sync.peers)
  const advertised = options?.peers === undefined ? peers : peerSet(options.peers)
  if (operators.length !== 1 || sync.gasp !== true || (options?.gasp !== undefined && options.gasp !== true) ||
      !peers?.has(source) || !advertised || advertised.size !== peers.size || [...peers].some(p => !advertised.has(p))) {
    issues.push('replica-sync')
  }
  const intervals = [options?.syncIntervalMs, replica.limits?.syncIntervalMs].filter(n => n !== undefined)
  if (!intervals.length || !intervals.every(n => typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n === intervals[0])) {
    issues.push('replica-interval')
  }
  if (options?.syncLegacy !== true) issues.push('legacy-sync')
  return issues
}

export async function compareHoldings(left: Peer, right: Peer, retained = new ComparisonHistory(), includeInventory = false) {
  const issues: string[] = []
  if (left.url === right.url || (left.db.client === right.db.client && left.db.databaseName === right.db.databaseName)) {
    throw new Error('Two distinct indexes are required')
  }
  const identity = implementationIdentity()
  const peers = [left.capabilities, right.capabilities]
  const field = (value: unknown) => typeof value === 'string' && /^[@a-zA-Z0-9+_./-]{1,100}$/.test(value) ? value : undefined
  const implementations = peers.map(({ implementation: p }) => ({
    name: field(p.name), version: field(p.version), baselineId: field(p.baselineId),
    sourceRevision: typeof p.sourceRevision === 'string' && /^[0-9a-f]{7,64}$/.test(p.sourceRevision) ? p.sourceRevision : undefined,
  }))
  const revisionKnown = implementations.every(p => !!p.sourceRevision)
  if (implementations.some((p, i) => p.name !== identity.name || p.version !== identity.version ||
      p.baselineId !== BASELINE_ID || p.sourceRevision !== peers[i].implementation.sourceRevision) ||
    implementations[0].sourceRevision !== implementations[1].sourceRevision) issues.push('implementation')
  issues.push(...replicaIssues(right.capabilities, left.url))
  const topics = []
  for (const topic of Object.keys(collections) as Topic[]) {
    if (peers.some(p => !p.topics.includes(topic) || !p.services.includes(services[topic]))) issues.push(topic + ':unsupported')
    const [l, r] = await Promise.allSettled([scan(left.db, topic), scan(right.db, topic)])
    if (l.status === 'rejected' || r.status === 'rejected') throw new Error('Could not read both stores')
    const a = l.value
    const b = r.value
    const history = difference(a.history, b.history)
    const current = difference(a.current, b.current)
    if (!history.equal || !current.equal) issues.push(topic + ':drift')
    if (a.invalid.length || b.invalid.length) issues.push(topic + ':invalid')
    if (!history.left && !history.right) issues.push(topic + ':empty')
    const retention = retained.compare(topic, a.seen, b.seen)
    if (retention.retraction && (a.history.has(retention.retraction) || b.history.has(retention.retraction) ||
      !history.equal || a.invalid.length || b.invalid.length)) throw new Error('Retraction has not converged')
    if (!retention.ok) issues.push(topic + ':retention')
    // Public readers cannot reproduce local lookup row digests. Compare their
    // exact outpoint sets separately from the full store equality result.
    const inventory = (rows: Map<string, string>) => ({ count: rows.size, sha256: digest([...rows.keys()].sort()) })
    topics.push({ topic, history, current, retention, invalidLeft: a.invalid, invalidRight: b.invalid,
      unprovedLeft: a.unproved, unprovedRight: b.unproved,
      ...(includeInventory ? { inventory: {
        history: [inventory(a.history), inventory(b.history)],
        current: [inventory(a.current), inventory(b.current)],
      } } : {}) })
  }
  if (topics.every(t => !t.history.left && !t.history.right)) issues.push('empty')
  return { ok: !issues.length, revisionKnown, implementations, topics, issues }
}

type Comparison = Awaited<ReturnType<typeof compareHoldings>>
type Report = { event: 'alert' | 'recovered' | 'equal'; at: string; result?: Comparison; error?: 'comparison-unavailable' }

/** Never overlap two scans. A failed read is itself an alert and cannot clear a prior incident. */
export async function monitor(check: (history: ComparisonHistory) => Promise<Comparison>, intervalMs: number,
  emit: (report: Report) => void | Promise<void>, signal?: AbortSignal, state = new ComparisonHistory()): Promise<boolean> {
  let alerting = state.alerting
  do {
    let result: Comparison | undefined
    try { result = await check(state) } catch { /* Driver and URL errors can contain credentials. */ }
    // Keep the incident open across interruption until the recovery report has been accepted.
    try {
      const reconciled = result?.topics.some(t => t.retention.retraction !== undefined)
      state.save(alerting || !result?.ok, reconciled)
    } catch { result = undefined }
    const at = new Date().toISOString()
    const event: Report['event'] = result?.ok ? (alerting ? 'recovered' : 'equal') : 'alert'
    await emit(result ? { event, at, result } : { event, at, error: 'comparison-unavailable' })
    alerting = event === 'alert'
    if (event === 'recovered') {
      try { state.save(false) } catch {
        alerting = true
        await emit({ event: 'alert', at: new Date().toISOString(), error: 'comparison-unavailable' })
      }
    }
    if (!intervalMs || signal?.aborted) break
    await new Promise<void>(resolve => {
      function resume() {
        clearTimeout(timer)
        signal?.removeEventListener('abort', resume)
        resolve()
      }
      const timer = setTimeout(resume, intervalMs)
      signal?.addEventListener('abort', resume, { once: true })
    })
  } while (!signal?.aborted)
  return !alerting
}
