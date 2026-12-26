import { GASP, type GASPNode } from '@bsv/gasp'
import { OverlayGASPRemote } from '@bsv/overlay/GASP/OverlayGASPRemote.ts'
import { colorTopic } from '@bsv/color-permission-module'
import { Transaction } from '@bsv/sdk'
import { check } from '../../../dpp-protocol/oneColor/record.js'
import { plainLock } from '../../../dpp-protocol/oneColor/transaction.js'
import { PassportGraphStorage } from '../../src/peerEngine.js'
import { ATTESTATION_TOPIC } from '../../src/tmAttestation.js'
import { ATTESTATION_SERVICE } from '../../src/lsAttestation.js'
import type { AttestationCursor } from '../../src/attestationStorage.js'
import { decodeAttestationAnchor } from '../../src/attestationAnchor.js'
import { DPP_TOPIC } from '../../src/tmDpp.js'
import { MAX_LOOKUP_RESULTS } from '../../src/lsDpp.js'
import type { colourHost, passportHost } from './host.js'
import type { Provider } from './client.js'
import { discovery } from './wire.js'
import { verifiedOutputs } from './verify.js'

type PassportNode = ReturnType<typeof passportHost>
type ColourNode = ReturnType<typeof colourHost>

class OneColorGraphStorage extends PassportGraphStorage {
  override async findNeededInputs(node: GASPNode) {
    const needed = await super.findNeededInputs(node)
    if (!needed || node.proof === undefined || this.topic !== DPP_TOPIC) return needed
    // The SDK asks the manager about the whole transaction. A plain P2PKH
    // output only funds this branch, even when a sibling carries a passport.
    // GASP still verifies the funding proof when it validates the graph.
    const output = Transaction.fromHex(node.rawTx).outputs[node.outputIndex]
    return output && plainLock(output.lockingScript.toHex()) ? undefined : needed
  }
}

// The pinned SDK accepts HTTPS peers. Map only the configured test listener
// and the two public graph reads. Never relay credentials or redirects.
function remoteGraph(origin: string, topic: string) {
  const url = new URL(origin)
  if (url.protocol === 'https:') return new OverlayGASPRemote(origin, topic)
  check(url.hostname === '127.0.0.1', 'invalid-peer')
  const alias = 'https://loopback-' + url.port + '.example'
  return new OverlayGASPRemote(alias, topic, (input, init) => {
    const target = new URL(String(input))
    check(target.origin === alias && ['/requestSyncResponse', '/requestForeignGASPNode'].includes(target.pathname),
      'invalid-peer-route')
    return fetch(origin + target.pathname, { ...init, redirect: 'error' })
  })
}

/** Pull with the standard graph protocol. Then check every enrolled public
 * history, including spent records. GASP can skip a known tip even though
 * proof evidence on an ancestor changed since the previous round. */
export async function pullPassports(local: PassportNode, peer: Provider) {
  const { storage, engine, coverage, headers } = local
  const info = await peer.capabilities('passport', coverage)
  const topics = Object.keys(engine.managers)
  check(topics.length === info.topics.length && topics.every(t => info.topics.includes(t)), 'incompatible-topics')
  const report = { records: 0, anchors: 0, repaired: 0, proofs: 0, behind: [] as string[] }
  for (const topic of topics) {
    const since = await storage.getLastInteraction(peer.origin, topic)
    const graph = new OneColorGraphStorage(topic, engine, 2048)
    const pull = new GASP(graph, remoteGraph(peer.origin, topic), since, '', false, true)
    await pull.sync(peer.origin)
    const accept = async (tx: Transaction, index: number) => {
      const id = tx.id('hex')
      const present = () => storage.findOutput(id, index, topic, undefined, true)
      let stored = await present()
      if (!stored) {
        await engine.submit({ topics: [topic], beef: tx.toBEEF() })
        stored = await present()
        report.repaired++
      }
      check(stored?.beef, 'missing-local-admission')
      const previous = Transaction.fromBEEF(stored.beef)
      check(previous.toHex() === tx.toHex(), 'conflicting-record')
      if (tx.merklePath && tx.merklePath.toHex() !== previous.merklePath?.toHex()) {
        await engine.handleNewMerkleProof(id, tx.merklePath, tx.merklePath.blockHeight)
        report.proofs++
      }
    }
    for (const entry of local.entries) {
      const { passportId } = entry.trust
      if (topic === DPP_TOPIC) {
        const batch = await peer.exportPassport(entry, headers)
        const before = await verifiedOutputs(await engine.lookup({ service: 'ls_dpp', query: { passportId } }), headers)
        check([...before.values()].slice(0, batch.history.length).every((tx, i) => tx.toHex() === batch.history[i]),
          'divergent-history')
        if (before.size > batch.beefs.length) report.behind.push(passportId)
        for (const [i, bytes] of batch.beefs.entries()) {
          const tx = Transaction.fromBEEF(bytes)
          await accept(tx, batch.indexes[i])
          report.records++
        }
      } else if (topic === ATTESTATION_TOPIC) {
        let after: AttestationCursor | undefined, total = 0
        const limit = 100
        do {
          const answer = await peer.lookup({ subject: passportId, limit, after }, ATTESTATION_SERVICE)
          const observations = await verifiedOutputs(answer, headers)
          total += observations.size
          check(observations.size <= limit && total <= MAX_LOOKUP_RESULTS, 'anchor-limit')
          for (const [point, tx] of observations) {
            const [txid, vout] = point.split(':'), outputIndex = Number(vout)
            check(!after || txid > after.txid || (txid === after.txid && outputIndex > after.outputIndex), 'anchor-order')
            check(decodeAttestationAnchor(tx.outputs[outputIndex].lockingScript)?.subject === passportId, 'wrong-subject')
            await accept(tx, outputIndex)
            after = { txid, outputIndex }
            report.anchors++
          }
          if (observations.size < limit) break
        } while (after)
      }
    }
    if (pull.lastInteraction > since) await storage.updateLastInteraction(peer.origin, topic, pull.lastInteraction)
  }
  return report
}

/** An asset can end with no UTXO, or be spent outside DPP. Pull its own
 * accepted transactions, including consumption, and revalidate locally. */
export async function pullColours(local: ColourNode, peer: Provider) {
  await peer.capabilities('colour', local.coverage)
  const result = { admitted: 0, proofs: 0, behind: [] as string[] }
  for (const assetId of local.assets) {
    const received = await peer.colourHistory(assetId, local.headers)
    const held = new Map(local.engine.history(assetId).map(b => {
      const tx = Transaction.fromBEEF(b)
      return [tx.id('hex'), tx]
    }))
    if ([...held.keys()].some(txid => !received.has(txid))) result.behind.push(assetId)
    for (const [id, tx] of received) {
      const existing = held.get(id)
      if (!existing) {
        const topic = assetId.startsWith(id + '_') ? discovery : colorTopic(assetId)
        await local.engine.submit({ topics: [topic], beef: tx.toBEEF() })
        check(local.engine.has(assetId, id), 'colour-replay-failed')
        result.admitted++
      } else if (tx.merklePath && existing.merklePath?.toHex() !== tx.merklePath.toHex()) {
        await local.engine.handleNewMerkleProof(id, tx.merklePath)
        result.proofs++
      }
    }
  }
  return result
}
