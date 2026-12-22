// Offline example. Real readers must obtain publisher approval independently.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openLotProfile } from '@bsv/dpp-protocol/one-color/lot'

const file = path => readFileSync(new URL(path, import.meta.url))
const approval = JSON.parse(file('lot-approval.json'))
const { trust, transactions, acceptances, confirmation, fundingTransactions } = JSON.parse(file('lot.json'))
const dir = 'profiles/example-rice-lot@1/'
const paths = ['profiles/profile-bundle.json',
  ...['binding.json', 'product.schema.json', 'mass.schema.json', 'vectors.json'].map(name => dir + name)]
const files = new Map(paths.map(path => [path, file('lot/' + path)]))
const reader = await openLotProfile(approval, files)
assert.equal(reader.edition.status, 'verified')
const { assetId, ...offer } = trust
assert.equal(reader.verifyOrigin(transactions[0], offer, confirmation), assetId)
const report = reader.read(transactions, trust, acceptances, fundingTransactions)
assert.equal(report.continuity, 'verified')
assert.deepEqual(report.history.map(s => s.body.status), ['active', 'inactive', 'active', 'active', 'archived'])
assert.deepEqual(report.history.map(s => s.body.units), [1, 1, 1, 1, 0])
assert(report.history.every(s => s.body.subject === 'lot:01:09529876000101|10:LOT-26A'))
const undisclosed = reader.read(transactions, trust, {}, fundingTransactions)
assert.equal(undisclosed.continuity, 'incomplete')
assert.deepEqual(undisclosed.history, report.history)

const missing = new Map(files)
missing.delete(dir + 'mass.schema.json')
const unresolved = await openLotProfile(approval, missing)
const partial = unresolved.read(transactions, trust, acceptances, fundingTransactions)
assert.equal(partial.continuity, 'incomplete')
assert.equal(partial.refusal, 'artefact-unavailable')
assert.equal(partial.history.length, 0)
const summary = {
  subject: trust.subject, edition: report.edition, history: report.history.map(s => s.body.op),
  continuity: report.continuity, missingDependency: partial.edition,
  settlement: report.settlement, spendability: report.spendability,
}
console.log(JSON.stringify(process.argv.includes('--report') ? report : summary, null, 2))
