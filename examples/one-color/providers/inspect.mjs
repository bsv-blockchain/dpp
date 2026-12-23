// Observer installation. Only the independent reader, public HTTP
// contracts and pinned edition data are used to interpret the responses.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MerklePath, Transaction } from '@bsv/sdk'
import { hash, json, sha256 } from './integrity.mjs'
import { fixture, read, same } from './common.mjs'
import { operations } from './schedule.mjs'
import { canonical, general } from './reader/profiles.mjs'
import { readBranch } from './reader/reader.mjs'
import { epcis, inspect } from './reader/inspection.mjs'
import { handover } from './reader/handover.mjs'
import { contracts, discover, outputs, pages, requiredRecord, tracker, verified } from './reader/remote.mjs'
import { getBytes, request, unreachable } from './reader/peers.mjs'

const dir = import.meta.dirname
const publicFile = name => readFileSync(join(dir, 'public', name))
const validate = contracts({ json: name => json(join(dir, name + '.json')) })
const fingerprint = value => sha256(canonical(value))
const point = raw => Transaction.fromHex(raw).id('hex') + ':0'

export function exchange() {
  const file = join(dir, 'exchange.json')
  assert.equal(hash(file), fixture, 'Changed exercise')
  return read(file)
}

export async function material(data) {
  const gs = process.env.DPP_GS1_ARTEFACTS_DIR
  assert(gs, 'Set DPP_GS1_ARTEFACTS_DIR to the pinned GS1 files')
  const rules = general(publicFile('profiles/general.json'), publicFile('profiles/public.schema.json'))
  const validateEvent = epcis(readFileSync(join(gs, 'epcis-json-schema-2.0.1.json')),
    readFileSync(join(gs, 'epcis-context-2.0.1.jsonld')))
  const report = await readBranch(data, rules)
  assert.equal(report.continuity, 'verified')
  same(report.history.map(s => s.body.event?.changeReason ?? s.body.op), operations, 'Wrong exercise')
  const enrolments = [data.trust, data.external.trust]
  const policies = enrolments.map(({ assetId, passportId, subject, issuer, publisher }) =>
    fingerprint({ assetId, passportId, subject, issuer, publisher, edition: rules.profile, binding: rules.bindingDigest })).sort()
  const pin = data.inventories[0].policy.inspection
  const coverage = { passport: fingerprint({ policies, anchors: [pin.anchoredBy] }),
    colour: fingerprint(enrolments.map(t => t.assetId).sort()) }
  return { rules, pin, coverage, validateEvent, headers: tracker({ height: 900100, roots: data.roots }) }
}

function context(data, assets, files) {
  const { rules, pin, validateEvent } = assets
  return { rules, pin, validateEvent, files, passport: data.trust, roots: data.roots }
}

async function inventory(data, assets, index, files) {
  const { policy } = data.inventories[index]
  const report = await handover({ ...context(data, assets, files), policy, verifiedAt: policy.cutoff }, data.acceptances)
  for (const k of ['history', 'profile', 'requiredFiles', 'inclusion', 'transfer', 'photo', 'optionalPhoto']) {
    assert.equal(report[k], 'verified', 'Invalid public delivery ' + k)
  }
  assert.equal(report.inspection.outcome, 'verified')
  assert.equal(report.access, 'unavailable')
  assert.equal(report.snapshot.recordId, point(data.transactions[3 + index]))
  return policy.manifestDigest
}

const folders = ['exit', 'onward']
export async function verifyFiles(data, assets) {
  const result = { inspection: Object.fromEntries(Object.entries(data.inspection).map(([k, v]) => [k, Buffer.from(v)])) }
  for (const [i, folder] of folders.entries()) {
    const files = {
      'manifest.json': Buffer.from(data.inventories[i].manifest),
      'history.json': Buffer.from(canonical({ transactions: data.transactions.slice(0, 4 + i) })),
      'proofs.json': Buffer.from(canonical(data.proofs.slice(0, 4 + i))),
    }
    for (const [k, v] of Object.entries(result.inspection)) files['inspection/' + k] = v
    for (const name of ['profiles/general.json', 'profiles/public.schema.json', 'images/product-v1.webp', 'images/promotion.webp']) {
      files[name] = publicFile(name)
    }
    await inventory(data, assets, i, files)
    result[folder] = files
  }
  return result
}

async function delivery(peer, data, assets, index) {
  const { manifest } = data.inventories[index]
  // Choose names from the pinned local inventory, never a remote document.
  const names = ['manifest.json', ...JSON.parse(manifest).inventory.map(item => item.path)]
  const files = {}
  for (const name of names) {
    files[name] = await getBytes(peer.files, '/' + folders[index] + '/' + name, {}, 524288)
  }
  return inventory(data, assets, index, files)
}

async function anchor(peer, data, assets, needed, history) {
  const all = await outputs(peer.passport, 'ls_attestation', { subject: data.trust.passportId }, assets.headers)
  assert.equal(all.size, needed ? 1 : 0, 'Wrong anchor count')
  if (!needed) return null
  const tx = requiredRecord(all, assets.pin.anchorPoint)
  assert.equal(tx.toHex(), data.inspection['anchor.hex'], 'Wrong anchor')
  assert.equal(tx.merklePath?.toHex(), data.inspection['anchor.proof'], 'Wrong anchor path')
  const files = { 'inspection/anchor.hex': Buffer.from(tx.toHex()),
    'inspection/anchor.proof': Buffer.from(tx.merklePath.toHex()) }
  for (const name of ['inspection/claim.json', 'inspection/source.json']) {
    files[name] = await getBytes(peer.files, '/' + name, {}, 65536)
  }
  const result = await inspect({ ...context(data, assets, files), history: { transactions: history } })
  assert.equal(result.outcome, 'verified', 'Invalid inspection or anchor')
  return tx.id('hex') + ':0'
}

const height = proof => proof ? MerklePath.fromHex(proof).blockHeight : null
function pathAt(data, view, index, lane) {
  if (index === 4 && (view.proof === 'pending' || view.proof === 'passport' && lane === 'colour')) return null
  return data.proofs[index]
}

export function expected(data, view) {
  if (!view) return null
  const records = lane => data.transactions.slice(0, view[lane]).map((raw, i) =>
    ({ point: point(raw), height: height(pathAt(data, view, i, lane)) }))
  const passport = records('passport'), colour = records('colour')
  const extra = data.external
  const secondary = !view.secondary ? null : { passport: point(extra.issue), admitted: point(extra.issue),
    spendable: view.secondary === 1 ? point(extra.issue) : null, height: height(extra.proof),
    consumption: view.secondary === 2 ? Transaction.fromHex(extra.spent).id('hex') : null }
  return { passport, colour, secondary, admitted: colour.map(r => r.point), spendable: colour.at(-1)?.point ?? null,
    anchor: view.anchor ? data.inventories[0].policy.inspection.anchorPoint : null,
    evidence: view.passport < 4 || view.proof !== 'included' ? null :
      data.inventories[view.passport === 4 ? 0 : 1].policy.manifestDigest }
}

// A confirmed DPP tip can survive as history after a valid, ordinary spend.
// Check the second asset against its own ledger and prove isolation from the first.
async function secondary(peer, count, data, assets) {
  const { headers, rules } = assets
  const { trust, issue, proof, spent } = data.external
  const { assetId, passportId } = trust
  const rows = await pages(peer.passport, passportId, validate)
  const log = await request(peer.colour, '/one-color/history?assetId=' + assetId)
  validate('colourHistory', log)
  assert(log.assetId === assetId && rows.length === Number(count > 0) && log.transactions.length === count,
    'Unexpected second history')
  if (!count) return null
  const recordId = point(issue)
  const tx = requiredRecord(await outputs(peer.passport, 'ls_dpp', { recordId }, headers), recordId)
  assert(tx.toHex() === issue && tx.merklePath?.toHex() === proof && rows[0].txid + ':0' === recordId)
  const native = await verified(log.transactions[0], headers)
  assert(native.toHex() === issue && native.merklePath?.toHex() === proof)
  const topic = 'tm_color_' + assetId, service = 'ls_color_' + assetId
  const lookup = type => outputs(peer.colour, service,
    { type, version: 1, assetId, topic, outpoints: [recordId.replace(':', '.')] }, headers)
  const admitted = requiredRecord(await lookup('color-admission'), recordId)
  assert(admitted.toHex() === issue && admitted.merklePath?.toHex() === proof, 'Wrong second admission')
  const live = await lookup('color-spendability')
  let consumption = null
  const transactions = [issue]
  if (count === 2) {
    const outside = await verified(log.transactions[1], headers)
    assert(outside.toHex() === spent && !outside.merklePath && live.size === 0, 'Consumption still spendable')
    consumption = outside.id('hex')
    transactions.push(spent)
  } else {
    const unspent = requiredRecord(live, recordId)
    assert(unspent.toHex() === issue && unspent.merklePath?.toHex() === proof, 'Wrong live second output')
  }
  const report = await readBranch({ trust, transactions }, rules)
  assert(report.history.length === 1 && report.history[0].body.op === 'ISSUE')
  // The DPP row records DPP succession. The ordinary spend has no
  // admissible DPP successor and appears only in the native log.
  const row = rows[0]
  assert(row.op === 'ISSUE' && row.timestamp === report.history[0].body.timestamp &&
    !row.spent && row.spendingTxid === '', 'Wrong second passport metadata')
  if (consumption) assert(report.refusal === 'unexpected-spend' && report.checks.at(-1).token === 'consumed')
  else assert.equal(report.continuity, 'verified')
  return { passport: recordId, admitted: recordId, spendable: live.size ? recordId : null,
    height: tx.merklePath.blockHeight, consumption }
}

export async function withdraw(peer, data) {
  const roots = { ...data.roots }
  delete roots[height(data.proofs[4])]
  const recordId = point(data.transactions[4])
  await assert.rejects(outputs(peer.passport, 'ls_dpp', { recordId }, tracker({ height: 900100, roots })), /unverified-beef/)
  const log = await request(peer.colour, '/one-color/history?assetId=' + data.trust.assetId)
  await assert.rejects(verified(log.transactions[4], tracker({ height: 900100, roots })), /unverified-beef/)
}

export async function observe(peer, view, data, assets, times) {
  if (!view) {
    await Promise.all([unreachable(peer.passport, '/capabilities'), unreachable(peer.colour, '/capabilities'),
      unreachable(peer.files, '/inspection/claim.json')])
    return null
  }
  const { assetId, passportId } = data.trust
  const { rules, coverage, headers } = assets
  const service = 'ls_color_' + assetId, topic = 'tm_color_' + assetId
  const dpp = await discover({ ...peer.passport, coverage: coverage.passport }, 'passport', validate)
  const native = await discover({ ...peer.colour, coverage: coverage.colour }, 'colour', validate)
  same([...dpp.services].sort(), ['ls_attestation', 'ls_dpp'], 'Wrong passport services')
  same([...dpp.topics].sort(), ['tm_attestation', 'tm_dpp'], 'Wrong passport topics')
  same(dpp.profiles, [rules.profile], 'Wrong profile')
  const names = view.colour ? [assetId] : []
  if (view.secondary) names.push(data.external.trust.assetId)
  same([...native.services].sort(), names.map(id => 'ls_color_' + id).sort(), 'Wrong colour service')
  same([...native.topics].sort(), ['tm_color', ...names.map(id => 'tm_color_' + id)].sort(), 'Wrong colour topics')
  const rows = await pages(peer.passport, passportId, validate)
  assert.equal(rows.length, view.passport, 'Unexpected DPP length')
  const log = await request(peer.colour, '/one-color/history?assetId=' + assetId)
  validate('colourHistory', log)
  assert(log.assetId === assetId && log.transactions.length === view.colour, 'Unexpected colour history')
  const history = [], passport = [], colour = []
  function check(tx, i, lane) {
    assert(tx.toHex() === data.transactions[i], 'Unexpected signed transaction')
    assert((tx.merklePath?.toHex() ?? null) === pathAt(data, view, i, lane), 'Unexpected transaction proof')
    return { point: tx.id('hex') + ':0', height: tx.merklePath?.blockHeight ?? null }
  }
  for (const [i, row] of rows.entries()) {
    const recordId = row.txid + ':0'
    const result = await outputs(peer.passport, 'ls_dpp', { recordId }, headers)
    const tx = requiredRecord(result, recordId)
    assert(!i || row.sequence > rows[i - 1].sequence, 'Out-of-order snapshot')
    assert(row.spent === (i < rows.length - 1) && row.spendingTxid === (rows[i + 1]?.txid ?? ''), 'Wrong spend')
    passport.push(check(tx, i, 'passport'))
    history.push(tx.toHex())
  }
  if (history.length) {
    const review = await readBranch({ transactions: history, trust: data.trust, acceptances: data.acceptances }, rules)
    assert.equal(review.continuity, 'verified')
    assert(review.history.every(({ body }, i) => body.timestamp === rows[i].timestamp && body.op === rows[i].op),
      'Wrong DPP metadata')
  }
  times.passport = Date.now()
  for (const [i, beef] of log.transactions.entries()) colour.push(check(await verified(beef, headers), i, 'colour'))
  async function members(type) {
    if (!colour.length) return []
    const outpoints = colour.map(r => r.point.replace(':', '.'))
    const query = { type, version: 1, assetId, topic, outpoints }
    validate('colourLookup', { service, query })
    const results = await outputs(peer.colour, service, query, headers)
    for (const [id, tx] of results) {
      const i = colour.findIndex(r => r.point === id)
      assert(i >= 0, 'Unknown member')
      check(tx, i, 'colour')
    }
    return colour.filter(r => results.has(r.point)).map(r => r.point)
  }
  const admitted = await members('color-admission'), live = await members('color-spendability')
  assert(live.length <= 1, 'Multiple live outputs')
  times.colour = Date.now()
  const extra = await secondary(peer, view.secondary ?? 0, data, assets)
  if (view.secondary) times.passport = times.colour = Date.now()
  const result = { passport, colour, secondary: extra, admitted, spendable: live[0] ?? null,
    anchor: await anchor(peer, data, assets, view.anchor, history),
    evidence: history.length >= 4 && view.proof === 'included' ?
      await delivery(peer, data, assets, history.length === 4 ? 0 : 1) : null }
  same(result, expected(data, view), 'Wrong checkpoint')
  return result
}
