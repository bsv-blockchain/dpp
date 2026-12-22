// Separate stores, test headers and loopback-only HTTP. The UI cannot
// supply a provider, select a network, or send a transaction to a node.
import { MerklePath, Transaction } from '@bsv/sdk'
import { generalItem } from '../../../packages/dpp-protocol/oneColor/general.js'
import { check } from '../../../packages/dpp-protocol/oneColor/record.js'
import { funded, TestHeaders } from '../../../packages/dpp-protocol/test/oneColor/inspection.js'
import { sandbox } from '../../../packages/dpp-protocol/test/oneColor/recovery.js'
import type { fundedJourney } from '../../../packages/dpp-protocol/test/oneColor/funded.js'
import type { Delivery } from '../../../packages/dpp-protocol/experimental/oneColor/owner.js'
import { Provider } from '../../../packages/dpp-overlay/experimental/oneColor/client.js'
import { advance, deliverProof, refresh } from '../../../packages/dpp-overlay/experimental/oneColor/delivery.js'
import { colourHost, passportHost } from '../../../packages/dpp-overlay/experimental/oneColor/host.js'
import { pullColours, pullPassports } from '../../../packages/dpp-overlay/experimental/oneColor/sync.js'
import { readRoute, verifiedOutputs } from '../../../packages/dpp-overlay/experimental/oneColor/verify.js'
import { LocalNetwork } from '../../../packages/dpp-overlay/test/oneColor/network.js'

type Journey = Awaited<ReturnType<typeof fundedJourney>>
type Step = Awaited<ReturnType<Journey['prepare']>>
type Site = Awaited<ReturnType<typeof start>>

// Only the known origin, funding parents and fee schedule can be enrolled.
// Never obtain these pins from the sending app or a lookup response.
const trust = { ...funded.trust, fundingTransactions: funded.fundingTransactions }
const entry = { trust, profile: generalItem }

async function start(headers: TestHeaders, service: string) {
  const dpp = passportHost([entry], headers, [service])
  const colour = colourHost([trust.assetId], headers)
  const p = await dpp.listen()
  const c = await colour.listen().catch(async error => { await p.close(); throw error })
  const pair = (role: 'public' | 'writer' | 'proofs') => ({
    passport: new Provider(p[role]), colour: new Provider(c[role]),
  })
  return { dpp, colour, read: pair('public'), send: pair('writer'), proofs: pair('proofs'),
    close: () => Promise.all([p.close(), c.close()]) }
}

async function sync(to: Site, from: Site) {
  const dpp = await pullPassports(to.dpp, from.read.passport)
  const colour = await pullColours(to.colour, from.read.colour)
  check(!dpp.behind.length && !colour.behind.length, 'incomplete-sync')
}

export async function connect(flow: Journey, delivery: Delivery) {
  const { policy, files } = delivery
  const headers = new TestHeaders()
  check(flow.trust.assetId === trust.assetId, 'wrong-origin')
  const service = policy.inspection.anchoredBy
  const network = new LocalNetwork()
  const journal = sandbox()
  const writer = journal.open()
  const sites = new Set<Site>()
  async function open() {
    const site = await start(headers, service)
    sites.add(site)
    return site
  }
  async function close() {
    journal.dispose()
    await Promise.all([...sites].map(s => s.close()))
    sites.clear()
  }
  try {
    let a = await open()
    const b = await open()
    const first = flow.history[0]
    headers.include(first, 900000)
    await a.send.passport.submit(['tm_dpp'], first.toBEEF())
    await a.send.colour.submit(['tm_color'], first.toBEEF())
    await sync(b, a)

    async function verify(expected: string[]) {
      const routes: { passport: string, spendable: string | null, admissionComplete: boolean }[] = []
      for (const site of sites) {
        const lookup = await site.read.passport.lookup({ passportId: trust.passportId })
        const route = await readRoute(lookup, trust, headers, site.read.colour, flow.receipts)
        check(route.history.length === expected.length && route.history.every((hex, i) => hex === expected[i]) &&
          route.included.length === expected.length && route.admissionComplete &&
          (route.currentUnit || route.retirement === 'included') && route.report.continuity === 'verified',
        'provider-disagreement')
        routes.push({ passport: route.passport, spendable: route.spendable, admissionComplete: route.admissionComplete })
      }
      check(routes.length, 'provider-unavailable')
      return routes
    }

    async function anchor() {
      const tx = Transaction.fromHex(Buffer.from(files.get('inspection/anchor.hex')!).toString())
      const proof = MerklePath.fromHex(Buffer.from(files.get('inspection/anchor.proof')!).toString())
      check(headers.include(tx, 900010) === proof.toHex(), 'wrong-anchor')
      await b.send.passport.submit(['tm_attestation'], tx.toBEEF())
      await sync(a, b)
    }

    async function checkClaim() {
      for (const site of sites) {
        const answer = await site.read.passport.lookup({ subject: trust.passportId }, 'ls_attestation')
        const tx = (await verifiedOutputs(answer, headers)).get(policy.inspection.anchorPoint)
        check(tx && tx.toHex() === Buffer.from(files.get('inspection/anchor.hex')!).toString() &&
          tx.merklePath?.toHex() === Buffer.from(files.get('inspection/anchor.proof')!).toString(), 'missing-anchor')
      }
    }

    async function stopPrimary() {
      if (!sites.has(a)) return
      await a.close()
      sites.delete(a)
    }
    async function replacePrimary() {
      check(!sites.has(a), 'provider-still-running')
      const replica = await open()
      try {
        await sync(replica, b)
        await verify(flow.history.map(t => t.toHex()))
        await checkClaim()
        a = replica
      } catch (error) {
        sites.delete(replica)
        await replica.close()
        throw error
      }
    }

    async function spend(step: Step) {
      const i = flow.history.length
      const target = sites.has(a) ? a : b
      for (const { tx } of step.coins) if (flow.parents[tx.id('hex')]) headers.include(tx, 899990)
      journal.clock.time = step.sender.time
      const { key, created } = writer.reserve(step.draft)
      check(created, 'already-reserved')
      await refresh(writer, key, step.body.previous!, [a.read, b.read], entry, headers, () => journal.clock.time)
      await writer.sign(key, step.release)
      const signed = writer.restore(key).signed!
      const tx = Transaction.fromHex(signed.raw)
      for (let n = 0; n < 3; n++) await advance(writer, key, { ...target.send, network, headers })
      check(writer.status(key).admitted && network.sent.get(tx.id('hex')) === 1, 'pending-delivery')
      headers.include(tx, [900000, 900001, 900020, 900030, 900040][i])
      const proofs = await deliverProof(writer, key, tx.merklePath!, headers, target.proofs)
      check(proofs.passport && proofs.colour, 'missing-proof')
      if (target === a) await sync(b, a)
      if (i === 1) await anchor()
      await verify([...flow.history.map(t => t.toHex()), signed.raw])
      return { packet: signed.atomicBeef, proof: tx.merklePath! }
    }
    return { verify, checkClaim, spend, close, stopPrimary, replacePrimary,
      get primary() { return sites.has(a) }, network, headers, survivor: b.read }
  } catch (error) {
    await close()
    throw error
  }
}

export type Routes = Awaited<ReturnType<typeof connect>>
