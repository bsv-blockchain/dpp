// Loopback only. Operators have separate stores and submit credentials.
// The test tracker accepts only roots explicitly added by the fixture.
import { GASP } from '@bsv/gasp'
import { OverlayGASPRemote } from '@bsv/overlay/GASP/OverlayGASPRemote.ts'
import { MerklePath, Transaction, type ChainTracker, type LookupAnswer } from '@bsv/sdk'
import { ATTESTATION_TOPIC, AttestationTopicManager } from '../../src/tmAttestation.js'
import { ATTESTATION_SERVICE, AttestationLookupService } from '../../src/lsAttestation.js'
import { InMemoryAttestationStorage } from '../../src/attestationStorage.js'
import { InMemoryOverlayStorage } from '../../src/engineStorage.js'
import { startOverlayService } from '../../src/index.js'
import { DPP_SERVICE } from '../../src/lsDpp.js'
import { PassportGraphStorage, PeerEngine } from '../../src/peerEngine.js'
import { InMemoryDppStorage } from '../../src/storage.js'
import { DPP_TOPIC } from '../../src/tmDpp.js'
import { GeneralLookup, GeneralTopic } from '../../experimental/oneColor/passport.js'
import type { Expectations, Profile } from '../../../dpp-protocol/experimental/oneColor/reader.js'

export class Headers implements ChainTracker {
  private readonly roots = new Map<number, string>()
  currentHeight = async () => 900_100
  isValidRootForHeight = async (root: string, height: number) => this.roots.get(height) === root

  include(tx: Transaction, height: number) {
    const txid = tx.id('hex')
    const proof = new MerklePath(height, [[
      { offset: 0, hash: 'ab'.repeat(32) }, { offset: 1, hash: txid, txid: true },
    ]])
    this.roots.set(height, proof.computeRoot(txid))
    tx.merklePath = proof
    return proof
  }
}

export type Operator = Awaited<ReturnType<typeof operator>>

export async function operator(trust: Expectations, headers: ChainTracker, profile?: Profile, anchorService?: string) {
  const records = new InMemoryDppStorage()
  const storage = new InMemoryOverlayStorage()
  const manager = new GeneralTopic(trust, storage, profile)
  const lookupServices = {
    [DPP_SERVICE]: new GeneralLookup(trust, records),
    ...(anchorService && { [ATTESTATION_SERVICE]: new AttestationLookupService(new InMemoryAttestationStorage()) }),
  }
  const engine = new PeerEngine(
    { [DPP_TOPIC]: manager, ...(anchorService && { [ATTESTATION_TOPIC]: new AttestationTopicManager([anchorService]) }) },
    lookupServices,
    storage, headers, undefined, undefined, undefined, undefined, undefined, { [DPP_TOPIC]: false, ...(anchorService && { [ATTESTATION_TOPIC]: false }) },
  )
  const submitToken = crypto.randomUUID()
  const proofToken = crypto.randomUUID()
  const policy = trust.publisher
  const host = await startOverlayService(engine, {
    host: '127.0.0.1', port: 0, submitToken, proofToken, chainTracker: headers,
    components: typeof policy === 'string' ? undefined : {
      records, engineStorage: storage, lookupServices,
      publisherPolicy: {
        chain: policy.chain, operators: { [policy.operator]: policy.identityKey },
        versions: policy.chain.map(v => v.policyVersion), source: 'Passport trial',
      },
    },
  })
  const base = 'http://127.0.0.1:' + host.port
  const peer = 'https://general-' + host.port + '.example'
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.origin !== peer || !['/requestSyncResponse', '/requestForeignGASPNode'].includes(url.pathname)) {
      throw new Error('Unknown test peer')
    }
    return fetch(base + url.pathname, { ...init, redirect: 'error' })
  }

  async function pull(from: { peer: string, transport: typeof fetch }, topic = DPP_TOPIC) {
    const graph = new PassportGraphStorage(topic, engine, 128)
    const remote = new OverlayGASPRemote(from.peer, topic, from.transport)
    const since = await storage.getLastInteraction(from.peer, topic)
    const gasp = new GASP(graph, remote, since, '', false, true)
    await gasp.sync(from.peer)
    if (gasp.lastInteraction > since) await storage.updateLastInteraction(from.peer, topic, gasp.lastInteraction)
  }

  async function submit(tx: Transaction, topic = DPP_TOPIC) {
    const response = await fetch(base + '/submit', {
      method: 'POST', body: new Uint8Array(tx.toBEEF()),
      headers: {
        'content-type': 'application/octet-stream', 'x-topics': JSON.stringify([topic]),
        authorization: 'Bearer ' + submitToken,
      },
    })
    if (!response.ok) throw new Error('Submission failed ' + response.status + ' ' + await response.text())
    await response.arrayBuffer()
    return response.headers.get('x-admission')
  }

  async function lookup(query: object = { passportId: trust.passportId }, service = DPP_SERVICE): Promise<LookupAnswer> {
    const response = await fetch(base + '/lookup', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ service, query }),
    })
    if (!response.ok) throw new Error('Lookup failed ' + response.status + ' ' + await response.text())
    return await response.json() as LookupAnswer
  }
  async function ingest(txid: string, path: MerklePath) {
    const response = await fetch(base + '/arc-ingest', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + proofToken },
      body: JSON.stringify({ txid, merklePath: path.toHex() }),
    })
    await response.arrayBuffer()
    return response.status
  }
  return { peer, transport, pull, submit, lookup, ingest, storage, records, manager,
    policyUrl: base + '/publisher-policy', close: () => host.close() }
}
