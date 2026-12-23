// Replay previously signed wallet results. No signing key, RPC or blockchain
// submission is involved. The only sockets belong to the local providers.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { MerklePath, Transaction, Utils } from '@bsv/sdk'
import { allocationDigest } from '@bsv/dpp-protocol/one-color/succession'
import {
  Writer, unsignedLayout, Provider, advance, refresh, deliverProof, passportHost, colourHost,
  pullPassports, pullColours, verifiedOutputs,
} from 'dpp-1color-replay'

export async function recover(sequence, open, chain, proofs) {
  const { pins, evidence } = sequence
  const named = (rows, name) => rows.find(p => p.passportId.endsWith('/' + name))
  const headers = {
    currentHeight: async () => chain.height,
    isValidRootForHeight: async (root, height) => chain.roots[height] === root,
  }
  const sent = new Set()
  const network = {
    async send(raw) {
      const id = Transaction.fromHex(raw).id('hex')
      assert(!sent.has(id), 'duplicate network submission')
      sent.add(id)
    },
    async status(txid) {
      return { txid, status: sent.has(txid) ? 'SEEN_ON_NETWORK' : 'NOT_FOUND', competingTxs: [] }
    },
  }
  const servers = new Set()
  async function site() {
    const { profile } = await open()
    const entries = pins.map(trust => ({ trust, profile }))
    const dpp = passportHost(entries, headers)
    const tokens = colourHost(pins.map(p => p.assetId), headers)
    const a = await dpp.listen()
    servers.add(a)
    const b = await tokens.listen()
    servers.add(b)
    const pair = key => ({ passport: new Provider(a[key]), colour: new Provider(b[key]) })
    return {
      dpp, tokens, entries, reads: pair('public'), proofs: pair('proofs'), delivery: { ...pair('writer'), headers, network }, passportEndpoint: a.writer,
      async close() {
        for (const s of [a, b]) { await s.close(); servers.delete(s) }
      },
    }
  }
  async function pull(to, from) {
    const passport = await pullPassports(to.dpp, from.reads.passport)
    const colour = await pullColours(to.tokens, from.reads.colour)
    assert.deepEqual([passport.behind, colour.behind], [[], []])
    return { passport, colour }
  }

  const active = pins.map(p => ({ ...p, assetId: '', destinations: { [p.issuer]: p.issueDestination } }))
  const { profile, review } = await open()
  let clock
  const now = () => clock
  const dir = mkdtempSync(join(tmpdir(), 'dpp-replay-'))
  let writer
  const view = () => ({ pins: structuredClone(active), evidence: writer.lotEvidence() })
  function reopen() {
    writer?.close()
    writer = new Writer(join(dir, 'attempts.sqlite'), 'mill', profile, { required: 2, maxAgeMs: 60000 },
      now, undefined, undefined, view)
  }
  const releases = new Set()
  const report = {
    reportVersion: 'dpp-1color-replay@1', network: 'simulated', headers: 'synthetic',
    settlement: 'unknown', spendability: 'unknown', interruptions: [], recovered: [],
  }
  try {
    reopen()
    const first = await site(), second = await site()
    const observe = (key, point, a = first, b = second) => refresh(writer, key, point, [a.reads, b.reads],
      a.entries.find(e => e.trust.passportId === key.passportId), headers, now)
    async function prepare(name, i, minute) {
      clock = new Date(Date.UTC(2026, 11, 19, 8, minute)).toISOString()
      const trust = structuredClone(named(active, name))
      const { passportId } = trust
      const history = named(writer.lotEvidence().branches, name)?.transactions ?? []
      assert.equal(history.length, i)
      const raw = named(evidence.branches, name).transactions[i]
      const tx = Transaction.fromHex(raw)
      const parent = i ? Transaction.fromAtomicBEEF(Utils.toArray(
        writer.restore(writer.requests().filter(k => k.passportId === passportId).at(-1)).signed.atomicBeef, 'hex')) :
        Transaction.fromHex(proofs.funding[passportId])
      if (!i) parent.merklePath = MerklePath.fromHex(proofs.paths[parent.id('hex')])
      for (const input of tx.inputs) {
        assert.equal(input.sourceTXID, parent.id('hex'))
        input.sourceTransaction = parent
      }
      assert(await tx.verify(headers))
      const custody = i === 2 ? null : {
        assetId: i === 0 ? 'ISSUE' : trust.assetId, senderIdentityKey: trust.issuer,
        derivationPrefix: 'rice', derivationSuffix: name,
      }
      const unsigned = unsignedLayout(tx)
      const { key, created } = writer.reserve({ trust, history, unsigned, custody, acceptances: [] })
      assert(created)
      if (i) {
        await pull(second, first)
        await observe(key, parent.id('hex') + ':0')
      }
      await writer.sign(key, async layout => {
        assert.equal(layout, unsigned)
        assert(!releases.has(tx.id('hex')), 'wallet result already released')
        releases.add(tx.id('hex'))
        return Utils.toHex(tx.toAtomicBEEF())
      })
      assert.equal(writer.restore(key).signed.raw, raw)
      return key
    }
    async function publish(key) {
      for (let i = 0; i < 4 && !writer.status(key).admitted; i++) await advance(writer, key, first.delivery)
      assert(writer.status(key).admitted, 'incomplete delivery')
      const { signed, op } = writer.restore(key)
      if (op === 'ISSUE') {
        const expected = pins.find(p => p.passportId === key.passportId)
        assert.equal(signed.assetId, expected.assetId)
        Object.assign(active.find(p => p.passportId === key.passportId), expected)
      }
    }
    async function send(...args) {
      const key = await prepare(...args)
      await publish(key)
      return key
    }
    const [merge, split] = evidence.approvals
    const original = await send('A', 0, 0)
    // Simulate repeated transport of the original deposit to each service.
    // The wallet and broadcaster do not participate in this redelivery.
    const deposit = writer.restore(original).signed
    const beef = Transaction.fromAtomicBEEF(Utils.toArray(deposit.atomicBeef, 'hex')).toBEEF()
    await first.delivery.passport.submit(['tm_dpp'], beef)
    await first.delivery.colour.submit(['tm_color'], beef)
    const a = first.entries.find(e => e.trust.assetId === deposit.assetId)
    const single = await first.reads.passport.exportPassport(a, headers, 2)
    const colour = await first.reads.colour.colourHistory(deposit.assetId, headers)
    assert.deepEqual(single.history, [deposit.raw])
    assert.deepEqual([...colour.values()].map(tx => tx.toHex()), [deposit.raw])
    report.afterRedelivery = { passport: single.history.length, colour: colour.size }
    await send('B', 0, 1)
    writer.retainAllocation(merge)
    await send('A', 1, 3)
    await send('B', 1, 4)
    await send('M', 0, 6)
    writer.retainAllocation(evidence.receipts[0])
    const left = await prepare('A', 2, 8), right = await prepare('B', 2, 8)
    await publish(left)
    reopen()
    const outstanding = writer.resumeAllocation(allocationDigest(merge))
    assert.deepEqual(outstanding, { step: 'reconcile', pending: [right] })
    report.interruptions.push({ after: 'first-closure', ...outstanding })
    await publish(right)
    writer.retainAllocation(split)
    await send('M', 1, 10)
    const child = await prepare('X1', 0, 12)
    const signed = writer.restore(child).signed
    for (let i = 0; i < 3; i++) await advance(writer, child, first.delivery)
    const paused = writer.status(child)
    assert.deepEqual([paused.network, paused.discovery, paused.colour, paused.passport, paused.currentUnit],
      ['seen', 'admitted', 'admitted', 'unsent', false])
    reopen()
    const pending = writer.resumeAllocation(allocationDigest(split))
    assert.deepEqual(pending, { step: 'reconcile', pending: [child] })
    report.interruptions.push({ after: 'colour', ...pending })
    // Drop the reply after the provider has accepted the signed child.
    let attempts = 0
    const lost = new Provider(first.passportEndpoint, async (url, options) => {
      attempts++
      const res = await fetch(url, options)
      await res.arrayBuffer()
      throw new Error('lost reply')
    })
    const uncertain = await advance(writer, child, { ...first.delivery, passport: lost })
    assert.equal(uncertain.passport, 'unavailable')
    reopen()
    await publish(child)
    assert.equal(attempts, 1)
    const requests = writer.status(child).deliveries.filter(t => t.target === 'passport' && t.answer === 'requested')
    assert.equal(requests.length, 1)
    assert.deepEqual(writer.restore(child).signed, signed)
    const lagging = await observe(child, signed.recordId)
    assert.equal(lagging.disputed, true)
    assert.equal(writer.status(child).currentUnit, false)
    await pull(second, first)
    await observe(child, signed.recordId)
    const incomplete = review(view())
    assert.equal(incomplete.reason, 'missing-issue')
    assert.equal(incomplete.availableGrams, undefined)
    assert.equal(writer.status(child).currentUnit, false)
    report.withheldWhileIncomplete = true
    const remaining = writer.resumeAllocation(allocationDigest(split))
    assert.deepEqual(remaining, { step: 'issue', passports: ['X2', 'D'].map(n => named(pins, n).passportId) })
    report.interruptions.push({ after: 'lost-reply', ...remaining })
    await send('X2', 0, 13)
    await send('D', 0, 14)
    writer.retainAllocation(evidence.receipts[1])
    const closure = await send('M', 2, 16)
    await pull(second, first)
    await observe(child, signed.recordId)
    assert(writer.status(child).currentUnit)
    clock = new Date(Date.parse(clock) + 120000).toISOString()
    assert.equal(writer.status(child).currentUnit, false)
    await observe(child, signed.recordId)
    assert(writer.status(child).currentUnit)
    for (const key of [child, closure, left, original]) {
      const path = MerklePath.fromHex(proofs.paths[writer.status(key).txid])
      assert.deepEqual(await deliverProof(writer, key, path, headers, first.proofs), { passport: true, colour: true })
    }
    const late = await pull(second, first), repeated = await pull(second, first)
    report.appliedProofs = [late.passport.proofs, late.colour.proofs]
    report.repeatedProofs = [repeated.passport.proofs, repeated.colour.proofs]
    assert.deepEqual(report.appliedProofs, [4, 4])
    assert.deepEqual(report.repeatedProofs, [0, 0])
    await first.close()
    const down = await observe(child, signed.recordId)
    assert.equal(down.routes.a, 'offline')
    assert.equal(writer.status(child).currentUnit, false)
    const restored = await site()
    await pull(restored, second)
    const recovered = []
    for (const entry of restored.entries) {
      const { assetId, passportId } = entry.trust
      const branch = await restored.reads.passport.exportPassport(entry, headers, 2)
      const log = await restored.reads.colour.colourHistory(assetId, headers)
      const expected = evidence.branches.find(b => b.passportId === passportId).transactions
      assert.deepEqual(branch.history, expected)
      assert.deepEqual([...log.values()].map(tx => tx.toHex()), expected)
      recovered.push({ passportId, transactions: branch.history })
      const ids = [...log.keys()].map(id => id + '.0')
      const membership = async type => [...(await verifiedOutputs(
        await restored.reads.colour[type](assetId, ids), headers)).keys()]
      const heights = [...log.values()].map(tx => tx.merklePath?.blockHeight ?? null)
      assert.deepEqual(branch.beefs.map(b => Transaction.fromBEEF(b).merklePath?.blockHeight ?? null), heights)
      const admitted = await membership('admission'), spendable = await membership('spendability')
      const points = [...log.keys()].map(id => id + ':0')
      const closed = ['A', 'B', 'M'].some(name => passportId.endsWith('/' + name))
      assert.deepEqual(admitted, closed ? points.slice(0, -1) : points)
      assert.deepEqual(spendable, closed ? [] : points.slice(-1))
      report.recovered.push({ passportId, assetId, records: [...log.keys()], heights, admitted, spendable })
    }
    await observe(child, signed.recordId, second, restored)
    assert(writer.status(child).currentUnit)
    const result = review({ pins, evidence: { ...writer.lotEvidence(), branches: recovered } })
    assert.equal(result.status, 'verified')
    assert.equal(releases.size, 12)
    assert.equal(sent.size, 12)
    // End with a changed header source. A previous recovery cannot stand
    // in for present evidence and the writer must stop using this unit.
    const path = MerklePath.fromHex(proofs.paths[writer.status(child).txid])
    delete chain.roots[path.blockHeight]
    assert.deepEqual(await deliverProof(writer, child, path, headers, restored.proofs), { passport: false, colour: false })
    const withdrawn = writer.status(child)
    assert.deepEqual([withdrawn.blocked, withdrawn.currentUnit, withdrawn.inclusion], [true, false, 'withdrawn'])
    await assert.rejects(advance(writer, child, restored.delivery), /reconciliation-required/)
    report.afterWithdrawal = { inclusion: withdrawn.inclusion, blocked: withdrawn.blocked, currentUnit: withdrawn.currentUnit }
    return { ...report, released: releases.size, sent: sent.size, passportSubmissionsForX1: requests.length,
      disputedWhileLagging: lagging.disputed, withheldWhenStale: true,
      unavailableRoute: down.routes.a, restoredUnit: signed.recordId, allocation: result }
  } finally {
    writer?.close()
    await Promise.all([...servers].map(s => s.close()))
    rmSync(dir, { recursive: true, force: true })
  }
}
