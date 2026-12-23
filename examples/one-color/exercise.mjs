// Run only inside the temporary consumer. Inputs come from the handover and
// all readers and services resolve through installed package exports.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { PrivateKey, ProtoWallet, Transaction } from '@bsv/sdk'
import { OneColor, readOneColorAttributes } from '@bsv/templates'
import { readGeneralPassport } from '@bsv/dpp-protocol/one-color'
import { openLotProfile } from '@bsv/dpp-protocol/one-color/lot'
import { recoverHandover, verifyInspection } from '@bsv/dpp-protocol/one-color/portable'
import { reviewGeneralReplacements } from '@bsv/dpp-protocol/one-color/succession'
import { retainedCopy } from './example/handover.mjs'
import { editionFiles, json, open, sample } from './inputs.mjs'
import { recover } from './recovery.mjs'

const ajv = new Ajv2020({ strict: true, ownProperties: true })
addFormats(ajv)
const checks = new Map()
function validate(name, value) {
  if (!checks.has(name)) checks.set(name, ajv.compile(json('schemas/' + name + '.schema.json')))
  const check = checks.get(name)
  assert(check(value), name + ' ' + ajv.errorsText(check.errors))
}
mkdirSync('observed')
const results = {}
function record(id, schema, report, expected) {
  assert(!Object.hasOwn(results, id), id)
  const encoded = JSON.stringify(report, null, 2) + '\n'
  assert(!encoded.includes('Withheld test value'), 'private value in ' + id)
  const value = JSON.parse(encoded)
  validate(schema, value)
  for (const [key, field] of Object.entries(expected)) assert.deepEqual(value[key], field, id + '.' + key)
  results[id] = { schema, expected }
  writeFileSync('observed/' + id + '.json', encoded, { flag: 'wx' })
  return report
}
function cli(...args) {
  return execFileSync(process.execPath, args, { encoding: 'utf8' })
}

for (const version of [1, 2]) {
  const output = cli('examples/verify-passport.mjs', '--fixture', '--version=' + version, '--report')
  assert(output.includes('Fixture chain (record version ' + version + ')'))
  assert(output.includes('Inclusion across the chain: pending'))
  const { cases } = json('fixtures/evidence-v' + version + '.json')
  const checked = [], skipped = []
  for (const c of cases) {
    if (c.skip) skipped.push(c.id)
    else {
      assert(output.includes(c.id + ': this verifier\'s report is the pinned one'), c.id)
      checked.push(c.id)
    }
  }
  record('historical-v' + version, 'historical-report', {
    reportVersion: 'historical-exercise@1', version, matched: checked, skipped, inclusion: 'pending',
  }, { version, inclusion: 'pending' })
}

const txs = sample('transactions'), trust = sample('trust'), acceptances = { 'bike-3': sample('acceptance') }
function general(name, { transactions, trust, acceptances, delegationEvidence, fundingTransactions }, outcome) {
  validate('expectations', trust)
  const report = readGeneralPassport(transactions, trust, acceptances, delegationEvidence, fundingTransactions)
  assert.equal(report.spendability, 'unknown')
  assert.equal(report.settlement, 'unknown')
  return record(name, 'general-report', report, outcome)
}
const bike = { transactions: txs, trust, acceptances }
const complete = general('bicycle', bike, { continuity: 'verified' })
assert.deepEqual(complete.history.map(s => s.body.status), ['active', 'inactive', 'active', 'active', 'archived'])
const hidden = general('bicycle-public', { ...bike, acceptances: {} }, { continuity: 'incomplete' })
assert.equal(hidden.checks[3].acceptance, 'undisclosed')
assert.deepEqual(hidden.history, complete.history)

// Decode the native scripts independently of DPP. The final receipt carries no token.
const outputs = complete.history.map(({ body }, i) => {
  const { lockingScript } = Transaction.fromHex(txs[i]).outputs[body.outputIndex]
  const index = body.outputIndex
  if (body.op === 'RETIRE') {
    assert.throws(() => OneColor.decode(lockingScript))
    return { index, role: 'receipt', units: 0 }
  }
  const token = OneColor.decode(lockingScript)
  assert.equal(token.amount, 1n)
  assert.equal(token.role, i ? 'value' : 'deploy')
  const assetId = i ? OneColor.tokenIdToString(token.tokenId) : Transaction.fromHex(txs[i]).id('hex') + '_' + index
  assert.equal(assetId, trust.assetId)
  const fields = readOneColorAttributes(token.payload)
  assert.equal(fields.ext.status, 'valid')
  assert.equal(fields.req.status, i ? 'absent' : 'valid')
  return { index, role: token.role, units: Number(token.amount), assetId }
})
const branches = { ...sample('branches'), ...json('fixtures/signed-alternatives.json') }
const alternatives = Object.entries(branches).map(([branch, raw]) => {
  const { outputs } = Transaction.fromHex(raw)
  if (branch === 'accidentalBurn') {
    for (const out of outputs) assert.throws(() => OneColor.decode(out.lockingScript))
    return { branch, role: 'absent', units: 0, payload: 'none' }
  }
  const token = OneColor.decode(outputs[1].lockingScript)
  assert.equal(OneColor.tokenIdToString(token.tokenId), trust.assetId)
  assert.equal(token.amount, branch === 'mintAuthority' ? 0n : branch === 'extraUnit' ? 2n : 1n)
  const payload = token.payload ? readOneColorAttributes(token.payload).payload : 'none'
  assert.equal(payload, branch === 'tokenOnly' ? 'none' : branch === 'malformedPayload' ? 'opaque' : 'map')
  return { branch, role: token.role, units: Number(token.amount), payload }
})
record('brc-162', 'codec-report', { reportVersion: 'codec-exercise@1', outputs, alternatives },
  { reportVersion: 'codec-exercise@1' })

const refusals = {
  tokenOnly: 'missing-record', differentItem: 'wrong-subject', accidentalBurn: 'unexpected-spend',
  malformedPayload: 'bad-payload', extraUnit: 'bad-token', mintAuthority: 'bad-token',
  unsupportedVersion: 'unsupported-format', unsupportedEdition: 'untrusted-edition',
  unauthorisedActor: 'unauthorised-actor', badPublisher: 'bad-publisher-signature', privateField: 'bad-product',
}
assert.deepEqual(Object.keys(branches).sort(), Object.keys(refusals).sort())
for (const [key, refusal] of Object.entries(refusals)) {
  const transactions = [...txs.slice(0, key === 'accidentalBurn' ? 4 : 1), branches[key]]
  general('branch-' + key, { ...bike, transactions }, { refusal })
}
general('wrong-origin', { ...bike, trust: { ...trust, assetId: '0'.repeat(64) + '_0' } }, { refusal: 'wrong-origin' })
general('post-retirement', { ...bike, transactions: [...txs, txs.at(-1)] }, { refusal: 'after-retirement' })
general('trailing-byte', { ...bike, transactions: [txs[0] + '00'] }, { refusal: 'bad-transaction' })

const good = {}
for (const id of ['correction', 'findings', 'direct', 'managed', 'delegated', 'exceptional-transfer', 'funded', 'model']) {
  good[id] = general(id, sample(id), { continuity: 'verified' })
}
const exceptional = good['exceptional-transfer'].history
assert.deepEqual(exceptional[5].holds, exceptional[4].holds)
assert(exceptional[5].holds.length)
assert.equal(good.model.history[2].correction.target, good.model.history[0].recordId)
assert.equal(good.model.history[5].body.units, 0)
const managed = sample('managed'), recovery = sample('exceptional-transfer')
delete managed.trust.initialHolder
delete recovery.trust.recoveryAuthority
general('wrong-custody', managed, { refusal: 'wrong-custody' })
general('untrusted-recovery', recovery, { continuity: 'incomplete' })
general('missing-delegation', { ...sample('delegated'), delegationEvidence: undefined }, { continuity: 'incomplete' })
general('missing-funding', { ...sample('funded'), fundingTransactions: undefined }, { refusal: 'missing-funding-parent' })

const pins = sample('replacement-trust'), evidence = sample('replacement-evidence')
for (const reason of [null, 'missing-closure', 'missing-approval']) {
  const candidate = structuredClone(evidence)
  if (reason === 'missing-closure') candidate.source.pop()
  if (reason === 'missing-approval') delete candidate.approval
  const [result] = reviewGeneralReplacements([{ trust: pins, evidence: candidate }])
  const { source, successor, status } = result
  const report = { reportVersion: 'replacement-exercise@1', status, reason: result.reason ?? null }
  if (!reason) {
    const closure = source.history.at(-1), issue = successor.history[0]
    assert.equal(closure.link.digest, issue.link.digest)
    assert.equal(closure.link.successor.passportId, pins.successor.passportId)
    assert.equal(closure.link.successor.recordId, issue.recordId)
    assert.equal(issue.link.source.passportId, pins.source.passportId)
    assert.equal(issue.link.source.recordId, source.history.at(-2).recordId)
    assert.equal(closure.link.target, issue.link.source.recordId)
    Object.assign(report, { source: issue.link.source, successor: closure.link.successor,
      closure: closure.recordId, digest: closure.link.digest })
  }
  record(reason ?? 'replacement', 'replacement-report', report, { status: reason ? 'incomplete' : 'verified', reason })
}

const alternative = { ...evidence, source: [...evidence.source.slice(0, -1), json('fixtures/replacement-spend.json')] }
const [proposal, spend] = reviewGeneralReplacements([evidence, alternative].map(evidence => ({ trust: pins, evidence })))
record('replacement-fork', 'replacement-report', {
  reportVersion: 'replacement-exercise@1', status: proposal.status, reason: proposal.reason,
  alternative: spend.reason, successorContinuity: proposal.successor.continuity,
}, { status: 'refused', reason: 'competing-replacement' })

const lot = sample('lot')
validate('lot-expectations', lot.trust)
for (const which of ['approved', 'missing', 'retired', 'changed']) {
  const approval = sample('lot-approval')
  const files = editionFiles('lot', 1)
  const mass = 'profiles/example-rice-lot@1/mass.schema.json'
  if (which === 'retired') approval.state = 'retired'
  if (which === 'missing') files.delete(mass)
  if (which === 'changed') files.set(mass, Buffer.concat([files.get(mass), Buffer.from(' ')]))
  validate('lot-approval', approval)
  validate('lot-binding', JSON.parse(files.get('profiles/example-rice-lot@1/binding.json')))
  const reader = await openLotProfile(approval, files)
  const report = reader.read(lot.transactions, lot.trust, lot.acceptances, lot.fundingTransactions)
  assert.equal(reader.edition.status, { approved: 'verified', missing: 'unknown', retired: 'unknown', changed: 'failed' }[which])
  if (which === 'approved') {
    const { assetId, ...offer } = lot.trust
    assert.equal(reader.verifyOrigin(lot.transactions[0], offer, lot.confirmation), assetId)
  } else assert.equal(report.history.length, 0)
  const failure = { missing: 'artefact-unavailable', retired: 'profile-retired', changed: 'artefact-length-mismatch' }
  record('lot-' + which, 'lot-report', report,
    which === 'approved' ? { continuity: 'verified' } : { refusal: failure[which] })
}

const sequence = sample('allocation/sequence')
for (const pin of sequence.pins) validate('allocation-expectations', pin)
validate('allocation-binding', sample('allocation/profiles/example-rice-lot@2/binding'))
const succession = (...args) => JSON.parse(cli('example/succession.mjs', ...args))
const mass = { status: 'verified', availableGrams: 2700000, lossGrams: 300000 }
for (const mode of ['sequence', 'combined', 'partial', 'interrupted', 'imbalance']) {
  const report = succession(mode)
  const expected = {
    sequence: mass, combined: mass, partial: { status: 'verified' },
    interrupted: { status: 'incomplete', reason: 'missing-issue' },
    imbalance: { status: 'refused', reason: 'mass-imbalance' },
  }
  record('allocation-' + mode, 'allocation-report', report, expected[mode])
  if (mode === 'sequence') {
    for (const start of ['A', 'X1']) assert.deepEqual(succession(mode, '--from=' + start), report)
  }
  if (mode === 'partial') assert.equal(report.lots.find(l => l.passportId.endsWith('/A')).availableGrams, 400000)
  if (report.status !== 'verified') assert.equal(report.availableGrams, undefined)
}
const competing = structuredClone(sequence)
const branch = structuredClone(competing.evidence.branches.find(b => b.passportId.endsWith('/A')))
branch.transactions.pop()
competing.evidence.branches.push(branch)
record('allocation-conflict', 'allocation-report', (await open()).review(competing),
  { status: 'refused', reason: 'competing-history' })
record('components', 'component-report', succession('components'), { status: 'verified' })

const { files, policy, options } = retainedCopy()
validate('evidence-package', JSON.parse(files.get('manifest.json')))
const history = JSON.parse(files.get('history.json'))
const inspection = {
  claim: files.get('inspection/claim.json'), source: files.get('inspection/source.json'),
  anchor: files.get('inspection/anchor.hex').toString(), proof: files.get('inspection/anchor.proof').toString(),
}
const [issue, held, released] = good.funded.history
assert.equal(held.recordId, policy.inspection.recordId)
assert(held.holds.length && !issue.holds.length && !released.holds.length)
async function inspect(id, outcome, evidence = inspection, pin = policy.inspection, verifier = options) {
  const report = await verifyInspection(history, policy.passport, pin, evidence, verifier)
  return record('inspection-' + id, 'inspection-report', report, { outcome })
}
const claim = await inspect('held', 'verified')
assert.equal(claim.recordId, held.recordId)
const wrong = await inspect('wrong-state', 'failed', inspection, { ...policy.inspection, recordId: released.recordId })
assert.deepEqual([wrong.checks.subject, wrong.checks.signature, wrong.checks.state], ['verified', 'verified', 'failed'])
await inspect('missing', 'unknown', { ...inspection, claim: undefined })
await inspect('untrusted', 'unknown', inspection, { ...policy.inspection, observer: undefined })
await inspect('no-headers', 'unknown', inspection, policy.inspection, {})
await inspect('withdrawn', 'failed', inspection, policy.inspection, {
  headers: { ...options.headers, isValidRootForHeight: async () => false },
})

async function handover(name, expected, retained, additional = {}) {
  const { report, document } = await recoverHandover(retained, policy, { ...options, ...additional })
  if (expected.delivery === 'complete') {
    const digest = data => createHash('sha256').update(data).digest('hex')
    assert.equal(document.photo.length, 123154)
    assert.equal(digest(document.note), '009730f8e55a075610d98c4eeaabb9dbea2a6599d86b961697fb56fe315fd462')
    assert.equal(digest(document.photo), '33f25d89654846fed6c5664f1853cf173f4f5185ab7be526859092233b021c0d')
    assert(!JSON.stringify(report).includes(document.note))
    assert(!JSON.stringify(report).includes(Buffer.from(document.photo).toString('base64')))
  } else assert(!document)
  return record(name, 'handover-report', report, expected)
}
const retained = await handover('public', { delivery: 'incomplete', access: 'unavailable' }, files)
assert.deepEqual(retained.inspection, claim)
const missing = new Map(files), changed = new Map(files)
missing.delete('images/product-v1.webp')
changed.set('images/product-v1.webp', files.get('images/promotion.webp'))
await handover('missing-image', { delivery: 'incomplete', requiredFiles: 'unknown' }, missing)
await handover('substituted-image', { delivery: 'incomplete', requiredFiles: 'failed' }, changed)

if (process.argv[2]) {
  // Published synthetic recipient identity. Never fund it or use it for real data.
  const wallet = new ProtoWallet(PrivateKey.fromHex('12'.repeat(32)))
  const grant = JSON.parse(readFileSync(process.argv[2]))
  const receipt = decision => ({
    acceptances: sample('funded').acceptances, recipient: { grant, wallet, entitled: async () => decision },
  })
  const granted = { delivery: 'complete', access: 'granted' }
  await handover('recipient-allowed', granted, files, receipt('allow'))
  await handover('recipient-denied', { delivery: 'incomplete', access: 'denied' }, files, receipt('deny'))
  const smaller = new Map(files)
  smaller.delete('images/promotion.webp')
  await handover('recipient-optional-absent', granted, smaller, receipt('allow'))
  smaller.delete('inspection/claim.json')
  const absent = await handover('recipient-no-claim', { delivery: 'incomplete', transfer: 'verified' }, smaller, receipt('allow'))
  assert.equal(absent.inspection.outcome, 'unknown')
}

const replay = await recover(sequence, open, json('fixtures/synthetic-headers.json'), json('fixtures/synthetic-proofs.json'))
record('replay', 'replay-report', replay, {
  sent: 12, released: 12, passportSubmissionsForX1: 1, appliedProofs: [4, 4], repeatedProofs: [0, 0],
})
assert.deepEqual(replay.allocation, json('observed/allocation-sequence.json'))
writeFileSync('results.json', JSON.stringify(results, null, 2) + '\n', { flag: 'wx' })
