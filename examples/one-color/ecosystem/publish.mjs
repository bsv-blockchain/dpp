// Runs in an isolated installation of the independent reader. The trust
// inputs come from the pinned handover, never from the submitting operator.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MerklePath } from '@bsv/sdk'
import { inputs } from './cases.mjs'
import { handover } from './handover.mjs'
import { inclusion, retained } from './inspection.mjs'
import { readBranch } from './reader.mjs'
import { rice } from './profiles.mjs'
import { parseTransaction, sha } from './wire.mjs'

const [incoming, output] = process.argv.slice(2)
const data = inputs('../package')
const ids = new Map([['bicycle', 'funded'], ['model', 'model'], ['rice', 'lot'], ['managed', 'managed']])
const external = rice(data.example('lot-approval'), data.edition('lot', 1))

async function verify(cut, source) {
  const kit = retained(data)
  const { files, policy } = kit
  const anchorId = parseTransaction(source.anchor).id('hex')
  assert.equal(anchorId + ':0', policy.inspection.anchorPoint)
  assert.equal(inclusion(anchorId, source.anchorProof, source.roots), 'verified')
  files['inspection/anchor.hex'] = Buffer.from(source.anchor)
  files['inspection/anchor.proof'] = Buffer.from(source.anchorProof)
  const document = await handover(kit)
  assert.equal(document.inspection.outcome, 'verified')
  assert.equal(document.requiredFiles, 'verified')
  assert.equal(document.access, 'unavailable')
  assert.deepEqual(source.branches.map(row => row.id), [...ids.keys()])
  const passports = []
  const roots = {}
  for (const branch of source.branches) {
    const { id, transactions, proofs, confirmation, trust, fundingTransactions, localUnit } = branch
    const expected = data.example(ids.get(id))
    assert.deepEqual(trust, expected.trust)
    assert.deepEqual(fundingTransactions, expected.fundingTransactions ?? {})
    assert.equal(confirmation, expected.confirmation)
    const full = cut === 'retired' || id === 'managed'
    const expectedHistory = full ? expected.transactions : expected.transactions.slice(0, -1)
    assert.deepEqual(transactions, expectedHistory)
    assert.equal(proofs.length, transactions.length)
    const report = await readBranch({ transactions, confirmation, trust: expected.trust, fundingTransactions },
      id === 'rice' ? external : data.generalRules)
    assert.equal(report.refusal, undefined)
    assert.equal(report.history.length, transactions.length)
    const states = report.history.map(({ body, recordId, recordDigest, holds }, i) => {
      const { op, status, timestamp, event, outputIndex } = body
      const txid = parseTransaction(transactions[i]).id('hex')
      assert.equal(recordId, txid + ':' + outputIndex)
      assert.equal(inclusion(txid, proofs[i], source.roots), 'verified')
      const { blockHeight } = MerklePath.fromHex(proofs[i])
      assert(!roots[blockHeight] || roots[blockHeight] === source.roots[blockHeight])
      roots[blockHeight] = source.roots[blockHeight]
      return { recordId, recordDigest, op, status, timestamp, reason: event?.changeReason ?? null,
        holds: holds.length, height: blockHeight }
    })
    const tip = states.at(-1)
    assert.equal(localUnit, tip.op === 'RETIRE' ? null : tip.recordId)
    if (id === 'bicycle') assert.equal(states[3].recordId, policy.transfer)
    const body = report.history.at(-1).body
    const product = JSON.parse(body.publicJSON)
    const scan = id === 'rice' ? '/01/' + product.gtin + '/10/' + product.lotNumber : trust.passportId
    if (id === 'rice') assert.equal(new URL(trust.passportId).pathname, scan)
    passports.push({ id, scan, passportId: trust.passportId, assetId: trust.assetId, subject: trust.subject,
      profile: body.profile, product, states, localUnit, continuity: report.continuity, settlement: 'unknown',
      spendability: 'unknown', current: 'unknown', access: 'public-only',
      evidence: { transactions, proofs, fundingTransactions, confirmation, trust } })
  }
  const evidence = Object.fromEntries(Object.entries(files).map(([name, blob]) => [name, blob.toString('base64')]))
  return { format: 'dpp-1color-demo@1', network: 'test', synthetic: true, checkpoint: cut, passports, roots,
    handover: { report: document, files: evidence } }
}

for (const cut of ['transfer', 'retired']) {
  const submission = JSON.parse(readFileSync(join(incoming, cut + '.json')))
  const verified = await verify(cut, submission)
  const text = JSON.stringify(verified) + '\n'
  assert(!/"(?:acceptances|recipient|grant|ciphertext|secret|signingKey|privateKey|submitToken|proofToken)":/.test(text))
  writeFileSync(join(output, cut + '.json'), text, { flag: 'wx' })
  console.log(cut, sha(text), verified.passports.reduce((sum, p) => sum + p.states.length, 0), 'records')
}
