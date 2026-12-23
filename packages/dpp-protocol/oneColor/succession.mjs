// Fictional pins supplied separately from the signed documents for this trial.
// In deployment obtain the pins and expected event inventory independently.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { allocationDigest, openAllocationProfile, reviewComponents, reviewGeneralReplacements } from '@bsv/dpp-protocol/one-color/succession'

const bytes = name => readFileSync(new URL('./' + name, import.meta.url))
const json = name => JSON.parse(bytes(name + '.json'))
const mode = process.argv[2] ?? 'sequence'
const root = 'allocation/'
const output = value => console.log(JSON.stringify(value, null, 2))

if (mode === 'components') {
  const { policy, histories, changes } = json(root + 'assembly')
  output(reviewComponents(policy, histories, changes))
} else if (mode === 'replacement') {
  const trust = json('replacement-trust'), evidence = json('replacement-evidence')
  const [complete] = reviewGeneralReplacements([{ trust, evidence }])
  const [partial] = reviewGeneralReplacements([{ trust, evidence: { ...evidence, source: evidence.source.slice(0, 2) } }])
  assert.equal(complete.status, 'verified')
  assert.equal(partial.reason, 'missing-closure')
  output({ status: complete.status, source: complete.source.history.at(-1).link,
    successor: complete.successor.history[0].link, missing: partial.reason })
} else {
  assert(['sequence', 'interrupted', 'combined', 'partial', 'imbalance'].includes(mode), 'Unknown example')
  const approval = json(root + 'approval')
  const dir = 'profiles/example-rice-lot@2/'
  const files = new Map([
    ['profiles/profile-bundle.json', bytes(root + 'profiles/profile-bundle.json')],
    [dir + 'binding.json', bytes(root + dir + 'binding.json')],
  ])
  for (const name of ['product.schema.json', 'mass.schema.json', 'vectors.json']) {
    files.set(dir + name, bytes(root + dir + name))
  }
  const reader = await openAllocationProfile(approval, files)
  const view = json(root + (['combined', 'partial'].includes(mode) ? mode : 'sequence'))
  if (mode === 'interrupted') {
    // Keep exactly the observed prefix after X1. M is held and the final
    // result receipt and two deployments are still missing.
    const { branches, receipts } = view.evidence
    const batch = branches.find(b => b.passportId.endsWith('/M'))
    batch.transactions.pop()
    view.evidence.branches = branches.filter(b => !b.passportId.endsWith('/D') && !b.passportId.endsWith('/X2'))
    receipts.pop()
  }
  if (mode === 'imbalance') view.evidence.approvals[1].plan.lossGrams += 1000
  if (process.argv[3]) {
    const start = view.pins.find(p => '--from=' + p.passportId.split('/').at(-1) === process.argv[3])
    assert(start, 'Unknown starting lot')
    const { branches, approvals, receipts } = view.evidence
    output(await reader.discover(start.passportId, view.pins, {
      async branches(id) { return branches.filter(b => b.passportId === id) },
      async documents(digest) {
        return {
          approvals: approvals.filter(a => allocationDigest(a) === digest),
          receipts: receipts.filter(r => r.result.approval === digest),
        }
      },
    }))
  } else output(reader.review(view))
}
