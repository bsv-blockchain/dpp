import { readFileSync } from 'node:fs'
import { afterEach, expect, it } from 'vitest'
import { P2PKH, Transaction } from '@bsv/sdk'
import { colorTopic } from '@bsv/color-permission-module'
import { generalItem } from '../../../dpp-protocol/oneColor/general.js'
import { verifyInspection } from '../../../dpp-protocol/oneColor/inspection.js'
import { reviewGeneralReplacements, type Replacement } from '../../../dpp-protocol/oneColor/succession.js'
import { funded, inspected } from '../../../dpp-protocol/test/oneColor/inspection.js'
import { envelope, makeExample, proposedSpend, recordScript, senderSpend, sourceOf } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import { issueTerms } from '../../../dpp-protocol/test/oneColor/walletJourney.js'
import { observeRoute } from '../../experimental/oneColor/delivery.js'
import { colourHost, passportHost } from '../../experimental/oneColor/host.js'
import { Provider } from '../../experimental/oneColor/client.js'
import { pullPassports, pullColours } from '../../experimental/oneColor/sync.js'
import { verifiedOutputs } from '../../experimental/oneColor/verify.js'
import { Headers } from './operators.js'

const servers: { close(): Promise<void> }[] = []
afterEach(async () => { for (const s of servers.splice(0)) await s.close() })
const entry = { trust: { ...funded.trust, fundingTransactions: funded.fundingTransactions }, profile: generalItem }
const { assetId, passportId } = entry.trust
const topic = colorTopic(assetId)
const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL('../../../dpp-protocol/test/oneColor/' + name + '.json', import.meta.url), 'utf8'))

it.each([true, false])('syncs an unconfirmed issue using another passport’s change (proven parent %s)', async proven => {
  const headers = new Headers()
  const prior = await issueTerms({ fundingSatoshis: 1200, passportId: 'https://passports.example/bikes/prior' })
  const parent = proposedSpend(prior.funding, senderSpend, [
    { satoshis: 500, lockingScript: recordScript(await envelope(prior.body)) },
    { satoshis: 600, lockingScript: prior.funding.tx.outputs[0].lockingScript },
  ])
  await parent.sign()
  const anchor = proven ? parent : prior.funding.tx
  headers.include(anchor, 900000)

  const { body, trust } = await issueTerms()
  const issue = new Transaction()
  issue.addInput({
    sourceTransaction: parent, sourceOutputIndex: 1,
    unlockingScriptTemplate: new P2PKH().unlock(senderSpend, 'all', false),
  })
  issue.addOutput({ satoshis: 500, lockingScript: recordScript(await envelope(body)) })
  await issue.sign()
  trust.funding = sourceOf({ tx: parent, index: 1 })
  trust.assetId = issue.id('hex') + '_0'

  // Each peer covers the new passport only. The parent is in its BEEF,
  // but a proven parent carries no history before that funding output.
  const entries = [{ trust, profile: generalItem }]
  const source = await passportHost(entries, headers).listen()
  servers.push(source)
  await new Provider(source.writer).submit(['tm_dpp'], issue.toBEEF())
  const peer = new Provider(source.public)
  const question = { service: 'ls_dpp', query: { assetId: trust.assetId } }
  const untrusted = passportHost(entries, new Headers())
  await expect(pullPassports(untrusted, peer)).rejects.toThrow('Invalid merkle path for transaction ' + anchor.id('hex'))
  expect(await untrusted.engine.lookup(question)).toMatchObject({ outputs: [] })

  const replica = passportHost(entries, headers)
  const result = await pullPassports(replica, peer)
  expect(result).toMatchObject({ records: 1, repaired: 0 })
  const records = await verifiedOutputs(await replica.engine.lookup(question), headers)
  const point = issue.id('hex') + ':0'
  expect([...records.keys()]).toEqual([point])
  expect(records.get(point)!.merklePath).toBeUndefined()
})

it('discovers an asset and authenticates every spent record, the tip and its consumption separately', async () => {
  const headers = new Headers()
  const dpp = passportHost([entry], headers)
  const colour = colourHost([assetId], headers)
  const a = await dpp.listen(), b = await colour.listen()
  servers.push(a, b)
  const admissions: (string | null)[] = []
  const index = new Provider(a.writer), provider = new Provider(b.writer, async (url, init) => {
    const response = await fetch(url, init)
    if (String(url).endsWith('/submit')) admissions.push(response.headers.get('x-admission'))
    return response
  })
  const cap = () => provider.capabilities('colour', colour.coverage)
  expect((await cap()).services).toEqual([])
  expect((await index.exportPassport(entry, headers)).history).toEqual([])
  const deployed: string[] = []
  for (const [i, hex] of funded.transactions.entries()) {
    const tx = Transaction.fromHex(hex)
    headers.include(tx, 900000 + i)
    const result = await index.submit(['tm_dpp'], tx.toBEEF())
    expect(result.tm_dpp.outputsToAdmit).toEqual([0])
    const target = i ? topic : 'tm_color'
    const steak = await provider.submit([target], tx.toBEEF())
    expect(admissions[i]).toBe(target + '=admitted')
    expect((await cap()).services).toEqual(['ls_color_' + assetId])
    const last = i + 1 === funded.transactions.length
    if (last) expect(steak[topic]).toEqual({ outputsToAdmit: [], coinsToRetain: [0], coinsRemoved: [] })
    if (!last) deployed.push(tx.id('hex') + '.0')
    const all = await verifiedOutputs(await provider.admission(assetId, deployed), headers)
    const live = await verifiedOutputs(await provider.spendability(assetId, deployed), headers)
    expect(all.size).toBe(deployed.length)
    expect([...live.keys()]).toEqual(last ? [] : [tx.id('hex') + ':0'])
  }
  const exported = await index.exportPassport(entry, headers, 2)
  expect(exported.history).toEqual(funded.transactions)
  expect((await provider.colourHistory(assetId, headers)).size).toBe(funded.transactions.length)
  for (const query of [{ assetId }, { passportId }, { subject: entry.trust.subject }, { genesis: assetId.replace('_', ':') }]) {
    expect((await verifiedOutputs(await index.lookup(query), headers)).size).toBe(funded.transactions.length)
  }
  await expect(new Provider(a.public).submit(['tm_dpp'], exported.beefs[0])).rejects.toThrow('unsupported-submission')
  const replica = passportHost([entry], headers)
  const secondary = colourHost([assetId], headers)
  const c = await replica.listen(), d = await secondary.listen()
  servers.push(c, d)
  const second = new Provider(c.public), units = new Provider(d.public)
  const first = await pullPassports(replica, new Provider(a.public))
  expect(first.records).toBe(funded.transactions.length)
  expect(first.repaired).toBe(0)
  expect((await units.capabilities('colour')).services).toEqual([])
  expect((await pullColours(secondary, new Provider(b.public))).admitted).toBe(funded.transactions.length)
  expect((await pullColours(secondary, new Provider(b.public))).admitted).toBe(0)
  expect((await second.exportPassport(entry, headers, 1)).history).toEqual(funded.transactions)
  expect((await verifiedOutputs(await units.spendability(assetId, deployed), headers)).size).toBe(0)
})

it('recovers both ends of a replacement and an independently anchored inspection after shutdown', async () => {
  const { tx, policy, evidence, headers } = await inspected()
  const replacement: Replacement = { trust: fixture('replacement-trust'), evidence: fixture('replacement-evidence') }
  const { trust, evidence: { source, successor, approval } } = replacement
  const left = { trust: trust.source, profile: generalItem }, right = { trust: trust.successor, profile: generalItem }
  const entries = [entry, left, right]
  const a = passportHost(entries, headers, [policy.anchoredBy])
  const b = passportHost([...entries].reverse(), headers, [policy.anchoredBy])
  const other = passportHost([left], headers, [policy.anchoredBy])
  const first = await a.listen(), second = await b.listen(), limited = await other.listen()
  servers.push(second, limited)
  const index = new Provider(first.writer), replica = new Provider(second.public)
  try {
    const issue = Transaction.fromHex(funded.transactions[0])
    headers.include(issue, 900000)
    const refused = new Provider(limited.writer)
    expect((await refused.submit(['tm_dpp'], issue.toBEEF())).tm_dpp.outputsToAdmit).toEqual([])
    expect((await refused.submit(['tm_attestation'], tx.toBEEF())).tm_attestation.outputsToAdmit).toEqual([])
    const signed = [...funded.transactions.slice(0, 2), ...source, ...successor]
    for (const [i, hex] of signed.entries()) {
      const row = Transaction.fromHex(hex)
      headers.include(row, 900020 + i)
      expect((await index.submit(['tm_dpp'], row.toBEEF())).tm_dpp.outputsToAdmit).toHaveLength(1)
    }
    expect((await index.submit(['tm_attestation'], tx.toBEEF())).tm_attestation.outputsToAdmit).toEqual([0])
    await expect(pullPassports(other, index)).rejects.toThrow('incompatible-provider')
    expect((await refused.exportPassport(left, headers)).history).toEqual([])
    const report = await pullPassports(b, new Provider(first.public))
    expect(report).toMatchObject({ records: signed.length, anchors: 1 })
  } finally { await first.close() }
  const lookup = async (query: object) => verifiedOutputs(await replica.lookup(query), headers)
  expect((await lookup({ subject: trust.source.subject })).size).toBe(source.length + successor.length)
  for (const [target, expected] of [[left, successor[0]], [right, source.at(-1)!]] as const) {
    const linked = await lookup({ relatedPassportId: target.trust.passportId })
    expect([...linked.values()].map(t => t.toHex())).toContain(expected)
  }
  const original = (await replica.exportPassport(left, headers)).history
  const current = (await replica.exportPassport(right, headers)).history
  const review = (rows: string[]) => reviewGeneralReplacements([
    { trust, evidence: { approval, source: rows, successor: current } },
  ])[0]
  expect(review(original.slice(0, 2)).reason).toBe('missing-closure')
  expect(review(original).status).toBe('verified')
  const found = await verifiedOutputs(await replica.lookup({ subject: passportId }, 'ls_attestation'), headers)
  const anchor = found.get(policy.anchorPoint)!
  const history = { transactions: (await replica.exportPassport(entry, headers)).history,
    fundingTransactions: entry.trust.fundingTransactions }
  const retrieved = { anchor: anchor.toHex(), proof: anchor.merklePath!.toHex() }
  expect((await verifyInspection(history, funded.trust, policy, retrieved, { headers })).outcome).toBe('unknown')
  expect((await verifyInspection(history, funded.trust, policy,
    { ...retrieved, claim: evidence.claim, source: evidence.source }, { headers })).outcome).toBe('verified')
})

it('repairs an advanced graph checkpoint and refuses a changed snapshot or relabelled record', async () => {
  const headers = new Headers()
  const primary = passportHost([entry], headers), cold = passportHost([entry], headers)
  const a = await primary.listen(), b = await cold.listen()
  servers.push(a, b)
  const index = new Provider(a.writer)
  for (const [i, hex] of funded.transactions.entries()) {
    const tx = Transaction.fromHex(hex)
    headers.include(tx, 900000 + i)
    await index.submit(['tm_dpp'], tx.toBEEF())
  }
  expect((await pullPassports(primary, new Provider(b.public))).behind).toEqual([passportId])
  await cold.storage.updateLastInteraction(index.origin, 'tm_dpp', Date.now() + 60000)
  const result = await pullPassports(cold, new Provider(a.public))
  expect(result.repaired).toBe(funded.transactions.length)
  expect((await new Provider(b.public).exportPassport(entry, headers)).history).toEqual(funded.transactions)
  for (const changed of ['snapshot', 'record', 'txid']) {
    const edited = new Provider(a.public, async (url, init) => {
      const response = await fetch(url, init)
      const page = await response.json()
      if (changed === 'snapshot' && String(url).includes('cursor=')) page.snapshotId = 'different'
      if (changed === 'record' && page.items?.length) page.items[0].spent = false
      if (changed === 'txid' && page.outputs?.length) page.outputs[0].txid = 'ab'.repeat(32)
      return Response.json(page)
    })
    await expect(edited.exportPassport(entry, headers, 2)).rejects.toThrow()
  }
})

it('replays consumption outside DPP without inventing a retirement or a spendable unit', async () => {
  const { example: { trust }, points } = await makeExample(fixture('holder'))
  const headers = new Headers()
  headers.include(points[0].tx, 900000)
  const choice = { trust, profile: generalItem }
  const dpp = passportHost([choice], headers), colour = colourHost([trust.assetId], headers)
  const a = await dpp.listen(), b = await colour.listen()
  servers.push(a, b)
  const passport = new Provider(a.writer), tokens = new Provider(b.writer)
  const deploy = points[0].tx.toBEEF()
  await passport.submit(['tm_dpp'], deploy)
  await tokens.submit(['tm_color'], deploy)
  const spend = proposedSpend(points[0], senderSpend, [
    { satoshis: 400, lockingScript: new P2PKH().lock(senderSpend.toPublicKey().toHash()) },
  ])
  await spend.sign()
  expect((await passport.submit(['tm_dpp'], spend.toBEEF())).tm_dpp.outputsToAdmit).toEqual([])
  await tokens.submit([colorTopic(trust.assetId)], spend.toBEEF())
  const cold = colourHost([trust.assetId], headers)
  const c = await cold.listen()
  servers.push(c)
  expect((await pullColours(cold, new Provider(b.public))).admitted).toBe(2)
  expect((await passport.exportPassport(choice, headers)).history).toEqual([points[0].tx.toHex()])
  const at = '2026-12-20T06:00:00.000Z'
  for (const current of [tokens, new Provider(c.public)]) {
    expect(await observeRoute({ passport, colour: current }, choice, headers, at))
      .toEqual({ at, passport: points[0].tx.id('hex') + ':0', spendable: null })
  }
})

it('binds peers to the configured origin, network, role and service pairs', async () => {
  const headers = new Headers()
  const host = passportHost([entry], headers)
  const a = await host.listen()
  servers.push(a)
  const peer = new Provider(a.public)
  const info = await peer.capabilities('passport', host.coverage)
  expect(info.selectors).toContain('relatedPassportId')
  await expect(peer.capabilities('colour')).rejects.toThrow('incompatible-provider')
  for (const patch of [{ version: '1' }, { network: 'main' }, { sync: 'replay' }, { services: ['ls_attestation', 'ls_dpp'] }]) {
    const edited = new Provider(a.public, async () => Response.json({ ...info, ...patch }))
    await expect(pullPassports(host, edited)).rejects.toThrow(/incompatible-provider|unpaired-service/)
  }
  expect(() => new Provider({ url: 'http://untrusted.example' })).toThrow('untrusted-endpoint')
  expect(() => new Provider({ url: a.public.url + '/from-passport' })).toThrow('untrusted-endpoint')
  await expect(new Provider(a.proofs).submit(['tm_dpp'], [])).rejects.toThrow('unsupported-submission')
  expect((await fetch(a.public.url + '/one-color/history?assetId=' + assetId)).status).toBe(404)
  expect((await fetch(a.public.url + '/evidence-export?passportId=' + passportId)).status).toBe(404)
})
