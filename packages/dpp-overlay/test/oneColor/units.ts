// Test provider for one preselected binary, fixed-supply asset. Exercise the
// wallet interface against a separate overlay store. This fixture cannot
// serve arbitrary assets or advertise a conforming BRC-207 public service.
import { colorTopic, readProfiledTokenOutput, type ColorOverlayProvider } from '@bsv/color-permission-module'
import { Engine, type LookupService, type TopicManager } from '@bsv/overlay'
import { Transaction, type ChainTracker, type LookupAnswer } from '@bsv/sdk'
import { InMemoryOverlayStorage } from '../../src/engineStorage.js'

export function units(assetId: string, headers: ChainTracker) {
  const topic = colorTopic(assetId)
  const service = 'ls_color_' + assetId
  const storage = new InMemoryOverlayStorage()

  function manager(discovery: boolean): TopicManager {
    return {
      async identifyAdmissibleOutputs(beef, previousCoins) {
        const tx = Transaction.fromBEEF(beef)
        const txid = tx.id('hex')
        const deploy = txid + '_0' === assetId
        if (!tx.inputs.length || (!deploy && (discovery || previousCoins.length !== 1 || previousCoins[0] !== 0))) {
          throw new Error('Expected the pinned issue or a spend of its live unit')
        }
        const outputsToAdmit: number[] = []
        for (const [vout, output] of tx.outputs.entries()) {
          const token = readProfiledTokenOutput(output.lockingScript, { txid, vout })
          if (!token) continue
          if (token.assetId !== assetId || token.deploy !== deploy || token.amount !== 1n || outputsToAdmit.length) {
            throw new Error('Unsupported token layout in unit fixture')
          }
          outputsToAdmit.push(vout)
        }
        if (deploy && outputsToAdmit[0] !== 0) throw new Error('Missing deployment')
        // With no token output the unit is consumed. Only DPP can say
        // whether there was an authorised retirement.
        return { outputsToAdmit, coinsToRetain: previousCoins }
      },
      async getDocumentation() { return 'Single asset fixture' },
      async getMetaData() { return { name: discovery ? 'tm_color' : topic, shortDescription: 'Test only' } },
    }
  }

  const lookup: LookupService = {
    admissionMode: 'locking-script', spendNotificationMode: 'none',
    outputAdmittedByTopic() {}, outputEvicted() {},
    async lookup(question) {
      const query = question.query as Record<string, unknown>
      if (question.service !== service || query.assetId !== assetId || query.topic !== topic ||
        query.version !== 1 || !['color-admission', 'color-spendability'].includes(String(query.type)) ||
        !Array.isArray(query.outpoints)) throw new Error('Invalid fixture query')
      const result = []
      for (const point of new Set(query.outpoints)) {
        if (typeof point !== 'string' || !/^[a-f0-9]{64}\.(0|[1-9]\d{0,9})$/.test(point)) {
          throw new Error('Invalid outpoint')
        }
        const [txid, vout] = point.split('.')
        const outputIndex = Number(vout)
        const spent = query.type === 'color-spendability' ? false : undefined
        if (await storage.findOutput(txid, outputIndex, topic, spent)) result.push({ txid, outputIndex })
      }
      return result
    },
    async getDocumentation() { return 'Exact outpoint fixture' },
    async getMetaData() { return { name: service, shortDescription: 'Test only' } },
  }
  const engine = new Engine({ tm_color: manager(true), [topic]: manager(false) }, { [service]: lookup }, storage, headers)
  const query = (type: string) => (asset: string, outpoints: string[]) => engine.lookup({
    service, query: { type, version: 1, assetId: asset, topic, outpoints },
  })
  const provider: ColorOverlayProvider = {
    admission: query('color-admission'), spendability: query('color-spendability'),
    submit: (topics, beef) => engine.submit({ topics, beef }),
  }

  // Revalidate each transaction independently before populating the
  // per-asset index. GASP on tm_dpp alone cannot populate this store.
  async function replay(answer: LookupAnswer) {
    if (answer.type !== 'output-list') throw new Error('Expected output-list')
    for (const item of answer.outputs) {
      const tx = Transaction.fromBEEF(item.beef, item.txid)
      const beef = tx.toBEEF()
      if (tx.id('hex') + '_0' === assetId) await provider.submit(['tm_color'], beef)
      await provider.submit([topic], beef)
    }
  }
  return { ...provider, replay }
}
