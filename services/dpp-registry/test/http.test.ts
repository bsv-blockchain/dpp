import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import test, { type TestContext } from 'node:test'
import { Ajv2020 } from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { parse } from 'yaml'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { lifecycleClaimBytes, lifecycleClaimDigest, signLifecycleClaim } from '@bsv/dpp-protocol'
import { checkArchive } from '../src/check.js'
import { record, scope } from './archive-vector.js'
import { createRegistry, type RegistryOptions } from '../src/http.js'
import { demoPolicy, accessPolicy, type PolicyFile } from '../src/policy.js'
import { MemoryStore, type FilterBy } from '../src/store.js'
import { loadSchema } from '../src/verify.js'
import { CURSOR_AGE_MS, MAX_BODY, MAX_REQUESTS_PER_MINUTE, sha256 } from '../src/util.js'

const read = (file: string) => readFileSync(new URL('../../../' + file, import.meta.url), 'utf8')
const contract = parse(read('contracts/registry.yaml'))
const schemas = new Ajv2020({ strict: false, allErrors: true })
addFormats.default(schemas)
for (const id of ['capabilities', 'registry-capabilities', 'verification-report', 'evidence-package', 'paginated-history'])
  schemas.addSchema(JSON.parse(read('contracts/' + id + '.schema.json')))
const root = 'https://bsv-blockchain.github.io/dpp/contracts/registry.yaml'
schemas.addSchema({ $id: root, ...contract })
function assertWire(response: unknown, path: string, method = 'get', status = 200) {
  const pointer = path.replaceAll('/', '~1')
  const validate = schemas.compile({ $ref: root + '#/paths/' + pointer + '/' + method + '/responses/' + status + '/content/application~1json/schema' })
  assert.ok(validate(response), JSON.stringify(validate.errors))
}
const fixture = JSON.parse(read('fixtures/attestation-anchor-v1.json'))
const { claim, digest } = fixture
const id = 'urn:sha256:' + digest
const proof = '/attestations/' + encodeURIComponent(id) + '/proof'
const subject = encodeURIComponent(claim.passportId)
const chain = '/chain?passportId=' + subject
const archive = '/passports/' + subject + '/evidence-package'
const write = 'w'.repeat(48)
const reader = 'r'.repeat(48)
const exporter = 'e'.repeat(48)
const wallet = new ProtoWallet(PrivateKey.fromHex(fixture.issuerPrivateKey))
const alternate = async (i: number) => signLifecycleClaim({ ...fixture.unsignedClaim,
  timestamp: new Date(Date.parse(claim.timestamp) + i * 1000).toISOString() }, wallet)

function configured(changes: Partial<PolicyFile> = {}) {
  const file: PolicyFile = {
    version: 1, database: 'test_registry', publicEvidence: true, issuerKeys: {},
    read: sha256(reader), export: sha256(exporter),
    submitters: [{ id: 'factory', tokenSha256: sha256(write), grants: [{ issuer: claim.issuer, subjects: [claim.passportId] }] }],
    ...changes,
  }
  return accessPolicy(file, Buffer.alloc(32, 17), file.export === 'disabled' ? undefined : PrivateKey.fromRandom())
}

async function run(t: TestContext, options: Partial<RegistryOptions> = {}) {
  const policy = options.policy ?? demoPolicy()
  const store = options.store ?? new MemoryStore()
  const server = createRegistry({ ...options, policy, store })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  })
  const address = server.address()
  assert(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port
  const ask = async (path: string, status: number, body?: unknown, token?: string, media = 'application/json') => {
    const response = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': media, ...(token && { authorization: 'Bearer ' + token }) },
      body: typeof body === 'string' || body instanceof Buffer ? body : JSON.stringify(body),
    })
    const json = await response.json() as any
    assert.equal(response.status, status, path + ' ' + JSON.stringify(json).slice(0, 300))
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return json
  }
  return { ask, store, policy }
}

test('all seven success responses conform to the pinned registry contract', async t => {
  const { ask, store, policy } = await run(t)
  const caps = await ask('/capabilities', 200)
  assertWire(caps, '/capabilities')
  assert.deepEqual(caps.representations.map((r: {id: string}) => r.id), ['dpp-lifecycle-json-v1'])
  assert.equal(caps.exporterIdentityKey, policy.signer!.toPublicKey().toString())
  const checked = await ask('/validate?subject=' + subject, 200, claim)
  assertWire(checked, '/validate', 'post')
  assert.equal(checked.report.expectedSubject.source, 'request-context')
  assert.equal(await store.head(), 0)
  const receipt = await ask('/attestations', 202, claim)
  assertWire(receipt, '/attestations', 'post', 202)
  assert.deepEqual([receipt.attestationId, receipt.anchored, receipt.inclusion], [id, false, 'not-evaluated'])
  const page = await ask('/attestations?subject=' + subject, 200)
  assertWire(page, '/attestations')
  assert.ok(schemas.validate('https://bsv-blockchain.github.io/dpp/contracts/paginated-history.schema.json', page))
  assert.equal(page.items[0].attestationId, id)
  assert.equal(page.items[0].securedBytes, undefined)
  const stored = await ask(proof, 200)
  assertWire(stored, '/attestations/{id}/proof')
  assert.equal(stored.securedBytes, fixture.representationBytes)
  assert.equal(stored.assurance.reports[0].expectedSubject.source, 'established-binding')
  assert.equal(stored.anchor, undefined)
  const history = await ask(chain, 200)
  assertWire(history, '/chain')
  assert.equal(history.records[0].envelope, fixture.representationBytes)
  assertWire(await ask(chain + '&limit=1', 200), '/chain')
  const exported = await ask(archive, 200)
  assertWire(exported, '/passports/{passportId}/evidence-package')
  assert.equal(exported.manifest.completeness.snapshots[0].snapshotId, 'seq-1')
  assert.equal((await ask('/attestations', 409, claim)).error, 'duplicate_attestation')
  assert.equal(await store.head(), 1)
  assert.equal((await ask('/attestations', 403, await alternate(1))).error, 'filing-forbidden')
})

test('transport and representation refusals leave the store empty', async t => {
  const { ask, store } = await run(t)
  for (const path of ['/validate', '/attestations']) {
    for (const body of ['{', 'true', 'null', '[]', '{"x":{"a":1,"\\u0061":1}}', Buffer.from([123, 34, 255, 34, 58, 49, 125])])
      await ask(path, 400, body)
    await ask(path, 415, claim, undefined, 'text/plain')
    await ask(path, 400, { ...claim, tokenHistory: 'zz' })
    for (const [body, outcome] of [
      [{ type: ['VSC-SEAL'] }, 'unsupported'], [{ representation: 'epcis-event-vc@1' }, 'unsupported'],
      [{ representation: 'vsc-seal-json-v1' }, 'unsupported'], [{}, 'invalid'],
      [{ ...claim, signature: '00' }, 'invalid'], [{ ...claim, representation: 'dpp-lifecycle-json-v1' }, 'invalid'],
    ] as const) {
      const answer = await ask(path, path === '/validate' ? 200 : 422, body)
      assert.equal(answer.outcome, outcome)
      if (path === '/validate') assertWire(answer, path, 'post')
    }
  }
  const bad = await ask('/validate?subject=' + subject, 200, { ...claim, signature: '00' })
  assert.equal(bad.report.checks.find((x: { name: string }) => x.name === 'nativeAttestationSignature').status, 'fail')
  await ask('/validate', 413, ' '.repeat(MAX_BODY + 1))
  await ask('/attestations?subject=x&subject=y', 400)
  await ask('/attestations?to=2026-02-29T00:00:00Z', 400)
  await ask('/attestations/%xx/proof', 400)
  await ask('/attestations/' + encodeURIComponent(encodeURIComponent(id)) + '/proof', 404)
  await ask('/chain', 400)
  for (const path of [chain, proof, archive, '/unknown']) await ask(path, 404)
  assert.equal(await store.head(), 0)
})

test('read, write and export permissions are distinct and applied before decoding', async t => {
  const { ask, store } = await run(t, { policy: configured() })
  await ask('/attestations', 401, '{')
  await ask('/attestations', 401, claim, reader)
  await ask('/attestations', 202, claim, write)
  for (const path of ['/attestations', proof, chain]) {
    await ask(path, 401)
    await ask(path, 401, undefined, write)
    await ask(path, 200, undefined, reader)
  }
  await ask(archive, 401, undefined, reader)
  const saved = await ask(archive, 200, undefined, exporter)
  assert.ok(!JSON.stringify(saved).includes(sha256(write)))
  const limited = await run(t, { store, policy: configured({ export: 'disabled' }) })
  await limited.ask(archive, 503)
  assert.equal((await limited.ask('/capabilities', 200)).exporterIdentityKey, undefined)
  const other = await run(t, { policy: configured({ submitters: [{ id: 'x', tokenSha256: sha256(write),
    grants: [{ issuer: claim.issuer, subjects: ['something else'] }] }] }) })
  await other.ask('/attestations', 403, claim, write)
  assert.equal(await other.store.head(), 0)
})

test('stable query and operation scoped cursors bind the original expiry and snapshot', async t => {
  let time = Date.parse('2026-12-12T00:00:00Z')
  const options = { policy: configured({ read: 'public' }), clock: () => time }
  const { ask, store } = await run(t, options)
  for (const value of [claim, await alternate(1), await alternate(2)]) await ask('/attestations', 202, value, write)
  const first = await ask('/attestations?limit=1', 200)
  const firstChain = await ask(chain + '&limit=1', 200)
  await ask('/attestations', 202, await alternate(3), write)
  const resumed = await run(t, { ...options, store })
  const cursor = '?cursor=' + first.nextCursor
  assert.equal((await resumed.ask('/attestations' + cursor + '&limit=2', 400)).error, 'cursor-invalid')
  await resumed.ask('/attestations' + cursor + 'x', 400)
  await resumed.ask('/attestations' + cursor + '&type=Origin', 400)
  await resumed.ask(chain + '&cursor=' + first.nextCursor, 400)
  await resumed.ask('/attestations?cursor=' + firstChain.nextCursor, 400)
  for (const limit of ['0', '501', 'NaN', '01', '-1', '1.5']) await ask('/attestations?limit=' + limit, 400)
  const range = '/attestations?from=2026-09-05T00:00:00Z&to=2026-09-05T00:00:00.000Z'
  assert.equal((await ask(range, 200)).items.length, 1)
  time += CURSOR_AGE_MS - 1
  const second = await resumed.ask('/attestations' + cursor, 200)
  const last = await resumed.ask('/attestations?cursor=' + second.nextCursor, 200)
  assert.deepEqual([second.items[0].sequence, last.items[0].sequence, last.nextCursor, last.completeForSnapshot], [2, 3, null, true])
  assert.equal(last.snapshotId, 'seq-3')
  assert.equal((await resumed.ask('/attestations', 200)).items.length, 4)
  time++
  assert.equal((await resumed.ask('/attestations?cursor=' + second.nextCursor, 410)).error, 'snapshot-expired')
})

const cache = process.env.DPP_GS1_ARTEFACTS_DIR
test('multi-passport filing is all or nothing, even with only one filing subject selected', { skip: !cache }, async t => {
  const schemaCheck = await loadSchema(cache!)
  const v = JSON.parse(read('fixtures/vectors/dpp/epcis-lifecycle/v1.json')).vectors
    .find((x: { id: string }) => x.id === 'association-event-component-removed')
  const [a, b] = v.expected.bound_passports
  const body = { representation: v.input.representation, claim: v.input.claim, subject: a }
  const issuer = JSON.parse(body.claim).issuer
  const policy = configured({ submitters: [{ id: 'a', tokenSha256: sha256(write), grants: [{ issuer, subjects: [a] }] }] })
  const partial = await run(t, { policy, schemaCheck })
  await partial.ask('/attestations', 403, body, write)
  assert.equal(await partial.store.head(), 0)
  const enabled = await run(t, { schemaCheck })
  const capabilities = await enabled.ask('/capabilities', 200)
  assertWire(capabilities, '/capabilities')
  assert.equal(capabilities.profiles[0].id, 'dpp-epcis-lifecycle')
  assert.equal(Object.keys(capabilities.profiles[0].artefactDigests).length, 2)
  const receipt = await enabled.ask('/attestations', 202, body)
  assertWire(receipt, '/attestations', 'post', 202)
  for (const passportId of [a, b]) {
    const query = '/attestations?representation=dpp-epcis-lifecycle-json%401&subject=' + encodeURIComponent(passportId)
    const page = await enabled.ask(query, 200)
    assert.equal(page.items[0].passportId, passportId)
    const evidence = await enabled.ask('/passports/' + encodeURIComponent(passportId) + '/evidence-package', 200)
    assertWire(evidence, '/passports/{passportId}/evidence-package')
    assert.equal(evidence.manifest.passportId, passportId)
  }
  const saved = await enabled.ask('/attestations/' + encodeURIComponent(receipt.attestationId) + '/proof', 200)
  assert.equal(saved.securedBytes, body.claim)
  assert.deepEqual(saved.assurance.reports.map((r: any) => r.expectedSubject.passportId), [a, b])
  assert.equal(saved.relationScope.findings.correction.status, 'unknown')
  const disabled = await run(t)
  assert.equal((await disabled.ask('/attestations', 422, body)).outcome, 'indeterminate')
})

test('an explicit historical public key preserves old proofs after rotation or disabling signing', async t => {
  const store = new MemoryStore()
  const { anchor, sequence, ...input } = record(true)
  assert(anchor)
  await store.insert(input)
  await store.attach(input.attestationId, anchor)
  const historical = [scope.exporter]
  assert.throws(() => configured({ anchorKeys: historical.concat(historical) }))
  assert.throws(() => configured({ anchorKeys: ['02' + 'ff'.repeat(32)] }))
  for (const status of ['disabled', 'public']) {
    const policy = configured({ anchorKeys: historical, read: 'public', export: status })
    const { ask } = await run(t, { policy, store })
    const caps = await ask('/capabilities', 200)
    assertWire(caps, '/capabilities')
    assert.ok(caps.publisherPolicy.anchoringServices.includes(scope.exporter))
    assert.equal(caps.anchorFormats[0].status, status === 'disabled' ? 'historical' : 'current')
    assert.equal((await ask('/attestations', 200)).items[0].anchor.anchoredBy, scope.exporter)
    assert.equal((await ask(proof, 200)).anchor.recordId, anchor.recordId)
    assert.equal((await ask(chain, 200)).records[0].anchor.anchoredBy, scope.exporter)
    if (status === 'disabled') {
      assert.equal(caps.exporterIdentityKey, undefined)
      await ask(archive, 503)
    } else {
      const bytes = Buffer.from(JSON.stringify(await ask(archive, 200)))
      const trust = { subject: scope.subject, now: scope.now, exporter: caps.exporterIdentityKey }
      assert.notEqual(trust.exporter, scope.exporter)
      await assert.rejects(checkArchive(bytes, trust), /anchoring key/)
      const result = await checkArchive(bytes, { ...trust, anchorKeys: historical })
      assert.equal(result.claims[0]!.anchor.commitment, 'pass')
    }
  }
})

test('large same-time histories return ordered pages and refuse an incomplete signed export', async t => {
  const store = new MemoryStore()
  const { sequence, ...sample } = record()
  // Sign distinct outpoints with the same timestamp. Populate storage directly
  // so the independent per-address request budget is not part of this test.
  for (let i = 0; i < 1205; i++) {
    const recordId = claim.recordId.split(':')[0] + ':' + i
    const signed = await signLifecycleClaim({ ...fixture.unsignedClaim, recordId }, wallet)
    const digest = lifecycleClaimDigest(signed)
    await store.insert({ ...sample, digest, attestationId: 'urn:sha256:' + digest, tokenRecordId: recordId,
      securedBytes: Buffer.from(lifecycleClaimBytes(signed)).toString('utf8') })
  }
  const { ask } = await run(t, { store })
  assert.equal((await ask('/attestations', 200)).items.length, 100)
  const query = new URLSearchParams({
    subject: claim.passportId, issuer: claim.issuer, type: claim.eventType, representation: sample.representation,
    from: claim.timestamp, to: claim.timestamp, limit: '500',
  })
  const received = []
  for (const count of [500, 500, 205]) {
    const page = await ask('/attestations?' + query, 200)
    assertWire(page, '/attestations')
    assert.equal(page.snapshotId, 'seq-1205')
    assert.equal(page.items.length, count)
    received.push(...page.items.map((item: { sequence: number }) => item.sequence))
    if (count === 500) {
      assert.ok(page.nextCursor)
      query.set('cursor', page.nextCursor)
    } else assert.equal(page.nextCursor, null)
  }
  assert.deepEqual(received, Array.from({ length: 1205 }, (_, i) => i + 1))
  assert.equal((await ask(archive, 413)).error, 'archive-too-large')
})

test('an anchor attached during export appears only in the next signed snapshot', async t => {
  const { sequence, anchor, ...row } = record(true)
  assert(anchor)
  class Interleaved extends MemoryStore {
    first = true
    override async *scan(filter: FilterBy, snapshot: number, after?: number) {
      if (this.first) {
        this.first = false
        await this.attach(row.attestationId, anchor!)
      }
      yield* super.scan(filter, snapshot, after)
    }
  }
  const store = new Interleaved()
  await store.insert(row)
  const policy = configured({ anchorKeys: [scope.exporter], read: 'public', export: 'public' })
  const { ask } = await run(t, { store, policy })
  for (const [snapshot, expected] of [['seq-1', 'unknown'], ['seq-2', 'pass']]) {
    const evidence = await ask(archive, 200)
    assert.equal(evidence.manifest.completeness.snapshots[0].snapshotId, snapshot)
    const result = await checkArchive(Buffer.from(JSON.stringify(evidence)), {
      now: scope.now, subject: scope.subject, exporter: policy.signer!.toPublicKey().toString(), anchorKeys: [scope.exporter],
    })
    assert.equal(result.claims[0]!.anchor.commitment, expected)
  }
})

test('the direct peer budget resets after a minute', async t => {
  let at = 0
  const { ask } = await run(t, { clock: () => at })
  for (let i = 0; i < MAX_REQUESTS_PER_MINUTE; i++) await ask('/health', 200)
  assert.equal((await ask('/health', 429)).error, 'rate-limited')
  at += 60_000
  assert.equal((await ask('/health', 200)).status, 'ready')
})
