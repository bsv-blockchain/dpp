// Count real six-lot material first. The larger runs serialise discovery
// documents only. They create neither assets nor provider instances.
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { materials } from './peers.mjs'
import { rice } from './profiles.mjs'
import { readBranch } from './reader.mjs'
import { contracts } from './remote.mjs'
import { sha } from './wire.mjs'

const bytes = object => Buffer.byteLength(JSON.stringify(object))
const total = numbers => numbers.reduce((a, b) => a + b, 0)

export function advertising(count, validate) {
  const start = performance.now()
  let documents = 0, documentBytes = 0, largestBytes = 0, names = 0
  for (let i = 0; i < count; i += 64) {
    const assets = Array.from({ length: Math.min(count - i, 64) }, (_, offset) =>
      sha('synthetic-discovery-' + (i + offset)) + '_0').sort()
    const body = { version: 'dpp-1color-overlay@1', network: 'test', role: 'colour',
      coverage: sha(JSON.stringify(assets)), profiles: [], topics: ['tm_color', ...assets.map(id => 'tm_color_' + id)],
      services: assets.map(id => 'ls_color_' + id), selectors: ['color-admission', 'color-spendability'],
      history: 'asset-log', sync: 'replay' }
    validate('capabilities', body)
    const size = bytes(body)
    documents++
    names += body.services.length
    documentBytes += size
    largestBytes = Math.max(largestBytes, size)
  }
  assert.equal(names, count)
  return { assets: count, documents, uniqueTopics: count + 1, services: count, documentBytes, largestBytes,
    generateValidateSerialiseMs: +(performance.now() - start).toFixed(2) }
}

export async function capacity(data) {
  const { view, settings, txs, anchor } = materials(data)
  const profile = rice(settings.approval, data.edition('allocation', 2))
  const fees = []
  for (const branch of view.evidence.branches) {
    const trust = settings.pins.find(p => p.passportId === branch.passportId)
    const result = await readBranch({ ...branch, trust, relationship: 'dpp-allocation@1' }, profile)
    assert.equal(result.continuity, 'verified')
    for (const { txid, funding } of result.checks) {
      const { beef, path } = txs.get(txid)
      fees.push({ txid, signedBytes: funding.signedBytes, feeSatoshis: funding.feeSatoshis,
        submittedBeefBytes: beef.length, lateProofBytes: path ? path.length / 2 : 0 })
    }
  }
  const { approvals, receipts } = view.evidence
  const sample = { assets: settings.pins.length, transactions: fees.length,
    signedBytes: total(fees.map(x => x.signedBytes)), feeSatoshis: total(fees.map(x => x.feeSatoshis)),
    submittedBeefBytes: total(fees.map(x => x.submittedBeefBytes)), lateProofBytes: total(fees.map(x => x.lateProofBytes)),
    jointEvidenceJsonBytes: bytes({ approvals, receipts }), separateInspectionAnchorBeefBytes: anchor.beef.length }
  const validate = contracts(data)
  const models = [1000, 100000].map(count => {
    const scale = field => Math.ceil(sample[field] * count / sample.assets)
    return { discovery: advertising(count, validate), projectedAtFixtureMix: {
      signedBytes: scale('signedBytes'), feeSatoshis: scale('feeSatoshis'),
      submittedBeefBytes: scale('submittedBeefBytes'), jointEvidenceJsonBytes: scale('jointEvidenceJsonBytes') } }
  })
  return { sample, fees, models, operatingCost: 'unmeasured', liveFees: 'unmeasured' }
}
