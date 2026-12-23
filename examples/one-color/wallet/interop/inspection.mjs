// The three signers are separate installations of the independent wallet.
// The reference credentials library consumes the signed claim and the
// reference attestation service pays for its own output.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { ProtoWallet, Transaction } from '@bsv/sdk'
import { buildEpcisLifecycleAnchors, epcisLifecycleClaimBytes } from '@bsv/dpp-credentials/epcis-lifecycle'
import { verifyInspection } from '../../../../packages/dpp-protocol/oneColor/inspection.ts'
import { identity } from '../../../../packages/dpp-protocol/test/oneColor/bicycle.ts'
import { time } from '../../../../packages/dpp-protocol/test/oneColor/walletJourney.ts'
import { eventId, inspected, service, separateSpend } from '../../../../packages/dpp-protocol/test/oneColor/inspection.ts'
import { approve, decline } from './editionFixtures.mjs'

export const hash = data => createHash('sha256').update(data).digest('hex')
export async function inspectionExchange(ctx) {
  const { device, trust, declaration, confirmation, sites, observe, receipts, holder, refuse, disposition, held } = ctx
  const observer = device('inspector'), exporter = device('exporter'), keeper = device('keeper')
  const roles = { eventId, anchoredBy: identity(service), exporter: await exporter('identity'),
    grantor: await keeper('identity'), observer: { identityKey: await observer('identity'),
      validFrom: time(1), validUntil: time(2) } }
  const config = { trust, confirmation, declaration, publicOnly: true, roles }
  const enrol = call => call('configure', config)
  const restart = async call => {
    await call('restart')
    await enrol(call)
  }
  const { exporter: writer, grantor, ...inspectionRoles } = roles
  const scope = { recordId: held.recordId, ...inspectionRoles }
  const inventory = { inspection: scope }
  const present = call => observe(1, '20', call, { inventory })
  const request = { eventId, eventTime: time(1, '15'), recordId: held.recordId,
    recordDigest: held.recordDigest, disposition }
  const sign = (change, decide) => observer('inspect-item', { ...request, ...change }, decide)
  const before = await holder('status')
  assert.deepEqual(held.holds, [held.recordId])
  await refuse('controller nominated as observer', observer('configure', { ...config, roles: {
    ...roles, observer: { ...roles.observer, identityKey: held.body.controller } } }), /invalid-evidence-roles/)
  for (const call of [observer, exporter, keeper]) await enrol(call)
  await present(keeper)
  await refuse('keeper signs inspection', keeper('inspect-item', request), /wrong-observer/)
  await present(observer)
  await refuse('other state', sign({ recordId: held.body.previous }), /wrong-inspection-state/)
  await refuse('changed state digest', sign({ recordDigest: held.body.previousDigest }), /wrong-inspection-state/)
  await refuse('later observation', sign({ eventTime: time(1, '21') }), /outside-appointment/)
  await refuse('before hold', sign({ eventTime: time(0, '59') }), /outside-appointment/)
  await refuse('different event', sign({ eventId: eventId + '/other' }), /wrong-inspection-event/)
  await refuse('unsupported disposition', sign({ disposition: 'released' }), /wrong-inspection-event/)
  await refuse('injected source digest', sign({ sourceDigest: held.recordDigest }), /wrong-inspection-state/)
  await refuse('declined observation', sign({}, decline), /declined/)
  await refuse('modified observation review', sign({}, () => ({ ...approve(), digest: '00'.repeat(32) })), /review-changed/)
  const signed = await sign({}, p => {
    assert.equal(p.role, 'observer')
    assert.equal(p.recordId, held.recordId)
    assert.deepEqual(p.holds, held.holds)
    assert.equal(p.relationship.statement.event.disposition, disposition)
    assert.equal(p.relationship.recordDigest, held.recordDigest)
    assert.equal(p.feeSatoshis, 0)
    return approve()
  })
  await observer('restart')
  await refuse('changed appointment after restart', observer('configure', { ...config,
    roles: { ...roles, observer: { ...roles.observer, validUntil: time(3) } } }), /changed-evidence-roles/)
  await enrol(observer)
  await present(observer)
  assert.deepEqual(await sign({}), signed)
  await refuse('contradictory decision', sign({ disposition: disposition === 'conformant' ? 'non_conformant' : 'conformant' }),
    /conflicting-decision/)
  await refuse('observer spends passport', observer('instruct', {}), /public-view-only/)

  const claim = JSON.parse(Buffer.from(signed.claim))
  assert.deepEqual(Buffer.from(epcisLifecycleClaimBytes(claim)), Buffer.from(signed.claim))
  const scripts = await buildEpcisLifecycleAnchors(claim, roles.anchoredBy, new ProtoWallet(service))
  assert.equal(scripts.length, 1)
  const { tx, cost } = await separateSpend(scripts[0], 'wallet inspection ' + disposition)
  assert.equal(tx.inputs.length, 1)
  assert(!sites.expected.some(raw => tx.inputs[0].sourceTXID === Transaction.fromHex(raw).id('hex')))
  assert.equal(tx.outputs[0].satoshis, 1)
  const pin = { ...scope, anchorPoint: tx.id('hex') + ':0' }
  inventory.inspection = pin
  const read = (data, policy = pin) => observe(1, '25', holder, { inventory: { inspection: policy } })
    .then(() => holder('inspection', data))
  const unanchored = await read(signed)
  assert.equal(unanchored.outcome, 'unknown')
  assert.equal(unanchored.checks.anchor, 'unknown')
  assert(!unanchored.disposition)
  await sites.claim('A', tx)
  await sites.start('B')
  await sites.sync('B', 'A')
  const first = await read(signed)
  await sites.stop('A')
  const heldAfter = await read(signed)
  assert.deepEqual(heldAfter, first)
  const { fundingTransactions, ...passport } = trust
  const reference = await verifyInspection({ transactions: sites.expected, fundingTransactions,
    acceptances: Object.fromEntries(receipts) }, passport, pin, { ...signed, anchor: tx.toHex(),
    proof: tx.merklePath.toHex() }, { headers: sites.headers })
  assert.deepEqual(heldAfter, reference)
  assert.equal(reference.outcome, 'verified')
  assert.equal(reference.disposition, disposition)
  assert.equal(Object.values(reference.checks).filter(c => c === 'verified').length, 10)

  const missing = await read({})
  assert.equal(missing.checks.anchor, 'verified')
  assert.equal(missing.outcome, 'unknown')
  const tests = {}
  async function checkCase(name, result, field, expected = 'failed') {
    const r = await result
    assert.equal(r.checks[field], expected, name)
    assert.equal(r.outcome, expected, name)
    assert(!Object.hasOwn(r, 'disposition'))
    tests[name] = { field, expected }
  }
  await checkCase('missing capture', read({ claim: signed.claim }), 'source', 'unknown')
  await checkCase('different capture', read({ ...signed, source: signed.claim }), 'source')
  await checkCase('missing appointment', read(signed, { ...pin, observer: undefined }), 'authority', 'unknown')
  await checkCase('expired appointment', read(signed, { ...pin,
    observer: { ...pin.observer, validUntil: claim.issuedAt } }), 'authority')
  await checkCase('other appointment', read(signed, { ...pin, observer: { ...pin.observer, identityKey: writer } }),
    'authority')
  await checkCase('other record', read(signed, { ...pin, recordId: held.body.previous }), 'state')
  await checkCase('other service', read(signed, { ...pin, anchoredBy: grantor }), 'anchor')
  // A second genuine claim about the same item must fail the first
  // anchor's commitment even with the second observer's own appointment.
  const alternate = await inspected({ disposition: disposition === 'conformant' ? 'non_conformant' : 'conformant' },
    { trust, states: (await sites.check()).report.history })
  const different = await read({ claim: alternate.evidence.claim, source: alternate.evidence.source },
    { ...pin, observer: alternate.policy.observer })
  for (const field of ['authority', 'state', 'signature', 'anchor']) assert.equal(different.checks[field], 'verified')
  await checkCase('different signed claim', different, 'commitment')
  const corrupt = structuredClone(signed)
  corrupt.claim[1] ^= 1
  await checkCase('damaged claim', read(corrupt), 'signature')
  await observe(2, '00', observer, { inventory })
  await refuse('appointment at expiry', sign({}), /outside-appointment/)
  const view = await holder('view')
  assert(view.current && view.point === held.recordId)
  assert.deepEqual(view.history.at(-1).holds, held.holds)
  assert.deepEqual(await holder('status'), before)
  assert.equal(sites.expected.length, 2)
  assert.equal(ctx.reviews.filter(r => r.operation === 'sign-inspection' && r.matchingReview &&
    r.answer === 'approve').length, 1)
  console.log('Reference verified the %s observation and the original hold after loss of A.', disposition)
  const inspection = { eventId, unanchored, missing, verified: reference, tests,
    claimBytes: signed.claim.length, sourceDigest: hash(signed.source), anchor: pin.anchorPoint,
    funding: cost, retainedHold: view.point }
  return {
    async deliver(transfer, sealed) {
      const { portableExchange } = await import('./portable.mjs')
      const result = await portableExchange({ ...ctx, exporter, keeper, restart, pin, signed, roles, hash, transfer, sealed, passport })
      return { inspection, ...result }
    },
  }
}
