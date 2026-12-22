import assert from 'node:assert/strict'
import { launch } from '../../../../conformance/one-color/peers.mjs'
import { Provider } from '../../../../packages/dpp-overlay/experimental/oneColor/client.ts'
import { readRoute, verifiedOutputs } from '../../../../packages/dpp-overlay/experimental/oneColor/verify.ts'
import { TestHeaders, service } from '../../../../packages/dpp-protocol/test/oneColor/inspection.ts'
import { identity } from '../../../../packages/dpp-protocol/test/oneColor/bicycle.ts'
import { readHistory } from '../../../../packages/dpp-protocol/oneColor/reader.ts'
import { limits } from './report.mjs'

export function operators(trust, receipts, timeline, profile, headers = new TestHeaders(), related = false) {
  const sites = new Map()
  const expected = [], proofs = [], observations = []
  const api = {}
  let anchor
  const update = () => Promise.all([...sites.values()].map(s => s.headers(headers.roots)))
  const pub = ({ url, coverage }) => ({ url, coverage })
  async function start(name) {
    assert(!sites.has(name))
    const child = await launch(import.meta.dirname, { trust, edition: profile?.edition, anchor: identity(service) })
    sites.set(name, child)
    child.api = { passport: new Provider(child.passport), colour: new Provider(child.colour) }
    api[name] = child.api
    await update()
  }
  async function stop(name) {
    await sites.get(name).close()
    sites.delete(name)
  }
  // A standalone owner route correctly refuses unresolved links. Fetch
  // each proven branch for the joint reader without granting authority here.
  async function branch(passport, colour) {
    const { assetId } = trust
    const { history } = await passport.exportPassport({ trust, profile }, headers)
    const transactions = [...(await colour.colourHistory(assetId, headers)).values()]
    assert.deepEqual(transactions.map(t => t.toHex()), history)
    const report = readHistory(history, trust, profile, receipts)
    const points = report.history.filter(s => s.body.units).map(s => s.recordId)
    const ids = points.map(p => p.replace(':', '.'))
    const admitted = await verifiedOutputs(await colour.admission(assetId, ids), headers)
    const live = await verifiedOutputs(await colour.spendability(assetId, ids), headers)
    for (const [i, point] of points.entries()) assert.equal(admitted.get(point)?.toHex(), history[i])
    const last = report.history.at(-1)
    assert.deepEqual([...live.keys()], last.body.units ? [last.recordId] : [])
    if (live.size) assert.equal(live.get(last.recordId).toHex(), history.at(-1))
    const included = transactions.filter(tx => tx.merklePath)
    return { history, report, included, admissionComplete: admitted.size === points.length,
      passport: last.recordId, spendable: live.keys().next().value ?? null }
  }
  async function snapshot(name) {
    const { passport, colour } = sites.get(name).api
    const route = related ? await branch(passport, colour) :
      await readRoute(await passport.lookup({ passportId: trust.passportId }), trust, headers, colour, receipts, profile)
    const retired = route.report.history.at(-1)?.body.op === 'RETIRE'
    assert(route.admissionComplete)
    if (!related) assert(retired ? route.retirement === 'included' : route.currentUnit)
    assert(!route.report.refusal && !route.report.checks.some(c => c.acceptance === 'undisclosed'))
    const dependent = related && route.report.history.some(s => s.link)
    assert.equal(route.report.continuity, dependent ? 'incomplete' : 'verified')
    assert.deepEqual(route.history, expected)
    assert.equal(route.included.length, expected.length)
    assert.equal(route.spendable, retired ? null : route.passport)
    if (anchor) {
      const found = await verifiedOutputs(await passport.lookup({ subject: trust.passportId }, 'ls_attestation'), headers)
      assert.equal(found.size, 1)
      assert.equal(found.get(anchor.id('hex') + ':0').toHex(), anchor.toHex())
    }
    observations.push({
      site: name, records: expected.length, last: route.passport, included: route.included.length,
      admitted: route.admissionComplete, spendable: route.spendable, anchor: anchor?.id('hex') ?? null,
    })
    return route
  }
  async function check(names = [...sites.keys()]) {
    const views = await Promise.all(names.map(snapshot))
    for (const v of views) assert.deepEqual(v.history, views[0].history)
    return views[0]
  }
  async function sync(to, from, part = 'both') {
    const target = sites.get(to), source = sites.get(from)
    const start = performance.now()
    for (const role of ['passport', 'colour']) {
      if (role !== part && part !== 'both') continue
      const result = await target.pull(role, source)
      assert.deepEqual(result.behind, [])
    }
    if (part === 'both') await check()
    const ms = Math.ceil(performance.now() - start)
    timeline.push({ at: new Date().toISOString(), from, to, part, records: expected.length, ms })
    assert(ms <= limits.pullMs, 'Local catch-up exceeded the deadline')
  }
  async function add(name, tx, height) {
    const { passport, colour } = sites.get(name).api
    proofs.push(headers.include(tx, height))
    await update()
    const beef = tx.toBEEF()
    await passport.submit(['tm_dpp'], beef)
    await colour.submit([expected.length ? 'tm_color_' + trust.assetId : 'tm_color'], beef)
    expected.push(tx.toHex())
    return snapshot(name)
  }
  async function claim(name, tx) {
    headers.include(tx, 900010)
    await update()
    await sites.get(name).api.passport.submit(['tm_attestation'], tx.toBEEF())
    anchor = tx
    await snapshot(name)
  }
  return { start, stop, sync, add, claim, check, headers, expected, proofs, update, observations,
    api: name => api[name],
    settings: () => ({ roots: headers.roots, sites: [...sites.values()].map(s =>
      ({ passport: pub(s.passport), colour: pub(s.colour) })) }),
    close: () => Promise.all([...sites.keys()].map(stop)),
  }
}
