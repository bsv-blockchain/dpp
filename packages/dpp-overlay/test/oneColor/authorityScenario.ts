import { createServer } from 'node:http'
import { once } from 'node:events'
import { PrivateKey } from '@bsv/sdk'
import { expect } from 'vitest'
import { evidencePackageSigningKey } from '../../../dpp-protocol/src/evidencePackage.js'
import { policyDigest } from '../../../dpp-protocol/src/publisherPolicy.js'
import type { Expectations } from '../../../dpp-protocol/experimental/oneColor/reader.js'
import { appointments, at } from '../../../dpp-protocol/test/oneColor/appointments.js'
import { identity, publisher, receiver } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import { attestPublisher, PublisherRecovery, type AuthorityPins, type AuthoritySources } from '../../experimental/oneColor/authority.js'
import type { RecoverySource } from '../../experimental/oneColor/recovery.js'
import { cleanup, service, shutdown } from './recoveryScenario.js'
import { install, type Installation } from './toolbox.js'

type Shutdown = Awaited<ReturnType<typeof shutdown>>
type Scenario = ReturnType<typeof appointments> & {
  f: Shutdown
  live: { time: string, at: string, digest: string, online: boolean, responses: string[], replay: string }
  verifier(settings?: AuthorityPins, policyUrl?: string): PublisherRecovery
  empty(peer?: Shutdown['b'], packet?: Uint8Array, requirePublisherCheckpoint?: boolean): Promise<{
    authority: PublisherRecovery, wallet: Installation, restore(): ReturnType<Installation['restore']>, source: RecoverySource
  }>
  pins: AuthorityPins
  sources: AuthoritySources
  archive: Map<string, string>
  issue: string
  transfer: string
  sign(target: Expectations, purpose: { recordId: string } | { challenge: string },
    observation: { at: string, digest: string }, key?: PrivateKey): ReturnType<typeof attestPublisher>
  backup: ReturnType<typeof service>
}

export async function scenario(): Promise<Scenario> {
  const { mandate, rotate } = appointments()
  const observer = PrivateKey.fromRandom()
  const backup = service(PrivateKey.fromRandom())
  const archive = new Map<string, string>()
  const sign = (target: Expectations, purpose: { recordId: string } | { challenge: string },
    observation: { at: string, digest: string }, key = observer) =>
    attestPublisher(target, identity(key), purpose, observation, {
      sign: bytes => evidencePackageSigningKey(key, target.passportId).sign(bytes).toDER() as number[],
    })

  // Retain the signed bytes at execution while the primary operator is up.
  // The later HTTP reader can serve them with the observer disconnected.
  const f = await shutdown('transfer', mandate, async (target, recordId) => {
    if (typeof target.publisher === 'string') throw new Error('Expected signed policy')
    const signed = await sign(target, { recordId }, target.publisher.observed[recordId])
    archive.set(recordId, JSON.stringify(signed))
  })
  const [issue, transfer] = archive.keys()
  expect(archive.size).toBe(2)
  rotate({ retire: identity(publisher), add: { key: backup.identity, role: 'state-publisher' } }, at(10, '30'))
  f.online.push(backup)
  const live = {
    time: at(11, '00'), at: at(11, '00'), digest: policyDigest(mandate.chain[1]),
    online: false, responses: [] as string[], replay: '',
  }
  const server = createServer(async (request, response) => {
    const [, kind, name] = request.url!.split('/')
    const id = decodeURIComponent(name)
    let bytes: string | undefined
    if (kind === 'record') bytes = archive.get(id)
    if (kind === 'checkpoint' && live.online) {
      const signed = await sign(f.trust, { challenge: id }, { at: live.at, digest: live.digest })
      bytes = live.replay || JSON.stringify(signed)
      live.responses.push(bytes)
    }
    response.writeHead(bytes ? 200 : 404, { 'content-type': 'application/json' })
    response.end(bytes)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  cleanup.push(async () => {
    const closed = once(server, 'close')
    server.close()
    await closed
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected loopback')
  const base = 'http://127.0.0.1:' + address.port
  const sources = { policyUrl: f.b.policyUrl, archiveUrl: base + '/record', checkpointUrl: base + '/checkpoint' }
  // Provision the ordinary passport and operator pins independently. Discard
  // the original publisher list, observation table and live verdict.
  const pins = {
    operator: mandate.operator, identityKey: mandate.identityKey, observer: identity(observer), maxAgeMs: 600_000,
  }
  const verifier = (settings = pins, policyUrl = sources.policyUrl) => {
    const { publisher: _unused, ...passport } = f.trust
    return new PublisherRecovery(structuredClone(passport), { ...settings }, { ...sources, policyUrl }, () => live.time)
  }
  async function empty(peer = f.b, packet = f.packet, requirePublisherCheckpoint = false) {
    const authority = verifier(pins, peer.policyUrl)
    const trust = authority.initial()
    expect(trust.publisher).toMatchObject({ chain: [], observed: {} })
    const wallet = await install(receiver, trust, f.provider, f.headers, live.time)
    cleanup.push(wallet.close)
    const source = { ...f.source, trust, authority, requirePublisherCheckpoint, lookup: () => peer.lookup(), now: () => live.time }
    const restore = () => wallet.restore(packet, source)
    return { authority, wallet, restore, source }
  }
  return { f, live, verifier, empty, pins, sources, archive, issue, transfer, sign, mandate, rotate, backup }
}
