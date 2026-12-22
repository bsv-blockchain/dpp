/** Loopback preview of the two independently selected providers. Compose
 * the reference host's authenticated writes, history and GASP routes without
 * enabling the published node's unrelated policy, registration or export. */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { Transaction, type ChainTracker, type LookupQuestion } from '@bsv/sdk'
import { decodeAttestationAnchor } from '../../src/attestationAnchor.js'
import { createRequestHandler, type NodeComponents } from '../../src/index.js'
import { MAX_BODY_BYTES } from '../../src/limits.js'
import { InMemoryDppStorage } from '../../src/storage.js'
import { InMemoryOverlayStorage } from '../../src/engineStorage.js'
import { InMemoryAttestationStorage } from '../../src/attestationStorage.js'
import { ATTESTATION_TOPIC, AttestationTopicManager } from '../../src/tmAttestation.js'
import { ATTESTATION_SERVICE, AttestationLookupService } from '../../src/lsAttestation.js'
import { DPP_TOPIC } from '../../src/tmDpp.js'
import { DPP_SERVICE } from '../../src/lsDpp.js'
import { PeerEngine } from '../../src/peerEngine.js'
import { ColourEngine } from './colour.js'
import { directory, fingerprint, selectors, type Enrolment } from './directory.js'
import { check } from '../../../dpp-protocol/oneColor/record.js'
import { validColourLookup, wireVersion, type Capabilities } from './wire.js'

export function passportScope(entries: Enrolment[], anchors: string[]) {
  const policies = entries.map(({ trust, profile }) => fingerprint({
    assetId: trust.assetId, passportId: trust.passportId, subject: trust.subject, issuer: trust.issuer,
    publisher: trust.publisher, edition: profile.edition, binding: profile.manifestDigest,
  })).sort()
  return fingerprint({ policies, anchors: [...anchors].sort() })
}

export function colourScope(assets: string[]) { return fingerprint([...assets].sort()) }

export function passportHost(entries: Enrolment[], headers: ChainTracker, anchors: string[] = []) {
  entries = entries.map(({ trust, profile }) => ({ trust: structuredClone(trust), profile }))
  const enrolled = new Set(entries.map(e => e.trust.passportId))
  class CoveredAnchors extends AttestationTopicManager {
    override async identifyAdmissibleOutputs(beef: number[]) {
      const result = await super.identifyAdmissibleOutputs(beef)
      const tx = Transaction.fromBEEF(beef)
      result.outputsToAdmit = result.outputsToAdmit.filter(i =>
        enrolled.has(decodeAttestationAnchor(tx.outputs[i].lockingScript)!.subject))
      return result
    }
  }
  const records = new InMemoryDppStorage()
  const storage = new InMemoryOverlayStorage()
  const { manager, lookup } = directory(entries, storage, records)
  const managers = { [DPP_TOPIC]: manager,
    ...(anchors.length && { [ATTESTATION_TOPIC]: new CoveredAnchors([...anchors]) }) }
  const lookupServices = { [DPP_SERVICE]: lookup,
    ...(anchors.length && { [ATTESTATION_SERVICE]: new AttestationLookupService(new InMemoryAttestationStorage()) }) }
  const engine = new PeerEngine(managers, lookupServices, storage, headers,
    undefined, undefined, undefined, undefined, undefined, { [DPP_TOPIC]: false, [ATTESTATION_TOPIC]: false })
  const coverage = passportScope(entries, anchors)
  const profiles = [...new Set(entries.map(e => e.profile.edition))].sort()
  return {
    engine, storage, coverage, entries, headers,
    listen: () => listen(engine, headers, coverage, profiles, { records, engineStorage: storage, lookupServices }),
  }
}

export function colourHost(assets: string[], headers: ChainTracker) {
  const engine = new ColourEngine(assets, headers)
  const coverage = colourScope(assets)
  return { engine, coverage, assets: [...assets], headers, listen: () => listen(engine, headers, coverage, []) }
}

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  response.end(JSON.stringify(value))
}

async function question(request: IncomingMessage): Promise<LookupQuestion> {
  const body: Buffer[] = []
  let size = 0
  for await (const part of request) {
    size += part.length
    check(size <= MAX_BODY_BYTES, 'oversized-query')
    body.push(part)
  }
  return JSON.parse(Buffer.concat(body).toString())
}

async function listen(engine: PeerEngine | ColourEngine, headers: ChainTracker, coverage: string,
  profiles: string[], components?: NodeComponents) {
  const submitToken = randomUUID(), proofToken = randomUUID()
  const ordinary = createRequestHandler(engine, { network: 'test', submitToken, proofToken, chainTracker: headers, components })
  const colour = engine instanceof ColourEngine
  const shared = ['POST /submit', 'POST /arc-ingest', 'GET /listTopicManagers', 'GET /listLookupServiceProviders',
    'GET /getDocumentationForTopicManager', 'GET /getDocumentationForLookupServiceProvider']
  const passport = ['POST /lookup', 'GET /history', 'POST /requestSyncResponse', 'POST /requestForeignGASPNode']
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const route = req.method + ' ' + url.pathname
      if (route === 'GET /capabilities') {
        const document: Capabilities = {
          version: wireVersion, network: 'test', role: colour ? 'colour' : 'passport', coverage, profiles,
          topics: Object.keys(engine.managers).sort(), services: Object.keys(engine.lookupServices).sort(),
          selectors: colour ? ['color-admission', 'color-spendability'] : selectors,
          history: colour ? 'asset-log' : 'snapshot', sync: colour ? 'replay' : 'gasp-and-repair',
        }
        return json(res, 200, document)
      }
      if (colour && route === 'GET /one-color/history') {
        const ids = url.searchParams.getAll('assetId')
        check(ids.length === 1 && url.searchParams.size === 1, 'one-asset-required')
        return json(res, 200, { version: wireVersion, assetId: ids[0], transactions: engine.history(ids[0]) })
      }
      if (colour && route === 'POST /lookup') {
        const q = await question(req)
        if (!Object.hasOwn(engine.lookupServices, q.service)) return json(res, 404, { error: 'service-unavailable' })
        check(validColourLookup(q), 'invalid-colour-query')
        return json(res, 200, await engine.lookup(q))
      }
      if (shared.includes(route) || (!colour && passport.includes(route))) {
        res.setHeader('cache-control', 'no-store')
        return ordinary(req, res)
      }
      return json(res, 404, { error: 'unsupported-route' })
    } catch {
      return json(res, 400, { error: 'invalid-request' })
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  const address = server.address()
  check(address && typeof address === 'object', 'no-listener')
  const url = 'http://127.0.0.1:' + address.port
  return {
    public: { url }, writer: { url, submitToken }, proofs: { url, proofToken },
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}
