import assert from 'node:assert/strict'
import { MerklePath, ProtoWallet } from '@bsv/sdk'
import { performance } from 'node:perf_hooks'
import { launch, materials, proof, request, submit } from './peers.mjs'
import { contracts, discover, outputs, pages, recover, tracker, verified } from './remote.mjs'
import { rice } from './profiles.mjs'
import { envelope, equal, native, requireThat as check } from './wire.mjs'
import { retained } from './inspection.mjs'
import { handover } from './handover.mjs'

const ms = since => Math.round((performance.now() - since) * 100) / 100
const mean = values => values.reduce((a, b) => a + b, 0) / values.length
const stats = values => ({ samples: values.length, meanMs: +mean(values).toFixed(2), maxMs: Math.max(...values) })

// Local decision only. Two agreeing public results cannot grant signing
// authority, prove a negative on chain or supply a missing decision.
export function agreement(routes, at, maxAgeMs) {
  if (routes.length !== 2 || new Set(routes.map(r => r.origin)).size < 2) return 'insufficient'
  if (routes.some(r => !r.observation)) return 'offline'
  if (!Number.isFinite(at) || !Number.isFinite(maxAgeMs) || maxAgeMs < 0) return 'stale'
  if (routes.some(r => !Number.isFinite(r.at) || r.at > at || r.at < at - maxAgeMs)) return 'stale'
  return equal(routes[0].observation, routes[1].observation) ? 'agree' : 'conflict'
}

// A public index cannot supply authority over a recovered live unit. Match
// the recorded actor before even considering a new signature or wallet action.
async function requireController(wallet, state) {
  check(wallet && (await wallet.getPublicKey({ identityKey: true })).publicKey === state.controller,
    'missing-controller')
}

// Recover the anchor over HTTP and re-check the retained snapshot against it.
// The grant and the identity needed to open it never enter either provider.
async function afterLoss(peer, data, observation, anchor, headers, recipient) {
  const points = await outputs(peer.passport, 'ls_attestation', { subject: anchor.subject }, headers)
  const tx = points.get(anchor.txid + ':0')
  const kit = retained(data)
  kit.files['inspection/anchor.hex'] = Buffer.from(tx.toHex())
  kit.files['inspection/anchor.proof'] = Buffer.from(tx.merklePath.toHex())
  const acceptances = recipient ? data.example('funded').acceptances : undefined
  const result = await handover(kit, acceptances, recipient)
  assert.equal(result.inspection.outcome, 'verified')
  assert.equal(result.access, recipient ? 'granted' : 'unavailable')
  assert.equal(result.delivery, recipient ? 'complete' : 'incomplete')
  if (recipient) {
    const lost = await handover(kit, acceptances, { ...recipient, wallet: undefined })
    assert.equal(lost.access, 'denied')
  }
  const live = observation.recovered.flatMap(r => r.spendable)
  assert(live.length)
  for (const recordId of live) {
    const records = await outputs(peer.passport, 'ls_dpp', { recordId }, headers)
    const state = envelope(native(records.get(recordId).outputs[0].lockingScript.toHex())).body
    assert.equal(state.status, 'active')
    for (const wallet of [undefined, new ProtoWallet('anyone')]) {
      await assert.rejects(requireController(wallet, state), /missing-controller/)
    }
  }
  return { inspection: result.inspection.outcome, historicalDelivery: result.delivery, document: result.access,
    lostRecipient: recipient ? 'denied' : 'untested', liveUnitsWithoutSigner: live.length, newActions: 0 }
}

export async function lab(data, providerDirectory, recipient) {
  const { view, settings, admission, txs, anchor } = materials(data)
  const { chain, pins } = settings
  const rules = rice(settings.approval, data.edition('allocation', 2))
  const validate = contracts(data), headers = tracker(chain)
  const { approvals, receipts } = view.evidence
  const documents = { approvals, receipts }
  const row = (name, index) => admission.get(pins.find(p => p.passportId.endsWith('/' + name)).passportId)[index]
  const hosts = new Set()
  async function fresh() {
    const peer = await launch(providerDirectory, settings)
    hosts.add(peer)
    return peer
  }
  async function stop(peer) {
    hosts.delete(peer)
    await peer.close()
    await assert.rejects(request(peer.passport, '/capabilities'))
    await assert.rejects(request(peer.colour, '/capabilities'))
  }
  const reconstruct = peer => recover(peer, pins, documents, rules, chain, validate, anchor)
  const pull = async (target, origin, role) => {
    const result = await target.pull(role, origin)
    assert.deepEqual(result.behind, [])
    return result
  }
  const timeline = []
  try {
    const startProviders = performance.now()
    let one = await fresh()
    let two = await fresh()
    const provisionMs = ms(startProviders)
    const cold = performance.now()
    const before = await discover(two.colour, 'colour', validate)
    const discoveryMs = ms(cold)
    assert.equal(before.services.length, 0)
    assert.notEqual(one.passport.url, two.passport.url)
    assert.notEqual(one.colour.url, two.colour.url)
    await assert.rejects(discover({ ...one.colour, coverage: '0'.repeat(64) }, 'colour', validate), /wrong-coverage/)
    await assert.rejects(discover(one.passport, 'colour', validate), /wrong-coverage/)
    const anchorStart = performance.now()
    await submit(two.passport, 'tm_attestation', anchor)
    const firstPull = await pull(one, two, 'passport')
    assert.equal(firstPull.anchors, 1)
    for (const peer of [one, two]) {
      const anchors = await outputs(peer.passport, 'ls_attestation', { subject: anchor.subject }, headers)
      assert(anchors.has(anchor.txid + ':0'))
    }
    const anchorMs = ms(anchorStart)
    const order = [['A', 0], ['B', 0], ['A', 1], ['B', 1], ['M', 0], ['A', 2], ['B', 2],
      ['M', 1], ['X1', 0], ['X2', 0], ['D', 0], ['M', 2]]
    const interruptions = []
    for (const [i, [name, index]] of order.entries()) {
      const src = i % 2 ? two : one, sender = i % 2 ? 'B' : 'A'
      let dst = i % 2 ? one : two
      const r = row(name, index), topic = index ? 'tm_color_' + r.asset : 'tm_color'
      const offline = i >= order.length - 2
      const startedAt = new Date().toISOString()
      if (offline) {
        // Remove the receiving process before delivering either copy to
        // the survivor. At neither checkpoint is any quantity releasable.
        await stop(dst)
        const refusal = name === 'D' ? 'missing-discovery' : 'unverified-joint-history:missing-closure'
        await assert.rejects(reconstruct(src), e => e.message === refusal)
        interruptions.push({ offline: sender === 'A' ? 'B' : 'A', delivered: i, refusal, resumedWith: r.txid })
      }
      const start = performance.now()
      await submit(src.passport, 'tm_dpp', r)
      const accepted = performance.now()
      if (i === 1) await submit(src.passport, 'tm_dpp', r)
      const log = peer => request(peer.colour, '/one-color/history?assetId=' + r.asset)
      const deliverColour = async () => {
        await submit(src.colour, topic, r)
        const seeded = performance.now()
        if (i === 1) await submit(src.colour, topic, r)
        return seeded
      }
      let seeded
      if (offline) {
        seeded = await deliverColour()
        dst = await fresh()
        if (sender === 'A') two = dst
        else one = dst
        assert.equal((await pages(dst.passport, r.passportId, validate)).length, 0)
      }
      await pull(dst, src, 'passport')
      for (const peer of [dst, src]) {
        const records = await outputs(peer.passport, 'ls_dpp', { recordId: r.txid + ':0' }, headers)
        assert.equal(records.get(r.txid + ':0')?.id('hex'), r.txid)
      }
      const passportMs = ms(accepted)
      assert.equal((await log(dst)).transactions.length, offline ? 0 : index)
      seeded ??= await deliverColour()
      await pull(dst, src, 'colour')
      for (const peer of [dst, src]) {
        const history = await log(peer)
        assert.equal(history.transactions.length, index + 1)
        assert.equal((await verified(history.transactions[index], headers)).id('hex'), r.txid)
      }
      timeline.push({ startedAt, sender, lot: name, index, txid: r.txid, offline, redelivered: i === 1, passportMs,
        colourMs: ms(seeded), elapsedMs: ms(start) })
    }
    const healthy = timeline.filter(row => !row.offline)
    const durationMs = +healthy.reduce((n, row) => n + row.elapsedMs, 0).toFixed(2)
    const evidence = [...txs.values()].filter(r => r.path)
    assert.equal(evidence.length, 4)
    const unproved = await reconstruct(two)
    assert(unproved.recovered.every(r => r.heights.every(h => h === null)))
    const first = evidence[0]
    const proofStart = performance.now()
    for (const r of evidence) {
      for (const endpoint of [one.passport, one.colour]) {
        const answer = await proof(endpoint, r)
        assert.equal(answer.txid, r.txid)
        assert.equal(answer.blockHeight, MerklePath.fromHex(r.path).blockHeight)
      }
    }
    // Deliberately leave one independently queried index behind.
    const latePassport = await pull(two, one, 'passport')
    const latePassportMs = ms(proofStart)
    await assert.rejects(reconstruct(two), /disagreement/)
    const lateColour = await pull(two, one, 'colour')
    const lateColourMs = ms(proofStart)
    const b = await reconstruct(two)
    const proofMs = ms(proofStart)
    assert.deepEqual([latePassport.proofs, lateColour.proofs], [4, 4])
    const repeated = []
    for (const role of ['passport', 'colour']) repeated.push((await pull(two, one, role)).proofs)
    assert.deepEqual(repeated, [0, 0])
    const a = await reconstruct(one)
    assert.deepEqual(a, b)
    assert.equal(a.transactionCount, txs.size)
    for (const branch of a.recovered) {
      const submitted = admission.get(branch.passportId)
      assert.deepEqual(branch.records, submitted.map(r => r.txid))
      assert.deepEqual(branch.heights, submitted.map(r => r.path ? MerklePath.fromHex(r.path).blockHeight : null))
    }
    const now = Date.now()
    const good = { origin: one.passport.url, at: now, observation: a }
    const other = { origin: two.passport.url, at: now, observation: b }
    assert.equal(agreement([good, other], now, 60000), 'agree')
    assert.equal(agreement([good, { ...other, observation: unproved }], now, 60000), 'conflict')
    assert.equal(agreement([good, other], now + 60001, 60000), 'stale')
    assert.equal(agreement([good, good], now, 60000), 'insufficient')

    const withdrawal = performance.now()
    const height = MerklePath.fromHex(first.path).blockHeight
    const saved = chain.roots[height]
    delete chain.roots[height]
    await assert.rejects(reconstruct(two), /unverified-beef/)
    chain.roots[height] = saved
    const withdrawalMs = ms(withdrawal)
    // Rebuild after losing A and then B. Neither new process receives the
    // original signed fixtures. Only the public endpoints supply history.
    const outages = []
    let survivor = two
    for (const [name, departed] of [['A', one], ['B', two]]) {
      await stop(departed)
      assert.equal(agreement([good, { ...other, observation: undefined }], now, 60000), 'offline')
      const start = performance.now()
      const copy = await fresh()
      assert.equal((await pages(copy.passport, first.passportId, validate)).length, 0)
      const listeningMs = ms(start)
      const syncing = performance.now()
      const passports = await pull(copy, survivor, 'passport')
      const passportMs = ms(syncing)
      assert.equal((await discover(copy.colour, 'colour', validate)).services.length, 0)
      const seeding = performance.now()
      await pull(copy, survivor, 'colour')
      const colourMs = ms(seeding)
      const reading = performance.now()
      assert.deepEqual(await reconstruct(copy), b)
      const readMs = ms(reading)
      const elapsedMs = ms(start)
      const docs = performance.now()
      const recovery = await afterLoss(copy, data, b, anchor, headers, recipient)
      outages.push({ departed: name, listeningMs, passportMs, colourMs, readMs, elapsedMs, recovery, documentAndKeyMs: ms(docs),
        anchors: passports.anchors, transactions: b.transactionCount })
      survivor = copy
    }
    return { observations: b, provisionMs, discoveryMs, timeline, interruptions, outages, anchorFrom: 'B', healthyDurationMs: durationMs, anchorMs, latePassportMs, lateColourMs, proofMs, withdrawalMs,
      healthyPerSecond: +(1000 * healthy.length / durationMs).toFixed(2),
      passport: stats(healthy.map(r => r.passportMs)), colour: stats(healthy.map(r => r.colourMs)),
      late: [latePassport.proofs, lateColour.proofs], repeated, discoveryBeforeDeployment: before.services.length,
      walletAuthority: 'unavailable', settlement: 'unknown', spendability: 'unknown' }
  } finally {
    await Promise.all([...hosts].map(h => h.close()))
  }
}
