import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrivateKey, Transaction } from '@bsv/sdk'
import { identity, receiver } from '../packages/dpp-protocol/test/oneColor/bicycle.js'
import { inspected } from '../packages/dpp-protocol/test/oneColor/inspection.js'
import { photo } from '../packages/dpp-protocol/test/oneColor/photos.js'
import { time } from '../packages/dpp-protocol/test/oneColor/walletJourney.js'
import { generalItem } from '../packages/dpp-protocol/oneColor/general.js'
import { ownerView } from '../packages/dpp-protocol/experimental/oneColor/owner.js'
import { operators } from '../examples/one-color/wallet/interop/operators.mjs'
import { openDevice, provision } from '../examples/one-color/wallet/interop/client.mjs'
import { deliver } from '../examples/one-color/wallet/interop/delivery.mjs'
import { origin } from './origin.mjs'
import { unreachable } from './transport.mjs'
import { approve, onwards, request } from './onward.mjs'
import { prepareCopy, readBack, recover, sha } from './retention.mjs'
import { authorised, capture, publicRead, walletCopy } from './readback.mjs'
import { faults, laggingSite } from './faults.mjs'

const [work, output, planFile, mode] = process.argv.slice(2)
const { trial, limits, mode: purpose } = JSON.parse(readFileSync(planFile))
assert(purpose === 'rehearsal' && /^[0-9a-f]{64}$/.test(trial), 'Rehearsal plan required')
const installation = mkdtempSync(join(work, 'independent-'))
provision(installation, mode === 'offline')
cpSync(join(import.meta.dirname, 'reader.mjs'), join(installation, 'shutdown-reader.mjs'))
const write = (file, value) => writeFileSync(file, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
const now = () => new Date().toISOString()
const results = []
for (const name of ['acknowledged', 'pending', 'exited']) {
  console.log('Starting', name)
  results.push(await experiment(name))
}
write(output, results)

async function experiment(name) {
  const directory = mkdtempSync(join(work, name + '-'))
  const exited = name === 'exited'
  const reviews = [], pulls = [], receipts = new Map()
  const source = origin(directory)
  const copyPath = join(directory, 'survivor'), controls = join(directory, 'holder-settings.json')
  const device = exited ? openDevice(installation, reviews, 'BIKE-09', directory) : undefined
  const call = device?.call
  const startedAt = now()
  let sites, stale
  try {
    const holder = exited ? await call('identity') : identity(receiver)
    const first = await source.action('issue', exited ? { holder } : {})
    const trust = structuredClone(first.trust)
    const buyer = exited ? PrivateKey.fromRandom() : undefined
    let custody, config
    if (exited) {
      const to = identity(buyer)
      custody = { assetId: trust.assetId, senderIdentityKey: holder, derivationPrefix: 'controller', derivationSuffix: 'onward' }
      trust.destinations[to] = await call('destination', { custody, to })
      config = { trust: { ...trust, nextHolder: to }, confirmation: first.confirmation,
        recipient: custody, declaration: first.declaration }
      await call('configure', config)
    }
    const { assetId, passportId } = trust
    assert.equal(JSON.parse(await source.read('/registry')).passportId, passportId)
    const product = await source.read('/product')
    assert(product.equals(photo('bicycle')))
    sites = operators(trust, receipts, pulls)
    await sites.start('A')
    await sites.start('B')
    const original = sites.settings().sites[0]
    const observe = (step, minute, inventory) => call('observe', { ...sites.settings(), now: time(step, minute), inventory })
    async function add(state, height) {
      for (const [key, value] of Object.entries(state.receipts)) receipts.set(key, value)
      const route = await sites.add('A', Transaction.fromHex(state.raw), height)
      await sites.sync('B', 'A')
      return route
    }
    const issue = await add(first, 900000)
    if (exited) {
      await observe(0, '05')
      assert.equal(await call('bootstrap', first.receipts), issue.passport)
    }
    async function change(op, i, previous, extra) {
      if (!exited) return source.action(op)
      await observe(i, '05')
      const signed = await call('instruct', request(i, op, previous, extra), approve)
      return source.action(op, { signed })
    }
    const held = await add(await change('hold', 1, issue.passport), 900001)
    const claim = await inspected({}, { trust, states: held.report.history })
    await sites.claim('B', claim.tx)
    await sites.sync('A', 'B')
    let route = held, delivery, sealed
    if (exited) {
      stale = await laggingSite(trust, claim.policy.anchoredBy, sites.settings())
      const released = await add(await change('release', 2, held.passport, { target: held.passport }), 900020)
      const offer = await change('exit', 3, released.passport)
      const decision = await call('accept', { ...offer, custody: first.custody }, approve)
      const exit = await source.action('accept', { decision })
      route = await add(exit, 900030)
      await observe(3, '07')
      const credit = await call('receive', { point: route.passport, packet: exit.packet }, approve)
      assert.equal(credit.receipts, 1)
      sealed = credit.sealed
      delivery = await deliver(trust, sites, claim, route, time(3, '20'))
      await observe(3, '25', { policy: delivery.policy, allowed: true })
    }
    const tip = route.passport
    const pins = { trial, trust, pin: claim.policy, tip, roots: structuredClone(sites.headers.roots), policy: delivery?.policy }
    const inputs = await capture({ trial, installation, first, trust, sites, route, claim, delivery, sealed, product,
      optional: photo('randonneur') })
    const at = Date.parse(exited ? time(3, '26') : time(1, '30'))
    const record = await prepareCopy(copyPath, { source: trust.publisher, passportId, tip, at,
      maxMs: limits.maximumRestoreMs }, inputs.files, inputs.receipt, inputs.protectedBytes, async copy => {
      const before = await publicRead(installation, copy, pins, sites.settings().sites[1])
      assert(before.observed === tip && before.inspection === 'verified' && before.product === 'verified')
      if (exited) {
        const opened = await call('archive', walletCopy(copy), approve)
        assert.equal(opened.delivery, 'complete')
      } else assert.equal(await authorised(copy, trust, () => {}), 'granted')
    })
    // Store the holder's trust and receipt pins separately from both the
    // platform database and the replica before allowing another update.
    write(controls, { pins, config, record })
    const checkpoint = sha(readFileSync(controls))
    const receiptAt = now()
    if (name === 'pending') {
      await add(await change('release', 2, held.passport, { target: held.passport }), 900020)
      // B observed the update, but the next retained inventory has no receipt.
    }
    const loss = { start: performance.now(),
      declaredAt: name === 'pending' ? Date.parse(time(2, '08')) : at + 60000, accessUntil: at + 43200000 }
    const declaredAt = now()
    await Promise.all([source.stop(), sites.stop('A')])
    await source.offline(original)
    const offlineAt = now()
    assert.equal(sites.settings().sites.length, 1)
    assert.equal(sha(readFileSync(controls)), checkpoint)
    const saved = JSON.parse(readFileSync(controls))
    const peer = sites.settings().sites[0]
    const expected = { ...saved.pins, roots: sites.settings().roots }
    let reading, privateRead, snapshot
    const reader = await recover(copyPath, saved.record, 'reader', loss, async copy => {
      assert(!copy.parts.receipts && !copy.parts.protected)
      reading = await publicRead(installation, copy, expected, peer)
      assert(reading.inspection === 'verified' && reading.product === 'verified')
      assert.deepEqual(reading.uncovered, name === 'pending' ? [sites.observations.at(-1).last] : [])
    })
    assert(reader.recovered, 'Public recovery failed ' + JSON.stringify(reader.findings))
    if (exited) {
      assert.equal(await call('reinstall'), holder)
      assert.equal((await call('status')).stored, false)
      await call('configure', saved.config)
    }
    const beneficiary = await recover(copyPath, saved.record, 'holder', loss, async (copy, access) => {
      snapshot = copy
      const checked = await publicRead(installation, copy, saved.pins)
      assert(checked.freshness === 'unknown' && checked.inspection === 'verified' && checked.product === 'verified')
      if (exited) {
        await call('observe', { roots: saved.pins.roots, sites: [], now: time(3, '28'),
          inventory: { allowed: true, policy: saved.pins.policy } })
        access()
        const recovered = await call('archive', walletCopy(copy), approve)
        access()
        assert(recovered.delivery === 'complete' && recovered.current === 'unknown' && recovered.spendability === 'unknown')
        assert.equal((await call('status')).stored, false)
        await assert.rejects(call('view'), /offline/)
        privateRead = recovered.access
      } else privateRead = await authorised(copy, saved.pins.trust, access)
      assert.equal(privateRead, 'granted')
    })
    assert(beneficiary.recovered, 'Holder recovery failed ' + JSON.stringify(beneficiary.findings))
    const recoveredAt = now()
    const tests = await faults({ copyPath, directory, record: saved.record, loss, installation,
      pins: saved.pins, snapshot, call, exited })
    let continuation = null, controlAt = null, continuedAt = null
    if (exited) {
      assert.equal(await call('reinstall'), holder)
      await call('configure', saved.config)
      await stale.reconcile(call, sites.settings(), receipts, tip)
      await stale.close()
      stale = undefined
      tests.disagreement = 'repaired'
      const inventory = { allowed: true, policy: saved.pins.policy }
      await observe(3, '34', inventory)
      const { files, grant, sealed: backup } = walletCopy(snapshot)
      await assert.rejects(call('restore', backup.slice(2)), /invalid-backup/)
      const restored = await call('restore', backup, approve)
      assert.equal(restored.point, tip.replace(':', '.'))
      assert.equal((await call('view')).current, true)
      controlAt = now()
      await assert.rejects(call('restore', backup), /duplicate-credit/)
      assert.equal((await call('evidence', { files, grant }, approve)).access, 'granted')
      continuation = await onwards({ trust, buyer, custody, sites, receipts, claim, call,
        pastGrant: grant, config: saved.config, tip })
      continuedAt = now()
      // The same authentic old backup is now superseded. A new wallet
      // must refuse it even when its own database has no newer checkpoint.
      assert.equal(await call('reinstall'), holder)
      await call('configure', saved.config)
      await observe(5, '08')
      await assert.rejects(call('restore', backup), /unverified-passport|wrong-owner/)
      assert.equal((await call('status')).stored, false)
      tests.supersededBackup = 'refused'
    } else {
      const live = await sites.check(['B'])
      const owner = ownerView({ trust, profile: generalItem, history: live.history, acceptances: receipts }, holder, [live])
      assert(owner.roles.controller && !owner.roles.spender && !owner.actions.transfer)
      assert.equal(owner.recordId, reading.observed)
      await assert.rejects(source.action('exit'), /offline/)
    }
    // Bring an empty replacement online, pull from the survivor, retire
    // the survivor and verify the rebuilt service by itself.
    await sites.start('C')
    const [survivor, replacement] = sites.settings().sites
    const empty = await sites.api('C').passport.lookup({ passportId })
    assert.equal(empty.outputs.length, 0)
    assert.equal((await sites.api('C').colour.colourHistory(assetId, sites.headers)).size, 0)
    await sites.sync('C', 'B')
    await sites.sync('C', 'B')
    const unreachablePeer = peer => Promise.all(['passport', 'colour'].map(role => unreachable(peer[role], '/capabilities')))
    await sites.stop('B')
    await unreachablePeer(survivor)
    const rebuilt = await sites.check(['C'])
    const final = await publicRead(installation, snapshot, { ...expected, roots: sites.settings().roots }, sites.settings().sites[0])
    assert.equal(final.observed, rebuilt.passport)
    await source.offline(original)
    const web = ownerView({ trust, profile: generalItem, history: rebuilt.history, acceptances: receipts },
      exited ? identity(buyer) : holder, [rebuilt])
    assert.equal(web.recordId, rebuilt.passport)
    assert.equal(web.roles.spender, exited)
    const rebuiltAt = now()
    await sites.stop('C')
    await unreachablePeer(replacement)
    const archived = readBack(copyPath, saved.record.reader.inventory, saved.record.optional)
    const offline = await publicRead(installation, archived, saved.pins)
    assert(offline.observed === null && offline.freshness === 'unknown' && offline.tip === tip &&
      offline.inspection === 'verified' && offline.product === 'verified')
    const history = rebuilt.report.history.map(state => ({ point: state.recordId,
      previous: state.body.previous ?? null, operation: state.body.event?.changeReason ?? state.body.op }))
    return { trial, name, startedAt, receiptAt, declaredAt, offlineAt, recoveredAt, controlAt, continuedAt, rebuiltAt, finishedAt: now(), assetId,
      history, tip, checkpoint, offline, originalProcess: 'stopped', originalDatabase: 'removed', originalEndpoints: 'offline',
      receipts: Object.fromEntries(['reader', 'holder'].map(role => [role, saved.record[role].checkpoints[0].receiptSha256])),
      reader, beneficiary, reading, privateRead, classes: snapshot.statuses, tests, continuation,
      signing: exited ? 'continued' : 'custodian-unavailable', replacement: { records: rebuilt.history.length,
        point: rebuilt.passport, originalId: web.assetId, anchor: final.anchor, pulls: pulls.filter(p => p.to === 'C').length },
      reviews: reviews.map(r => r.operation) }
  } finally {
    await Promise.all([source.stop(), sites?.close(), device?.close(), stale?.close()])
    rmSync(directory, { recursive: true, force: true })
  }
}
