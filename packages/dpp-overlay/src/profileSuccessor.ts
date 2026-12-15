import { OP, ProtoWallet, PublicKey, Spend, Transaction, Utils, type WalletProtocol } from '@bsv/sdk'
import { canonicalJson, findDppOutputs, inspectChain, RECORD_ID_PATTERN } from '@bsv/dpp-protocol'
import {
  granularityOf, parseGs1DigitalLinkUri, parseStrictJson, profileContinuityRoute, sameGs1Key, type authorisedPayloadValidator,
} from '@bsv/dpp-profiles'

/** An experimental one-hop link. An archive or lookup supplies candidates, never the authority pins. */
export interface ProfileSource {
  passportId: string
  genesis: string
  tip: string
}

type MandateWindow = { validFrom: string; validUntil: string }
const roles = ['originalIssuer', 'sourcePublisher', 'replacementIssuer', 'replacementPublisher'] as const

export interface ProfileSuccessorTrust {
  network: 'test' | 'main'
  source: ProfileSource
  originalIssuer: string
  sourceSigner: string
  sourcePublisher: string
  replacementIssuer: string
  replacementPublisher: string
  /** Local expectations only. Neither changes a signed reference. */
  successor?: { passportId: string; genesis: string }
  windows?: Record<typeof roles[number], MandateWindow>
}

export interface ProfileSuccessorEvidence {
  history: string[]
  issue: string
  signature: string
}

const protocolID: WalletProtocol = [1, 'dpp profile successor v1']
const sourceRef = ({ passportId, genesis, tip }: ProfileSource) => ({ passportId, genesis, tip })
const validKey = (value: string) => typeof value === 'string' && /^0[23][a-f0-9]{64}$/.test(value) && PublicKey.fromString(value).toString() === value
const validPoint = (value: string) => typeof value === 'string' && RECORD_ID_PATTERN.test(value) &&
  !value.startsWith('0'.repeat(64)) && Number(value.slice(65)) <= 0xffffffff

/** These bytes go in the new issuer's signed eventData field. The old history is unchanged. */
export function profileBacklink({ network, source }: Pick<ProfileSuccessorTrust, 'network' | 'source'>) {
  if (!['test', 'main'].includes(network) || !source.passportId || !validPoint(source.genesis) ||
      !validPoint(source.tip)) throw new Error('Invalid predecessor reference')
  return canonicalJson({ purpose: 'dpp-profile-predecessor@1', network, predecessor: sourceRef(source) })
}

/** The authorised source party signs only after checking the exact replacement issue and its mandate. */
export function profileEndorsement(trust: Pick<ProfileSuccessorTrust, 'network' | 'source'>,
  replacement: { passportId: string; genesis: string }) {
  profileBacklink(trust)
  const { passportId, genesis } = replacement
  if (!passportId || passportId === trust.source.passportId || genesis === trust.source.genesis ||
      !validPoint(genesis)) throw new Error('Invalid replacement reference')
  const data = canonicalJson({ purpose: 'dpp-profile-successor@1', network: trust.network,
    predecessor: sourceRef(trust.source), successor: { passportId, genesis } })
  return { protocolID: [...protocolID] as WalletProtocol, keyID: trust.source.passportId,
    counterparty: 'anyone' as const, data: Utils.toArray(data, 'utf8') }
}

function point(txid: string, index: number) {
  return txid + ':' + index
}

function item(value: string) {
  const match = /^(https?:\/\/[a-zA-Z0-9.-]+(?::[0-9]+)?)\/01\/[0-9]{14}\/21\/([a-zA-Z0-9_-]{1,20})$/.exec(value)
  if (!match || match[0] !== value || new URL(value).origin !== match[1]) return
  const uri = parseGs1DigitalLinkUri(value)
  if (uri.kind !== 'uncompressed' || granularityOf(uri.qualifiers) !== 'item' || !uri.primaryKey.checkDigitValid) return
  return { uri, serial: match[2] }
}

// The codec checks calendar validity. Preserve fractional precision past milliseconds.
function precedes(left: string, right: string) {
  const seconds = (value: string) => Date.parse(value.replace(/\.\d+/, ''))
  const delta = seconds(left) - seconds(right)
  if (delta !== 0) return delta < 0
  const fraction = (value: string) => /\.(\d+)/.exec(value)?.[1].replace(/0+$/, '') ?? ''
  return fraction(left) < fraction(right)
}

// Local mandate dates do not pass through the state codec. Reject calendar rollovers.
function validInstant(value: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)) return false
  const day = value.slice(0, 10)
  return Number.isFinite(Date.parse(value)) && new Date(day).toISOString().slice(0, 10) === day
}

function covered(instant: string, window: MandateWindow) {
  return !precedes(instant, window.validFrom) && precedes(instant, window.validUntil)
}

function exactFields(value: unknown, fields: readonly string[]) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field))
}

function validTrust(trust: ProfileSuccessorTrust) {
  const { source, successor, windows } = trust
  const fields = ['network', 'source', 'sourceSigner', ...roles]
  if (successor) fields.push('successor')
  if (windows) fields.push('windows')
  return exactFields(trust, fields) && exactFields(source, ['passportId', 'genesis', 'tip']) &&
    (trust.network === 'test' || trust.network === 'main') && typeof source.passportId === 'string' &&
    !!source.passportId && validPoint(source.genesis) && validPoint(source.tip) &&
    validKey(trust.sourceSigner) && roles.every(role => validKey(trust[role])) &&
    (!successor || (exactFields(successor, ['passportId', 'genesis']) &&
      typeof successor.passportId === 'string' && !!successor.passportId && validPoint(successor.genesis))) &&
    (!windows || (exactFields(windows, roles) && roles.every(role => {
      const window = windows[role]
      return exactFields(window, ['validFrom', 'validUntil']) && validInstant(window.validFrom) &&
        validInstant(window.validUntil) && precedes(window.validFrom, window.validUntil)
    })))
}

function transaction(raw: string) {
  if (typeof raw !== 'string' || !raw.length || raw.length > 16 * 1024 * 1024) throw new Error('Invalid transaction size')
  const tx = Transaction.fromHex(raw)
  if (new Transaction(tx.version, tx.inputs, tx.outputs, tx.lockTime).toHex() !== raw ||
      findDppOutputs(tx).length !== 1 || tx.outputs.filter(({ lockingScript: { chunks } }) =>
        chunks[1]?.op === OP.OP_CHECKSIG && Utils.toHex(chunks[2]?.data ?? []) === '647070').length !== 1 ||
      new Set(tx.inputs.map(input => point(input.sourceTXID!, input.sourceOutputIndex))).size !== tx.inputs.length) {
    throw new Error('Invalid transaction encoding or inputs')
  }
  return tx
}

/** Inspect the actual previous locking script, including historical treasury locks. */
function validSpends(history: Transaction[]) {
  const seen = new Set<string>()
  for (const [i, tx] of history.entries()) {
    const [token] = findDppOutputs(tx)
    if (tx.outputs[token.outputIndex].satoshis !== 1) return false
    if (i > 0) {
      const previous = history[i - 1]
      const sourceTXID = previous.id('hex')
      const sourceOutputIndex = findDppOutputs(previous)[0].outputIndex
      const spending = tx.inputs.map((input, j) => ({ input, j })).filter(({ input }) =>
        seen.has(point(input.sourceTXID!, input.sourceOutputIndex)))
      if (spending.length !== 1) return false
      const [{ input, j }] = spending
      if (input.sourceTXID !== sourceTXID || input.sourceOutputIndex !== sourceOutputIndex || !input.unlockingScript) return false
      try {
        const spend = new Spend({
          sourceTXID, sourceOutputIndex, sourceSatoshis: 1, lockingScript: previous.outputs[sourceOutputIndex].lockingScript,
          transactionVersion: tx.version, inputIndex: j, otherInputs: tx.inputs.filter((_, n) => n !== j),
          inputSequence: input.sequence ?? 0xffffffff, unlockingScript: input.unlockingScript, outputs: tx.outputs, lockTime: tx.lockTime,
        })
        if (!spend.validate()) return false
      } catch { return false }
    }
    seen.add(point(tx.id('hex'), token.outputIndex))
  }
  return history[0].inputs.length > 0
}

export type ProfileLinkResult =
  | { status: 'refused'; reason: 'wrong-label' | 'missing-authority' | 'unresolved' | 'ambiguous' | 'invalid-evidence' |
    'invalid-history' | 'invalid-spend' | 'unauthorised-source' | 'invalid-issue' | 'wrong-product' | 'unsupported-transition' |
    'invalid-backlink' | 'invalid-forward-link' | 'invalid-target' | 'spends-original' | 'unavailable-validation' | 'private-target-unchecked' | 'authorisation-unchecked' | 'reused-input' }
  | { status: 'linked'; source: ProfileSource; successor: { passportId: string; genesis: string }
      from: string; to: string; sourceSpends: number; freshness: 'unknown'; inclusion: 'unchecked'; protectedAccess: 'unchecked' }

type Reason = Extract<ProfileLinkResult, { status: 'refused' }>['reason']
const refused = (reason: Reason): ProfileLinkResult => ({ status: 'refused', reason })

type Candidates = readonly ProfileSuccessorEvidence[]
type Lookup = (label: string) => Candidates | Promise<Candidates>

function singleCandidate(entries: Candidates): ProfileSuccessorEvidence | Reason {
  if (!Array.isArray(entries)) return 'invalid-evidence'
  if (!entries.length) return 'unresolved'
  if (entries.length !== 1) return 'ambiguous'
  const entry = entries[0]
  if (!exactFields(entry, ['history', 'issue', 'signature']) || !Array.isArray(entry.history) ||
      typeof entry.issue !== 'string' || typeof entry.signature !== 'string') return 'invalid-evidence'
  return entry
}

async function lookupCandidate(lookup: Lookup, label: string) {
  let entries: Candidates
  try { entries = await lookup(label) } catch { return 'unresolved' as const }
  // Keep the first response stable while the index handles the reciprocal query.
  return structuredClone(singleCandidate(entries))
}

// Inspect all supplied parents, including change. Unknown external funding cannot be valued here.
function fundingFailure(txs: Transaction[]): Reason | undefined {
  const parents = new Map(txs.map((tx, index) => [tx.id('hex'), { index, outputs: tx.outputs }]))
  if (parents.size !== txs.length) return 'invalid-evidence'
  const used = new Set<string>()
  const amount = (value: number | undefined): value is number => value !== undefined && Number.isSafeInteger(value) && value >= 0
  for (const [index, tx] of txs.entries()) {
    let supplied = 0, paid = 0, known = true
    for (const { sourceTXID, sourceOutputIndex } of tx.inputs) {
      const key = point(sourceTXID!, sourceOutputIndex)
      if (used.has(key)) return 'reused-input'
      used.add(key)
      const parent = parents.get(sourceTXID!)
      if (!parent) { known = false; continue }
      const value = parent.outputs[sourceOutputIndex]?.satoshis
      if (parent.index >= index || !amount(value) || !amount(supplied + value)) return 'invalid-evidence'
      supplied += value
    }
    for (const { satoshis } of tx.outputs) {
      if (!amount(satoshis) || !amount(paid + satoshis)) return 'invalid-evidence'
      paid += satoshis
    }
    if (known && paid > supplied) return 'invalid-evidence'
  }
}

/**
 * Check one retained legacy v1 history and one separate public v2 issue.
 * The caller independently authenticates the authority and publisher keys for the relevant periods.
 * A link confers no spending rights. Funding, inclusion, observed tips, claims and disclosure are separate checks.
 */
export async function resolveProfileSuccessor(label: string, candidates: Candidates,
  expected: ProfileSuccessorTrust, validate: ReturnType<typeof authorisedPayloadValidator>): Promise<ProfileLinkResult> {
  if (!Array.isArray(candidates)) return refused('invalid-evidence')
  return resolveLink(label, candidates, expected, validate)
}

/**
 * Check an archive indexed under both exact identifiers. Authenticate the first entry before
 * querying the other label. A reverse scan needs an independently pinned successor and genesis.
 * The caller supplies the local index. This reader never fetches an identifier as a URL.
 */
export async function resolveIndexedProfileSuccessor(label: string, lookup: Lookup,
  expected: ProfileSuccessorTrust, validate: ReturnType<typeof authorisedPayloadValidator>): Promise<ProfileLinkResult> {
  if (typeof lookup !== 'function') return refused('invalid-evidence')
  return resolveLink(label, lookup, expected, validate)
}

async function resolveLink(label: string, candidates: Candidates | Lookup,
  expected: ProfileSuccessorTrust, validate: ReturnType<typeof authorisedPayloadValidator>): Promise<ProfileLinkResult> {
  try {
    const trust = structuredClone(expected)
    const { source, windows } = trust
    if (!validTrust(trust)) return refused('missing-authority')
    if (typeof label !== 'string' || (source.passportId !== label && trust.successor?.passportId !== label)) {
      return refused('wrong-label')
    }
    if (typeof candidates === 'function') {
      // One passport output per transaction. Inconsistent local pins cannot name a valid link.
      const points = [source.genesis]
      if (source.tip !== source.genesis) points.push(source.tip)
      if (trust.successor) points.push(trust.successor.genesis)
      if (new Set(points.map(p => p.slice(0, 64))).size !== points.length) return refused('missing-authority')
      const a = item(source.passportId)
      if (!a) return refused('wrong-product')
      if (trust.successor) {
        const b = item(trust.successor.passportId)
        if (!b || !sameGs1Key(a.uri, b.uri) || source.passportId === trust.successor.passportId) return refused('wrong-product')
      }
    }
    const entry = typeof candidates === 'function' ? await lookupCandidate(candidates, label) : singleCandidate(candidates)
    if (typeof entry === 'string') return refused(entry)
    const { history, issue, signature } = entry
    if (!history.length) return refused('invalid-history')
    const old = history.map(transaction)
    const replacement = transaction(issue)
    const checked = await inspectChain(old, { serverIdentityKey: trust.sourcePublisher, chainTracker: 'scripts only' })
    const first = checked.states[0]
    const last = checked.states.at(-1)!
    if (!checked.complete || checked.states.some((s, i) => s.version !== '1' || s.state.passportId !== source.passportId ||
        (i > 0 && precedes(s.state.timestamp, checked.states[i - 1].state.timestamp))) ||
        point(first.txid, first.outputIndex) !== source.genesis || point(last.txid, last.outputIndex) !== source.tip) {
      return refused('invalid-history')
    }
    if (first.state.actorIdentityKey !== trust.originalIssuer || last.state.ownerIdentityKey !== trust.sourceSigner) {
      return refused('unauthorised-source')
    }
    if (windows && (!covered(first.state.timestamp, windows.originalIssuer) ||
        checked.states.some(s => !covered(s.state.timestamp, windows.sourcePublisher)))) return refused('missing-authority')
    if (!validSpends(old)) return refused('invalid-spend')
    const failure = fundingFailure([...old, replacement])
    if (failure) return refused(failure)
    const target = await inspectChain([replacement], { serverIdentityKey: trust.replacementPublisher, chainTracker: 'scripts only' })
    if (!target.complete || !replacement.inputs.length) return refused('invalid-issue')
    const [{ state: next, txid, outputIndex }] = target.states
    const [output] = findDppOutputs(replacement)
    if (next.version !== '2' || next.op !== 'ISSUE' || next.actorIdentityKey !== trust.replacementIssuer ||
        output.lockingPublicKey.toString() !== next.ownerIdentityKey || replacement.outputs[outputIndex].satoshis !== 1 ||
        precedes(next.timestamp, last.state.timestamp)) return refused('invalid-issue')
    if (windows && (!covered(next.timestamp, windows.replacementIssuer) ||
        !covered(next.timestamp, windows.replacementPublisher))) return refused('missing-authority')
    if (replacement.inputs.some(input => checked.states.some(s =>
      s.txid === input.sourceTXID && s.outputIndex === input.sourceOutputIndex))) return refused('spends-original')
    if (next.authorisationCommitment) return refused('authorisation-unchecked')
    const route = profileContinuityRoute(last.state, next)
    if (route.route !== 'linked-issue') return refused('unsupported-transition')
    const a = item(source.passportId), b = item(next.passportId)
    if (!a || !b || !sameGs1Key(a.uri, b.uri)) return refused('wrong-product')
    for (const { state } of checked.states) {
      const earlier = profileContinuityRoute(state, next)
      if (earlier.route !== 'linked-issue' || earlier.from !== route.from) return refused('unsupported-transition')
      const payload = parseStrictJson(state.payloadPublic)
      if (!payload.ok || !payload.value || typeof payload.value !== 'object' ||
          ('serial' in payload.value && payload.value.serial !== a.serial)) return refused('wrong-product')
    }
    if (next.eventData !== profileBacklink(trust)) return refused('invalid-backlink')
    const successor = { passportId: next.passportId, genesis: point(txid, outputIndex) }
    if (trust.successor && (trust.successor.passportId !== successor.passportId ||
        trust.successor.genesis !== successor.genesis)) return refused('invalid-forward-link')
    try {
      if (!/^(?:[0-9a-f]{2}){8,72}$/.test(signature)) return refused('invalid-forward-link')
      const result = await new ProtoWallet('anyone').verifySignature({
        ...profileEndorsement(trust, successor), counterparty: trust.sourceSigner, signature: Utils.toArray(signature, 'hex'),
      })
      if (!result.valid) return refused('invalid-forward-link')
    } catch { return refused('invalid-forward-link') }
    if (next.payloadOwnerHash) return refused('private-target-unchecked')
    const [profile, version] = route.to.split('@')
    // Restrict this interchange to directly readable item identifiers shared with the offline reader.
    const parsed = parseStrictJson(next.payloadPublic)
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object' ||
        !('product' in parsed.value) || !parsed.value.product || typeof parsed.value.product !== 'object') return refused('invalid-target')
    const product = parsed.value.product as Record<string, unknown>
    if (product.id !== next.passportId || '@id' in product || product['gs1:gtin'] !== b.uri.primaryKey.value ||
        ['oec:passportIdentifier', 'gs1:productID'].some(k => k in product && product[k] !== next.passportId) ||
        product['oec:granularityLevel'] !== 'item' || product['schema:serialNumber'] !== b.serial ||
        ((profile === 'eu-battery' || 'gs1:hasSerialNumber' in product) && product['gs1:hasSerialNumber'] !== b.serial)) {
      return refused('invalid-target')
    }
    try {
      const result = await validate({ profile, profileVersion: Number(version), passportId: next.passportId, payloadPublic: next.payloadPublic })
      if (result.status !== 'pass') return refused('invalid-target')
    } catch { return refused('unavailable-validation') }
    if (typeof candidates === 'function') {
      const otherLabel = label === source.passportId ? successor.passportId : source.passportId
      const other = await lookupCandidate(candidates, otherLabel)
      if (typeof other === 'string') return refused(other)
      if (other.issue !== issue || other.signature !== signature || other.history.length !== history.length ||
          history.some((raw, i) => raw !== other.history[i])) return refused('ambiguous')
    }
    return { status: 'linked', source: sourceRef(source), successor, from: route.from, to: route.to,
      sourceSpends: old.length - 1, freshness: 'unknown', inclusion: 'unchecked', protectedAccess: 'unchecked' }
  } catch { return refused('invalid-evidence') }
}
