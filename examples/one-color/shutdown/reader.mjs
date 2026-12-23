// Installed in the separate reader directory. Only the public classes,
// independently pinned settings and approved read endpoints enter this process.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { general } from './profiles.mjs'
import { readBranch } from './reader.mjs'
import { epcis, inspect, inclusion } from './inspection.mjs'
import { handover, photo } from './handover.mjs'
import { contracts, outputs, readHistories, requiredRecord, tracker } from './remote.mjs'

const input = name => readFileSync(new URL('./data/' + name, import.meta.url))
const rules = general(input('general.json'), input('public.schema.json'))
const validateEvent = epcis(input('epcis-json-schema-2.0.1.json'), input('epcis-context-2.0.1.jsonld'))
const validate = contracts({ json: name => JSON.parse(input(name + '.json')) })

async function run({ trial, files, trust, pin, roots, tip, peer, policy }) {
  const get = name => JSON.parse(files[name])
  const history = get('history.json'), proofs = get('proofs.json')
  assert.deepEqual(Object.keys(history), ['transactions'])
  assert(files['profiles/general.json'].equals(input('general.json')))
  assert(files['profiles/public.schema.json'].equals(input('public.schema.json')))
  const authority = get('authority.json')
  assert.equal(authority.issuer, trust.issuer)
  assert.deepEqual(get('policies.json'), { trust, pin })
  const reviewed = await readBranch({ trust, ...history, confirmation: authority.confirmation }, rules)
  assert(!reviewed.refusal && reviewed.history.length === history.transactions.length)
  assert.equal(reviewed.history.at(-1).recordId, tip)
  assert.equal(reviewed.history[0].recordId.replace(':', '_'), trust.assetId)
  const last = reviewed.history.at(-1)
  assert.deepEqual(get('status.json'), { trial, recordId: tip, status: last.body.status, anchor: pin.anchorPoint })
  if (!policy) assert.deepEqual(get('snapshot.json'), { tip, points: reviewed.history.map(s => s.recordId) })
  assert.equal(proofs.length, reviewed.history.length)
  for (const [i, state] of reviewed.history.entries()) {
    assert.equal(inclusion(state.recordId.split(':')[0], proofs[i], roots), 'verified')
  }
  const kit = { history, passport: trust, pin, files, roots, rules, validateEvent }
  const claim = await inspect(kit)
  const product = photo(files['images/product-v1.webp']) ? 'verified' : 'missing'
  const optional = photo(files['images/promotion.webp']) ? 'verified' : 'unavailable'
  if (policy) {
    const { ['authority.json']: authorityFile, ['status.json']: observation, ['policies.json']: settings, ...pack } = files
    assert(authorityFile && observation && settings)
    const report = await handover({ ...kit, files: pack, policy, verifiedAt: policy.cutoff })
    assert.equal(report.access, 'unavailable')
    assert.equal(report.current, 'unknown')
    assert.equal(report.spendability, 'unknown')
  }
  let observed = null, next = [], anchor = 'offline'
  if (peer) {
    const chain = { height: 900100, roots }
    const view = await readHistories(peer, [trust], rules, chain, validate, {}, true)
    const current = view.branches[0].transactions
    assert.deepEqual(current.slice(0, history.transactions.length), history.transactions, 'Different retained branch')
    assert(view.recovered[0].heights.every(Number.isSafeInteger))
    const evidence = await outputs(peer.passport, 'ls_attestation', { subject: trust.passportId }, tracker(chain))
    const tx = requiredRecord(evidence, pin.anchorPoint)
    assert.equal(tx.toHex(), files['inspection/anchor.hex'].toString())
    assert.equal(tx.merklePath?.toHex(), files['inspection/anchor.proof'].toString())
    anchor = 'verified'
    const all = view.readings[0].history.map(s => s.recordId)
    next = all.slice(history.transactions.length)
    observed = all.at(-1)
    assert.deepEqual(view.recovered[0].spendable, [observed])
  }
  return { records: reviewed.history.length, tip, observed, uncovered: next, anchor, product, optional,
    publicHistory: 'verified', inclusion: 'verified', inspection: claim.outcome,
    privateAcceptance: 'undisclosed', access: 'unavailable', freshness: peer ? 'single-source' : 'unknown',
    settlement: 'unknown', globalSpendability: 'unknown' }
}
process.once('message', async input => {
  try { process.send({ result: await run(input) }) }
  catch (error) { process.send({ error: error.message }) }
})
