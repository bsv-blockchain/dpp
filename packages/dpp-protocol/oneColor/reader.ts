import { Utils, type Transaction } from '@bsv/sdk'
import { encodeStrictCbor } from '@bsv/templates'
import { canonicalJson } from '../src/canonicalJson.js'
import {
  actorProof, check, DIRECT_FORMAT, FORMAT, digest, publisherProof, recipientProof, Refusal, requiresAcceptance,
  MANAGED_FORMAT, FUNDED_FORMAT, supportsRecovery, recoveryProof, sameMap, spendingIdentity, supportsDelegation, utc, verifies,
  type Acceptance, type Body, type ProofBody, type RecordEnvelope,
} from './record.js'
import { candidate, inputPoint, parseTransaction, plainLock, recordFrom, resolveSources, verifyLayout, verifySpend, type Source } from './transaction.js'
import { checkFunding, type FeeTerms, type FundingTransactions } from './funding.js'
import { actorRole, requiredActor, transition } from './lifecycle.js'
import {
  currentDelegation, historicalDelegation, missingAuthority,
  type DelegationFinding, type DelegationInputs, type DelegationReview,
} from './delegation.js'
import { readLink, type Link } from './links.js'
import { publisherCheck, type PublisherEvidence, type PublisherTrust } from './publishers.js'

/** Supply these independently of the transaction history. The profile adapter
 * checks the edition's public schema and extracts the actual product identity. */
export type Profile = {
  edition: string
  manifestDigest: string
  recoveryWhileHeld?: boolean
  allocation?: boolean
  checkRecord?: (body: Body) => void
  subjectOf: (product: unknown) => string | undefined
  // A recognised ground maps to its reversal ground. Null forbids reversal.
  issuerFindings?: Readonly<Record<string, string | null>>
  issuerCorrection?: (before: unknown, after: unknown) => Omit<Correction, 'target'>
}
export type Expectations = DelegationInputs & {
  funding: Source
  // Independent review terms by request. External parents are untrusted
  // transaction evidence and must hash to the referenced input IDs.
  feeTerms?: Readonly<Record<string, FeeTerms>>
  fundingTransactions?: FundingTransactions
  assetId: string
  passportId: string
  subject: string
  issuer: string
  publisher: PublisherTrust
  // One independently recognised authority for this passport's handovers.
  recoveryAuthority?: string
  // A different first holder uses an ISSUE lock before the asset ID exists.
  // Later outputs use the independently pinned asset-specific destinations.
  initialHolder?: { controller: string, destinationScript: string, custodian?: string }
  // The allocating issuer receives its own ISSUE before the asset-specific
  // destination can be derived. Other readers keep their existing pins.
  issueDestination?: string
  // Indexed by the spending wallet, including any initial custodian.
  destinations: Readonly<Record<string, string>>
  feeLimitSatoshis: number
}

type Step = {
  txid?: string
  spent?: string
  funding?: ReturnType<typeof checkFunding>
  token: 'unit' | 'consumed' | 'unverified'
  authority: 'verified' | 'unverified'
  publisherEvidence?: PublisherEvidence
  delegation?: DelegationFinding
  acceptance: 'undisclosed' | 'verified' | 'invalid' | 'not-required' | 'unchecked'
  refusal?: string
  missingFields?: string[]
}

export type Correction = { field: string, before: string, after: string, target: string }
export type State = {
  recordId: string
  recordDigest: string
  body: Body
  holds: string[]
  findings?: string[]
  correction?: Correction
  link?: Link
}
export type Reading = {
  history: State[]
  checks: Step[]
  continuity: 'verified' | 'incomplete' | 'broken'
  settlement: 'unknown'
  spendability: 'unknown'
  access: 'public-only'
  refusal?: string
}

function isCorrection(body: Body) {
  return body.op === 'UPDATE' && body.event?.changeReason === 'correction'
}

function verifySigners(record: RecordEnvelope, trust: Expectations, history: readonly State[]) {
  const { body, actorSignature, publisherSignature } = record
  check(body.issuer === trust.issuer, 'wrong-issuer')
  // The issuing authority for product facts can differ from the spending wallet.
  const role = actorRole(body, history)
  if (body.grantDigest) {
    // Validate the actual signer here. The grant, scope and time evidence
    // must also pass before the caller records verified authority.
    check(role === 'issuer' && isCorrection(body), 'outside-delegation')
  } else {
    check(body.actor === requiredActor(body, history, trust.issuer), 'unauthorised-actor')
  }
  check(verifies(body.actor, actorProof(body), actorSignature), 'bad-actor-signature')
  check(verifies(body.publisher, publisherProof(body, actorSignature, record.recoverySignature), publisherSignature),
    'bad-publisher-signature')
}

export function checkRecoveryAuthority(body: Body, trust: Expectations) {
  const authority = body.recoveryAuthority
  check(authority && /^0[23][a-f0-9]{64}$/.test(authority) &&
    ![body.actor, body.controller, body.issuer, body.publisher, trust.initialHolder?.custodian].includes(authority),
    'bad-recovery-authority')
  check(trust.recoveryAuthority, 'missing-recovery-authority')
  check(authority === trust.recoveryAuthority, 'wrong-recovery-authority')
  return authority
}

/** The verifier lacks applicable rules. Keep any independently checked
 * spend and signatures, but never accept a state or authorise a write. */
export class UnavailableProfile extends Refusal {}

export function verifyProduct(
  body: Body, trust: Expectations, profile: Profile, history: readonly State[],
): Correction | undefined {
  check(body.passportId === trust.passportId, 'wrong-passport')
  check(body.profile === profile.edition && body.profileDigest === profile.manifestDigest, 'untrusted-edition')
  profile.checkRecord?.(body)
  let subject: string | undefined, product: unknown
  try {
    product = JSON.parse(body.publicJSON)
    check(canonicalJson(product) === body.publicJSON, 'bad-product')
    subject = profile.subjectOf(product)
  } catch (error) {
    if (error instanceof Refusal) throw error
    throw new Refusal('bad-product')
  }
  check(subject != null, 'bad-product')
  check(body.subject === trust.subject && subject === trust.subject, 'wrong-subject')
  const previous = history.at(-1)
  if (!previous) return
  check(body.protectedDigest === previous.body.protectedDigest, 'product-changed')
  if (!isCorrection(body)) {
    check(body.publicJSON === previous.body.publicJSON, 'product-changed')
    return
  }
  check(body.format !== FORMAT && profile.issuerCorrection, 'unsupported-correction')
  const event = body.event!
  const ref = event.references?.[0]
  const target = ref?.purpose === 'target' ? ref.recordId : previous.recordId
  check(typeof target === 'string' && sameMap(event, {
    eventFormat: 'dpp-event@1', changeReason: 'correction',
    ...(ref && { references: [{ purpose: 'target', recordId: target }] }),
  }), 'bad-event')
  const change = profile.issuerCorrection(JSON.parse(previous.body.publicJSON), product)
  // A transfer or hold can intervene. A newer correction to this field
  // supersedes the old target even if the text later returns to its old value.
  if (target !== previous.recordId) {
    const index = history.findIndex(s => s.recordId === target)
    check(index >= 0, 'unknown-target')
    check(!history.slice(index + 1).some(s => s.correction?.field === change.field), 'superseded-target')
  }
  return { ...change, target }
}

export function evidenceDigest(body: Pick<Body, 'publicJSON' | 'protectedDigest'>): string {
  return digest(encodeStrictCbor({ publicJSON: body.publicJSON, protectedDigest: body.protectedDigest }))
}

export function verifyAcceptance(tx: Transaction, sources: readonly Source[], body: ProofBody, proof: Acceptance): void {
  check(proof && Object.keys(proof).length === 2 && Object.hasOwn(proof, 'decision') &&
    Object.hasOwn(proof, 'signature'), 'bad-acceptance')
  const { decision, signature } = proof
  check(decision && Object.keys(decision).length === 4 && decision.slot === 'recipient' &&
    decision.decision === 'accept' && decision.evidenceDigest === evidenceDigest(body) &&
    utc(decision.decisionAt) && decision.decisionAt >= body.timestamp && decision.decisionAt < body.expiresAt &&
    typeof signature === 'string' && /^[0-9a-f]{2,144}$/.test(signature) && signature.length % 2 === 0,
  'bad-acceptance')
  const message = recipientProof(tx, sources.map(s => s.satoshis), body, decision)
  check(verifies(spendingIdentity(body), message, Uint8Array.from(Utils.toArray(signature, 'hex'))), 'bad-acceptance')
}

type ReviewTime = { now: string } | { receiptTxid: string }

export function verifyControl(body: Body, trust: Expectations, prior?: State, allocation = false) {
  const initial = trust.initialHolder
  const managed = body.format === MANAGED_FORMAT || (supportsDelegation(body.format) && initial?.custodian !== undefined)
  const recovery = body.op === 'TRANSFER' && body.event?.changeReason === 'recovery'
  if (recovery) check(supportsRecovery(body.format), 'unsupported-recovery')
  if (managed) {
    check(initial && initial.custodian !== undefined, 'wrong-custody')
    const { custodian, controller } = initial
    check(/^0[23][a-f0-9]{64}$/.test(custodian) && custodian !== trust.issuer &&
      custodian !== controller && custodian !== body.publisher, 'bad-custodian')
    // One exit to the existing controller. Custodian substitution, retirement
    // and replacement require authority outside this trial.
    const inCare = !prior || prior.body.custodian !== undefined
    const exiting = inCare && body.op === 'TRANSFER'
    check(body.controller !== custodian && (!inCare || body.controller === controller), 'wrong-controller')
    check(body.custodian === (inCare && !exiting ? custodian : undefined), 'wrong-custody')
    if (exiting) {
      check(body.event && sameMap(body.event, {
        eventFormat: 'dpp-event@1', changeReason: 'profile:managed-exit',
      }), 'missing-exit-instruction')
    } else if (prior && inCare) {
      check(body.op === 'UPDATE' && body.event?.references?.[0]?.purpose !== 'approval', 'unsupported-managed-action')
    } else {
      check(body.op !== 'TRANSFER' || !body.event || recovery, 'unexpected-exit')
    }
    if (body.units) {
      const other = body.custodian ? controller : custodian
      check(body.destinationScript !== trust.destinations[other], 'wrong-destination')
    }
  } else {
    check(initial?.custodian === undefined && !body.custodian, 'wrong-custody')
    check(body.op !== 'TRANSFER' || !body.event || recovery, 'unexpected-exit')
  }
  if (!prior && initial) {
    // Joint replacement approvals only authorise an issuer-controlled successor.
    check((body.format === DIRECT_FORMAT || supportsDelegation(body.format) || managed) &&
      body.op === 'ISSUE' && !body.event, 'unsupported-direct-issue')
    check(initial.controller !== trust.issuer && body.controller === initial.controller, 'wrong-controller')
    check(body.destinationScript === initial.destinationScript, 'wrong-destination')
    return
  }
  const previous = prior?.body.controller ?? trust.issuer
  const changingController = body.op === 'TRANSFER' && !prior?.body.custodian
  check(changingController ? body.controller !== previous : body.controller === previous, 'wrong-controller')
  if (body.op === 'RETIRE') return
  if (!prior && allocation) {
    check(body.destinationScript === trust.issueDestination, 'wrong-destination')
    return
  }
  const wallet = spendingIdentity(body)
  check(Object.hasOwn(trust.destinations, wallet) &&
    trust.destinations[wallet] === body.destinationScript &&
    (!initial || body.destinationScript !== initial.destinationScript) &&
    (body.op !== 'TRANSFER' || body.destinationScript !== prior?.body.destinationScript), 'wrong-destination')
}

function inspectEffect(
  tx: Transaction, sources: readonly Source[], fee: number, step: Step & { liveGrant?: DelegationReview }, trust: Expectations, profile: Profile,
  acceptances: ReadonlyMap<string, Acceptance>, requests: ReadonlySet<string>, nonces: ReadonlySet<string>,
  publishers: ReturnType<typeof publisherCheck>, history: readonly State[], review?: ReviewTime,
): State {
  const prior = history.at(-1)
  const assetId = prior ? trust.assetId : undefined
  const effect = candidate(tx, assetId)
  step.token = effect.token ? 'unit' : 'consumed'
  if (!prior && step.txid) check(step.txid + '_0' === trust.assetId, 'wrong-origin')
  const record = recordFrom(effect, !prior)
  const { body } = record
  check(!prior || body.format === prior.body.format, 'format-changed')
  let payment: Step['funding']
  if (body.format === FUNDED_FORMAT) {
    check(effect.index === 0, 'wrong-output-order')
    check(!prior || sources.length > 1, 'missing-fee-input')
    check(body.carrierSatoshis === (effect.token ? 1 : 0), 'wrong-carrier')
    const terms = trust.feeTerms
    payment = checkFunding(tx, sources, terms && Object.hasOwn(terms, body.requestId)
      ? terms[body.requestId] : undefined, body.feeLimitSatoshis, fee, !!step.txid)
  } else {
    check(sources.length === 1, 'unsupported-layout')
    const change = tx.outputs[1 - effect.index]
    check(!change || change.lockingScript.toHex() === (prior?.body.destinationScript ?? sources[0].lockingScript),
      'unexpected-change')
  }
  const output = tx.outputs[effect.index]
  const recordId = step.txid ? step.txid + ':' + effect.index : 'proposed'
  check(!prior || (body.assetId === assetId && body.previous === prior.recordId &&
    body.previousDigest === prior.recordDigest), 'wrong-link')
  check(!requests.has(body.requestId) && !nonces.has(body.nonce), 'replayed-request')
  check(!prior || body.timestamp > prior.body.timestamp, 'bad-time')
  check(body.units === (effect.token ? 1 : 0) && body.outputIndex === effect.index &&
    body.carrierSatoshis === output.satoshis && body.destinationScript === effect.destinationScript, 'wrong-effect')
  check(fee <= body.feeLimitSatoshis && body.feeLimitSatoshis <= trust.feeLimitSatoshis, 'fee-limit')
  const txid = step.txid ?? (review && 'receiptTxid' in review ? review.receiptTxid : undefined)
  const evidence = publishers(body, txid && txid + ':' + effect.index, review && 'now' in review ? review.now : undefined)
  verifySigners(record, trust, history)
  if (evidence) step.publisherEvidence = evidence
  if (!body.grantDigest && !body.recoveryAuthority) step.authority = 'verified'
  const correction = verifyProduct(body, trust, profile, history)
  verifyControl(body, trust, prior, profile.allocation)
  // Managed and exceptional instructions bind an exact fee. Only the
  // separately funded version permits ordinary wallet change here.
  const exactCost = (body.format === FUNDED_FORMAT || tx.outputs.length === 1) && fee === body.feeLimitSatoshis
  if (prior?.body.custodian) check(exactCost, 'wrong-managed-fee')
  const link = readLink(body, profile.allocation)
  const { status, ...restrictions } = transition(body, recordId, link, history, profile)
  check(body.status === status, 'wrong-status')
  if (body.recoveryAuthority) {
    check(exactCost, 'wrong-recovery-fee')
    const authority = checkRecoveryAuthority(body, trust)
    check(record.recoverySignature && verifies(authority, recoveryProof(body, record.actorSignature),
      record.recoverySignature), 'bad-recovery-signature')
    step.authority = 'verified'
  }
  if (body.grantDigest) {
    check(correction?.field === '/careNote', 'outside-delegation')
    if (txid) {
      const finding = historicalDelegation(body, history, trust, txid + ':' + effect.index)
      check(!evidence || evidence.at === finding.spentAt, 'wrong-execution-time')
      step.delegation = finding
    } else {
      check(review && 'now' in review, 'delegation-status-unavailable')
      step.liveGrant = currentDelegation(body, history, trust, review.now)
    }
    step.authority = 'verified'
  }
  if (requiresAcceptance(body)) {
    step.acceptance = 'undisclosed'
    if (acceptances.has(body.requestId)) {
      step.acceptance = 'invalid'
      const proof = acceptances.get(body.requestId)!
      verifyAcceptance(tx, sources, body, proof)
      check(!evidence || proof.decision.decisionAt <= evidence.at, 'future-acceptance')
      step.acceptance = 'verified'
    }
  } else step.acceptance = 'not-required'
  if (payment) step.funding = payment
  return { body, ...restrictions, recordId, recordDigest: digest(encodeStrictCbor(record)),
    ...(link && { link }), ...(correction && { correction }) }
}

function fundingHistory(trust: Expectations) {
  const spent = new Set<string>()
  const parents = new Map<string, Transaction>()
  const parentFor = (id: string) => {
    const parent = parents.get(id)
    if (parent) return parent
    const raw = trust.fundingTransactions?.[id]
    if (raw === undefined) return
    const tx = parseTransaction(raw)
    check(tx.id('hex') === id, 'wrong-funding-parent')
    parents.set(id, tx)
    return tx
  }
  return {
    sources: (tx: Transaction, first: Source) => resolveSources(tx, first, parentFor, spent),
    record(tx: Transaction) {
      for (const input of tx.inputs) spent.add(inputPoint(input))
      parents.set(tx.id('hex'), tx)
    },
  }
}

/** Inspect one branch of an unsigned layout. This cannot authorise a spend.
 * The wallet must resolve any replacement and check recipient consent. */
export function inspectProposal(
  hex: string, transactions: readonly string[], trust: Expectations, profile: Profile,
  acceptances: ReadonlyMap<string, Acceptance>, review?: ReviewTime,
) {
  const funding = fundingHistory(trust)
  const history = transactions.length ? replay(transactions, trust, profile, acceptances, funding) : undefined
  check(!history?.refusal && !history?.checks.some(s => s.acceptance === 'undisclosed'),
    history?.refusal ?? 'incomplete-history')
  const states = history?.history ?? []
  const prior = states.at(-1)
  check(prior?.body.op !== 'RETIRE', 'after-retirement')
  const source = prior ? {
    outpoint: prior.recordId, satoshis: prior.body.carrierSatoshis,
    lockingScript: parseTransaction(transactions.at(-1)!).outputs[prior.body.outputIndex].lockingScript.toHex(),
  } : trust.funding
  if (!prior) check(trust.assetId === '' && plainLock(source.lockingScript) &&
    Number.isSafeInteger(source.satoshis) && source.satoshis > 0, 'bad-funding')
  const tx = parseTransaction(hex)
  const sources = funding.sources(tx, source)
  const fee = verifyLayout(tx, sources)
  check(tx.inputs.every(input => input.unlockingScript?.chunks.length === 0), 'already-signed')
  const step: Step & { liveGrant?: DelegationReview } = { token: 'unverified', authority: 'unverified', acceptance: 'unchecked' }
  const { body, link, correction, holds, findings } = inspectEffect(tx, sources, fee, step, trust, profile, acceptances,
    new Set(states.map(s => s.body.requestId)), new Set(states.map(s => s.body.nonce)), publisherCheck(trust.publisher), states, review)
  const dependency = states.find(state => state.link)?.link ?? link
  check(!link || !prior || profile.allocation, 'unsupported-replacement-action')
  const carriedHolds = body.recoveryAuthority ? holds.map(recordId => {
    const origin = states.find(s => s.recordId === recordId)!.body
    const reason = origin.event?.changeReason
    check(reason === 'hold' || reason === 'invalidation-reversal', 'wrong-recovery-holds')
    return { recordId, reason, releaseBy: origin.actor } as const
  }) : undefined
  return { body, prior, fee, source, sources, funding: step.funding, correction, holds, findings, carriedHolds, delegation: step.liveGrant ?? step.delegation,
    actorRole: body.grantDigest ? 'delegate' as const : actorRole(body, states),
    acceptance: step.acceptance, dependency, publisherEvidence: step.publisherEvidence }
}

/** Verify one proposed branch from its deployment. There is deliberately no
 * network lookup, chain selection or current unspent assertion in this reader. */
export function readHistory(
  transactions: readonly string[], trust: Expectations, profile: Profile,
  acceptances: ReadonlyMap<string, Acceptance> = new Map(),
): Reading {
  return replay(transactions, trust, profile, acceptances, fundingHistory(trust))
}

function replay(
  transactions: readonly string[], trust: Expectations, profile: Profile,
  acceptances: ReadonlyMap<string, Acceptance>, funding: ReturnType<typeof fundingHistory>,
): Reading {
  const result: Reading = {
    history: [], checks: [], continuity: 'incomplete', settlement: 'unknown', spendability: 'unknown', access: 'public-only',
  }
  if (!transactions.length) return { ...result, refusal: 'missing-history' }
  let source = trust.funding
  const requests = new Set<string>()
  const nonces = new Set<string>()
  let publishers: ReturnType<typeof publisherCheck> | undefined
  for (const hex of transactions) {
    const step: Step = { token: 'unverified', authority: 'unverified', acceptance: 'unchecked' }
    result.checks.push(step)
    try {
      const prior = result.history.at(-1)
      check(prior?.body.op !== 'RETIRE', 'after-retirement')
      check(prior || (plainLock(source.lockingScript) && Number.isSafeInteger(source.satoshis) && source.satoshis > 0),
        'bad-funding')
      const tx = parseTransaction(hex)
      step.txid = tx.id('hex')
      const sources = funding.sources(tx, source)
      const fee = verifySpend(tx, sources)
      step.spent = source.outpoint
      if (prior && tx.outputs.every(out => plainLock(out.lockingScript.toHex()))) step.token = 'consumed'
      publishers ??= publisherCheck(trust.publisher)
      const state = inspectEffect(tx, sources, fee, step, trust, profile, acceptances, requests, nonces, publishers, result.history)
      funding.record(tx)
      requests.add(state.body.requestId)
      nonces.add(state.body.nonce)
      result.history.push(state)
      const output = tx.outputs[state.body.outputIndex]
      source = { outpoint: state.recordId, satoshis: output.satoshis!, lockingScript: output.lockingScript.toHex() }
    } catch (error) {
      step.refusal = error instanceof Refusal ? error.message : 'bad-transaction'
      if (error instanceof Refusal && error.missingFields?.length) step.missingFields = error.missingFields
      const continuity = error instanceof UnavailableProfile || step.refusal === 'missing-publisher-evidence' || step.refusal === 'missing-recovery-authority' ||
        step.refusal === 'missing-funding-parent' || step.refusal === 'missing-fee-terms' ||
        missingAuthority(step.refusal) ? 'incomplete' : 'broken'
      return { ...result, continuity, refusal: step.refusal }
    }
  }
  // A single branch cannot demonstrate completion, even after a later
  // update omits the link. Joint verification consumes both histories.
  if (!result.checks.some(step => step.acceptance === 'undisclosed') && !result.history.some(s => s.link)) {
    result.continuity = 'verified'
  }
  return result
}
