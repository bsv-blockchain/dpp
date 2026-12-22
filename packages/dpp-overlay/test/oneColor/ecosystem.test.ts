// Disposable wallets, a synthetic tracker and independent loopback stores.
// The optional output is the public material for the two application adapters.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { MerklePath, Transaction } from '@bsv/sdk'
import { expect, it } from 'vitest'
import { generalItem } from '../../../dpp-protocol/oneColor/general.js'
import { recoverHandover } from '../../../dpp-protocol/oneColor/portable.js'
import { fundedJourney, type exerciseFunding, type TrialProduct } from '../../../dpp-protocol/test/oneColor/funded.js'
import { handover } from '../../../dpp-protocol/test/oneColor/handover.js'
import { prepareGs1, TestHeaders } from '../../../dpp-protocol/test/oneColor/inspection.js'
import { exampleLot } from '../../../dpp-protocol/test/oneColor/lot.js'
import { exerciseManaged } from '../../../dpp-protocol/test/oneColor/managed.js'
import { model } from '../../../dpp-protocol/test/oneColor/model.js'
import { sandbox } from '../../../dpp-protocol/test/oneColor/recovery.js'
import { local, web } from '../../../dpp-protocol/test/oneColor/walletHarness.js'
import { Provider } from '../../experimental/oneColor/client.js'
import { advance, deliverProof, refresh } from '../../experimental/oneColor/delivery.js'
import { LocalNetwork } from './network.js'
import type { Enrolment } from '../../experimental/oneColor/directory.js'
import { colourHost, passportHost } from '../../experimental/oneColor/host.js'
import { pullColours, pullPassports } from '../../experimental/oneColor/sync.js'
import { readRoute, verifiedOutputs } from '../../experimental/oneColor/verify.js'

async function operator(entries: Enrolment[], headers: TestHeaders, service: string) {
  const dpp = passportHost(entries, headers, [service])
  const colour = colourHost(entries.map(e => e.trust.assetId), headers)
  const index = await dpp.listen()
  const tokens = await colour.listen().catch(async error => { await index.close(); throw error })
  const pair = (kind: 'public' | 'writer' | 'proofs') =>
    ({ passport: new Provider(index[kind]), colour: new Provider(tokens[kind]) })
  return {
    dpp, colour, read: pair('public'), send: pair('writer'), proof: pair('proofs'),
    close: () => Promise.all([index.close(), tokens.close()]),
  }
}
type Site = Awaited<ReturnType<typeof operator>>

async function sync(target: Site, source: Site) {
  const dpp = await pullPassports(target.dpp, source.read.passport)
  const colour = await pullColours(target.colour, source.read.colour)
  expect([dpp.behind, colour.behind]).toEqual([[], []])
  return [dpp.proofs, colour.proofs]
}

async function snapshot(site: Site, entry: Enrolment, headers: TestHeaders, expected: string[]) {
  const { trust, profile } = entry
  const answer = await site.read.passport.lookup({ passportId: trust.passportId })
  const route = await readRoute(answer, trust, headers, site.read.colour, undefined, profile)
  expect(route.history).toEqual(expected)
  if (trust.subject === 'lot:01:09529876000101|10:LOT-26A') {
    const found = await verifiedOutputs(await site.read.passport.lookup({ gs1Key: new URL(trust.passportId).pathname }), headers)
    expect([...found.values()].map(tx => tx.toHex())).toEqual(expected)
    const other = await site.read.passport.lookup({ gs1Key: '01:09529876000101|10:LOT-26B' })
    expect((await verifiedOutputs(other, headers)).size).toBe(0)
  }
  expect(route.admissionComplete).toBe(true)
  const terminal = route.report.history.at(-1)!.body.op === 'RETIRE'
  expect(route.spendable).toBe(terminal ? null : route.passport)
  const result = await site.read.passport.exportPassport(entry, headers, 2)
  const colour = await site.read.colour.colourHistory(trust.assetId, headers)
  expect(result.history).toEqual(expected)
  expect([...colour.values()].map(tx => tx.toHex())).toEqual(expected)
  const proofs = result.beefs.map(bytes => {
    const tx = Transaction.fromBEEF(bytes)
    expect(tx.merklePath?.toHex()).toBe(colour.get(tx.id('hex'))!.merklePath?.toHex())
    return tx.merklePath?.toHex() ?? null
  })
  const { fundingTransactions, ...pins } = trust
  return { trust: pins, fundingTransactions: fundingTransactions ?? {}, transactions: result.history, proofs,
    localUnit: route.spendable }
}

// Enrol the expected identity and fee policy up front. Only the live test
// wallets supply transaction bytes. Retirements must wait for the outage.
async function funded(id: string, name: string, origin: string, product?: TrialProduct) {
  const { trust } = JSON.parse(readFileSync(new URL(
    '../../../dpp-protocol/test/oneColor/' + name + '.json', import.meta.url), 'utf8')) as
    Awaited<ReturnType<typeof exerciseFunding>>['fixture']
  const flow = await fundedJourney(origin, product)
  expect(flow.trust.assetId).toBe(trust.assetId)
  const steps = product?.correction ? [1, 'correct', 2, 3, 4] as const : [1, 2, 3, 4] as const
  return { id, trust, flow, origin, steps, profile: flow.issue.profile, fundingTransactions: flow.parents,
    confirmation: flow.confirmation, transactions: [flow.history[0].toHex()] }
}

it('hands both apps the same public histories through a transfer, shutdown, retirement and reconstruction', async () => {
  await prepareGs1()
  const lot = await exampleLot()
  const [item, design, batch, care, packet] = await Promise.all([
    funded('bicycle', 'funded', web), funded('model', 'model', local, model),
    funded('rice', 'lot', web, lot.product), exerciseManaged(local), handover(),
  ])
  const direct = [item, design, batch]
  const rows = [...direct, { id: 'managed', origin: local, profile: generalItem, fundingTransactions: {}, ...care.fixture }]
  const journals: ReturnType<typeof sandbox>[] = []
  const network = new LocalNetwork()
  const entries = rows.map(({ trust, fundingTransactions, profile }) =>
    ({ trust: { ...trust, fundingTransactions }, profile }))
  const { policy, files, options } = packet
  const headers = new TestHeaders()
  Object.assign(headers.roots, options.headers.roots)
  const live = new Set<Site>()
  async function fresh() {
    const site = await operator(entries, headers, policy.inspection.anchoredBy)
    live.add(site)
    return site
  }
  async function close(site: Site) {
    await site.close()
    live.delete(site)
  }
  const cuts = new Map<string, object>()
  try {
    const a = await fresh(), b = await fresh()
    const anchor = Transaction.fromHex(Buffer.from(files.get('inspection/anchor.hex')!).toString())
    anchor.merklePath = MerklePath.fromHex(Buffer.from(files.get('inspection/anchor.proof')!).toString())
    await b.send.passport.submit(['tm_attestation'], anchor.toBEEF())
    await sync(a, b)
    const anchorFrom = async (site: Site) => {
      const records = await verifiedOutputs(await site.read.passport.lookup(
        { subject: policy.passport.passportId }, 'ls_attestation'), headers)
      expect([...records.keys()]).toEqual([policy.inspection.anchorPoint])
      return records.get(policy.inspection.anchorPoint)!
    }
    expect((await anchorFrom(a)).toHex()).toBe(anchor.toHex())
    const checkpoints = []
    const lateProofs: number[][] = []
    let height = 900040
    for (const row of direct) journals.push(sandbox(undefined, row.profile))
    const writers = journals.map(j => j.open())
    const publish = async (site: Site, position: number, i: number) => {
      const row = rows[position]
      const retained = row.id === 'bicycle' ? [900000, 900001, 900020, 900030][i] : undefined
      if ('flow' in row && i > 0) {
        const action = row.steps[i - 1]
        expect(live.has(a)).toBe(action !== 4)
        const step = await row.flow.prepare(action)
        // Synthetic balance coins have no parents. Give the wallet their
        // inclusion evidence before it returns the signed atomic BEEF.
        for (const { tx } of step.coins) {
          if (row.fundingTransactions[tx.id('hex')]) headers.include(tx, 899990 + position)
        }
        const { clock } = journals[position]
        clock.time = step.sender.time
        const writer = writers[position]
        const { key } = writer.reserve(step.draft)
        await refresh(writer, key, step.body.previous!, [a.read, b.read], entries[position], headers, () => clock.time)
        await writer.sign(key, step.release)
        const signed = writer.restore(key).signed!
        const tx = Transaction.fromHex(signed.raw)
        for (let n = 0; n < 3; n++) await advance(writer, key, { ...site.send, network, headers })
        expect(writer.status(key).admitted).toBe(true)
        expect(network.sent.get(tx.id('hex'))).toBe(1)
        headers.include(tx, retained ?? height++)
        expect(await deliverProof(writer, key, tx.merklePath!, headers, site.proof))
          .toEqual({ passport: true, colour: true })
        await step.receive(signed.atomicBeef)
        expect(row.flow.history.at(-1)!.toHex()).toBe(signed.raw)
        row.flow.history.at(-1)!.merklePath = tx.merklePath
        row.transactions.push(signed.raw)
        return tx
      }
      const tx = Transaction.fromHex(row.transactions[i])
      const late = row.id === 'managed' && i === 1
      if (late) {
        const parent = Transaction.fromHex(row.transactions[i - 1])
        headers.include(parent, height - 1)
        tx.inputs[0].sourceTransaction = parent
      } else {
        const previous = retained && headers.roots[retained]
        headers.include(tx, retained ?? height++)
        if (retained) expect(headers.roots[retained]).toBe(previous)
      }
      if ('flow' in row) row.flow.history[0].merklePath = tx.merklePath
      const beef = tx.toBEEF()
      await site.send.passport.submit(['tm_dpp'], beef)
      await site.send.colour.submit([i === 0 ? 'tm_color' : 'tm_color_' + row.trust.assetId], beef)
      return tx
    }
    for (const [position, row] of rows.entries()) {
      // The managed example ends in a new hold by the personal wallet.
      const stop = 'flow' in row ? row.steps.length : row.transactions.length
      for (let i = 0; i < stop; i++) {
        const [source, peer] = i % 2 ? [b, a] : [a, b]
        const tx = await publish(source, position, i)
        await sync(peer, source)
        const prefix = row.transactions.slice(0, i + 1)
        if (row.id === 'managed' && i === 1) {
          const pending = await snapshot(peer, entries[position], headers, prefix)
          expect(pending.proofs.at(-1)).toBeNull()
          headers.include(tx, height++)
          await source.proof.passport.proof(tx.id('hex'), tx.merklePath!)
          lateProofs.push(await sync(peer, source))
          const lagging = await peer.read.colour.colourHistory(row.trust.assetId, headers)
          expect(lagging.get(tx.id('hex'))!.merklePath).toBeUndefined()
          await source.proof.colour.proof(tx.id('hex'), tx.merklePath!)
          lateProofs.push(await sync(peer, source))
          lateProofs.push(await sync(peer, source))
          expect(lateProofs).toEqual([[1, 0], [0, 1], [0, 0]])
        }
        const state = await snapshot(peer, entries[position], headers, prefix)
        expect(state).toEqual(await snapshot(source, entries[position], headers, prefix))
        checkpoints.push({ id: row.id, origin: row.origin, index: i, txid: tx.id('hex'), sender: source === a ? 'A' : 'B' })
      }
    }
    const capture = async (site: Site) => {
      const branches = []
      for (const [position, row] of rows.entries()) {
        const branch = await snapshot(site, entries[position], headers, row.transactions)
        const recordId = Transaction.fromHex(row.transactions[0]).id('hex') + ':0'
        const original = await verifiedOutputs(await site.read.passport.lookup({ recordId }), headers)
        expect(original.get(recordId)?.toHex()).toBe(row.transactions[0])
        branches.push({ id: row.id, ...branch, confirmation: row.confirmation })
      }
      return { branches, roots: { ...headers.roots } }
    }
    const transferred = await capture(b)
    expect(transferred).toEqual(await capture(a))
    cuts.set('transfer', transferred)
    await close(a)
    for (const [position, row] of direct.entries()) {
      const index = row.transactions.length
      const tx = await publish(b, position, index)
      expect(row.flow.trust).toEqual(row.trust)
      checkpoints.push({ id: row.id, origin: row.origin, index, txid: tx.id('hex'), sender: 'B', signedDuringOutage: true })
    }
    const retired = await capture(b)
    const replacement = await fresh()
    await sync(replacement, b)
    expect(await capture(replacement)).toEqual(retired)
    await close(b)
    const restored = await capture(replacement)
    expect(restored).toEqual(retired)
    cuts.set('retired', restored)

    const recovered = await anchorFrom(replacement)
    files.set('inspection/anchor.hex', Buffer.from(recovered.toHex()))
    files.set('inspection/anchor.proof', Buffer.from(recovered.merklePath!.toHex()))
    const { report } = await recoverHandover(files, policy, options)
    expect(report.delivery).toBe('complete')
    const { headers: sourceHeaders, verifiedAt } = options
    const publicView = await recoverHandover(files, policy, { headers: sourceHeaders, verifiedAt })
    expect(publicView.report.access).toBe('unavailable')
    expect(publicView.report.inspection?.outcome).toBe('verified')
    const destination = process.env.DPP_1COLOR_OUTPUT
    if (destination) {
      if (!isAbsolute(destination)) throw new Error('Use a new absolute trial output directory')
      mkdirSync(destination, { mode: 0o700 })
      // No wallet responses, approvals, endpoint credentials or private grant.
      for (const [name, cut] of cuts) writeFileSync(join(destination, name + '.json'), JSON.stringify({
        ...cut, anchor: recovered.toHex(), anchorProof: recovered.merklePath!.toHex(),
      }), { flag: 'wx' })
      writeFileSync(join(destination, 'exercise.json'), JSON.stringify({ checkpoints, privateRecovery: report.delivery,
        publicAccess: publicView.report.access, restoredAfterBothDeparted: true,
        lateProofs }, null, 2))
    }
  } finally {
    for (const journal of journals) journal.dispose()
    await Promise.all([...live].map(site => site.close()))
  }
}, 90000)
