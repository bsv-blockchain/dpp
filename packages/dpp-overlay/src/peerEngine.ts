import { GASP, type GASPNode, type GASPNodeResponse } from '@bsv/gasp'
import { Engine } from '@bsv/overlay'
import { OverlayGASPRemote } from '@bsv/overlay/GASP/OverlayGASPRemote.ts'
import { OverlayGASPStorage } from '@bsv/overlay/GASP/OverlayGASPStorage.ts'
import { assertNonnegativeInteger, MAX_GASP_PAGE_SIZE, normalizePeerEndpoint } from '@bsv/overlay/RemoteSecurity.ts'
import { MerklePath, Transaction } from '@bsv/sdk'
import { DppTopicManager } from './tmDpp.js'

// Keep the bounds of the pinned overlay engine when composing its public
// GASP adapters. Each graph has its own node budget and byte limit.
const MAX_GRAPH_NODES = 2048
const MAX_TOPIC_PEERS = 128

/**
 * A known topic output need not be present in this pull's temporary graph.
 * Without a proof, the SDK reconstructs the spend from that graph alone.
 * Request every input, even the state admitted during the previous round.
 * For proven nodes keep the SDK's admission checks and input filtering.
 */
export class PassportGraphStorage extends OverlayGASPStorage {
  override async findNeededInputs(node: GASPNode): Promise<GASPNodeResponse | undefined> {
    if (node.proof !== undefined) {
      const needed = await super.findNeededInputs(node)
      const manager = this.engine.managers[this.topic]
      if (needed == null || !(manager instanceof DppTopicManager)) return needed
      // Overlay 2.8.2 calls the manager without the reached output index.
      // A proven change output funds this graph without importing the other
      // passport's history. Only narrow the SDK's request in that case.
      const tx = Transaction.fromHex(node.rawTx)
      tx.merklePath = MerklePath.fromHex(node.proof)
      const inputs = await manager.identifyNeededInputs(tx.toBEEF(), undefined, node.outputIndex)
      return inputs.length === 0 ? undefined : needed
    }
    const { inputs } = Transaction.fromHex(node.rawTx)
    if (inputs.length > (this.maxNodesInGraph ?? MAX_GRAPH_NODES)) {
      throw new Error('GASP transaction input count exceeds the graph node limit')
    }
    if (inputs.length === 0) return undefined
    const requestedInputs: GASPNodeResponse['requestedInputs'] = Object.create(null)
    for (const input of inputs) {
      requestedInputs[`${input.sourceTXID}.${input.sourceOutputIndex}`] = { metadata: false }
    }
    return { requestedInputs }
  }
}

/**
 * The host supplies explicit peers, including peers chosen by its discovery
 * planner. Overlay 2.8.2 constructs its storage internally, so compose the
 * same SDK transport, graph validation and admission here for those pulls.
 */
export class PeerEngine extends Engine {
  override async startGASPSync(): Promise<void> {
    const plan = this.syncConfiguration
    if (plan == null || Object.values(plan).includes('SHIP')) return super.startGASPSync()
    let self = this.hostingURL
    if (self != null) {
      try { self = normalizePeerEndpoint(self) } catch { /* Local hosts can use non-peer URLs. */ }
    }
    for (const [topic, peers] of Object.entries(plan)) {
      if (!Array.isArray(peers)) continue
      const visited = new Set<string>()
      for (const peer of peers) {
        if (visited.size >= MAX_TOPIC_PEERS) break
        try {
          const endpoint = normalizePeerEndpoint(peer)
          if (endpoint === self || visited.has(endpoint)) continue
          visited.add(endpoint)
          const since = await this.storage.getLastInteraction(endpoint, topic)
          assertNonnegativeInteger(since, 'Stored GASP last interaction')
          const graph = new PassportGraphStorage(topic, this, MAX_GRAPH_NODES)
          const remote = new OverlayGASPRemote(endpoint, topic)
          const pull = new GASP(graph, remote, since, `[GASP Sync of ${topic} with ${endpoint}]`, true, true)
          await pull.sync(endpoint, MAX_GASP_PAGE_SIZE)
          if (pull.lastInteraction > since) {
            await this.storage.updateLastInteraction(endpoint, topic, pull.lastInteraction)
          }
        } catch (error) {
          this.logger.error(`[GASP SYNC] Pull failed for topic "${topic}"`, error)
        }
      }
    }
  }
}
