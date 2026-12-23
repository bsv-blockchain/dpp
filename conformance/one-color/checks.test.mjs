import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { ProtoWallet, Transaction } from '@bsv/sdk'
import { allocation } from './allocation.mjs'
import { inputs, prefixScope } from './cases.mjs'
import { transition } from './events.mjs'
import { pricing } from './funding.mjs'
import { handover } from './handover.mjs'
import { inspect, retained } from './inspection.mjs'
import { agreement } from './lab.mjs'
import { request } from './peers.mjs'
import { rice } from './profiles.mjs'
import { readBranch } from './reader.mjs'
import { pages, requiredRecord, verified } from './remote.mjs'
import { envelope, native, parseTransaction } from './wire.mjs'

const data = inputs('../data')
const read = branch => readBranch(branch, data.generalRules)
const lot = () => rice(data.example('allocation/approval'), data.edition('allocation', 2))

test('consumer installation and input set exclude reference readers, decisions and adapters', () => {
  const { packages } = JSON.parse(readFileSync('package-lock.json'))
  assert(Object.keys(packages).every(name => !/dpp-|replay/.test(name)))
  for (const name of ['provider.mjs', '../data/reports', '../data/expected.json', '../data/example/bicycle.mjs']) {
    assert(!existsSync(name))
  }
})

test('General subjects bind the selected level and encode each identifier separately', () => {
  const issue = parseTransaction(data.example('funded').transactions[0])
  const { publicJSON } = envelope(native(issue.outputs[0].lockingScript.toHex())).body
  const product = { ...JSON.parse(publicJSON), modelIdentifier: 'R/1 A', serialNumber: 'N°5' }
  const check = (value, subject) => data.generalRules.accept(value, { subject })
  check(product, 'item:R%2F1%20A/N%C2%B05')
  assert.throws(() => check(product, 'item:R/1 A/N°5'), /wrong-subject/)
  assert.throws(() => check(product, 'item:R%2f1%20A/N%C2%B05'), /wrong-subject/)
  assert.throws(() => check(product, 'model:R%2F1%20A'), /bad-product/)
  delete product.serialNumber
  check(product, 'model:R%2F1%20A')
  assert.throws(() => check(product, 'item:R%2F1%20A/N%C2%B05'), /bad-product/)
  delete product.modelIdentifier
  assert.throws(() => check(product, 'model:undefined'), /bad-product/)
})

test('native pushes must be minimal, complete and followed by the agreed destination', () => {
  const script = parseTransaction(data.bike().transactions[0]).outputs[0].lockingScript.toHex()
  assert.equal(native(script).role, 'deploy')
  assert(script.startsWith('00516d4d'))
  for (const malformed of [script.replace(/^00516d4d/, '00516d4e'), '00516d4c012375' + script.slice(-50),
    script.slice(0, 20), script + '00', script + '0']) assert.throws(() => native(malformed), /bad-token|bad-push/)
})

test('a generic deployment prefix is insufficient for canonical passport admission', () => {
  const scope = prefixScope(data)
  assert.deepEqual(Object.fromEntries(Object.entries(scope).map(([id, row]) => [id, [row.codec, row.trial]])), {
    original: ['deploy', 'deploy'], samePayloadPushdata4: ['deploy', 'bad-push'],
    oneBytePushdata1: ['deploy', 'bad-push'], truncated: ['rejected', 'bad-push'],
    extendedDestination: ['deploy', 'bad-token'],
  })
})

test('an optional origin signature must bind this precise deployment', async () => {
  const input = data.example('direct')
  input.confirmation = data.example('funded').confirmation
  assert.equal((await read(input)).refusal, 'bad-origin')
  delete input.confirmation
  assert.equal((await read(input)).continuity, 'verified')
})

test('swapping change and carrier breaks the original spend and creates no history', async () => {
  const input = data.example('funded')
  const tx = parseTransaction(input.transactions[0])
  assert.equal(tx.outputs.length, 2)
  input.transactions[0] = new Transaction(tx.version, tx.inputs, tx.outputs.reverse(), tx.lockTime).toHex()
  const result = await read(input)
  assert.equal(result.refusal, 'bad-spend')
  assert.equal(result.history.length, 0)
})

test('a substituted funding parent cannot stand in for an auxiliary coin', async () => {
  const input = data.example('funded')
  const parent = Object.keys(input.fundingTransactions)[0]
  input.fundingTransactions[parent] = input.transactions[0]
  assert.equal((await read(input)).refusal, 'bad-funding-parent')
})

test('the right evidence digest with a different recipient signature is refused', async () => {
  const input = data.bike()
  input.acceptances['bike-3'].signature = data.example('funded').acceptances['wallet-3'].signature
  const result = await read(input)
  assert.equal(result.refusal, 'bad-acceptance')
  assert.equal(result.checks.at(-1).acceptance, 'invalid')
})

test('funded review distinguishes the carrier from the fee and prices exactly', () => {
  // Pricing is tested separately from transaction and wallet signatures.
  const body = { format: 'dpp-1color@8', requestId: 'test', op: 'ISSUE', outputIndex: 0, feeLimitSatoshis: 3 }
  const terms = { changeScript: '76a914' + '00'.repeat(20) + '88ac', miningFee: { satoshis: 1, bytes: 1000 } }
  const trust = { feeLimitSatoshis: 3, feeTerms: { test: terms } }
  const effect = { satoshis: 1 }
  const review = { inputSatoshis: 4, feeSatoshis: 3, draftBytes: 2050, signedBytes: 2049,
    layout: { inputs: [{}], outputs: [effect] } }
  effect.satoshis = 2
  assert.throws(() => pricing(body, trust, review), /wrong-carrier/)
  effect.satoshis = 1
  // Same ratio. Multiplying first in binary64 would exceed the safe integer range.
  terms.miningFee = { satoshis: 5000000000000, bytes: 5000000000000000 }
  assert.equal(pricing(body, trust, review).feeSatoshis, 3)
})

test('a receipt with an extra instruction is outside the signed decision', async () => {
  const input = data.example('funded')
  input.acceptances['wallet-3'].instruction = 'retire'
  const result = await read(input)
  assert.equal(result.continuity, 'broken')
  assert.equal(result.history.length, 3)
  assert.equal(result.checks.at(-1).acceptance, 'invalid')
})

test('the appointment statement domain stays at version 6 for a funded transition', async () => {
  const input = data.example('delegated')
  const { history } = await read(input)
  const i = history.findIndex(record => record.body.grantDigest)
  assert.equal(i, 3)
  // Isolate the transition check. The original record signature still belongs
  // to version 6. Only the separate appointment statements are verified here.
  const action = structuredClone(history[i])
  action.body.format = 'dpp-1color@8'
  const step = {}
  await transition(action, history.slice(0, i), 8, input, step)
  assert.equal(step.delegation.grantDigest, action.body.grantDigest)
  action.body.timestamp = '2000-01-01T00:00:00.000Z'
  await assert.rejects(transition(action, history.slice(0, i), 8, input, {}), /invalid-grant-time/)
})

test('a disputed historical grant cannot justify the delegated correction', async () => {
  const input = data.example('delegated')
  const [status] = Object.values(input.delegationEvidence.statuses)
  status.statement.revokedAt = status.statement.asOf
  const result = await read(input)
  assert.equal(result.refusal, 'disputed-status')
  assert.equal(result.continuity, 'incomplete')
})

test('an unknown edition and same-length schema substitution fail independently', () => {
  const files = data.edition('lot', 1), pin = data.example('lot-approval')
  assert.equal(rice({ ...pin, profile: 'example-rice-lot@3' }, files).edition.reason, 'unknown-edition')
  files['mass.schema.json'][2] ^= 1
  assert.equal(rice(pin, files).edition.reason, 'artefact-digest-mismatch')
})

test('replaying an issue cannot create another origin or double-count a lot', async () => {
  const view = data.example('allocation/sequence')
  const rules = lot()
  const original = await allocation(view, rules)
  assert.equal(original.status, 'verified')
  view.evidence.branches.push(structuredClone(view.evidence.branches[0]))
  assert.deepEqual(await allocation(view, rules), original)
  view.pins[1].assetId = view.pins[0].assetId
  const duplicate = await allocation(view, rules)
  assert.equal(duplicate.reason, 'duplicate-or-invalid-pin')
  assert(!('availableGrams' in duplicate))
})

test('several planned lots can await issue without sharing a deployed asset or funding coin', async () => {
  const view = data.example('allocation/sequence')
  const planned = view.pins.filter(p => /\/(X2|D)$/.test(p.passportId))
  assert.equal(planned.length, 2)
  for (const p of planned) p.assetId = ''
  const withBranches = await allocation(view, lot())
  assert.equal(withBranches.reason, 'missing-origin')
  view.evidence.branches = view.evidence.branches.filter(b => !planned.some(p => p.passportId === b.passportId))
  const pending = await allocation(view, lot())
  assert.equal(pending.status, 'incomplete')
  assert.equal(pending.reason, 'missing-issue')
  assert(!('availableGrams' in pending))
  planned[1].funding.outpoint = planned[0].funding.outpoint
  assert.equal((await allocation(view, lot())).status, 'refused')
})

test('matching signed allocations from two peers count once and conflicting results stop reconciliation', async () => {
  const view = data.example('allocation/sequence')
  const rules = lot()
  const original = await allocation(view, rules)
  for (const key of ['approvals', 'receipts']) view.evidence[key].push(structuredClone(view.evidence[key][0]))
  assert.deepEqual(await allocation(view, rules), original)
  view.evidence.receipts.at(-1).result.confirmedAt = '2026-12-19T09:00:00.000Z'
  const disputed = await allocation(view, rules)
  assert.equal(disputed.reason, 'conflicting-result')
  assert(!('availableGrams' in disputed))
})

test('a missing signed result cannot release any mass', async () => {
  const view = data.example('allocation/sequence')
  view.evidence.receipts.pop()
  const result = await allocation(view, lot())
  assert.equal(result.reason, 'missing-result')
  assert(!('availableGrams' in result))
})

test('tampered, incomplete or looping pages cannot reconstruct a passport', async () => {
  const passportId = 'fixture'
  const row = n => ({ txid: String(n).repeat(64), previousTxid: n === 1 ? '' : String(n - 1).repeat(64), outputIndex: 0 })
  const page = (n, cursor) => ({ snapshotId: 'fixed', scope: { source: 'ls_dpp', query: { passportId } },
    items: [row(n)], pageSize: 1, completeForSnapshot: !cursor, truncated: !!cursor, nextCursor: cursor })
  const sequence = (...list) => pages({}, passportId, () => {}, 1, async () => list.shift())
  assert.deepEqual(await sequence(page(1, 'a'), page(2, null)), [row(1), row(2)])
  await assert.rejects(sequence(page(1, 'a'), page(2, 'a')), /repeated-cursor/)
  await assert.rejects(sequence(page(1, 'a'), { ...page(2, null), snapshotId: 'changed' }), /changed-snapshot/)
  await assert.rejects(sequence(page(1, 'a'), page(3, null)), /broken-history/)
  await assert.rejects(sequence(page(1, 'a'), page(1, null)), /broken-history/)
  await assert.rejects(sequence({ ...page(1, null), truncated: true }), /broken-page/)
  assert.throws(() => requiredRecord(new Map(), row(1).txid + ':0'), /missing-spent-history/)
})

test('no remote redirects, bad BEEF or unbounded clock readings', async () => {
  await assert.rejects(request({ url: 'http://127.0.0.1:123' }, '//example.org/'), /unexpected-origin/)
  await assert.rejects(verified([256], {}), /invalid-beef/)
  const routes = ['a', 'b'].map(origin => ({ origin, at: 0, observation: { height: 1 } }))
  assert.equal(agreement(routes, 0, NaN), 'stale')
  assert.equal(agreement(routes, -1, 60), 'stale')
  assert.equal(agreement(routes, 60, 60), 'agree')
  assert.equal(agreement(routes, 61, 60), 'stale')
})

test('a signed capture commitment can match the state while the original source remains missing', async () => {
  const kit = retained(data)
  delete kit.files['inspection/source.json']
  const report = await inspect(kit)
  assert.equal(report.checks.state, 'verified')
  assert.equal(report.checks.source, 'unknown')
  assert.equal(report.outcome, 'unknown')
  assert(!Object.hasOwn(report, 'disposition'))
})

test('portable transfer requires the original issue acceptance as well as the last receipt', async () => {
  const kit = retained(data)
  const { acceptances } = data.example('funded')
  const last = { 'wallet-3': acceptances['wallet-3'] }
  const partial = await handover(kit, last)
  assert.equal(partial.history, 'verified')
  assert.equal(partial.transfer, 'unknown')
  const changed = structuredClone(acceptances)
  changed['wallet-0'].signature = last['wallet-3'].signature
  const failed = await handover(kit, changed)
  assert.equal(failed.history, 'verified')
  assert.equal(failed.transfer, 'failed')
  assert.equal((await handover(kit, acceptances)).transfer, 'verified')
})

test('unlisted data and oversized media are refused before consulting the recipient', async () => {
  const kit = retained(data)
  const wallet = { getPublicKey: () => assert.fail('Unexpected wallet request') }
  for (const path of ['private/receipt.json', 'images/../grant.json', 'images/product-v2.webp']) {
    const files = { ...kit.files, [path]: Buffer.alloc(1) }
    await assert.rejects(handover({ ...kit, files }, {}, { wallet }), /unlisted-file/)
  }
  kit.files['images/product-v1.webp'] = Buffer.alloc(524289)
  await assert.rejects(handover(kit, {}, { wallet }), /package-limit/)
})

if (existsSync('../data/recipient.json')) {
  test('lost or unrelated recipient keys deny access even with permission and a valid grant', async () => {
    const grant = data.json('recipient'), kit = retained(data)
    const { acceptances } = data.example('funded')
    const unrelated = new ProtoWallet('anyone')
    let decryptions = 0
    unrelated.decrypt = async () => { decryptions++; throw new Error('Unexpected disclosure') }
    for (const wallet of [undefined, unrelated]) {
      const result = await handover(kit, acceptances, { grant, allowed: true, wallet })
      assert.equal(result.access, 'denied')
      assert.equal(result.delivery, 'incomplete')
    }
    for (const allowed of [false, undefined, 'unknown']) {
      const wallet = { getPublicKey: () => assert.fail('Unexpected wallet request') }
      assert.equal((await handover(kit, acceptances, { grant, allowed, wallet })).access, 'denied')
    }
    const permit = { ...grant.permit, validUntil: '2099-01-01T00:00:00.000Z' }
    await assert.rejects(handover(kit, acceptances, { grant: { ...grant, permit }, allowed: true, wallet: unrelated }),
      /bad-permit-signature/)
    assert.equal(decryptions, 0)
  })
}
