// Installed beside the compiled preview in a disposable working directory.
import assert from 'node:assert/strict'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { Transaction } from '@bsv/sdk'
import { colorTopic } from '@bsv/color-permission-module'
import { bicycle } from './packages/dpp-protocol/test/oneColor/bicycle.js'
import { exerciseFunding, fundedIssue } from './packages/dpp-protocol/test/oneColor/funded.js'
import { generalItem } from './packages/dpp-protocol/oneColor/general.js'
import { readHistory } from './packages/dpp-protocol/oneColor/reader.js'
import { Headers } from './packages/dpp-overlay/test/oneColor/operators.js'
import { colourHost, colourScope, passportHost } from './packages/dpp-overlay/experimental/oneColor/host.js'
import { Provider } from './packages/dpp-overlay/experimental/oneColor/client.js'
import { pullColours, pullPassports } from './packages/dpp-overlay/experimental/oneColor/sync.js'
import { readRoute } from './packages/dpp-overlay/experimental/oneColor/verify.js'
import { discovery, serviceFor, validCapabilities, wireVersion } from './packages/dpp-overlay/experimental/oneColor/wire.js'
import { observe } from '../control/observe.mjs'
import { catalogue } from './catalogue.mjs'
import { count, elapsed, providerFiles, walletDigest } from './report.mjs'

const assets = count(process.argv[2], 1000), routes = count(process.argv[3], 100000)
const now = () => performance.now()
const unique = new Set()
function reserve(key) {
  assert(!unique.has(key), 'Repeated input or asset')
  unique.add(key)
}

// Each case uses isolated test wallets, a unique subject and its own synthetic
// funding. The first passport in every group also exercises four successors.
async function signCase(index, retire, headers, chain) {
  const serialNumber = 'VOLUME-' + String(index).padStart(4, '0')
  const product = { profile: generalItem, publicProduct: { ...bicycle, serialNumber },
    subject: 'item:CITY-01/' + serialNumber, passportId: 'https://passports.example/volume/' + index,
    fundingSatoshis: 20000 + index }
  let trust, transactions, receipts
  if (retire) {
    const { fixture } = await exerciseFunding(undefined, product)
    trust = { ...fixture.trust, fundingTransactions: fixture.fundingTransactions }
    transactions = fixture.transactions
    receipts = new Map(Object.entries(fixture.acceptances))
  } else {
    const issue = await fundedIssue(undefined, undefined, product)
    await issue.release()
    trust = { ...issue.trust, assetId: issue.tx.id('hex') + '_0' }
    transactions = [issue.tx.toHex()]
    receipts = issue.receipts
  }
  reserve(trust.assetId)
  const result = readHistory(transactions, trust, generalItem, receipts)
  assert.equal(result.continuity, 'verified', result.refusal)
  assert.deepEqual(result.history.map(s => s.body.op), retire ?
    ['ISSUE', 'UPDATE', 'UPDATE', 'TRANSFER', 'RETIRE'] : ['ISSUE'])
  // Only public pins and proven BEEFs enter the retained input to the host.
  const packets = transactions.map((hex, position) => {
    const tx = Transaction.fromHex(hex)
    for (const input of tx.inputs) reserve(input.sourceTXID + ':' + input.sourceOutputIndex)
    const height = 890000 + 5 * index + position
    chain.roots[height] = headers.include(tx, height).computeRoot(tx.id('hex'))
    return Buffer.from(tx.toBEEF()).toString('base64')
  })
  return { trust, packets }
}

async function open(entries, headers) {
  const passport = passportHost(entries, headers)
  const colour = colourHost(entries.map(e => e.trust.assetId), headers)
  const a = await passport.listen()
  try {
    const b = await colour.listen()
    const outcomes = []
    const native = new Provider(b.writer, async (url, init) => {
      const response = await fetch(url, init)
      if (new URL(url).pathname === '/submit') outcomes.push({
        admission: response.headers.get('x-admission'), refusal: response.headers.get('x-admission-refusal'),
      })
      return response
    })
    return { passport, colour, index: new Provider(a.writer), native, outcomes,
      public: { passport: { ...a.public, coverage: passport.coverage }, colour: { ...b.public, coverage: colour.coverage } },
      close: () => Promise.all([a.close(), b.close()]) }
  } catch (error) {
    await a.close()
    throw error
  }
}

async function replayRetirement(pair, row) {
  const topic = colorTopic(row.trust.assetId)
  const packet = [...Buffer.from(row.packets.at(-1), 'base64')]
  const steak = await pair.native.submit([topic], packet)
  assert.deepEqual(steak[topic], { outputsToAdmit: [], coinsToRetain: [] })
  const result = pair.outcomes.shift()
  assert.deepEqual(result, { admission: topic + '=duplicate', refusal: null })
  assert.equal(pair.colour.engine.history(row.trust.assetId).length, row.packets.length)
  return result.admission.slice(topic.length + 1)
}

async function cohort(offset, size) {
  const start = now()
  const headers = new Headers()
  const chain = { height: await headers.currentHeight(), roots: {} }
  const rows = []
  for (let i = 0; i < size; i++) rows.push(await signCase(offset + i, i === 0, headers, chain))
  const signingMs = elapsed(start)
  const file = 'public-' + offset + '.json'
  const saving = now()
  writeFileSync(file, JSON.stringify(rows), { flag: 'wx', mode: 0o600 })
  const retainedBytes = statSync(file).size
  const batch = JSON.parse(readFileSync(file, 'utf8'))
  const retentionMs = elapsed(saving)
  const pins = batch.map(row => row.trust)
  const entries = pins.map(trust => ({ trust, profile: generalItem }))
  const ids = pins.map(t => t.assetId)
  const scope = colourScope(ids)
  const hostStart = now()
  const source = await open(entries, headers)
  let replica, closed = false
  try {
    const startupMs = elapsed(hostStart)
    const { index, native } = source
    const cold = now()
    const empty = await native.capabilities('colour', scope)
    assert.deepEqual(empty.services, [])
    const coldMs = elapsed(cold)
    await assert.rejects(native.admission(ids[0], [ids[0].replace('_', '.')]), /provider-status-404/)
    await assert.rejects(native.capabilities('colour', colourScope([])), /incompatible-provider/)
    const cases = []
    for (const { trust, packets } of batch) {
      const { assetId } = trust
      const records = []
      for (const [i, packet] of packets.entries()) {
        const beef = [...Buffer.from(packet, 'base64')]
        const tx = Transaction.fromBEEF(beef)
        const t = now()
        const accepted = await index.submit(['tm_dpp'], beef)
        const passportMs = elapsed(t)
        assert.deepEqual(accepted.tm_dpp.outputsToAdmit, [0])
        const c = now()
        const topic = i ? colorTopic(assetId) : discovery
        const steak = await native.submit([topic], beef)
        const colourMs = elapsed(c)
        assert(source.colour.engine.has(assetId, tx.id('hex')))
        const status = source.outcomes.shift()
        assert.deepEqual(status, { admission: topic + '=admitted', refusal: null })
        assert.deepEqual(steak[topic].outputsToAdmit, i === 4 ? [] : [0])
        assert.deepEqual(steak[topic].coinsToRetain, i === 0 ? [] : [0])
        records.push({ txid: tx.id('hex'), header: status.admission.slice(topic.length + 1),
          height: tx.merklePath.blockHeight, signedBytes: tx.toBinary().length,
          beefBytes: beef.length, proofBytes: tx.merklePath.toHex().length / 2, passportMs, colourMs })
      }
      const lookup = now()
      const route = await readRoute(await index.lookup({ assetId }), trust, headers, native)
      const readMs = elapsed(lookup)
      assert.deepEqual(route.history, packets.map(p => Transaction.fromBEEF([...Buffer.from(p, 'base64')]).toHex()))
      assert(route.admissionComplete && route.included.length === records.length)
      assert.equal(route.retirement, records.length === 1 ? 'none' : 'included')
      assert.equal(route.spendable, records.length === 1 ? records[0].txid + ':0' : null)
      cases.push({ assetId, records, readMs })
    }
    const discoveryStart = now()
    const capabilities = await native.capabilities('colour', scope)
    const discoveryMs = elapsed(discoveryStart)
    assert.deepEqual(capabilities.services, ids.map(serviceFor).sort())
    assert.deepEqual(capabilities.topics, [discovery, ...ids.map(id => colorTopic(id))].sort())
    const documentBytes = Buffer.byteLength(JSON.stringify(capabilities))
    // A known service must not accept another asset's outpoint or route a
    // well-formed query intended for a different asset.
    const foreign = ids[1] ?? excessive[0]
    const point = foreign.replace('_', '.')
    for (const check of ['admission', 'spendability']) {
      const answer = await native[check](ids[0], [point])
      assert.equal(answer.type, 'output-list')
      assert.deepEqual(answer.outputs, [])
    }
    await assert.rejects(native.lookup({ type: 'color-admission', version: 1, assetId: foreign,
      topic: colorTopic(foreign), outpoints: [point] }, serviceFor(ids[0])), /provider-status-400/)

    // Replay an already spent genesis and make sure it cannot return to stock.
    const duplicate = [...Buffer.from(batch[0].packets[0], 'base64')]
    await index.submit(['tm_dpp'], duplicate)
    await native.submit([discovery], duplicate)
    assert.deepEqual(source.outcomes.shift(), { admission: discovery + '=duplicate', refusal: null })
    const duplicateRetirement = await replayRetirement(source, batch[0])
    const live = await native.spendability(ids[0], [ids[0].replace('_', '.')])
    assert.equal(live.type, 'output-list')
    assert.deepEqual(live.outputs, [])

    const rebuild = now()
    replica = await open([...entries].reverse(), headers)
    const readyMs = elapsed(rebuild)
    const p = now()
    const a = await pullPassports(replica.passport, new Provider(source.public.passport))
    const passportPullMs = elapsed(p)
    const c = now()
    const b = await pullColours(replica.colour, new Provider(source.public.colour))
    const colourPullMs = elapsed(c)
    const rebuildMs = elapsed(rebuild)
    assert.equal(a.records, size + 4)
    assert.equal(b.admitted, size + 4)
    assert.deepEqual([...a.behind, ...b.behind], [])
    const repeated = now()
    const repeat = await pullPassports(replica.passport, new Provider(source.public.passport))
    assert.deepEqual(repeat, { records: size + 4, anchors: 0, repaired: 0, proofs: 0, behind: [] })
    const repeatPassportMs = elapsed(repeated)
    const repeatNative = now()
    const second = await pullColours(replica.colour, new Provider(source.public.colour))
    assert.deepEqual(second, { admitted: 0, proofs: 0, behind: [] })
    const repeatColourMs = elapsed(repeatNative)
    await source.close()
    closed = true
    await assert.rejects(index.capabilities('passport'), /provider-unavailable/)
    await assert.rejects(native.capabilities('colour'), /provider-unavailable/)
    const recoveredRetirement = await replayRetirement(replica, batch[0])
    const withdrawn = structuredClone(chain)
    delete withdrawn.roots[cases[0].records[0].height]
    await assert.rejects(observe(replica.public, [pins[0]], withdrawn), /unverified-beef/)
    const checking = now()
    const observed = await observe(replica.public, pins, chain)
    const independentReadMs = elapsed(checking)
    assert.equal(observed.length, size)
    for (const [i, result] of observed.entries()) {
      assert.deepEqual(result.records, cases[i].records.map(row => row.txid))
      assert.deepEqual(result.heights, cases[i].records.map(row => row.height))
      cases[i].recovered = result
    }
    return { scope, signingMs, retainedBytes, retentionMs, startupMs, coldMs, discoveryMs, documentBytes, cases,
      readyMs, passportPullMs, colourPullMs, rebuildMs, repaired: a.repaired, repeatPassportMs, repeatColourMs,
      independentReadMs, controls: { missingService: 'unavailable', foreignPoint: 'absent',
        mismatchedService: 'rejected', duplicateGenesis: 'still-spent', withdrawnRoot: 'unverified',
        duplicatePull: 'unchanged', originalHosts: 'offline', duplicateRetirement, recoveredRetirement } }
  } finally {
    if (replica) await replica.close()
    if (!closed) await source.close()
  }
}

const excessive = Array.from({ length: 65 }, (_, i) => i.toString(16).padStart(64, '0') + '_0')
assert.throws(() => colourHost(excessive, new Headers()), /invalid-assets/)
assert.throws(() => passportHost(excessive.map(assetId => ({ trust: { assetId }, profile: generalItem })),
  new Headers()), /coverage-limit/)
const cohorts = []
for (let offset = 0; offset < assets; offset += 64) {
  const size = Math.min(64, assets - offset)
  cohorts.push(await cohort(offset, size))
  console.error('Recovered and verified %d of %d signed test passports.', offset + size, assets)
}
const catalogues = [...new Set([Math.min(1000, routes), routes])].map(n =>
  catalogue(n, { validCapabilities, wireVersion, colorTopic, serviceFor, colourScope, discovery }, import.meta.dirname))
writeFileSync('observations.json', JSON.stringify({ format: 'dpp-volume@2', walletDigest, providerFiles, node: process.version,
  assets, routes, cohorts, catalogues }, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
