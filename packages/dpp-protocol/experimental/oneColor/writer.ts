// Node-only, test-network writer trial. Only trusted wallet workers may open
// the private journal. The database coordinates workers sharing this file.
import { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import { Beef, MerklePath, Transaction, Utils, type ChainTracker } from '@bsv/sdk'
import { ISSUE, type Custody } from '@bsv/color-permission-module'
import { checkAllocationAction, reviewAllocation, type AllocationView, type LotBranch } from '../../oneColor/allocation.js'
import { commitment, type Approval, type Receipt } from '../../oneColor/allocationPlan.js'
import type { DelegationSource } from '../../oneColor/delegation.js'
import { check, Refusal, utc, type Acceptance, type Body } from './record.js'
import { inspectProposal, readHistory, type Expectations, type Profile } from './reader.js'
import { checkLotReady, unsignedLayout, type LocalLotEvidence } from './walletReview.js'
import { attachedSources, parseTransaction, resolveSources, verifySpend, type Source } from './transaction.js'
import {
  beginDelivery, current, destination, fresh, observe, outcome, recordAnswer,
  type Answer, type Observation, type Policy, type Publication, type Routes, type Signed, type Target, type Ticket,
} from './publication.js'

export type Draft = {
  trust: Expectations
  history: readonly string[]
  acceptances: [string, Acceptance][]
  unsigned: string
  custody: Custody | null
}
export type Key = { passportId: string, requestId: string }
// Optional private storage for a mill. The host supplies the independent
// checkpoint. Retention runs inside the same transaction as the local edit.
export interface AllocationJournal {
  open(db: DatabaseSync, owner: string, recover: () => void): string | void
  current(db: DatabaseSync): void
  change<T>(db: DatabaseSync, fn: () => T, pins: () => AllocationView['pins'], source?: 'recheck'): T
  replicate?(): Promise<() => void>
}

type Entry = {
  draft: Draft
  owner: string
  op: Body['op']
  source: Source
  phase: 'reserved' | 'cancelled' | 'signing' | 'signed'
  interrupted?: boolean
  signed?: Signed
  publication: Publication
}

// A reservation is not current authority. The trusted writer supplies live
// status independently at reservation, signature and network submission.
function refreshed(trust: Expectations, source?: DelegationSource) {
  if (!source) return trust
  const active = source()
  return { ...trust, delegation: active?.delegation, delegationEvidence: active?.delegationEvidence }
}

function inspect(draft: Draft, profile: Profile, source: DelegationSource | undefined, now: string) {
  const proofs = new Map(draft.acceptances)
  check(proofs.size === draft.acceptances.length, 'duplicate-decision')
  const step = inspectProposal(draft.unsigned, draft.history, refreshed(draft.trust, source), profile, proofs,
    source ? { now } : undefined)
  const { body, dependency, acceptance } = step
  check(!dependency || profile.allocation, 'replacement-evidence-required')
  check(acceptance !== 'undisclosed', 'missing-acceptance')
  check(body.op === 'RETIRE' ? draft.custody === null : draft.custody?.assetId === (body.assetId ?? ISSUE),
    'wrong-selector')
  return step
}

// No second call to the signer on recovery. Verify a recovered wallet result
// exactly as we would the initial result, including the parent in AtomicBEEF.
function verifyResult(entry: Entry, atomicBeef: string, profile: Profile, delegation?: DelegationSource): Signed {
  const { draft, source } = entry
  check(/^(?:[a-f0-9]{2})+$/.test(atomicBeef), 'bad-wallet-result')
  let tx: Transaction
  try {
    // Keep the wallet's BEEF version. Serialising just the Transaction
    // defaults to BEEF v1, even when Wallet Toolbox returned v2.
    const proof = Beef.fromBinaryStrict(Utils.toArray(atomicBeef, 'hex'))
    check(proof.atomicTxid && proof.isAtomic(), 'bad-wallet-result')
    const subject = proof.findAtomicTransaction(proof.atomicTxid)
    check(subject && Utils.toHex(proof.toBinaryAtomic(proof.atomicTxid)) === atomicBeef, 'bad-wallet-result')
    tx = subject
  } catch {
    throw new Refusal('bad-wallet-result')
  }
  check(unsignedLayout(tx) === draft.unsigned, 'review-changed')
  const [first] = attachedSources(tx)
  check(isDeepStrictEqual(first, source), 'wrong-source')
  const raw = tx.toHex()
  const txid = tx.id('hex')
  const assetId = entry.op === 'ISSUE' ? txid + '_0' : draft.trust.assetId
  const report = readHistory([...draft.history, raw], { ...refreshed(draft.trust, delegation), assetId },
    profile, new Map(draft.acceptances))
  // Persist the exact signed action. A single linked branch cannot by itself
  // establish that every other participant has finished.
  check(report.continuity === 'verified' || (profile.allocation && !report.refusal &&
    report.history.some(s => s.link) && report.checks.every(s => s.acceptance !== 'undisclosed')),
  report.refusal ?? 'incomplete-history')
  return { txid, assetId, recordId: report.history.at(-1)!.recordId, raw, atomicBeef }
}

type Row = { seq: number, revision: number, data: string }
const decode = (row: { data: string }) => JSON.parse(row.data) as Entry

const participants = ({ plan }: Approval) => [...plan.sources, ...plan.outputs].map(p => p.passportId)

// Follow both directions through intermediate lots. A source dispute can
// affect a later split, and a disputed child can prevent source closure.
function linkedLots(approvals: Approval[], start: string[]) {
  const linked = new Set(start)
  const groups = approvals.map(participants)
  for (const id of linked) {
    for (const group of groups) {
      if (group.includes(id)) for (const participant of group) linked.add(participant)
    }
  }
  return linked
}

export class Writer {
  private readonly db: DatabaseSync
  private readonly generation?: string
  private readonly owner: string
  private readonly profile: Profile
  private readonly policy: Policy
  private readonly now: () => string

  constructor(file: string, owner: string, profile: Profile, policy: Policy, now: () => string,
    private readonly delegation?: DelegationSource, private readonly recoveryAuthority?: () => string | undefined,
    private readonly allocations?: () => AllocationView, private readonly journal?: AllocationJournal) {
    check(owner.length > 0 && [1, 2].includes(policy.required) &&
      Number.isSafeInteger(policy.maxAgeMs) && policy.maxAgeMs > 0, 'bad-writer-policy')
    this.owner = owner
    this.profile = profile
    this.policy = { ...policy }
    this.now = now
    this.db = new DatabaseSync(file)
    try {
      check(!journal || (profile.allocation && allocations), 'allocation-evidence-required')
      check(journal || !this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'mill_checkpoint'").get(),
        'mill-journal-required')
      this.db.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA synchronous = FULL;
        CREATE TABLE IF NOT EXISTS config (id INTEGER PRIMARY KEY, policy TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS attempts (
          seq INTEGER PRIMARY KEY, passport TEXT NOT NULL, request TEXT NOT NULL, nonce TEXT NOT NULL,
          input TEXT NOT NULL, cancelled INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0,
          data TEXT NOT NULL, UNIQUE(passport, request), UNIQUE(passport, nonce)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS reserved_input ON attempts(input) WHERE cancelled = 0;
        CREATE TABLE IF NOT EXISTS reserved_coins (
          point TEXT PRIMARY KEY, attempt INTEGER NOT NULL REFERENCES attempts(seq)
        );
        INSERT OR IGNORE INTO reserved_coins SELECT input, seq FROM attempts WHERE cancelled = 0;
        CREATE TABLE IF NOT EXISTS observations (seq INTEGER PRIMARY KEY, point TEXT NOT NULL, data TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS by_point ON observations(point, seq);
      `)
      if (profile.allocation) this.db.exec(
        'CREATE TABLE IF NOT EXISTS allocations (digest TEXT PRIMARY KEY, document TEXT NOT NULL)',
      )
      const config = JSON.stringify([profile.edition, profile.manifestDigest, policy.required, policy.maxAgeMs])
      this.db.prepare('INSERT OR IGNORE INTO config VALUES (1, ?)').run(config)
      check(this.db.prepare('SELECT policy FROM config WHERE id = 1').get()?.policy === config, 'policy-changed')
      const generation = journal?.open(this.db, owner, () => this.recheckRestored())
      if (generation) this.generation = generation
    } catch (error) {
      this.close()
      throw error
    }
  }

  close() { this.db.close() }

  // Explicitly retain ordinary edits, including observations and takeovers.
  // A release also waits for its own attempt or ticket below.
  async replicateMill() {
    check(this.journal?.replicate, 'mill-replica-required')
    const verify = await this.journal.replicate()
    verify()
  }

  // Export only from this writer's journal, with the independently supplied
  // settings that are actually in use, including pins for future children.
  millJournal(settings: {
    owner: string, policy: Policy, approval: { profile: string, bindingDigest: string }, pins: AllocationView['pins']
  }) {
    check(this.journal && this.allocations, 'mill-journal-required')
    this.journal.current(this.db)
    check(settings.owner === this.owner && settings.approval.profile === this.profile.edition &&
      settings.approval.bindingDigest === this.profile.manifestDigest && isDeepStrictEqual(settings.policy, this.policy) &&
      isDeepStrictEqual(settings.pins, this.allocations().pins), 'wrong-mill-settings')
    return this.journal
  }

  // A backup can establish what we sent, never today's spendability.
  // Preserve uncertain signatures and tickets. Require the original
  // provider histories again, including spent ancestors and retirements.
  private recheckRestored() {
    const update = this.db.prepare('UPDATE attempts SET data = ?, revision = revision + 1 WHERE seq = ?')
    for (const row of this.db.prepare('SELECT seq, data FROM attempts WHERE cancelled = 0').all()) {
      const entry = decode(row as Row)
      const state = outcome(entry.publication, entry.op === 'ISSUE')
      if (entry.phase !== 'signing') {
        if (!entry.signed || !(state.network === 'seen' || state.inclusion === 'verified' || state.disputed)) continue
        entry.publication.reconciling = true
      }
      entry.interrupted = true
      // A second takeover of an already suspended attempt changes only
      // the writer generation. Keep the original change and its revision.
      const data = JSON.stringify(entry)
      if (data !== row.data) update.run(data, row.seq)
    }
  }

  private allocationAttempts() {
    const rows = this.db.prepare('SELECT passport, request, data FROM attempts WHERE cancelled = 0 ORDER BY seq')
      .all() as { passport: string, request: string, data: string }[]
    const attempts = rows.map(row => {
      const entry = decode(row)
      const key = { passportId: row.passport, requestId: row.request }
      const { admitted, blocked, visible } = outcome(entry.publication, entry.op === 'ISSUE')
      return { entry, key, admitted, blocked, visible }
    })
    // A current observation may contradict an admitted branch before a
    // paired history check has identified the spender. Only test the tip.
    const spent = new Set(attempts.filter(a => a.admitted).map(a => a.entry.source.outpoint))
    for (const attempt of attempts) {
      const { signed, op } = attempt.entry
      if (signed && attempt.admitted && op !== 'RETIRE' && !spent.has(signed.recordId) &&
        this.observation(signed.recordId)?.disputed) {
        attempt.blocked = true
        attempt.admitted = false
      }
    }
    return attempts
  }

  /** Local evidence for one mill. Keep the independent pins outside the journal.
   * A signed attempt only enters the observed branch after both admissions. */
  lotEvidence(): LocalLotEvidence {
    check(this.profile.allocation, 'unsupported-allocation')
    this.journal?.current(this.db)
    const branches = new Map<string, LotBranch>()
    const stopped = new Set<string>()
    const unresolved: string[] = []
    const pendingIssues: string[] = []
    for (const { entry: e, admitted, blocked, visible, key } of this.allocationAttempts()) {
      const id = key.passportId
      const last = e.publication.log.at(-1)
      const uncertain = last && ['requested', 'unavailable', 'queued'].includes(last.answer)
      if (!admitted && e.op === 'ISSUE') pendingIssues.push(id)
      if (blocked || e.interrupted || (uncertain && (last.target !== 'network' || !visible))) unresolved.push(id)
      if (stopped.has(id)) continue
      if (!e.signed || !admitted) {
        // A later draft embeds its own history. It must never reinstate an
        // earlier disputed spend, or make a disputed source look available.
        if (blocked) branches.delete(id)
        stopped.add(id)
        continue
      }
      const branch: LotBranch = { passportId: id, transactions: [...e.draft.history, e.signed.raw] }
      if (e.draft.acceptances.length) branch.acceptances = Object.fromEntries(e.draft.acceptances)
      if (e.draft.trust.fundingTransactions) branch.fundingTransactions = e.draft.trust.fundingTransactions
      branches.set(id, branch)
    }
    const approvals: Approval[] = [], receipts: Receipt[] = []
    for (const row of this.db.prepare('SELECT document FROM allocations ORDER BY rowid').all()) {
      const record: Approval | Receipt = JSON.parse(String(row.document))
      if ('plan' in record) approvals.push(record)
      else receipts.push(record)
    }
    const evidence: LocalLotEvidence = { approvals, receipts, branches: [...branches.values()] }
    if (pendingIssues.length) evidence.pendingIssues = pendingIssues
    if (unresolved.length) evidence.suspended = [...linkedLots(approvals, unresolved)]
    return evidence
  }

  retainAllocation(document: Approval | Receipt) {
    return this.atomic(() => {
      check(this.profile.allocation && this.allocations, 'allocation-evidence-required')
      const digest = commitment(document)
      const inserted = this.db.prepare('INSERT OR IGNORE INTO allocations VALUES (?, ?)')
        .run(digest, JSON.stringify(document))
      const result = reviewAllocation(this.profile, this.allocations())
      const group = result.processes.find(p => p.digest === ('plan' in document ? digest : document.result.approval))
      check(result.status !== 'refused' && group && ('plan' in document || group.confirmed),
        result.reason ?? 'unverified-allocation')
      return inserted.changes === 1
    })
  }

  /** An outstanding call, including a lost answer, always takes precedence
   * over a new signature. Return the original key for status reconciliation. */
  resumeAllocation(digest: string) {
    return this.atomic(() => {
      check(this.allocations, 'allocation-evidence-required')
      const view = this.allocations()
      const { approvals } = view.evidence
      const approval = approvals.find(a => commitment(a) === digest)
      check(approval, 'missing-approval')
      const affected = linkedLots(approvals, participants(approval))
      const pending = this.allocationAttempts().filter(a => affected.has(a.key.passportId) && !a.admitted).map(a => a.key)
      if (pending.length) return { step: 'reconcile', pending } as const
      const report = reviewAllocation(this.profile, view)
      const group = report.processes.find(p => p.digest === digest)
      check(group && report.status !== 'refused', report.reason ?? 'missing-approval')
      const remaining = (ids: string[]) => ids.filter(id =>
        !report.lots.find(l => l.passportId === id)?.dependencies.includes(digest))
      if (group.held !== group.inputs.length) return { step: 'reserve', passports: remaining(group.inputs) } as const
      if (group.issued !== group.outputs.length) return { step: 'issue', passports: remaining(group.outputs) } as const
      if (!group.confirmed) return { step: 'confirm' } as const
      if (!group.completedAt) return { step: 'decide', passports: group.inputs.filter(id =>
        !report.lots.find(l => l.passportId === id)?.outputs.some(o => group.outputs.includes(o.passportId))) } as const
      return { step: 'complete' } as const
    })
  }

  // Recover the request IDs even if the application lost its in-memory
  // references before the wallet returned anything.
  requests() {
    this.journal?.current(this.db)
    return this.db.prepare(`
      SELECT passport AS passportId, request AS requestId FROM attempts
      WHERE cancelled = 0 AND json_extract(data, '$.owner') = ? ORDER BY seq
    `).all(this.owner) as Key[]
  }

  // Transactions cover local checks and durable state changes only. No
  // database lock spans a prompt, signing call, provider query or submission.
  private atomic<T>(fn: () => T, source?: 'recheck'): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = this.journal ? this.journal.change(this.db, fn, () => this.allocations!().pins, source) : fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private lookup(key: Key) {
    return this.db.prepare('SELECT seq, revision, data FROM attempts WHERE passport = ? AND request = ?')
      .get(key.passportId, key.requestId) as Row | undefined
  }

  private read(key: Key) {
    const row = this.lookup(key)
    check(row, 'unknown-request')
    return row
  }

  private edit<T>(key: Key, change: (entry: Entry, row: Row) => T, source?: 'recheck') {
    return this.atomic(() => {
      const row = this.read(key)
      const entry = decode(row)
      const result = change(entry, row)
      this.db.prepare('UPDATE attempts SET data = ?, cancelled = ?, revision = revision + 1 WHERE seq = ?')
        .run(JSON.stringify(entry), Number(entry.phase === 'cancelled'), row.seq)
      return result
    }, source)
  }

  private ancestors(passport: string, before: number) {
    const rows = this.db.prepare('SELECT data FROM attempts WHERE passport = ? AND seq < ? AND cancelled = 0 ORDER BY seq')
      .all(passport, before) as { data: string }[]
    return rows.map(decode)
  }

  private clear(passport: string, before: number) {
    return this.ancestors(passport, before).every(e => e.phase === 'signed' &&
      outcome(e.publication, e.op === 'ISSUE').admitted)
  }

  private inspectCurrent(draft: Draft, at: string, beforeTicket?: AllocationView) {
    const step = inspect(draft, this.profile, this.delegation, at)
    if (this.profile.allocation) {
      check(this.allocations, 'allocation-evidence-required')
      checkLotReady(beforeTicket?.evidence ?? this.lotEvidence(), step.body.passportId)
      checkAllocationAction(this.profile, beforeTicket ?? this.allocations(), { ...draft, body: step.body, now: at })
    }
    if (step.body.recoveryAuthority) {
      // An old reservation retains its proof for replay. It cannot appoint
      // the authority to approve a new spend or a later submission.
      const active = this.recoveryAuthority?.()
      check(active, 'missing-recovery-authority')
      check(active === step.body.recoveryAuthority, 'wrong-recovery-authority')
      check(utc(at) && step.body.timestamp <= at && at < step.body.expiresAt, 'outside-window')
    }
    return step
  }

  reserve(draft: Draft) {
    return this.atomic(() => {
      const { source, sources, body } = this.inspectCurrent(draft, this.now())
      const { passportId, requestId, nonce, op } = body
      const key = { passportId, requestId }
      const existing = this.lookup(key)
      if (existing) {
        check(isDeepStrictEqual(decode(existing).draft, draft), 'request-changed')
        return { key, created: false }
      }
      const previous = this.ancestors(passportId, Number.MAX_SAFE_INTEGER).at(-1)
      if (previous) {
        check(previous.signed && this.clear(passportId, Number.MAX_SAFE_INTEGER), 'writer-pending')
        check(previous.op !== 'RETIRE' && previous.signed.recordId === source.outpoint &&
          previous.signed.assetId === draft.trust.assetId && previous.signed.raw === draft.history.at(-1),
          'stale-source')
      }
      const entry: Entry = {
        draft, owner: this.owner, op, source, phase: 'reserved',
        publication: { log: [], proofs: [], competitors: [] },
      }
      const result = this.db.prepare(
        'INSERT OR IGNORE INTO attempts(passport, request, nonce, input, data) VALUES (?, ?, ?, ?, ?)',
      ).run(passportId, requestId, nonce, source.outpoint, JSON.stringify(entry))
      check(result.changes === 1, 'input-or-nonce-reserved')
      // Reserve every fee input and the passport in the same transaction.
      // A fee coin can also be the first funding input of another issue.
      const claim = this.db.prepare('INSERT OR IGNORE INTO reserved_coins VALUES (?, ?)')
      for (const coin of sources) {
        check(claim.run(coin.outpoint, result.lastInsertRowid).changes === 1, 'input-or-nonce-reserved')
      }
      return { key, created: true }
    })
  }

  cancel(key: Key) {
    this.edit(key, (entry, row) => {
      check(entry.owner === this.owner && entry.phase === 'reserved' &&
        !entry.publication.competitors.length, 'cannot-cancel')
      this.db.prepare('DELETE FROM reserved_coins WHERE attempt = ?').run(row.seq)
      entry.phase = 'cancelled'
    })
  }

  private observation(point: string): Observation | undefined {
    const row = this.db.prepare('SELECT data FROM observations WHERE point = ? ORDER BY seq DESC LIMIT 1').get(point)
    return row && JSON.parse(String(row.data))
  }

  private recordObservation(point: string, routes: Routes, time: string) {
    const value = observe(this.observation(point), routes, point, time, this.policy)
    this.db.prepare('INSERT INTO observations(point, data) VALUES (?, ?)').run(point, JSON.stringify(value))
    return value
  }

  // The signer and sender may need to recheck the source independently.
  // Keep observations by outpoint, even across a cancelled draft.
  observe(key: Key, point: string, routes: Routes) {
    return this.atomic(() => {
      const entry = decode(this.read(key))
      const source = entry.op !== 'ISSUE' && point === entry.source.outpoint
      const successor = entry.op !== 'RETIRE' && point === entry.signed?.recordId
      check(entry.phase !== 'cancelled' && (source || successor), 'wrong-observation')
      return this.recordObservation(point, routes, this.now())
    })
  }

  private ready(entry: Entry, time: string, beforeTicket?: AllocationView) {
    const { body, acceptance } = this.inspectCurrent(entry.draft, time, beforeTicket)
    check(utc(time) && body.timestamp <= time && time < body.expiresAt, 'outside-window')
    if (acceptance === 'verified') {
      const proof = new Map(entry.draft.acceptances).get(body.requestId)!
      check(proof.decision.decisionAt <= time, 'future-acceptance')
    }
    if (body.op !== 'ISSUE') {
      check(current(this.observation(entry.source.outpoint), time, this.policy), 'source-unconfirmed')
    }
  }

  async sign(key: Key, release: (unsigned: string) => Promise<string>) {
    key = { ...key }
    const { unsigned, revision } = this.edit(key, (entry, row) => {
      check(entry.owner === this.owner && entry.phase === 'reserved', 'signing-unavailable')
      check(!entry.publication.competitors.length && this.clear(key.passportId, row.seq), 'reconciliation-required')
      this.ready(entry, this.now())
      entry.phase = 'signing'
      return { unsigned: entry.draft.unsigned, revision: row.revision + 1 }
    })
    if (this.journal?.replicate) {
      const pins = structuredClone(this.allocations!().pins)
      try {
        const verify = await this.journal.replicate()
        verify()
        check(isDeepStrictEqual(pins, this.allocations!().pins), 'wrong-mill-settings')
        const row = this.read(key)
        check(row.revision === revision, 'signing-unavailable')
        this.ready(decode(row), this.now())
      } catch (error) {
        // Only this live call knows that the wallet was never invoked.
        // A replacement must keep an interrupted attempt suspended.
        this.edit(key, (entry, row) => {
          check(row.revision === revision && entry.phase === 'signing' && !entry.interrupted, 'signing-unavailable')
          check(isDeepStrictEqual(pins, this.allocations!().pins), 'wrong-mill-settings')
          entry.phase = 'reserved'
        })
        throw error
      }
    }
    // Any exception or process exit here leaves an uncertain wallet outcome.
    // Neither an elapsed timeout nor an empty lookup can release this input.
    const result = await release(unsigned)
    const txid = this.recover(key, result)
    if (this.journal?.replicate) await this.replicateMill()
    return txid
  }

  recover(key: Key, atomicBeef: string) {
    return this.edit(key, entry => {
      if (entry.signed) {
        check(atomicBeef === entry.signed.atomicBeef, 'different-wallet-result')
        return entry.signed.txid
      }
      check(entry.phase === 'signing', 'not-signing')
      entry.signed = verifyResult(entry, atomicBeef, this.profile, this.delegation)
      delete entry.interrupted
      entry.publication.competitors = entry.publication.competitors.filter(hex => hex !== entry.signed!.raw)
      entry.phase = 'signed'
      return entry.signed.txid
    })
  }

  // Retain every approved source decision before submitting the first.
  private prepared(entry: Entry) {
    if (!this.profile.allocation) return
    const { body } = inspect(entry.draft, this.profile, this.delegation, this.now())
    const detail = body.event?.references?.[1]
    if (detail?.purpose !== 'detail') return
    const receipt = this.allocations!().evidence.receipts.find(r => commitment(r) === detail.digest)
    check(receipt, 'missing-confirmation')
    for (const hold of receipt.result.holds) {
      const row = this.db.prepare('SELECT data FROM attempts WHERE input = ? AND cancelled = 0').get(hold.recordId)
      check(row, 'decisions-not-prepared')
      const peer = decode(row as Row)
      const ref = inspect(peer.draft, this.profile, this.delegation, this.now()).body.event?.references?.[1]
      check(peer.signed && ref?.purpose === 'detail' && ref.digest === detail.digest &&
        !outcome(peer.publication, false).blocked, 'decisions-not-prepared')
    }
  }

  begin(key: Key, target: Target, origin?: string) {
    check(target !== 'network' || !this.journal?.replicate, 'mill-replica-required')
    return this.ticket(key, target, origin)
  }

  async beginNetwork(key: Key) {
    key = { ...key }
    // The ticket itself suspends this lot. Replay the approved view at the
    // new time only if the exact recorded ticket and independent pins survived.
    const before = this.journal?.replicate && structuredClone(this.allocations!())
    const delivery = this.ticket(key, 'network')
    if (before && this.journal?.replicate) {
      const verify = await this.journal.replicate()
      verify()
      check(isDeepStrictEqual(before.pins, this.allocations!().pins), 'wrong-mill-settings')
      const entry = decode(this.read(key))
      const last = entry.publication.log.at(-1)
      check(last?.answer === 'requested' && last.target === 'network' && last.txid === delivery.ticket.txid &&
        last.sequence === delivery.ticket.sequence, 'delivery-unavailable')
      this.ready(entry, this.now(), before)
      this.prepared(entry)
    }
    return delivery
  }

  private ticket(key: Key, target: Target, origin?: string) {
    return this.edit(key, (entry, row) => {
      check(entry.owner === this.owner && entry.signed, 'delivery-unavailable')
      check(this.clear(key.passportId, row.seq), 'ancestor-unresolved')
      const { signed, publication } = entry
      const time = this.now()
      const ticket = beginDelivery(publication, signed, entry.op === 'ISSUE', target, time, origin)
      if (target === 'network') {
        this.ready(entry, time)
        this.prepared(entry)
      } else if (this.profile.allocation) {
        checkLotReady(this.lotEvidence(), key.passportId)
      }
      const route = destination(target, signed)
      // Deployment bootstrapping queries admission. Never try to mint again.
      if (target === 'colour' && entry.op === 'ISSUE') {
        const { assetId, recordId } = signed
        const query = {
          type: 'color-admission', version: 1, assetId, topic: route, outpoints: [recordId.replace(':', '.')],
        }
        return { ticket, route, lookup: { service: 'ls_color_' + assetId, query } }
      }
      return { ticket, route, raw: signed.raw, atomicBeef: signed.atomicBeef }
    })
  }

  answer(key: Key, ticket: Ticket, answer: Answer) {
    this.edit(key, entry => recordAnswer(entry.publication, ticket, answer, this.now()))
  }

  // A two-provider check can span an outage or a process exit. Persist the
  // stop first. Only the matching revision and writer generation may lift it.
  beginReconciliation(key: Key) {
    return this.edit(key, (entry, row) => {
      check(entry.signed, 'unsigned')
      const state = outcome(entry.publication, entry.op === 'ISSUE')
      check(state.network === 'seen' || state.inclusion === 'verified' || state.disputed, 'network-pending')
      // The transaction under review may already have been spent by one
      // or more admitted actions. Require that exact continuation as well.
      const successors: string[] = []
      let pending: { raw: string, colour: boolean, passport: boolean } | undefined
      const later = this.db.prepare('SELECT data FROM attempts WHERE passport = ? AND seq > ? AND cancelled = 0 ORDER BY seq')
        .all(key.passportId, row.seq) as { data: string }[]
      for (const item of later) {
        const e = decode(item)
        // An independent hold on a later ticket cannot erase its earlier
        // admissions. That hold still needs its own reconciliation.
        const { colour, passport } = outcome(e.publication, e.op === 'ISSUE')
        if (!e.signed) break
        if (colour !== 'admitted' || passport !== 'admitted') {
          // One index may already have the next exact spend. This is
          // evidence for the ancestor only. The later ticket stays open.
          if (e.publication.log.some(d => d.target !== 'network')) {
            pending = { raw: e.signed.raw, colour: colour === 'admitted', passport: passport === 'admitted' }
          }
          break
        }
        successors.push(e.signed.raw)
      }
      entry.publication.reconciling = true
      return { txid: entry.signed.txid, revision: row.revision + 1, generation: this.generation, at: this.now(), successors,
        pending, recheckNetwork: entry.interrupted }
    }, 'recheck')
  }

  async finishReconciliation(key: Key, read: { txid: string, revision: number, generation?: string, at: string },
    headers: ChainTracker,
    result: { delivery?: { ticket: Ticket, answer: 'admitted' | 'missing' }, current?: string, networkSeen?: boolean }) {
    check(read.generation === this.generation, 'stale-reconciliation')
    // A matching pair may still serve unmined transactions after the
    // winning root was withdrawn. Recheck it outside the SQLite lock.
    const proof = decode(this.read(key)).publication.proofs.filter(p => !p.competitor).at(-1)
    const withdrawn = proof?.valid && !await MerklePath.fromHex(proof.path).verify(read.txid, headers)
    return this.edit(key, (entry, row) => {
      const { publication } = entry
      const time = this.now()
      check(publication.reconciling && entry.signed?.txid === read.txid && row.revision === read.revision &&
        fresh(read.at, time, this.policy),
        'stale-reconciliation')
      if (withdrawn) publication.proofs.push({ time, path: proof.path, valid: false })
      const state = outcome({ ...publication, reconciling: false }, entry.op === 'ISSUE')
      if ((entry.interrupted && !result.networkSeen) || !state.visible || !this.clear(key.passportId, row.seq)) return false
      // Commit the fresh pair and any ticket answer together. A newer
      // contradictory observation must survive an older in-flight check.
      if (result.current) {
        const point = result.current
        check(entry.op !== 'RETIRE' && entry.signed.recordId === point, 'wrong-observation')
        const observed = { at: read.at, passport: point, spendable: point }
        const value = this.recordObservation(point, { a: observed, b: observed }, time)
        check(!value.disputed, 'stale-reconciliation')
      }
      if (result.delivery) {
        const { ticket, answer } = result.delivery
        check(ticket.target !== 'network', 'wrong-delivery')
        recordAnswer(publication, ticket, answer, time)
      }
      delete publication.reconciling
      delete entry.interrupted
      return true
    }, 'recheck')
  }

  competingSpend(key: Key, hex: string) {
    this.edit(key, entry => {
      check(entry.phase !== 'cancelled', 'cancelled')
      const tx = parseTransaction(hex)
      const parents = entry.draft.trust.fundingTransactions
      const sources = resolveSources(tx, entry.source, id => {
        const raw = parents?.[id]
        return raw ? parseTransaction(raw) : entry.draft.history.map(parseTransaction).find(p => p.id('hex') === id)
      })
      verifySpend(tx, sources)
      if (entry.signed?.raw === hex || entry.publication.competitors.includes(hex)) return
      entry.publication.competitors.push(hex)
    })
  }

  async proof(key: Key, path: string, headers: ChainTracker, competitor?: string) {
    const row = this.read(key)
    const { signed, publication } = decode(row)
    check(signed, 'unsigned')
    if (competitor !== undefined) {
      check(publication.competitors.some(raw => parseTransaction(raw).id('hex') === competitor), 'unknown-competitor')
    }
    const txid = competitor ?? signed.txid
    const proof = MerklePath.fromHex(path)
    check(proof.toHex() === path && proof.path[0].some(l => l.txid && l.hash === txid), 'wrong-proof')
    const valid = await proof.verify(txid, headers)
    this.edit(key, (entry, latest) => {
      check(row.revision === latest.revision, 'stale-proof-check')
      const previous = entry.publication.proofs.filter(p => p.competitor === competitor).at(-1)
      check(valid || previous?.path === path, 'unverified-proof')
      if (previous?.path !== path || previous.valid !== valid) {
        entry.publication.proofs.push({ time: this.now(), path, valid, competitor })
      }
    })
    return valid
  }

  status(key: Key) {
    return this.atomic(() => {
      const row = this.read(key)
      const entry = decode(row)
      const { phase, signed, publication, op } = entry
      const result = outcome(publication, op === 'ISSUE')
      const ancestorsClear = this.clear(key.passportId, row.seq)
      const point = signed?.recordId ?? entry.source.outpoint
      const observation = this.observation(point)
      const available = current(observation, this.now(), this.policy)
      const successor = this.db.prepare('SELECT 1 FROM attempts WHERE passport = ? AND seq > ? AND cancelled = 0')
        .get(key.passportId, row.seq)
      let currentUnit = !!signed && !successor && ancestorsClear && result.admitted && op !== 'RETIRE' && available
      if (currentUnit && this.profile.allocation) {
        const report = !this.lotEvidence().suspended?.includes(key.passportId) &&
          this.allocations ? reviewAllocation(this.profile, this.allocations()) : undefined
        currentUnit = report?.status === 'verified' && report.lots.some(lot => lot.recordId === point && lot.availableGrams)
      }
      return {
        phase, owner: entry.owner, op, txid: signed?.txid, assetId: signed?.assetId, point,
        ...result, ancestorsClear, observation, currentUnit, deliveries: publication.log,
      }
    })
  }

  // Privileged local recovery only. Never include custody instructions or
  // private decisions in a public announcement or status report.
  restore(key: Key) {
    this.journal?.current(this.db)
    return decode(this.read(key))
  }
}
