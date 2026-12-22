import type { ChainTracker, Transaction } from '@bsv/sdk'
import { colorTopic } from '@bsv/color-permission-module'
import type { Key, Writer } from '../../../dpp-protocol/experimental/oneColor/writer.js'
import { check, Refusal } from '../../../dpp-protocol/oneColor/record.js'
import { readHistory } from '../../../dpp-protocol/oneColor/reader.js'
import { Offline } from './client.js'
import type { Enrolment } from './directory.js'
import { networkState, recordSpends, type Network, type Providers } from './delivery.js'
import { verifiedOutputs } from './verify.js'
import { dot, serviceFor } from './wire.js'

type Result = 'present' | 'absent' | 'behind' | 'competing' | 'invalid' | 'offline'
type Site = { passport: Result, colour: Result }

async function inspect(read: () => Promise<Result>): Promise<Result> {
  try { return await read() }
  catch (error) {
    if (error instanceof Refusal && error.message === 'competing-spend') return 'competing'
    return error instanceof Offline ? 'offline' : 'invalid'
  }
}

/** Read both public histories on both sites. This step makes no submission.
 * Only a matching pair can resolve an interrupted overlay ticket. The
 * network observation, inclusion proofs and wallet result remain separate. */
export async function reconcilePair(writer: Writer, key: Key, routes: [Providers, Providers],
  entry: Enrolment, headers: ChainTracker, network?: Network) {
  check(routes[0].passport.origin !== routes[1].passport.origin && routes[0].colour.origin !== routes[1].colour.origin,
    'duplicate-provider')
  const { signed, draft, op } = writer.restore(key)
  check(signed && entry.trust.passportId === key.passportId && entry.trust.assetId === signed.assetId, 'wrong-enrolment')
  const { assetId, recordId } = signed
  const read = writer.beginReconciliation(key)
  const historical = read.successors.length > 0 || !!read.pending
  const expected = [...draft.history, signed.raw, ...read.successors]
  if (read.pending) expected.push(read.pending.raw)
  const branch = readHistory(expected, entry.trust, entry.profile)
  check(!branch.refusal && branch.history[draft.history.length]?.recordId === recordId, 'invalid-local-history')
  const state = writer.status(key)

  function checkSpends(txs: Iterable<Transaction>) {
    check(!recordSpends(writer, key, txs), 'competing-spend')
  }

  function compare(txs: string[], role: 'passport' | 'colour'): Result {
    if (!txs.every((tx, i) => tx === expected[i])) return 'invalid'
    const required = expected.length - (read.pending && !read.pending[role] ? 1 : 0)
    if (txs.length < (historical ? required : draft.history.length)) return 'behind'
    return txs.length >= required ? 'present' : 'absent'
  }

  async function site({ passport, colour }: Providers): Promise<Site> {
    // Read independently so a failed service cannot hide a spend observed
    // on the other service. A valid Bitcoin spend may have no DPP record.
    const [records, units] = await Promise.all([
      inspect(async () => {
        const batch = await passport.exportPassport(entry, headers, 64, checkSpends)
        return compare(batch.history, 'passport')
      }),
      inspect(async () => {
        const log = await colour.colourHistory(assetId, headers)
        checkSpends(log.values())
        const result = compare([...log.values()].map(tx => tx.toHex()), 'colour')
        if (result !== 'present' && result !== 'absent') return result
        if (!log.size) {
          // An unseeded deployment has no per-asset lookup yet. A host
          // already advertising it cannot also claim an empty origin.
          const info = await colour.capabilities('colour')
          check(!info.services.includes(serviceFor(assetId)) && !info.topics.includes(colorTopic(assetId)),
            'missing-deployment')
          return result
        }
        const live = branch.history[log.size - 1]
        // Ask about the expected successor even when the log omits it.
        const ids = branch.history.filter(s => s.body.op !== 'RETIRE').map(s => s.recordId)
        const held = ids.slice(0, log.size)
        const points = ids.map(dot)
        const all = await verifiedOutputs(await colour.admission(assetId, points), headers)
        const current = await verifiedOutputs(await colour.spendability(assetId, points), headers)
        check(all.size === held.length && held.every((id, i) => all.get(id)?.toHex() === expected[i]),
          'inconsistent-admission')
        check(live.body.op === 'RETIRE' ? !current.size :
          current.size === 1 && current.get(live.recordId)?.toHex() === expected[log.size - 1],
        'inconsistent-spendability')
        return result
      }),
    ])
    return { passport: records, colour: units }
  }

  const [a, b] = await Promise.all(routes.map(site))
  const result = <T extends string>(decision: T) => ({ decision, a, b })
  // Restoring the journal loses the assurance of a recent status read.
  // Never let an old positive reply or two indexers substitute for one.
  if (read.recheckNetwork) {
    if (!network) return result('network-pending')
    const answer = await networkState(network, read.txid)
    const sent = state.deliveries.filter(d => d.target === 'network').at(-1)
    if (sent && (answer === 'competing' || answer === 'rejected')) writer.answer(key, sent, answer)
    if (answer !== 'seen') return result('network-pending')
  }
  const answers = [a.passport, a.colour, b.passport, b.colour]
  for (const problem of ['competing', 'invalid', 'offline', 'behind'] as const) {
    if (answers.includes(problem)) return result(problem)
  }
  if (a.passport !== b.passport || a.colour !== b.colour ||
    (a.passport === 'present' && a.colour !== 'present') ||
    (state.colour === 'admitted' && a.colour !== 'present') ||
    (state.passport === 'admitted' && a.passport !== 'present')) return result('behind')

  const ticket = state.deliveries.filter(d => d.target !== 'network').at(-1)
  const pending = ticket && ticket.answer !== 'admitted'
  const role = ticket?.target === 'passport' ? 'passport' : 'colour'
  const present = a[role] === 'present'
  // An empty replacement pair cannot answer for a disconnected origin.
  if (pending && !present && !routes.some(pair => pair[role].origin === ticket.origin)) return result('offline')
  const resolved = await writer.finishReconciliation(key, read, headers, {
    networkSeen: read.recheckNetwork,
    delivery: pending ? { ticket, answer: present ? 'admitted' : 'missing' } : undefined,
    current: !historical && op !== 'RETIRE' && a.passport === 'present' && a.colour === 'present' ? recordId : undefined,
  })
  if (!resolved) return result('blocked')
  if (pending) return present ? result('confirmed') : result('retry')
  return result('clear')
}
