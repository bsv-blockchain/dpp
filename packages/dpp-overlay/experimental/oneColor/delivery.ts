import { Transaction, Utils, type ChainTracker, type MerklePath } from '@bsv/sdk'
import { colorTopic, type ColorOverlayProvider } from '@bsv/color-permission-module'
import type { Key, Writer } from '../../../dpp-protocol/experimental/oneColor/writer.js'
import type { Answer, Route, Signed, Target } from '../../../dpp-protocol/experimental/oneColor/publication.js'
import { check } from '../../../dpp-protocol/oneColor/record.js'
import { readHistory } from '../../../dpp-protocol/oneColor/reader.js'
import { inputPoint } from '../../../dpp-protocol/oneColor/transaction.js'
import { DPP_TOPIC } from '../../src/tmDpp.js'
import { Offline, type Provider } from './client.js'
import { discovery, dot, serviceFor } from './wire.js'
import type { Enrolment } from './directory.js'
import { verifiedOutputs } from './verify.js'

/** The writer owns the only network hand-off. A transport acknowledgement
 * is provisional. Only a separate, transaction-bound observation counts. */
export type Network = {
  send: (raw: string) => Promise<void>
  status: (txid: string) => Promise<{
    txid: string, status: 'QUEUED' | 'ACCEPTED_BY_NETWORK' | 'SEEN_ON_NETWORK' | 'MINED' | 'REJECTED' | 'UNKNOWN' | 'NOT_FOUND',
    competingTxs: string[],
  }>
}
export type Providers = { passport: Provider, colour: Provider }
export type Delivery = Providers & { network: Network, headers: ChainTracker }

export async function networkState(network: Network, txid: string): Promise<Answer> {
  const answer = await network.status(txid)
  check(answer.txid === txid && Array.isArray(answer.competingTxs), 'invalid-network-status')
  if (answer.competingTxs.length) return 'competing'
  // Only an explicit absence permits resending the retained bytes. A
  // timeout or a provider unable to check the transaction is ambiguous.
  if (answer.status === 'NOT_FOUND') return 'missing'
  if (answer.status === 'REJECTED') return 'rejected'
  if (answer.status === 'MINED' || answer.status === 'SEEN_ON_NETWORK') return 'seen'
  return answer.status === 'UNKNOWN' ? 'unavailable' : 'queued'
}

async function admitted(provider: ColorOverlayProvider, signed: Signed, headers: ChainTracker) {
  const answer = await provider.admission(signed.assetId, [dot(signed.recordId)])
  const records = await verifiedOutputs(answer, headers)
  check(!records.size || (records.size === 1 && records.get(signed.recordId)?.toHex() === signed.raw), 'wrong-admission')
  return records.size === 1
}

async function confirm(target: Target, services: Delivery, signed: Signed, retirement: boolean): Promise<Answer> {
  const { network, passport, colour, headers } = services
  const { txid, assetId, raw, recordId } = signed
  if (target === 'network') return networkState(network, txid)
  if (target === 'passport') {
    const records = await verifiedOutputs(await passport.lookup({ recordId }), headers)
    check(!records.size || (records.size === 1 && records.get(recordId)?.toHex() === raw), 'wrong-record')
    return records.size ? 'admitted' : 'missing'
  }
  const info = await colour.capabilities('colour')
  if (!info.services.includes(serviceFor(assetId)) || !info.topics.includes(colorTopic(assetId))) return 'missing'
  if (retirement || target === 'discovery') {
    // An empty current lookup also fits a competing spend. Demand evidence
    // of this exact consumption. No output exists to credit on retirement.
    const observed = (await colour.colourHistory(assetId, headers)).get(txid)
    if (!observed) return 'missing'
    check(observed.toHex() === raw, 'wrong-colour-record')
    if (retirement) {
      const input = observed.inputs[0], point = input.sourceTXID + '.' + input.sourceOutputIndex
      const prior = await verifiedOutputs(await colour.admission(assetId, [point]), headers)
      const live = await verifiedOutputs(await colour.spendability(assetId, [point]), headers)
      check(prior.size === 1 && prior.has(point.replace('.', ':')) && !live.size, 'unresolved-consumption')
    }
    return 'admitted'
  }
  return await admitted(colour, signed, headers) ? 'admitted' : 'missing'
}

/** Check the actual input, then let the journal verify the signatures and
 * retain a competing spend even if the other index is still offline. */
export function recordSpends(writer: Writer, key: Key, transactions: Iterable<Transaction>) {
  const { source, signed, publication } = writer.restore(key)
  check(signed, 'unsigned')
  let competing = false
  for (const tx of transactions) {
    if (tx.id('hex') === signed.txid || !tx.inputs.some(input => inputPoint(input) === source.outpoint)) continue
    // A single-route lookup can expose a split before the paired read.
    // Stop even if this journal cannot verify the rival's fee inputs.
    if (!competing && !publication.reconciling) writer.beginReconciliation(key)
    writer.competingSpend(key, tx.toHex())
    competing = true
  }
  return competing
}

/** One durable step. On a lost answer, reconcile by the original ticket
 * before any retry. The wallet and its signing callbacks are never invoked. */
export async function advance(writer: Writer, key: Key, services: Delivery) {
  const state = writer.status(key)
  check(!state.blocked && state.ancestorsClear, 'reconciliation-required')
  const { signed } = writer.restore(key)
  check(signed, 'unsigned')
  if (state.admitted) return state
  const last = (t: Target) => state.deliveries.filter(d => d.target === t).at(-1)
  const retryDiscovery = state.op === 'ISSUE' && state.colour === 'missing' &&
    (last('colour')?.sequence ?? 0) > (last('discovery')?.sequence ?? 0)
  const target: Target = !state.visible ? 'network' : state.op === 'ISSUE' &&
    (state.discovery !== 'admitted' || retryDiscovery) ? 'discovery' :
    state.colour !== 'admitted' ? 'colour' : 'passport'
  const prior = last(target)
  const send = !prior || prior.answer === 'missing' || retryDiscovery
  const origin = target === 'network' ? undefined :
    (target === 'passport' ? services.passport : services.colour).origin
  const ticket = send ? (target === 'network' ? await writer.beginNetwork(key) : writer.begin(key, target, origin)).ticket : prior
  let answer: Answer
  try {
    if (send && target === 'network') await services.network.send(signed.raw)
    if (send && target !== 'network' && !(target === 'colour' && state.op === 'ISSUE')) {
      const tx = Transaction.fromAtomicBEEF(Utils.toArray(signed.atomicBeef, 'hex'))
      check(tx.toHex() === signed.raw, 'different-wallet-result')
      const beef = tx.toBEEF()
      if (target === 'passport') await services.passport.submit([DPP_TOPIC], beef)
      else {
        const topic = target === 'discovery' ? discovery : colorTopic(signed.assetId)
        const steak = await services.colour.submit([topic], beef)
        if (target === 'discovery' && steak[topic]?.outputsToAdmit.includes(0)) {
          writer.answer(key, ticket, 'admitted')
          return writer.status(key)
        }
      }
    }
    answer = await confirm(target, services, signed, state.op === 'RETIRE')
    if (answer === 'missing' && target !== 'network') {
      if (state.op !== 'ISSUE') {
        const records = target === 'passport'
          ? await verifiedOutputs(await services.passport.lookup({ passportId: key.passportId }), services.headers)
          : await services.colour.colourHistory(signed.assetId, services.headers)
        if (recordSpends(writer, key, records.values()) ||
          [...records.values()].some(tx => tx.id('hex') === signed.txid)) answer = 'unavailable'
      }
      // An empty read from a replica cannot establish whether the original
      // submission arrived. Older journals may have no origin at all.
      if (ticket.origin !== origin) answer = 'unavailable'
    }
  } catch (error) {
    if (!(error instanceof Offline)) throw error
    answer = 'unavailable'
  }
  writer.answer(key, ticket, answer)
  return writer.status(key)
}

/** Time the observation from the beginning of the reads. A slow response
 * consumes the wallet's freshness allowance. Invalid bytes are a dispute,
 * never an excuse to ignore a contradictory route as an outage. */
export async function observeRoute(pair: Providers, entry: Enrolment, headers: ChainTracker, at: string): Promise<Route> {
  try {
    const { trust, profile } = entry
    const { passport, colour } = pair
    const records = await verifiedOutputs(await passport.lookup({ passportId: trust.passportId }), headers)
    const history = [...records.values()].map(tx => tx.toHex())
    const report = readHistory(history, trust, profile)
    check(!report.refusal && report.history.length && report.history.every((s, i) =>
      records.get(s.recordId)?.toHex() === history[i]), 'bad-public-history')
    const tip = report.history.at(-1)!
    const expected = report.history.filter(s => s.body.op !== 'RETIRE').map(s => s.recordId)
    const points = expected.map(dot)
    const all = await verifiedOutputs(await colour.admission(trust.assetId, points), headers)
    const live = await verifiedOutputs(await colour.spendability(trust.assetId, points), headers)
    check(all.size === points.length && expected.every(p => all.get(p)?.toHex() === records.get(p)?.toHex()) &&
      live.size <= 1, 'inconsistent-admission')
    for (const [p, tx] of live) check(all.get(p)?.toHex() === tx.toHex(), 'inconsistent-spendability')
    return { at, passport: tip.recordId, spendable: live.keys().next().value ?? null }
  } catch (error) {
    if (error instanceof Offline) return 'offline'
    return { at, passport: null, spendable: null }
  }
}

export async function refresh(writer: Writer, key: Key, point: string, routes: [Providers, Providers],
  entry: Enrolment, headers: ChainTracker, now: () => string) {
  check(routes[0].passport.origin !== routes[1].passport.origin && routes[0].colour.origin !== routes[1].colour.origin,
    'duplicate-provider')
  const [a, b] = await Promise.all(routes.map(pair => observeRoute(pair, entry, headers, now())))
  return writer.observe(key, point, { a, b })
}

/** Store a verified observation first. Repeating delivery to either index
 * is safe even if the other was down when the proof became available. */
export async function deliverProof(writer: Writer, key: Key, path: MerklePath, headers: ChainTracker, recipients: Providers) {
  const txid = writer.status(key).txid
  check(txid, 'unsigned')
  if (!await writer.proof(key, path.toHex(), headers)) return { passport: false, colour: false }
  const results = await Promise.allSettled([recipients.passport.proof(txid, path), recipients.colour.proof(txid, path)])
  return { passport: results[0].status === 'fulfilled', colour: results[1].status === 'fulfilled' }
}
