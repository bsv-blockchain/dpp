import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { Transaction, type LookupAnswer } from '@bsv/sdk'
import type { DelegationEvidence, GeneralExpectations, RecipientAcceptance } from '../../../dpp-protocol/oneColor/index.js'
import { openLotProfile } from '../../../dpp-protocol/oneColor/lot.js'
import { approval, lotFiles } from '../../../dpp-protocol/test/oneColor/lot.js'
import { issueFixture, journey } from '../../../dpp-protocol/test/oneColor/walletJourney.js'
import { local } from '../../../dpp-protocol/test/oneColor/walletHarness.js'
import { units } from './units.js'
import { readPassport, readRoute, walletReceipt } from '../../experimental/oneColor/verify.js'
import { observe, current } from '../../../dpp-protocol/experimental/oneColor/publication.js'
import { fixedPublisher } from '../../../dpp-protocol/experimental/oneColor/publishers.js'
import { branches, signedAlternative } from '../../../dpp-protocol/test/oneColor/branches.js'
import { makeExample } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import { Headers, operator, type Operator } from './operators.js'

const running = new Set<Operator>()
async function stop(op: Operator) {
  running.delete(op)
  await op.close()
}
afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all([...running].map(stop))
})

async function fixture() {
  const holder = new URL('../../../dpp-protocol/test/oneColor/holder.json', import.meta.url)
  const sample = await makeExample(JSON.parse(readFileSync(holder, 'utf8')))
  const { example: { trust }, points } = sample
  const headers = new Headers()
  headers.include(points[0].tx, 900_000)
  async function start() {
    const op = await operator(trust, headers)
    running.add(op)
    return op
  }
  return { ...sample, trust, headers, start, ids: points.map(p => p.tx.id('hex') + ':' + p.index) }
}

function ids(answer: LookupAnswer) {
  if (answer.type !== 'output-list') throw new Error('Expected output-list')
  return answer.outputs.map(o => Transaction.fromBEEF(o.beef, o.txid).id('hex') + ':' + o.outputIndex)
}

it.each(['funded', 'model', 'lot'])('follows %s funding, change reuse and a signed retirement', async name => {
  const path = new URL('../../../dpp-protocol/test/oneColor/' + name + '.json', import.meta.url)
  const { transactions, trust, acceptances, fundingTransactions } = JSON.parse(readFileSync(path, 'utf8')) as {
    transactions: string[], trust: GeneralExpectations, acceptances: Record<string, RecipientAcceptance>,
    fundingTransactions: Record<string, string>,
  }
  const headers = new Headers()
  const pins = { ...trust, fundingTransactions }
  const select = async () => name === 'lot' ? (await openLotProfile(approval, lotFiles())).profile : undefined
  const profile = await select()
  const a = await operator(pins, headers, await select())
  running.add(a)
  const b = await operator(structuredClone(pins), headers, await select())
  running.add(b)
  const txs = transactions.map(hex => Transaction.fromHex(hex))
  const last = txs.length - 1
  for (const [i, tx] of txs.entries()) {
    headers.include(tx, 900_000 + i)
    if (!i && name === 'lot') {
      const unavailable = await openLotProfile(approval, new Map())
      const empty = await operator(pins, headers, unavailable.profile)
      running.add(empty)
      expect(await empty.submit(tx)).toBe('tm_dpp=none')
      expect(ids(await empty.lookup())).toEqual([])
    }
    expect(await a.submit(tx)).toBe('tm_dpp=admitted')
    if (i < last - 1) continue
    await b.pull(a)
    const answer = await b.lookup({ subject: trust.subject })
    const other = name === 'model' ? 'item:CITY-01/BIKE-12' : 'model:CITY-01'
    expect(ids(await b.lookup({ subject: other }))).toEqual([])
    if (name === 'lot') {
      expect(ids(await b.lookup({ subject: trust.subject.replace('26A', '26B') }))).toEqual([])
      await expect(readPassport(answer, pins, headers)).rejects.toThrow('unsupported-subject')
    }
    expect(ids(answer)).toEqual(txs.slice(0, i + 1).map(t => t.id('hex') + ':0'))
    await expect(readPassport(answer, trust, headers, undefined, profile)).rejects.toThrow('missing-funding-parent')
    const colour = units(trust.assetId, headers)
    await colour.replay(answer)
    const route = await readRoute(answer, pins, headers, colour, new Map(Object.entries(acceptances)), profile)
    expect(route.report.continuity).toBe('verified')
    expect(route.currentUnit).toBe(i === last - 1)
    expect(route.retirement).toBe(i === last ? 'included' : 'none')
    if (name === 'model') {
      expect(route.report.history[2].holds).toEqual([route.report.history[1].recordId])
      expect(route.report.history[2].correction?.target).toBe(route.report.history[0].recordId)
    }
    expect(route.report.checks[last - 1].funding).toMatchObject({ inputSatoshis: 17, feeSatoshis: 3, changeSatoshis: 13 })
  }
  await stop(a)
  expect((await readPassport(await b.lookup(), pins, headers, undefined, profile)).history).toEqual(transactions)
})

it('checks a delegated correction independently at each operator after withdrawal', async () => {
  const path = new URL('../../../dpp-protocol/test/oneColor/delegated.json', import.meta.url)
  const { transactions, trust, acceptances, delegationEvidence } = JSON.parse(readFileSync(path, 'utf8')) as {
    transactions: string[], trust: GeneralExpectations, acceptances: Record<string, RecipientAcceptance>,
    delegationEvidence: DelegationEvidence,
  }
  const headers = new Headers()
  const primary = { ...trust, delegationEvidence }
  const secondary = structuredClone(primary)
  const a = await operator(primary, headers)
  running.add(a)
  const b = await operator(secondary, headers)
  running.add(b)
  const txs = transactions.map(hex => Transaction.fromHex(hex))
  headers.include(txs[0], 900_000)
  for (const [i, tx] of txs.entries()) {
    if (i) tx.inputs[0].sourceTransaction = txs[i - 1]
    if (i === 3) {
      await b.pull(a)
      const saved = secondary.delegationEvidence.executions
      secondary.delegationEvidence.executions = {}
      expect(await b.submit(tx)).toBe('tm_dpp=none')
      expect((await readPassport(await b.lookup(), secondary, headers)).history).toEqual(transactions.slice(0, i))
      secondary.delegationEvidence.executions = saved
    }
    expect(await a.submit(tx)).toBe('tm_dpp=admitted')
    if (i !== 3 && i !== 5) continue
    await b.pull(a)
    const answer = await b.lookup()
    const peer = await readPassport(answer, secondary, headers)
    expect(peer.history).toEqual(transactions.slice(0, i + 1))
    expect(peer.report).toEqual((await readPassport(await a.lookup(), primary, headers)).report)
    expect(peer.report.continuity).toBe('incomplete')
    expect(peer.report.checks[3].delegation).toMatchObject({
      spentAt: '2026-12-19T12:06:00.000Z', revokedAt: '2026-12-19T13:00:00.000Z',
    })
    expect(peer.report.history.at(-1)?.body.status).toBe(i === 3 ? 'inactive' : 'active')
    await expect(readPassport(answer, trust, headers)).rejects.toThrow('missing-delegation-evidence')
  }
  await stop(a)
  const answer = await b.lookup()
  const colour = units(trust.assetId, headers)
  await colour.replay(answer)
  const route = await readRoute(answer, secondary, headers, colour, new Map(Object.entries(acceptances)))
  expect(route.report.continuity).toBe('verified')
  expect(route.spendable).toBe(txs.at(-1)!.id('hex') + ':0')
})

it('synchronises invalidations, reversals and separate releases independently of live unit membership', async () => {
  const path = new URL('../../../dpp-protocol/test/oneColor/findings.json', import.meta.url)
  const { transactions, trust, acceptances } = JSON.parse(readFileSync(path, 'utf8')) as {
    transactions: string[], trust: GeneralExpectations, acceptances: Record<string, RecipientAcceptance>,
  }
  const headers = new Headers()
  const a = await operator(trust, headers)
  running.add(a)
  const b = await operator(trust, headers)
  running.add(b)
  const txs = transactions.map(hex => Transaction.fromHex(hex))
  headers.include(txs[0], 900_000)
  const points = txs.map(tx => tx.id('hex') + ':0')
  const colour = units(trust.assetId, headers)
  for (const [i, tx] of txs.entries()) {
    if (i) tx.inputs[0].sourceTransaction = txs[i - 1]
    expect(await a.submit(tx)).toBe('tm_dpp=admitted')
    if (i < 4) continue
    await b.pull(a)
    const answer = await b.lookup()
    const peer = await readPassport(answer, trust, headers)
    expect(peer.history).toEqual(transactions.slice(0, i + 1))
    expect(peer.report).toEqual((await readPassport(await a.lookup(), trust, headers)).report)
    expect(peer.report.continuity).toBe('incomplete')
    const tip = peer.report.history.at(-1)!
    expect(tip.body.status).toBe(['invalid', 'invalid', 'inactive', 'inactive', 'active'][i - 4])
    expect(tip.findings).toEqual(i === 4 ? [points[3], points[4]] : i === 5 ? [points[4]] : [])
    expect(tip.holds).toEqual(i === 6 ? [points[2], points[6]] : i === 8 ? [] : [points[2]])
    if (i === 5 || i === 8) {
      await colour.replay(answer)
      const route = await readRoute(answer, trust, headers, colour, new Map(Object.entries(acceptances)))
      expect(route.currentUnit).toBe(true)
      expect(route.spendable).toBe(tip.recordId)
      expect(route.report.continuity).toBe('verified')
      expect(route.report.history.at(-1)?.body.status).toBe(i === 5 ? 'invalid' : 'active')
    }
  }
}, 15000)

it('replays an admitted history on a second operator and keeps the exact output indexes', async () => {
  const { start, points, ids: expected, trust, headers, example } = await fixture()
  const a = await start()
  const b = await start()
  const colourA = units(trust.assetId, headers)
  const colourB = units(trust.assetId, headers)
  for (const p of points.slice(0, 3)) expect(await a.submit(p.tx)).toBe('tm_dpp=admitted')
  expect(ids(await a.lookup())).toEqual(expected.slice(0, 3))
  expect(ids(await b.lookup())).toEqual([])
  await colourA.replay(await a.lookup())
  expect(await readRoute(await a.lookup(), trust, headers, colourA)).toMatchObject({ currentUnit: true })
  await b.pull(a)
  await b.pull(a)
  expect(ids(await b.lookup())).toEqual(expected.slice(0, 3))
  const copy = await b.lookup()
  expect(await readRoute(copy, trust, headers, colourB)).toMatchObject({ admissionComplete: false, currentUnit: false })
  await colourB.replay(copy)
  expect(await readRoute(copy, trust, headers, colourB)).toMatchObject({ currentUnit: true, spendable: expected[2] })
  await stop(a)
  await expect(a.lookup()).rejects.toThrow()
  expect(await b.submit(points[3].tx)).toBe('tm_dpp=admitted')
  const publicAnswer = await b.lookup({ assetId: trust.assetId })
  expect(await readRoute(publicAnswer, trust, headers, colourB)).toMatchObject({
    currentUnit: false, spendable: expected[2], passport: expected[3],
  })
  await colourB.replay(publicAnswer)
  expect(await readRoute(publicAnswer, trust, headers, colourB)).toMatchObject({
    currentUnit: true, spendable: expected[3], passport: expected[3],
  })
  const visible = await readPassport(publicAnswer, trust, headers)
  expect(visible.report.continuity).toBe('incomplete')
  expect(visible.report.checks.at(-1)?.acceptance).toBe('undisclosed')
  const acceptance = new Map([['bike-3', example.acceptance]])
  const holder = await readPassport(publicAnswer, trust, headers, acceptance)
  expect(holder.report.continuity).toBe('verified')
  expect(holder.history).toEqual(example.transactions.slice(0, 4))

  // Recover the first operator with empty stores. Continue with B offline.
  const recovered = await start()
  await recovered.pull(b)
  await stop(b)
  expect(ids(await recovered.lookup({ subject: trust.subject }))).toEqual(expected.slice(0, 4))
  expect(await recovered.submit(points[4].tx)).toBe('tm_dpp=admitted')
  const fresh = await start()
  await fresh.pull(recovered)
  const colourFresh = units(trust.assetId, headers)
  const finalAnswer = await fresh.lookup()
  await colourFresh.replay(finalAnswer)
  expect(await readRoute(finalAnswer, trust, headers, colourFresh)).toMatchObject({
    currentUnit: false, admissionComplete: true, retirement: 'pending', spendable: null,
  })
  const { tx } = points[4]
  const proof = headers.include(tx, 900_004)
  expect(await recovered.ingest(tx.id('hex'), proof)).toBe(200)
  await fresh.pull(recovered)
  expect((await readRoute(await fresh.lookup(), trust, headers, colourFresh)).retirement).toBe('pending')
  expect(await fresh.ingest(tx.id('hex'), proof)).toBe(200)
  expect((await readRoute(await fresh.lookup(), trust, headers, colourFresh)).retirement).toBe('included')
  const all = expected.map(id => id.replace(':', '.'))
  expect(ids(await colourFresh.admission(trust.assetId, all))).toEqual(expected.slice(0, 4))
  expect(ids(await colourFresh.spendability(trust.assetId, all))).toEqual([])
  const archived = await readPassport(finalAnswer, trust, headers, acceptance)
  expect(archived.history).toEqual(example.transactions)
  expect(archived.report.history.at(-1)?.body.status).toBe('archived')
  expect(ids(await fresh.lookup({ recordId: expected[1] }))).toEqual([expected[1]])
  expect((await fresh.records.findByPassport(trust.passportId)).map(r => r.spent))
    .toEqual([true, true, true, true, false])
})

function spending(raw: string, parent: Transaction) {
  const tx = Transaction.fromHex(raw)
  tx.inputs[0].sourceTransaction = parent
  return tx
}

it('requires the issuer-selected origin even when two issues use different funding', async () => {
  const first = await issueFixture()
  const other = await issueFixture({ fundingSatoshis: 599 })
  const { assetId } = await first.fund()
  await other.fund()
  expect(first.body).toEqual(other.body)
  expect(first.trust.funding.outpoint).not.toBe(other.trust.funding.outpoint)
  const trust = { ...first.trust, assetId }
  const headers = new Headers()
  headers.include(first.tx, 900_000)
  headers.include(other.tx, 900_001)
  const a = await operator(trust, headers)
  running.add(a)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect(await a.submit(other.tx)).toBe('tm_dpp=none')
  expect(ids(await a.lookup())).toEqual([])
  expect(await a.submit(first.tx)).toBe('tm_dpp=admitted')
  expect(await a.submit(first.tx)).toBe('tm_dpp=duplicate')
  expect(ids(await a.lookup())).toEqual([first.tx.id('hex') + ':0'])
  expect(ids(await a.lookup({ assetId: other.tx.id('hex') + '_0' }))).toEqual([])
})

it('requires the exact unspent predecessor and preserves the last admission on a refusal', async () => {
  const f = await fixture()
  const a = await f.start()
  const [issue, hold] = f.points
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect(await a.submit(hold.tx)).toBe('tm_dpp=none')
  expect(await a.submit(issue.tx)).toBe('tm_dpp=admitted')
  const wrong = spending((await branches(f)).differentItem, issue.tx)
  expect(await a.submit(wrong)).toBe('tm_dpp=none')
  expect(a.manager.refusalFor(wrong.id('hex'))).toBe('wrong-subject')
  expect((await a.storage.findOutput(issue.tx.id('hex'), issue.index, 'tm_dpp'))?.spent).toBe(false)
  expect(await a.submit(hold.tx)).toBe('tm_dpp=admitted')
  const rival = spending(await signedAlternative(f, 1, { requestId: 'second-hold' }), issue.tx)
  expect(await a.submit(rival)).toBe('tm_dpp=none')
  expect(a.manager.refusalFor(rival.id('hex'))).toBe('missing-live-predecessor')
  expect(ids(await a.lookup())).toEqual(f.ids.slice(0, 2))
  expect((await a.storage.findOutput(issue.tx.id('hex'), issue.index, 'tm_dpp'))?.spent).toBe(true)
})

it('separates a real spend with missing DPP data from an authorised retirement', async () => {
  const f = await fixture()
  const a = await f.start()
  const provider = units(f.trust.assetId, f.headers)
  for (const { tx } of f.points.slice(0, 4)) await a.submit(tx)
  const last = await a.lookup()
  await provider.replay(last)
  const burn = spending((await branches(f)).accidentalBurn, f.points[3].tx)
  f.headers.include(burn, 900_004)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect(await a.submit(burn)).toBe('tm_dpp=none')
  expect(a.manager.refusalFor(burn.id('hex'))).toBe('unexpected-spend')
  await provider.submit(['tm_color_' + f.trust.assetId], burn.toBEEF())
  const actual = await a.lookup()
  expect(ids(actual)).toEqual(f.ids.slice(0, 4))
  expect(await readRoute(actual, f.trust, f.headers, provider)).toMatchObject({
    passport: f.ids[3], admissionComplete: true, spendable: null, retirement: 'none', currentUnit: false,
  })
})

it('does not resolve two competing spends by the order in which operators saw them', async () => {
  const f = await fixture()
  const [issue, hold] = f.points
  const rival = spending(await signedAlternative(f, 1, { requestId: 'other-device' }), issue.tx)
  const a = await f.start()
  const b = await f.start()
  const view = async (node: Operator, next: Transaction) => {
    const provider = units(f.trust.assetId, f.headers)
    await node.submit(issue.tx)
    await node.submit(next)
    const answer = await node.lookup()
    await provider.replay(answer)
    return readRoute(answer, f.trust, f.headers, provider)
  }
  const left = await view(a, hold.tx)
  const right = await view(b, rival)
  expect(left.currentUnit && right.currentUnit).toBe(true)
  expect(left.passport).not.toBe(right.passport)
  const at = '2026-12-19T12:00:00.000Z'
  const policy = { required: 1 as const, maxAgeMs: 60_000 }
  expect(left.included).toEqual([f.ids[0]])
  expect(right.included).toEqual([f.ids[0]])
  const routes = { a: { ...left, at }, b: { ...right, at } }
  for (const id of [left.passport, right.passport]) {
    const seen = observe(undefined, routes, id, at, policy)
    expect(seen.disputed).toBe(true)
    expect(current(seen, at, policy)).toBe(false)
    const outage = observe(seen, { a: { ...left, at }, b: 'offline' }, id, at, policy)
    expect(current(outage, at, policy)).toBe(false)
  }
  // Only one of the rival transactions has evidence in the test chain.
  f.headers.include(rival, 900_002)
  const recovered = await f.start()
  await recovered.submit(issue.tx)
  await recovered.submit(rival)
  const answer = await recovered.lookup()
  expect(ids(answer)).toEqual([f.ids[0], right.passport])
  const resolved = await readPassport(answer, f.trust, f.headers)
  expect(resolved.included).toEqual([f.ids[0], right.passport])
  // Neither peer agreement nor an ancestor proof can supply the missing root.
  const previous = new Headers()
  previous.include(issue.tx, 900_000)
  await expect(readPassport(answer, f.trust, previous)).rejects.toThrow('Invalid merkle path')
})

it('signs only after the first server stops, then admits an update by the new controller', async () => {
  const headers = new Headers()
  let provider!: ReturnType<typeof units>
  const flow = await journey(local, id => {
    provider = units(id, headers)
    return provider
  })
  const { pins, senderWallet, recipient, receipts } = flow
  headers.include(flow.tx.inputs[0].sourceTransaction!, 899_999)
  const original = flow.tx.toAtomicBEEF()
  headers.include(flow.tx, 900_000)
  const a = await operator(pins, headers)
  running.add(a)
  const b = await operator(pins, headers)
  running.add(b)
  await a.submit(flow.tx)
  await b.pull(a)
  await stop(a)
  expect(senderWallet.counts.signatures).toBe(0)

  const copy = await b.lookup()
  if (copy.type !== 'output-list') throw new Error('Expected a recovered deployment')
  const compact = Transaction.fromBEEF(copy.outputs[0].beef)
  expect(compact.inputs[0].sourceTransaction).toBeUndefined()
  await expect(flow.transferOffer(compact)).rejects.toThrow('lacks its source')
  await expect(walletReceipt(copy, pins, headers, compact.toAtomicBEEF())).rejects.toThrow('missing-source')
  await expect(walletReceipt(copy, pins, headers, flow.tx.inputs[0].sourceTransaction!.toAtomicBEEF()))
    .rejects.toThrow('wrong-receipt')
  const deployment = await walletReceipt(copy, pins, headers, original)
  expect(deployment.toHex()).toBe(compact.toHex())
  await expect(flow.transferOffer(deployment)).rejects.toThrow('no admitted deploy')
  expect(senderWallet.counts.credits).toBe(0)
  await provider.replay(copy)
  const offer = await (await flow.transferOffer(deployment)).create()
  await offer.accept()
  const transfer = await offer.release()
  expect(senderWallet.counts.signatures).toBe(1)
  expect(await b.submit(transfer)).toBe('tm_dpp=admitted')

  // The DPP index advanced while the wallet provider still had the old unit.
  await expect(recipient.receive(transfer, flow.next.custody)).rejects.toThrow('unconfirmed-output')
  expect(recipient.counts.credits).toBe(0)
  const transferred = await b.lookup()
  await provider.replay(transferred)
  await recipient.receive(transfer, flow.next.custody)
  const received = await readPassport(transferred, pins, headers, receipts)
  expect(received.report.continuity).toBe('verified')
  flow.recipientHost.facts.history = received.history
  const action = await (await flow.prepare(2)).create()
  const hold = await action.release()
  expect(recipient.counts.signatures).toBe(1)
  expect(await b.submit(hold)).toBe('tm_dpp=admitted')
  const restored = await operator(pins, headers)
  running.add(restored)
  await restored.pull(b)
  const answer = await restored.lookup()
  const result = await readPassport(answer, pins, headers, receipts)
  expect(result.history).toEqual(flow.history)
  expect(result.report.history.at(-1)?.body.status).toBe('inactive')
})

it('restores proven intermediate states from an empty store even when BEEF stops at a proof', async () => {
  const { start, points, ids: expected, headers, trust } = await fixture()
  const a = await start()
  headers.include(points[1].tx, 900_001)
  for (const point of points.slice(0, 3)) await a.submit(point.tx)
  const b = await start()
  await b.pull(a)
  const answer = await b.lookup()
  expect(ids(answer)).toEqual(expected.slice(0, 3))
  expect((await readPassport(answer, trust, headers)).included).toEqual(expected.slice(0, 2))
})

it('checks output positions, ordering, duplicate answers, missing ancestors and the pinned issuer', async () => {
  const { start, points, trust, headers } = await fixture()
  const a = await start()
  for (const p of points.slice(0, 3)) await a.submit(p.tx)
  const answer = await a.lookup()
  if (answer.type !== 'output-list') throw new Error('Expected output-list')
  const [first, second, third] = answer.outputs
  const read = (...outputs: typeof answer.outputs) => readPassport({ type: 'output-list', outputs }, trust, headers)
  await expect(read(first, { ...second, outputIndex: 0 })).rejects.toThrow('wrong-record')
  await expect(read(first, first)).rejects.toThrow('bad-outpoint')
  await expect(read(first, third)).rejects.toThrow('wrong-predecessor')
  await expect(read(first, third, second)).rejects.toThrow('wrong-predecessor')
  const wrongIssuer = { ...trust, issuer: fixedPublisher(trust.publisher) }
  await expect(readPassport(answer, wrongIssuer, headers)).rejects.toThrow('wrong-issuer')
  const b = await operator(wrongIssuer, headers)
  running.add(b)
  await b.pull(a)
  expect(ids(await b.lookup())).toEqual([])
})

it('refuses unrelated or repeated matches from the colour provider', async () => {
  const { start, points, trust, headers } = await fixture()
  const a = await start()
  await a.submit(points[0].tx)
  await a.submit(points[1].tx)
  const answer = await a.lookup()
  const provider = units(trust.assetId, headers)
  await provider.replay(answer)
  const change = { beef: points[1].tx.toBEEF(), outputIndex: 0 }
  const token = { ...change, outputIndex: 1 }
  const check = (...outputs: typeof change[]) => readRoute(answer, trust, headers, {
    admission: provider.admission, spendability: async () => ({ type: 'output-list', outputs }),
  })
  await expect(check(change)).rejects.toThrow('wrong-spendability')
  await expect(check(token, token)).rejects.toThrow('bad-outpoint')
  await expect(check(token, { beef: points[0].tx.toBEEF(), outputIndex: 0 })).rejects.toThrow('conflicting-units')
  await expect(provider.spendability(trust.assetId, [points[0].tx.id('hex') + ':0'])).rejects.toThrow('Invalid outpoint')
})

it('distinguishes discovery, missing unit admission and a provider outage', async () => {
  const { start, points, trust, headers } = await fixture()
  const a = await start()
  const provider = units(trust.assetId, headers)
  await a.submit(points[0].tx)
  const answer = await a.lookup()
  const { tm_color } = await provider.submit(['tm_color'], points[0].tx.toBEEF())
  expect(tm_color.outputsToAdmit).toEqual([0])
  expect(await readRoute(answer, trust, headers, provider)).toMatchObject({
    admissionComplete: false, currentUnit: false, spendable: null,
  })
  await provider.replay(answer)
  expect(await readRoute(answer, trust, headers, provider)).toMatchObject({
    admissionComplete: true, currentUnit: true,
  })
  await expect(readRoute(answer, trust, headers, {
    admission: provider.admission, spendability: async () => { throw new Error('provider unavailable') },
  })).rejects.toThrow('provider unavailable')
})
