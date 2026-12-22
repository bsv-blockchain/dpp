import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Transaction } from '@bsv/sdk'
import { commitments, template, witnesses, worksheet } from '../../examples/one-color/providers/assessment.mjs'
import { fixture, hashOf, nextStep, ports, routes, trialId, validatePlan } from '../../examples/one-color/providers/common.mjs'
import { hash, json } from '../../examples/one-color/providers/integrity.mjs'
import { enrolment, packets } from '../../examples/one-color/providers/packets.mjs'
import { needsPacket, sites, steps, workFor } from '../../examples/one-color/providers/schedule.mjs'
import { getBytes, unreachable } from '../../examples/one-color/providers/transport.mjs'
import { readBranch } from '../one-color/reader.mjs'
import { general } from '../one-color/profiles.mjs'
import { fileHost } from '../../examples/one-color/providers/files.mjs'

const here = join(import.meta.dirname, '../../examples/one-color/providers')
const file = join(here, 'exchange.json')
const exercise = json(file)
const policy = json(join(here, 'policy.example.json'))
const declarations = template()
for (const site of sites) for (const name of Object.keys(declarations[site])) {
  declarations[site][name] = hashOf(['build', 'policy'].includes(name) ? name : site + name)
}
function prepare(changes = {}) {
  const plan = { format: 'dpp-two-providers@1', mode: 'field', nonce: 'a'.repeat(64), fixture,
    operators: commitments(declarations), limits: policy, ...changes }
  return validatePlan({ ...plan, trial: trialId(plan) })
}

test('provider packets pin signed data and supply no branch, acceptance or grant to empty stores', async () => {
  assert.equal(hash(file), fixture)
  const pins = enrolment(exercise), inputs = packets(exercise)
  assert.deepEqual(Object.keys(pins), ['trust', 'secondary', 'roots', 'anchorKey', 'packets'])
  assert.equal(Object.keys(inputs).length, 14)
  assert(!JSON.stringify(pins).includes(exercise.transactions[0]))
  assert(!/privateKey|wrappedKey|ciphertext|submitToken|proofToken/.test(JSON.stringify(exercise)))
  const tracker = { currentHeight: async () => 900100,
    isValidRootForHeight: async (root, h) => pins.roots[h] === root }
  for (const [id, packet] of Object.entries(inputs)) {
    assert.equal(hashOf(packet), pins.packets[id])
    if (!packet.beef) continue
    const tx = Transaction.fromBEEF(Buffer.from(packet.beef, 'hex'))
    assert(await tx.verify(tracker), id)
    assert.equal(Boolean(tx.merklePath), !['transfer', 'outside'].includes(id))
  }
  const copy = structuredClone(inputs.transfer)
  copy.beef = inputs.exit.beef
  assert.notEqual(hashOf(copy), pins.packets.transfer)
  assert.equal(inputs['passport-proof'].proof, inputs['colour-proof'].proof)
  assert.equal(inputs['colour-proof'].txid, Transaction.fromHex(exercise.transactions[4]).id('hex'))
})

test('the independent reader preserves managed control and distinguishes an external spend from retirement', async () => {
  const profiles = join(import.meta.dirname, '../../packages/dpp-protocol/test/oneColor/delivery/public/profiles')
  const rules = general(readFileSync(join(profiles, 'general.json')), readFileSync(join(profiles, 'public.schema.json')))
  const branch = await readBranch(exercise, rules)
  assert.equal(branch.continuity, 'verified')
  assert.equal(branch.history.length, 9)
  assert.ok(branch.history[2].body.custodian)
  assert.ok(!branch.history[3].body.custodian)
  assert.notEqual(branch.history[3].body.controller, branch.history[4].body.controller)
  assert.equal(branch.history[5].holds.length, 1)
  assert.equal(branch.history[8].holds.length, 0)
  const { trust, issue, spent } = exercise.external
  const other = await readBranch({ trust, transactions: [issue, spent] }, rules)
  assert.equal(other.refusal, 'unexpected-spend')
  assert.equal(other.history.length, 1)
  assert.equal(other.checks.at(-1).token, 'consumed')
  assert.equal(other.settlement, 'unknown')
})

test('only the designated writer receives each original packet and the retry reuses exit', () => {
  assert.equal(steps.length, 44)
  assert.equal(new Set(steps.map(step => step.id)).size, steps.length)
  const issued = site => workFor(site).filter(needsPacket).map(s => s.id)
  assert.deepEqual(issued('A'), ['issue', 'hold', 'release', 'exit', 'retry-exit', 'buyer-release', 'alternate-a', 'outside'])
  assert.deepEqual(issued('B'), ['claim', 'transfer', 'passport-proof', 'colour-proof', 'buyer-hold', 'alternate-b', 'second-issue'])
  assert.throws(() => nextStep(workFor('B'), [], 'issue'))
  assert.throws(() => nextStep(steps, [{}], 'empty'))
  const state = name => steps.find(s => s.id === name).expect
  assert.equal(state('transfer').A, null)
  assert.equal(state('buyer-hold').A, null)
  assert.equal(state('buyer-release').B, null)
  assert.equal(state('passport-proof').B.proof, 'passport')
  assert.equal(state('interrupt').A.colour, 4)
  assert.equal(state('interrupt').A.passport, 6)
  assert.deepEqual(state('repeat-a'), state('repeat-b'))
})

test('the trial binds both declarations, the fixture, schedule, mode and timing limits', () => {
  const plan = prepare()
  for (const edit of [{ nonce: 'b'.repeat(64) }, { fixture: '0'.repeat(64) },
    { operators: { ...plan.operators, A: '2'.repeat(64) } }, { mode: 'rehearsal', operators: null },
    { limits: { ...policy, outageMs: 1 } }]) assert.throws(() => validatePlan({ ...plan, ...edit }))
  for (const edit of [{ pullMs: 0 }, { pullMs: 1 }, { clockErrorMs: policy.agreementMs }, { recoveryMs: 1.5 },
    { observationMs: -1 }, { secret: 'extra' }]) assert.throws(() => prepare({ limits: { ...policy, ...edit } }))
  assert.throws(() => prepare({ operators: null }))
  assert.throws(() => commitments(template()))
  assert.throws(() => prepare({ operators: { A: plan.operators.A, B: plan.operators.A } }))
})

test('one build may run on two operators, shared administration, traces and changed declarations fail', () => {
  const plan = prepare()
  const record = worksheet(plan, declarations)
  assert.equal(witnesses(plan, record).builds, 'same-build')
  assert.equal(witnesses(plan, record).gaps.length, 36)
  record.A.trace = hashOf('a')
  record.B.trace = hashOf('b')
  record.observerTrace = hashOf('o')
  for (const k of Object.keys(record.checks)) record.checks[k] = 'observed'
  assert.deepEqual(witnesses(plan, record).gaps, [])
  for (const key of ['administration', 'credentials', 'backup', 'headers', 'files', 'database', 'trace']) {
    const copy = structuredClone(record)
    copy.B[key] = copy.A[key]
    assert.throws(() => witnesses(plan, copy), /Reused/)
  }
  record.A.policy = hashOf('changed')
  assert.throws(() => witnesses(plan, record), /declaration/)
})

test('observer routes are distinct local ports and cannot be set by a provider URL', () => {
  const pair = { A: { passport: 24001, colour: 24002, files: 24003 }, B: { passport: 25001, colour: 25002, files: 25003 } }
  assert.equal(routes(pair).A.files.url, 'http://127.0.0.1:24003')
  for (const value of ['https://example.com', '24001', 100, -1, 65536, 24002, 1.5]) {
    assert.throws(() => ports({ passport: value, colour: 24002 }))
  }
  assert.throws(() => routes({ ...pair, A: pair.B }))
  assert.throws(() => routes({ ...pair, extra: {} }))
})

test('an HTTP error or a redirect cannot count as an outage, and downloads are bounded', async t => {
  const requests = []
  const server = createServer((req, res) => {
    requests.push(req.url)
    if (req.url === '/redirect') return res.writeHead(302, { Location: '/hidden' }).end()
    if (req.url === '/denied') return res.writeHead(403).end()
    res.write('0123')
    res.end('4567')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const endpoint = { url: 'http://127.0.0.1:' + server.address().port }
  await assert.rejects(unreachable(endpoint, '/denied'), /still responds/)
  await assert.rejects(getBytes(endpoint, '/redirect'))
  await assert.rejects(getBytes(endpoint, '/long', {}, 4), /Oversized/)
  await assert.rejects(getBytes(endpoint, '//other.example/'), /Unconfigured/)
  assert.deepEqual(requests, ['/denied', '/redirect', '/long'])
})

test('each evidence host serves only staged public paths without following links or caching', async t => {
  const root = mkdtempSync(join(tmpdir(), 'provider-files-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'inspection'))
  writeFileSync(join(root, 'plan.json'), '{}')
  symlinkSync('../plan.json', join(root, 'inspection/source.json'))
  const server = await fileHost(root)
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  for (const name of ['plan.json', 'inspection/claim.json', 'inspection/source.json', 'exit/history.json']) {
    assert.equal((await fetch(url + '/' + name)).status, 404)
  }
  writeFileSync(join(root, 'inspection/claim.json'), 'claim')
  const claim = url + '/inspection/claim.json'
  assert.equal((await fetch(claim, { method: 'POST' })).status, 404)
  const response = await fetch(claim)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(await response.text(), 'claim')
  writeFileSync(join(root, 'inspection/claim.json'), 'updated')
  assert.equal(await (await fetch(claim)).text(), 'updated')
})
