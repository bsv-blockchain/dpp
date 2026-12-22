// Isolated passport trial. The production host still registers its existing
// record readers. Each manager checks one independently expected origin.
import type {
  LookupFormula, LookupQuestion, LookupService, OutputAdmittedByTopic, Storage, TopicManager,
} from '@bsv/overlay'
import { Transaction, type AdmittanceInstructions } from '@bsv/sdk'
import { PAYLOAD_DATA_CARRIER_KEY } from '@bsv/dpp-protocol'
import { generalFor } from '../../../dpp-protocol/experimental/oneColor/general.js'
import { readHistory, type Expectations } from '../../../dpp-protocol/experimental/oneColor/reader.js'
import { check, Refusal, type Body } from '../../../dpp-protocol/experimental/oneColor/record.js'
import { candidate, recordFrom } from '../../../dpp-protocol/experimental/oneColor/transaction.js'
import { DPP_SERVICE, MAX_LOOKUP_RESULTS } from '../../src/lsDpp.js'
import type { DppRecordStore } from '../../src/storage.js'
import { DPP_TOPIC, type AdmissionRefusals } from '../../src/tmDpp.js'

const empty = (): AdmittanceInstructions => ({ outputsToAdmit: [], coinsToRetain: [] })

export class GeneralTopic implements TopicManager, AdmissionRefusals {
  private readonly refusals = new Map<string, string>()
  // GASP checks a graph in order before inserting anything. A Merkle proof
  // can end the BEEF at a child even though the passport has a predecessor.
  // This cache supplies bytes only. The engine must still provide the coin.
  private readonly inspected = new Map<string, string>()

  constructor(
    private readonly trust: Expectations, private readonly storage: Pick<Storage, 'findOutput'>,
    private readonly profile = generalFor(trust.subject),
    private readonly indexLinks = false,
  ) {}

  refusalFor(txid: string) { return this.refusals.get(txid) }

  private async history(tx: Transaction, dryRun: boolean) {
    const branch = [tx.toHex()]
    let cursor = tx
    while (cursor.id('hex') + '_0' !== this.trust.assetId) {
      check(branch.length < MAX_LOOKUP_RESULTS && cursor.inputs.length > 0, 'incomplete-history')
      const { sourceTXID, sourceOutputIndex, sourceTransaction } = cursor.inputs[0]
      check(sourceTXID, 'unknown-predecessor')
      const point = sourceTXID + ':' + sourceOutputIndex
      let parent = sourceTransaction
      if (!parent) {
        const stored = await this.storage.findOutput(sourceTXID, sourceOutputIndex, DPP_TOPIC, undefined, true)
        const raw = dryRun && this.inspected.get(point)
        parent = stored?.beef ? Transaction.fromBEEF(stored.beef) : raw ? Transaction.fromHex(raw) : undefined
      }
      check(parent && parent.id('hex') === sourceTXID, 'missing-predecessor')
      branch.push(parent.toHex())
      cursor = parent
    }
    // Public admission cannot prove the separate private recipient decision.
    const report = readHistory(branch.reverse(), this.trust, this.profile)
    check(!report.refusal && report.history.length === branch.length, report.refusal ?? 'incomplete-history')
    // In the multi-asset index a link is a public dependency. Only a joint
    // reader with all the signed decisions can establish its completion.
    check(this.indexLinks || !report.history.some(state => state.link), 'replacement-evidence-required')
    return report.history.at(-1)!
  }

  async identifyAdmissibleOutputs(
    beef: number[], previousCoins: number[], _values?: number[], _mode?: string, context?: { dryRun?: boolean },
  ): Promise<AdmittanceInstructions> {
    const tx = Transaction.fromBEEF(beef)
    const txid = tx.id('hex')
    const dry = context?.dryRun === true
    try {
      const issue = txid + '_0' === this.trust.assetId
      if (issue) check(previousCoins.length === 0, 'unexpected-input')
      else {
        check(tx.inputs.length > 0, 'unsupported-layout')
        // A graph preview can start from an already stored ancestor. Actual
        // submissions must always spend the engine's unspent previous coin.
        const input = tx.inputs[0]
        const known = dry && previousCoins.length === 0 && input.sourceTXID &&
          await this.storage.findOutput(input.sourceTXID, input.sourceOutputIndex, DPP_TOPIC, false)
        check(known || (previousCoins.length === 1 && previousCoins[0] === 0), 'missing-live-predecessor')
      }
      const state = await this.history(tx, dry)
      if (dry) {
        this.inspected.set(state.recordId, tx.toHex())
        if (this.inspected.size > MAX_LOOKUP_RESULTS) this.inspected.delete(this.inspected.keys().next().value!)
      } else this.refusals.delete(txid)
      return { outputsToAdmit: [state.body.outputIndex], coinsToRetain: [...previousCoins] }
    } catch (error) {
      const reason = error instanceof Refusal ? error.message : 'invalid-record'
      if (!dry) {
        this.refusals.set(txid, reason)
        if (this.refusals.size > MAX_LOOKUP_RESULTS) this.refusals.delete(this.refusals.keys().next().value!)
      }
      // Returning empty instructions for a spend would still consume the
      // previous output in the overlay engine. Preserve it on refusal.
      if (previousCoins.length) throw error
      return empty()
    }
  }

  async identifyNeededInputs(beef: number[]) {
    const tx = Transaction.fromBEEF(beef)
    if (tx.id('hex') + '_0' === this.trust.assetId || tx.inputs.length === 0) return []
    // The profile always places the passport first. Ordinary fee coins,
    // including prior change, are never passport ancestry for GASP.
    const input = tx.inputs[0]
    return [{ txid: input.sourceTXID!, outputIndex: input.sourceOutputIndex }]
  }

  async getDocumentation() { return 'Signed passport history from one pinned 1Color deployment.' }
  async getMetaData() { return { name: DPP_TOPIC, shortDescription: await this.getDocumentation() } }
}

export class GeneralLookup implements LookupService {
  readonly admissionMode = 'whole-tx' as const
  readonly spendNotificationMode = 'none' as const

  constructor(private readonly trust: Expectations, private readonly records: DppRecordStore,
    private readonly indexed?: (recordId: string, body: Body) => void) {}

  async outputAdmittedByTopic(payload: OutputAdmittedByTopic) {
    if (payload.topic !== DPP_TOPIC) return
    check(payload.mode === 'whole-tx', 'missing-transaction')
    const tx = Transaction.fromAtomicBEEF(payload.atomicBEEF)
    const txid = tx.id('hex')
    const issue = txid + '_0' === this.trust.assetId
    const { outputIndex } = payload
    const effect = candidate(tx, issue ? undefined : this.trust.assetId)
    check(effect.index === outputIndex, 'wrong-output')
    const { body } = recordFrom(effect, issue)
    const previousTxid = issue ? '' : tx.inputs[0].sourceTXID!
    const uid = JSON.parse(body.publicJSON)[PAYLOAD_DATA_CARRIER_KEY]
    await this.records.insert({
      txid, outputIndex, passportId: body.passportId, uid: typeof uid === 'string' ? uid : '',
      op: body.op, timestamp: body.timestamp,
      previousTxid, spent: false, spendingTxid: '', createdAt: new Date(),
    })
    if (!issue) await this.records.markSpent(previousTxid, tx.inputs[0].sourceOutputIndex, txid)
    this.indexed?.(txid + ':' + outputIndex, body)
  }

  async outputEvicted(txid: string, index: number) { await this.records.delete(txid, index) }

  async lookup({ service, query }: LookupQuestion): Promise<LookupFormula> {
    check(service === DPP_SERVICE && query && typeof query === 'object' && !Array.isArray(query), 'bad-query')
    const fields = Object.entries(query)
    check(fields.length === 1, 'one-selector-required')
    const [[name, value]] = fields
    check(typeof value === 'string' && !!value, 'bad-selector')
    if (name !== 'recordId') {
      check(name === 'assetId' || name === 'passportId' || name === 'subject', 'unknown-selector')
      if (this.trust[name] !== value) return []
    }
    const entries = await this.records.findByPassport(this.trust.passportId)
    check(entries.length <= MAX_LOOKUP_RESULTS, 'history-limit')
    return entries.filter(r => name !== 'recordId' || value === r.txid + ':' + r.outputIndex)
      .map(({ txid, outputIndex }) => ({ txid, outputIndex }))
  }

  async getDocumentation() { return 'Public passport history. The final record may be a retirement receipt.' }
  async getMetaData() { return { name: DPP_SERVICE, shortDescription: await this.getDocumentation() } }
}
