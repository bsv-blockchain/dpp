import { readFileSync } from 'node:fs'
import { Transaction } from '@bsv/sdk'
import { allocationFiles, authority, id, riceTrial } from '../../../dpp-protocol/test/oneColor/rice.js'
import { TestHeaders } from '../../../dpp-protocol/test/oneColor/inspection.js'
import { openAllocationProfile, type AllocationView } from '../../../dpp-protocol/oneColor/allocation.js'
import { commitment, type AllocationPin } from '../../../dpp-protocol/oneColor/allocationPlan.js'
import { check } from '../../../dpp-protocol/oneColor/record.js'
import { type AllocationJournal, type Key, type Writer } from '../../../dpp-protocol/experimental/oneColor/writer.js'
import { colourHost, passportHost } from '../../experimental/oneColor/host.js'
import { Provider } from '../../experimental/oneColor/client.js'
import { advance, refresh, type Network, type Providers } from '../../experimental/oneColor/delivery.js'
import { pullColours, pullPassports } from '../../experimental/oneColor/sync.js'
import type { Enrolment } from '../../experimental/oneColor/directory.js'

// Only the independently expected enrolments are supplied to the hosts.
// Transactions come from the live signing exercise over the HTTP interface.
const { pins } = JSON.parse(readFileSync(new URL(
  '../../../dpp-protocol/test/oneColor/allocation/sequence.json', import.meta.url), 'utf8')) as AllocationView

export class LocalNetwork implements Network {
  readonly sent = new Map<string, number>()
  state: Awaited<ReturnType<Network['status']>>['status'] = 'SEEN_ON_NETWORK'
  competitors: string[] = []
  async send(raw: string) {
    const id = Transaction.fromHex(raw).id('hex')
    this.sent.set(id, (this.sent.get(id) ?? 0) + 1)
  }
  async status(txid: string) {
    return { txid, status: this.sent.has(txid) ? this.state : 'NOT_FOUND' as const, competingTxs: this.competitors }
  }
}

type NodePair = {
  dpp: ReturnType<typeof passportHost>, colour: ReturnType<typeof colourHost>
  p: Awaited<ReturnType<ReturnType<typeof passportHost>['listen']>>
  c: Awaited<ReturnType<ReturnType<typeof colourHost>['listen']>>
  pair: Providers, proof: Providers, services: Providers & { network: LocalNetwork, headers: TestHeaders }
}
type Trial = {
  a: NodePair, b: NodePair, mill: Awaited<ReturnType<typeof riceTrial>>, network: LocalNetwork, headers: TestHeaders
  site(alternative?: AllocationPin): Promise<NodePair>
  observe(key: Key, routes?: [Providers, Providers]): ReturnType<typeof refresh>
  read(start: string, peer?: Provider): ReturnType<Awaited<ReturnType<typeof openAllocationProfile>>['discover']>
  sync(to?: NodePair, from?: NodePair): Promise<{
    passport: Awaited<ReturnType<typeof pullPassports>>, colour: Awaited<ReturnType<typeof pullColours>>
  }>
  dispose(): Promise<void>
  select(passportId: string): Enrolment
}

export async function millNetwork(journal?: AllocationJournal): Promise<Trial> {
  const headers = new TestHeaders()
  const network = new LocalNetwork()
  const reader = await openAllocationProfile(authority, allocationFiles())
  const listeners: { close(): Promise<void> }[] = []
  async function site(alternative?: AllocationPin) {
    const own = await openAllocationProfile(authority, allocationFiles())
    const enrolled = pins.map(pin => pin.passportId === alternative?.passportId ? alternative : pin)
    const entries = enrolled.map(trust => ({ trust, profile: own.profile }))
    const dpp = passportHost(entries, headers)
    const colour = colourHost(enrolled.map(pin => pin.assetId), headers)
    const p = await dpp.listen()
    listeners.push(p)
    const c = await colour.listen()
    listeners.push(c)
    return {
      dpp, colour, p, c,
      pair: { passport: new Provider(p.public), colour: new Provider(c.public) },
      proof: { passport: new Provider(p.proofs), colour: new Provider(c.proofs) },
      services: { passport: new Provider(p.writer), colour: new Provider(c.writer), network, headers },
    }
  }
  const close = async () => { await Promise.all(listeners.splice(0).map(s => s.close())) }
  try {
    const a = await site(), b = await site()
    const routes: [Providers, Providers] = [a.pair, b.pair]
    const select = (name: string) => a.dpp.entries.find(e => e.trust.passportId === name)!
    async function sync(to = b, from = a) {
      const passport = await pullPassports(to.dpp, from.pair.passport)
      const colour = await pullColours(to.colour, from.pair.colour)
      return { passport, colour }
    }
    let height = 900000
    async function publish(writer: Writer, key: Key) {
      for (let i = 0; i < 4 && !writer.status(key).admitted; i++) await advance(writer, key, a.services)
      check(writer.status(key).admitted, 'delivery-interrupted')
    }
    const mill = await riceTrial({
      fund(tx) { headers.include(tx, height++) },
      async observe(writer, key, point, now) {
        await sync()
        await refresh(writer, key, point, routes, select(key.passportId), headers, now)
      },
      publish,
    }, journal)
    function observe(key: Key, pair = routes) {
      const { writer, now } = mill
      return refresh(writer, key, writer.status(key).point, pair, select(key.passportId), headers, now)
    }
    async function read(start: string, peer = b.pair.passport) {
      const { approvals, receipts } = mill.writer.lotEvidence()
      return reader.discover(id(start), pins, {
        async branches(passportId) {
          const { history } = await peer.exportPassport(select(passportId), headers, 2)
          return history.length ? [{ passportId, transactions: history }] : []
        },
        async documents(digest) {
          return {
            approvals: approvals.filter(a => commitment(a) === digest),
            receipts: receipts.filter(r => r.result.approval === digest),
          }
        },
      })
    }
    async function dispose() { mill.dispose(); await close() }
    return { a, b, mill, network, headers, site, observe, read, sync, dispose, select }
  } catch (error) { await close(); throw error }
}
