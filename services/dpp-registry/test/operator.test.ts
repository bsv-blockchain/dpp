import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import test, { type TestContext } from 'node:test'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { signLifecycleClaim } from '@bsv/dpp-protocol'
import { MongoMemoryReplSet } from 'mongodb-memory-server-core'
import { checkArchive } from '../src/check.js'
import { operatorPolicy, parsePolicy } from '../src/policy.js'
import { sha256 } from '../src/util.js'

const ts = ['--import', 'tsx']
const start = [...ts, 'src/main.ts']
const env = { PATH: process.env.PATH, REGISTRY_PORT: '0', REGISTRY_HOST: '127.0.0.1' }
const fixture = JSON.parse(readFileSync('../../fixtures/attestation-anchor-v1.json', 'utf8'))
const mongo = Boolean(process.env.MONGOMS_SYSTEM_BINARY) || process.env.REGISTRY_TEST_MONGO === '1'

function initialise(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'dpp-operator-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const target = join(dir, 'operator')
  const args = [...ts, 'src/init.ts', target]
  const data = JSON.parse(execFileSync(process.execPath, args, { env, encoding: 'utf8' }))
  const server = join(target, 'server')
  const token = readFileSync(join(target, 'submit.token'), 'utf8').trim()
  const policy = JSON.parse(readFileSync(join(server, 'policy.json'), 'utf8'))
  return { dir, target, args, server, token, policy, exporter: data.exporter as string }
}

test('operator setup isolates credentials, enforces distinct roles and refuses to overwrite keys', t => {
  const { args, server, token, policy, exporter } = initialise(t)
  const localDatabase = new URL(readFileSync(join(server, 'mongo.url'), 'utf8').trim())
  assert.equal(localDatabase.host, '127.0.0.1:27027')
  assert.equal(localDatabase.searchParams.get('directConnection'), 'true')
  const signer = join(server, 'export.key')
  const original = readFileSync(signer)
  assert.equal(operatorPolicy(server).policy.signer?.toPublicKey().toString(), exporter)
  if (process.platform !== 'win32') {
    assert.equal(statSync(signer).mode & 0o077, 0)
    assert.equal(statSync(server).mode & 0o077, 0)
  }
  assert.equal(spawnSync(process.execPath, args, { env }).status, 1)
  assert.deepEqual(readFileSync(signer), original)
  assert.equal(policy.submitters[0].tokenSha256, sha256(token))
  assert.ok(!JSON.stringify(policy).includes(token))
  for (const overrides of [
    { publicEvidence: false }, { submitters: [] }, { read: sha256(token), export: 'disabled' },
    { read: sha256('shared'), export: sha256('shared') }, { read: sha256('read'), export: 'public' },
    { extra: 'ignored' }, { issuerKeys: { 'did:key:someone': 'did:key:other' } }, { version: 2 },
  ]) assert.throws(() => parsePolicy({ ...policy, ...overrides }))
  writeFileSync(signer, readFileSync(join(server, 'cursor.key')))
  assert.throws(() => operatorPolicy(server), /reused signing key/)
  writeFileSync(signer, '0'.repeat(64))
  assert.throws(() => operatorPolicy(server), /signing key/)
})

test('invalid persistent mode, bind or schema configuration cannot fall back to a demo', t => {
  const { server, token } = initialise(t)
  writeFileSync(join(server, 'mongo.url'), 'unusable-' + token)
  for (const extra of [
    { REGISTRY_MODE: 'persistent' }, { REGISTRY_MODE: 'persist' },
    { REGISTRY_CONFIG_DIR: server }, { REGISTRY_MODE: 'persistent', REGISTRY_CONFIG_DIR: server },
    { REGISTRY_PORT: '65536' }, { DPP_GS1_ARTEFACTS_DIR: join(server, 'missing') },
  ]) {
    const child = spawnSync(process.execPath, start, {
      env: { ...env, ...extra }, encoding: 'utf8', timeout: 15_000,
    })
    assert.equal(child.status, 1)
    assert.equal(child.stdout, '')
    assert.equal(JSON.parse(child.stderr).event, 'startup-failed')
    for (const secret of [token, server]) assert.ok(!child.stderr.includes(secret))
  }
})

async function serve(t: TestContext, config: string) {
  const child = spawn(process.execPath, start, {
    env: { ...env, REGISTRY_MODE: 'persistent', REGISTRY_CONFIG_DIR: config },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const output = createInterface({ input: child.stdout })
  const closed = once(child, 'close')
  const stop = async () => {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM')
    const [code] = await closed
    assert.equal(code, 0)
  }
  t.after(stop)
  const [line] = await Promise.race([
    once(output, 'line', { signal: AbortSignal.timeout(15_000) }),
    closed.then((): never => { throw new Error('Persistent registry exited before readiness') }),
  ])
  const { event, port, exporter, mode, spending } = JSON.parse(line)
  assert.deepEqual([event, mode, spending], ['ready', 'persistent', false])
  const base = 'http://127.0.0.1:' + port
  const call = (path: string, token?: string, body?: object) => fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { stop, call, exporter }
}

test('two service processes share one admission, then a third resumes a frozen page after restart', {
  skip: !mongo, timeout: 120_000,
}, async t => {
  const rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } })
  t.after(() => rs.stop().then(() => undefined))
  const { server, policy, exporter, token } = initialise(t)
  const reader = 'reader'.repeat(8)
  const auditor = 'auditor'.repeat(8)
  writeFileSync(join(server, 'mongo.url'), rs.getUri())
  writeFileSync(join(server, 'policy.json'), JSON.stringify({ ...policy, read: sha256(reader), export: sha256(auditor) }))
  const a = await serve(t, server)
  const b = await serve(t, server)
  assert.equal(a.exporter, exporter)
  assert.equal((await a.call('/attestations', undefined, fixture.claim)).status, 401)
  const writes = await Promise.all(Array.from({ length: 32 }, (_, i) =>
    (i % 2 ? a : b).call('/attestations', token, fixture.claim)))
  const statuses = writes.map(r => r.status)
  assert.equal(statuses.filter(status => status === 202).length, 1)
  assert.equal(statuses.filter(status => status === 409).length, 31)
  for (const response of writes) await response.arrayBuffer()
  const wallet = new ProtoWallet(PrivateKey.fromHex(fixture.issuerPrivateKey))
  const another = (i: number) => signLifecycleClaim({ ...fixture.unsignedClaim,
    timestamp: new Date(Date.parse(fixture.claim.timestamp) + i * 1000).toISOString() }, wallet)
  assert.equal((await b.call('/attestations', token, await another(1))).status, 202)
  const page = await (await a.call('/attestations?limit=1', reader)).json()
  assert.equal(page.snapshotId, 'seq-2')
  assert.ok(page.nextCursor)
  await Promise.all([a.stop(), b.stop()])
  const fresh = await serve(t, server)
  assert.equal(fresh.exporter, exporter)
  assert.equal((await fresh.call('/attestations', token, await another(2))).status, 202)
  const resumed = await (await fresh.call('/attestations?cursor=' + page.nextCursor, reader)).json()
  assert.deepEqual([resumed.nextCursor, resumed.snapshotId, resumed.items.map((i: any) => i.sequence)], [null, 'seq-2', [2]])
  const subject = fixture.claim.passportId
  const url = '/passports/' + encodeURIComponent(subject) + '/evidence-package'
  assert.equal((await fresh.call(url, reader)).status, 401)
  const archive = await fresh.call(url, auditor)
  assert.equal(archive.status, 200)
  const bytes = Buffer.from(await archive.arrayBuffer())
  await fresh.stop()
  const checked = await checkArchive(bytes, { subject, exporter, now: new Date().toISOString() })
  assert.equal(checked.claims.length, 3)
  assert.ok(checked.claims.every(claim => claim.claimVerification === 'verified'))
})
