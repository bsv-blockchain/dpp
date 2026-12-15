import { retain, type VerifyHeld } from './retained.js'
import { OverlayGASPRemote } from '@bsv/overlay/GASP/OverlayGASPRemote.ts'
import { Beef, Transaction, type ChainTracker } from '@bsv/sdk'
import { DPP_EVIDENCE_PACKAGE_LINK_TYPE, gs1KeyOf, linksetDocument, parseGs1DigitalLinkUri } from '@bsv/dpp-profiles'
import { chainFromBeef, findDppOutputs } from '@bsv/dpp-protocol'
import { type EvidencePackageEnvelope } from '../../src/evidenceExport.js'
import { startOverlayService } from '../../src/index.js'
import { startPeerSynchronisation } from '../../src/sync.js'
import { newNode, type TestNode } from '../helpers.js'
import { checkedAt, exporter, headers, holderWallet, makeHistory, passportId, trust } from './lifecycle.js'

const peer = 'https://source.example'
export const losses = ['control', 'issuer', 'domain', 'custodian', 'index', 'registry', 'all'] as const
export type Loss = typeof losses[number]

function node(tracker: ChainTracker, syncPeers: string[] = []) {
  const n = newNode(trust.publisherKeys[0], { managedAcceptance: true }, {
    quiet: true, syncPeers, anchorServices: trust.authority.anchoringServices,
  })
  n.engine.chainTracker = tracker
  return n
}

async function synchronise(replica: TestNode, base: string, loopback: typeof fetch) {
  const { vi } = await import('vitest')
  // Keep the real GASP client, admission and storage. Route only the named peer to loopback.
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.origin !== peer) throw new Error('Unrecognised peer')
    return loopback(base + url.pathname, { ...init, redirect: 'error' })
  }
  const { getInitialResponse, requestNode } = OverlayGASPRemote.prototype
  const remote = (client: OverlayGASPRemote) => new OverlayGASPRemote(client.endpointURL, client.topic, transport)
  const initial = vi.spyOn(OverlayGASPRemote.prototype, 'getInitialResponse').mockImplementation(function (this: OverlayGASPRemote, request) {
    return getInitialResponse.call(remote(this), request)
  })
  const request = vi.spyOn(OverlayGASPRemote.prototype, 'requestNode').mockImplementation(function (this: OverlayGASPRemote, ...args) {
    return requestNode.call(remote(this), ...args)
  })
  const sync = startPeerSynchronisation(replica.engine, { intervalMs: 0, peers: [peer], log: () => {} })
  try {
    const round = await sync.runOnce()
    if (!round.ok) throw new Error('Could not synchronise both topics')
  } finally {
    sync.stop()
    initial.mockRestore()
    request.mockRestore()
  }
}

async function lookup(index: TestNode, query: object, service = 'ls_dpp') {
  const result = await index.engine.lookup({ service, query })
  if (result.type !== 'output-list') throw new Error('Expected an overlay output list')
  return result.outputs
}

export async function fromBareKey(index: TestNode | undefined, key: string) {
  const fallback = index ? await lookup(index, { gs1Key: key }) : []
  const ids = new Set(fallback.map(output => findDppOutputs(Transaction.fromBEEF(output.beef))[0].state.passportId))
  const selected = ids.size === 1 ? Array.from(ids)[0] : null
  const merged = new Beef()
  if (selected) for (const output of fallback) merged.mergeBeef(output.beef)
  return {
    states: selected ? chainFromBeef(merged, selected) : [],
    discovery: { fallback: fallback.length, candidates: ids.size, selected },
  }
}

export async function discover(index: TestNode | undefined, id: string) {
  const exact = index ? await lookup(index, { passportId: id }) : []
  const key = await fromBareKey(index, new URL(id).pathname.slice(1))
  const merged = new Beef()
  for (const output of exact) merged.mergeBeef(output.beef)
  const states = exact.length ? chainFromBeef(merged, id) : []
  const anchors = index ? await lookup(index, { subject: id }, 'ls_attestation') : []
  const anchor = anchors.length ? Transaction.fromBEEF(anchors[0].beef) : undefined
  return { states, anchor, discovery: { exact: exact.length, ...key.discovery } }
}

// The wallet starts with keys only, without an outpoint, basket, product ID or a copy of a transaction.
export async function byWallet(index: TestNode | undefined) {
  const { publicKey } = await holderWallet.getPublicKey({ identityKey: true })
  if (!index) return { states: [], reason: 'index-unavailable' }
  try {
    const matches = await lookup(index, { ownerIdentityKey: publicKey })
    return { states: matches.map(output => Transaction.fromBEEF(output.beef)), reason: 'owner-lookup' }
  } catch (error) {
    if (!(error instanceof Error && error.message.includes('must provide passportId, uid or gs1Key'))) throw error
    return { states: [], reason: 'no-owner-selector' }
  }
}

// Exercise the resolver's public link selection using the URL on the product. The evidence
// target is a separate dependency. A reachable resolver alone cannot supply the history.
function resolveProduct(url: string) {
  const parsed = parseGs1DigitalLinkUri(url)
  if (parsed.kind !== 'uncompressed') return false
  const document = linksetDocument([{
    key: { ai: '01', value: '09521234543213' }, qualifiers: [{ ai: '21', value: 'BAT-0001' }],
    configurationRevision: '1', links: [{ rel: DPP_EVIDENCE_PACKAGE_LINK_TYPE, href: peer + '/evidence-package',
      title: 'Evidence', type: 'application/json', default: 'single', disclosure: 'public' }],
  }], { key: gs1KeyOf(parsed), resolverRoot: new URL(passportId).origin, audience: 'public' })
  return document?.linkset.some(entry => entry.anchor === url && !!entry[DPP_EVIDENCE_PACKAGE_LINK_TYPE]) === true
}

type History = Awaited<ReturnType<typeof makeHistory>>

// Local stand-ins for URL resolution, file, private backup and registry reads. Only an authorised
// backup probe can read custody records. It shares none of its results with anonymous readers.
async function collectUnderLoss(loss: Loss, source: TestNode, h: History) {
  const available = (service: Exclude<Loss, 'all' | 'control'>) => loss !== service && loss !== 'all'
  const domain = available('domain') ? resolveProduct : undefined
  const registry = new Map(available('registry') ? [[passportId, h.body] as const] : [])
  const issuer = new Map(available('issuer') ? [[passportId, h.notes] as const] : [])
  const custodian = new Map(available('custodian') ? [[passportId, h.custody] as const] : [])
  const index = available('index') ? source : undefined
  const originalUrl = domain?.(passportId) === true
  const { states, anchor, discovery } = await discover(index, passportId)
  const notes = states.length ? issuer.get(passportId) : undefined
  return {
    loss, discovery: { ...discovery, originalUrl }, wallet: await byWallet(index),
    identifier: { states, anchor, body: registry.get(passportId), notes },
    custody: structuredClone(custodian.get(passportId)),
  }
}

export async function collect(loopback: typeof fetch, directory: string, verify: VerifyHeld,
  edition?: { payloadPublic: string; documents: unknown }) {
  const h = await makeHistory(edition?.payloadPublic)
  const tracker = headers(h.roots)
  const source = node(tracker)
  const replica = node(tracker, [peer])
  const admit = async (tx: Transaction, topic = 'tm_dpp') => {
    const result = await source.engine.submit({ beef: tx.toBEEF(), topics: [topic] })
    if (result[topic].outputsToAdmit.length !== 1) throw new Error('Fixture admission failed for ' + topic)
  }
  for (const tx of h.states) await admit(tx)
  await admit(h.anchor, 'tm_attestation')
  const service = await startOverlayService(source.engine, {
    host: '127.0.0.1', port: 0, components: source.components, exportIdentityKey: exporter.toHex(), now: () => new Date(checkedAt),
  })
  const base = 'http://127.0.0.1:' + service.port
  try {
    const response = await loopback(base + '/evidence-package?passportId=' + encodeURIComponent(passportId), { redirect: 'error' })
    if (!response.ok) throw new Error('Failed to export public package')
    const envelope = await response.json() as EvidencePackageEnvelope
    await synchronise(replica, base, loopback)
    const probes = []
    for (const loss of losses) probes.push(await collectUnderLoss(loss, source, h))
    await admit(h.alternate)
    const conflict = await discover(source, passportId)
    return {
      envelope, replica, probes, conflict: conflict.discovery,
      retained: await retain(envelope, h, directory, verify, edition?.documents), beforeExit: h.beforeExit,
      roots: h.roots, expectedIds: h.states.map(tx => tx.id('hex')),
    }
  } finally {
    await service.close()
  }
}
