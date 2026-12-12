import { createHash } from 'node:crypto'
import { Beef, OP, type Transaction } from '@bsv/sdk'
import {
  chainFromBeef, findDppOutputs, parseDppOutput, PROTOCOL_MARKER, RECORD_ID_PATTERN, STANDARD_VERSION, STANDARD_VERSION_V2,
  type DppState, type EvidenceReport, type SignedLifecycleClaim,
} from '@bsv/dpp-protocol'
import {
  mapNativeOperation, PROFILE_IDS, readManifest, type LifecycleEvidence, type NativeOperation,
} from '@bsv/dpp-profiles'
import { parseStrictJsonBytes } from '@bsv/dpp-credentials'
import { MAX_HISTORY_BYTES, MAX_HISTORY_ITEMS } from '../util.js'

export class BadInput extends Error {}

export interface History {
  ref: string
  transactions?: Transaction[]
  problem?: 'x-version-unsupported' | 'decode-failed' | 'proof-refuted' | 'history-not-linear'
}

const marker = Buffer.from(PROTOCOL_MARKER)

// A general-purpose BEEF scan skips outputs it cannot decode, including
// future DPP versions. They cannot silently turn a longer history into a
// verified prefix when the caller supplied them as evidence.
function checkOutputs(transaction: Transaction): History['problem'] {
  for (const { lockingScript } of transaction.outputs) {
    const { chunks } = lockingScript
    if (chunks[1]?.op !== OP.OP_CHECKSIG || !Buffer.from(chunks[2]?.data ?? []).equals(marker)) continue
    try {
      parseDppOutput(lockingScript)
    } catch {
      const version = Buffer.from(chunks[3]?.data ?? []).toString('utf8')
      return version && version !== STANDARD_VERSION && version !== STANDARD_VERSION_V2
        ? 'x-version-unsupported' : 'decode-failed'
    }
  }
}

export function readHistory(input: unknown): History {
  if (typeof input !== 'string' || !input.length || input.length % 2 || input.length > MAX_HISTORY_BYTES * 2 || /[^a-f0-9]/i.test(input)) {
    throw new BadInput('tokenHistory must be a hex BEEF of up to 2 MiB')
  }
  const bytes = Buffer.from(input, 'hex')
  let beef: Beef
  try {
    beef = Beef.fromBinaryStrict(bytes)
    if (beef.txs.length > MAX_HISTORY_ITEMS || beef.bumps.length > MAX_HISTORY_ITEMS) throw new BadInput('tokenHistory exceeds 128 transactions or proofs')
    const ids = new Set<string>()
    for (const tx of beef.txs) {
      if (ids.has(tx.txid) || (tx.bumpIndex != null && !beef.bumps[tx.bumpIndex])) throw new BadInput('Invalid BEEF reference')
      ids.add(tx.txid)
    }
    if (beef.atomicTxid != null && !ids.has(beef.atomicTxid)) throw new BadInput('Unresolved atomic BEEF reference')
  } catch (error) {
    if (error instanceof BadInput) throw error
    throw new BadInput('tokenHistory could not be decoded as a complete BEEF')
  }
  const ref = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
  let problem: History['problem']
  for (const tx of beef.txs) {
    if (tx.bumpIndex != null) {
      // Verify the declared association independently of any matching path
      // the SDK might find elsewhere. There is no trusted header source.
      try { beef.bumps[tx.bumpIndex]!.computeRoot(tx.txid) } catch { problem = 'proof-refuted' }
    }
    try {
      const malformed = tx.tx && checkOutputs(tx.tx)
      if (malformed) return { ref, problem: malformed }
    } catch {
      throw new BadInput('Unreadable BEEF transaction')
    }
  }
  try {
    // Read the whole supplied lineage. Filtering by the request subject here
    // could silently drop competing genesis states or foreign successors.
    return { ref, transactions: chainFromBeef(beef), problem }
  } catch {
    // A well-formed BEEF need not describe a single linked DPP history.
    return { ref, problem: 'history-not-linear' }
  }
}

export interface HistoryFinding {
  state?: DppState
  issue?: string
}

export function bindHistory(
  history: History | undefined, report: EvidenceReport | undefined, subjects: string[], recordId?: string,
): HistoryFinding {
  if (!history) return {}
  if (history.problem || !history.transactions) {
    const issue = history.problem ?? 'history-not-linear'
    const [name, reasonCode, detail] = ({
      'history-not-linear': ['linkage', 'link-broken', 'Expected one unbroken DPP lineage from a single genesis.'],
      'decode-failed': ['recordEncoding', 'decode-failed', 'A DPP output failed to decode.'],
      'x-version-unsupported': ['recordEncoding', 'decode-failed', 'A DPP output names an unsupported record version.'],
      'proof-refuted': ['inclusion', 'proof-refuted', 'A declared Merkle path does not cover its transaction.'],
    } as const)[issue]
    const check = report?.checks.find(c => c.name === name)
    if (check && report) {
      Object.assign(check, { status: 'fail', reasonCode, evidenceRefs: [history.ref], detail })
      report.limits = report.limits.filter(line => !line.startsWith(name + ' was not established:'))
    }
    return { issue }
  }

  // verifyPassportEvidence has already inspected actor signatures, control,
  // version transitions and spends. Only use the states it actually verified.
  const required = report?.checks.filter(c => ['recordEncoding', 'actorSignatures', 'linkage'].includes(c.name))
  if (required?.length !== 3) return { issue: 'history-unverified' }
  const failed = required.find(c => c.status === 'fail') ?? required.find(c => c.status !== 'pass')
  if (failed) return { issue: failed.reasonCode ?? 'history-unverified' }
  let matched: DppState | undefined
  for (const tx of history.transactions) {
    const output = findDppOutputs(tx)[0]
    if (!output || !subjects.includes(output.state.passportId)) return { issue: 'subject-mismatch' }
    if (tx.id('hex') + ':' + output.outputIndex === recordId) matched = output.state
  }
  if (recordId != null && !matched) {
    const binding = report?.checks.find(c => c.name === 'subjectBinding')
    if (binding?.status === 'pass') {
      binding.status = 'fail'
      binding.reasonCode = 'state-mismatch'
      binding.detail = 'The supplied lineage lacks the exact outpoint named by this claim.'
      binding.evidenceRefs.push(recordId)
    }
    return { issue: 'state-mismatch' }
  }
  return { state: matched }
}

const byEvent: Record<SignedLifecycleClaim['eventType'], NativeOperation> = {
  Origin: 'ACTIVATE', Transfer: 'TRANSFER', Transformation: 'REPAIRED', Disposition: 'RECYCLED',
}

function object(text: string): Record<string, unknown> {
  if (!text) return {}
  try {
    const value = parseStrictJsonBytes(Buffer.from(text))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  } catch {
    // No evidence can be drawn from an ambiguous payload.
  }
  return {}
}

// Only record references can support a conditional mapping. In particular,
// a flag or an assertion in prose cannot establish repair or custody.
function reference(value: unknown): value is string {
  if (typeof value !== 'string' || /\s/.test(value)) return false
  if (/^(?:(?:urn:)?sha256:)?[a-f0-9]{64}$/.test(value)) return true
  if (RECORD_ID_PATTERN.test(value)) return Number(value.slice(65)) <= 0xffff_ffff
  if (/^urn:(?!sha256:)[a-zA-Z0-9-]+:.+$/i.test(value)) return true
  return /^https?:\/\//.test(value) && URL.canParse(value)
}

function facets(state?: DppState): LifecycleEvidence {
  const event = object(state?.eventData ?? '')
  const values: LifecycleEvidence = {}
  for (const key of ['facility', 'time', 'responsibleParty', 'source', 'destination', 'custodyRecord',
    'workDone', 'performedBy', 'performedAt'] as const) {
    if (reference(event[key])) values[key] = event[key]
  }
  if (event.dispositionKind === 'disposal' || event.dispositionKind === 'process-with-outputs') {
    values.dispositionKind = event.dispositionKind
    if (Array.isArray(event.outputs) && event.outputs.length && event.outputs.every(reference)) values.outputs = event.outputs
  }
  return values
}

export function lifecycleMapping(claim: SignedLifecycleClaim, state?: DppState) {
  const profile = claim.profile + '@' + claim.profile_version
  const known = PROFILE_IDS.find(id => id === profile)
  const nativeOperation = state?.op ?? byEvent[claim.eventType]
  const evidence = facets(state)
  const payloadKeys = Object.keys(object(state?.payloadPublic ?? ''))
  const scope = { profile, nativeOperationSource: state ? 'token-state' : 'event-type', evidenceFacets: Object.keys(evidence) }
  if (!known) return {
    ...scope, nativeOperation, outcome: 'unsupported', losses: ['This profile has no local mapping.'],
    missingEvidence: [], mappedFields: [], unmappedFields: payloadKeys,
  }
  // The profiles library applies ISSUE as ACTIVATE, UPDATE as EDIT and
  // RETIRE as RECYCLED while retaining the actual operation in its answer.
  return { ...scope, ...mapNativeOperation(readManifest(known), { nativeOperation, evidence, payloadKeys }) }
}
