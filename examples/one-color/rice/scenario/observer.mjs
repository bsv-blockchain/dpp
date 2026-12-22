// Installed with the independent reader. The exercise sends one audience's
// copy per request. This installation has no reference DPP libraries.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readBranch } from './reader.mjs'
import { epcis, inclusion, inspect } from './inspection.mjs'
import { rice } from './profiles.mjs'
import { allocation } from './pilot-allocation.mjs'
import { requireThat, sha } from './wire.mjs'

const data = name => readFileSync(new URL('./data/' + name, import.meta.url))
const validateEvent = epcis(data('epcis-json-schema-2.0.1.json'), data('epcis-context-2.0.1.jsonld'))
const pack = {
  profile: 'example-rice-handover@1',
  bindingDigest: '2bb51c48c79b26cb8e275015167cf88dee49fc7cc7b7ddd58d929c36d12711ea',
  accept(product, trust) {
    const { gtin, serialNumber, netMassKg } = product
    requireThat(Object.keys(product).sort().join(' ') === 'gtin id netMassKg serialNumber' &&
      gtin === '09529876000101' && serialNumber === 'DEMO-01' && netMassKg === 5, 'unexpected-product')
    const path = '/01/' + gtin + '/21/' + serialNumber
    requireThat(product.id === 'https://id.example' + path && trust.passportId === 'https://passports.example' + path &&
      trust.subject === 'item:' + gtin + '/' + serialNumber, 'wrong-label')
  },
}

async function check({ kind, view, files, pins, receipt }) {
  if (kind === 'lots') {
    const rule = rice(JSON.parse(data('allocation-approval.json')), files)
    return allocation(view, rule)
  }
  assert.equal(kind, 'pack')
  const { trust, confirmation, roots, pin, tip } = pins
  const dir = 'profiles/' + pack.profile + '/'
  assert.equal(sha(files[dir + 'binding.json']), pack.bindingDigest)
  const [schema] = JSON.parse(files[dir + 'binding.json']).artefacts
  assert.equal(sha(files[dir + schema.path]), schema.sha256)
  const history = { ...JSON.parse(files['history.json']), confirmation, acceptances: receipt }
  const read = await readBranch({ ...history, trust }, pack)
  assert(!read.refusal, read.refusal)
  assert.equal(read.continuity, receipt ? 'verified' : 'incomplete')
  assert.deepEqual(read.history.map(s => s.body.event?.changeReason ?? s.body.op), ['ISSUE', 'hold', 'release', 'TRANSFER'])
  assert.equal(read.history.at(-1).recordId, tip)
  const proofs = JSON.parse(files['proofs.json'])
  assert.equal(proofs.length, read.history.length)
  for (const [index, state] of read.history.entries()) {
    assert.equal(inclusion(state.recordId.slice(0, 64), proofs[index], roots), 'verified')
  }
  const result = await inspect({ history, passport: trust, pin, files, roots, rules: pack, validateEvent })
  return { inspection: result.outcome, claimSignature: result.checks.signature, source: result.checks.source,
    anchor: result.checks.anchor, commitment: result.checks.commitment, state: result.checks.state,
    acceptance: read.checks.at(-1).acceptance, tip, records: read.history.length,
    settlement: read.settlement, spendability: read.spendability }
}

process.once('message', async request => {
  try { process.send({ result: await check(request) }) }
  catch (error) { process.send({ error: error.message }) }
})
