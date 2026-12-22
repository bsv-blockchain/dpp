/** Independent colour index for a bounded, explicitly configured set of
 * assets. No passport parser, application approval or issuer account here. */
import { Engine, type AppliedTransaction, type LookupService, type TopicManager } from '@bsv/overlay'
import { buildLedger, specVerdicts, type Brc162Input, type Brc162Output } from '@bsv/overlay-topics'
import { Bsv21Token, isTokenShaped, OneColor, OneColorError, oneColorTokenIdToString } from '@bsv/templates'
import { colorTopic } from '@bsv/color-permission-module'
import { Transaction, type ChainTracker, type MerklePath } from '@bsv/sdk'
import { check } from '../../../dpp-protocol/oneColor/record.js'
import { InMemoryOverlayStorage } from '../../src/engineStorage.js'
import { MAX_LOOKUP_RESULTS } from '../../src/lsDpp.js'
import { MAX_EXPORT_PART_BYTES } from '../../src/limits.js'
import { discovery, serviceFor } from './wire.js'

const validId = (id: string) => /^[0-9a-f]{64}_(0|[1-9][0-9]{0,9})$/.test(id) && Number(id.slice(65)) <= 0xffffffff

function classify(tx: Transaction) {
  const txid = tx.id('hex')
  const tokens: (Brc162Output & { json?: string })[] = []
  for (const [index, output] of tx.outputs.entries()) {
    // Binary prefixes take precedence. An invalid prefix cannot fall
    // through to the legacy decoder. Keep wallet profile rules separate.
    if (isTokenShaped(output.lockingScript)) {
      // The ledger's older Bsv21Binary classifier accepts only 32 bytes.
      // OneColor also preserves a legacy deployment's non-zero vout.
      try {
        const t = OneColor.decode(output.lockingScript)
        tokens.push({ ...t, index, satoshis: output.satoshis!,
          tokenId: t.tokenId ? oneColorTokenIdToString(t.tokenId) : txid + '_' + index })
      } catch (error) {
        if (!(error instanceof OneColorError)) throw error
      }
      continue
    }
    // The wallet rejects explicit burns. A provider must still count them
    // against transfer inputs and exclude them from spendable membership.
    if (!Bsv21Token.isBsv21(output.lockingScript)) continue
    const { op, id, amt } = Bsv21Token.decode(output.lockingScript)
    const deploy = op === 'deploy+auth' || op === 'deploy+mint'
    if (!deploy && (!(op === 'auth' || op === 'mint' || op === 'transfer' || op === 'burn') || !validId(id))) continue
    const amount = BigInt(amt)
    if (amount > 0xffffffffffffffffn || (amount === 0n && op !== 'auth' && op !== 'deploy+auth')) continue
    tokens.push({ index, tokenId: deploy ? txid + '_' + index : id, satoshis: output.satoshis!, payloadCanonical: true,
      role: deploy ? 'deploy' : op === 'auth' ? 'authority' : 'value', amount, json: op })
  }
  return tokens
}

function topicManager(storage: InMemoryOverlayStorage, allowed: Set<string>, asset?: string): TopicManager {
  const name = asset ? colorTopic(asset) : discovery
  return {
    async identifyAdmissibleOutputs(beef, previous) {
      const tx = Transaction.fromBEEF(beef)
      const outputs = classify(tx)
      const deploys = outputs.filter(o => o.role === 'deploy' && (o.index === 0 || o.json) && allowed.has(o.tokenId))
      if (!asset) {
        check(deploys.length, 'unknown-deployment')
        return { outputsToAdmit: deploys.map(o => o.index), coinsToRetain: previous }
      }
      const genesis = deploys.find(o => o.tokenId === asset)
      if (genesis) return { outputsToAdmit: [genesis.index], coinsToRetain: [] }
      check(previous.length && new Set(previous.map(i => {
        const input = tx.inputs[i]
        return input.sourceTXID + '.' + input.sourceOutputIndex
      })).size === previous.length, 'missing-colour-input')
      const inputs: Brc162Input[] = []
      for (const index of previous) {
        const { sourceTXID, sourceOutputIndex } = tx.inputs[index]
        const parent = await storage.findOutput(sourceTXID!, sourceOutputIndex, name, false, true)
        check(parent?.beef, 'missing-colour-input')
        const source = Transaction.fromBEEF(parent.beef)
        const token = classify(source).find(t => t.index === sourceOutputIndex)
        check(source.id('hex') === sourceTXID && token?.tokenId === asset, 'wrong-colour-input')
        inputs.push({ index, tokenId: asset, amount: token.amount, role: token.amount === 0n ? 'authority' : 'value',
          outpoint: sourceTXID + '.' + sourceOutputIndex })
      }
      const current = outputs.filter(o => o.tokenId === asset)
      const ledger = buildLedger(tx.id('hex'), current.filter(o => o.json !== 'mint'), inputs).get(asset)!
      const verdict = specVerdicts(ledger)
      // An explicit legacy mint needs authority even when value would
      // otherwise cover it. Legacy transfers still require value inputs.
      const transfers = current.filter(o => o.json === 'transfer' || o.json === 'burn').reduce((n, o) => n + o.amount, 0n)
      const admitted = current.filter(o => {
        if (o.json === 'burn') return false
        if (o.json === 'mint') return ledger.authorityIn.length > 0
        if (o.role === 'authority') return verdict.authorityOutputsValid
        return verdict.valueOutputsValid && (o.json !== 'transfer' || transfers <= ledger.valueIn)
      })
      // A spend can consume units without creating an eligible successor.
      return { outputsToAdmit: admitted.map(o => o.index), coinsToRetain: previous }
    },
    async getDocumentation() { return asset ? 'Asset membership including spent inputs.' : 'Deployment discovery only.' },
    async getMetaData() { return { name, shortDescription: await this.getDocumentation() } },
  }
}

function membership(storage: InMemoryOverlayStorage, asset: string): LookupService {
  const name = serviceFor(asset), topic = colorTopic(asset)
  return {
    admissionMode: 'locking-script', spendNotificationMode: 'none',
    outputAdmittedByTopic() {}, outputEvicted() {},
    async lookup({ service, query }) {
      const q = query as Record<string, unknown>
      check(service === name && q && Object.keys(q).length === 5 && q.assetId === asset && q.topic === topic &&
        q.version === 1 && (q.type === 'color-admission' || q.type === 'color-spendability') &&
        Array.isArray(q.outpoints) && q.outpoints.length <= MAX_LOOKUP_RESULTS, 'invalid-colour-query')
      const points = []
      for (const point of new Set(q.outpoints)) {
        check(typeof point === 'string' && /^[a-f0-9]{64}\.(0|[1-9]\d{0,9})$/.test(point), 'invalid-outpoint')
        const [txid, vout] = point.split('.')
        const outputIndex = Number(vout)
        check(outputIndex <= 0xffffffff, 'invalid-outpoint')
        const spent = q.type === 'color-spendability' ? false : undefined
        if (await storage.findOutput(txid, outputIndex, topic, spent)) points.push({ txid, outputIndex })
      }
      return points
    },
    async getDocumentation() { return 'Exact BRC-207 historical admission and current spendability.' },
    async getMetaData() { return { name, shortDescription: await this.getDocumentation() } },
  }
}

// The base store remembers submissions with admitted outputs. The asset
// journal also records consumption without a successor. Let the engine
// recognise an exact replay before it looks for an already spent input.
class ColourStorage extends InMemoryOverlayStorage {
  readonly journal = new Map<string, Map<string, number[]>>()

  override async doesAppliedTransactionExist(tx: AppliedTransaction) {
    if (tx.topic.startsWith(discovery + '_') &&
      this.journal.get(tx.topic.slice(discovery.length + 1))?.has(tx.txid)) return true
    return super.doesAppliedTransactionExist(tx)
  }
}

/** One storage backend, logical pairs seeded only from authenticated deploys.
 * The ordered log includes spends with no token output, absent from a UTXO
 * sync. A peer must validate each entry before admitting it locally. */
export class ColourEngine extends Engine {
  private readonly allowed: Set<string>
  private readonly journal: ColourStorage['journal']
  private readonly backend: InMemoryOverlayStorage
  private tail: Promise<unknown> = Promise.resolve()

  constructor(assets: string[], private readonly headers: ChainTracker) {
    const backend = new ColourStorage()
    const allowed = new Set(assets)
    check(assets.length > 0 && assets.length <= 64 && allowed.size === assets.length, 'invalid-assets')
    for (const asset of assets) check(validId(asset), 'invalid-asset')
    super({ [discovery]: topicManager(backend, allowed) }, {}, backend, headers)
    this.backend = backend
    this.journal = backend.journal
    this.allowed = allowed
  }

  history(asset: string) {
    check(this.allowed.has(asset), 'outside-coverage')
    return [...(this.journal.get(asset)?.values() ?? [])].map(b => b.slice())
  }

  has(asset: string, txid: string) { return this.journal.get(asset)?.has(txid) === true }

  hasRecordedSubmission(topic: string, txid: string) {
    return this.backend.doesAppliedTransactionExist({ topic, txid })
  }

  private checkCapacity(log: Map<string, number[]>, id: string, bytes: number[]) {
    check(log.has(id) || log.size < MAX_LOOKUP_RESULTS, 'asset-log-full')
    // At most four JSON bytes per octet plus brackets, separators and the envelope.
    let size = 1024 + bytes.length * 4
    for (const [txid, b] of log) if (txid !== id) size += 3 + b.length * 4
    check(size <= MAX_EXPORT_PART_BYTES, 'asset-log-full')
  }

  override async submit(packet: Parameters<Engine['submit']>[0]) {
    const run = this.tail.then(() => this.accept(packet))
    this.tail = run.catch(() => {})
    return run
  }

  private async accept({ topics, beef }: Parameters<Engine['submit']>[0]) {
    const tx = Transaction.fromBEEF(beef)
    const txid = tx.id('hex')
    check(topics.length > 0 && topics.length <= 64 && new Set(topics).size === topics.length &&
      topics.every(t => Object.hasOwn(this.managers, t)), 'unknown-topic')
    const canonical = tx.toBEEF()
    for (const topic of topics) {
      const log = this.journal.get(topic.slice(discovery.length + 1)) ?? new Map()
      if (!log.has(txid)) this.checkCapacity(log, txid, canonical)
    }
    const steak = await super.submit({ topics, beef: canonical })
    if (topics.includes(discovery)) {
      for (const token of classify(tx)) {
        const asset = token.tokenId
        if (token.role !== 'deploy' || !this.allowed.has(asset) ||
          !await this.backend.findOutput(txid, token.index, discovery)) continue
        const topic = colorTopic(asset)
        if (!this.journal.has(asset)) {
          this.managers[topic] = topicManager(this.backend, this.allowed, asset)
          this.lookupServices[serviceFor(asset)] = membership(this.backend, asset)
          this.journal.set(asset, new Map())
        }
        const log = this.journal.get(asset)!
        if (!log.has(txid)) {
          await super.submit({ topics: [topic], beef: canonical })
          check(await this.backend.findOutput(txid, token.index, topic), 'deployment-pending')
          log.set(txid, canonical)
        }
      }
    }
    for (const topic of topics) {
      if (topic === discovery) continue
      const log = this.journal.get(topic.slice(discovery.length + 1))!
      if (log.has(txid)) continue
      const result = steak[topic]
      if (result?.coinsToRetain.length || result?.outputsToAdmit.length) log.set(txid, canonical)
    }
    return steak
  }

  override async handleNewMerkleProof(txid: string, proof: MerklePath) {
    const run = this.tail.then(() => this.applyProof(txid, proof))
    this.tail = run.catch(() => {})
    return run
  }

  private async applyProof(txid: string, proof: MerklePath) {
    const logs = [...this.journal.values()].filter(log => log.has(txid))
    check(logs.length && proof.path[0].some(p => p.txid && p.hash === txid) &&
      await proof.verify(txid, this.headers), 'unverified-proof')
    const tx = Transaction.fromBEEF(logs[0].get(txid)!)
    tx.merklePath = proof
    const beef = tx.toBEEF()
    for (const log of logs) this.checkCapacity(log, txid, beef)
    // A terminal spend has no token output on which to index its proof.
    if ((await this.backend.findOutputsForTransaction(txid)).length) {
      await super.handleNewMerkleProof(txid, proof, proof.blockHeight)
    }
    for (const log of logs) log.set(txid, beef)
  }
}
