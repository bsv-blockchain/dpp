// A disposable exercise. Production readers need an independently authenticated
// exporter identity. This process creates the demo operator and knows its key.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRegistry } from '../dist/http.js'
import { demoPolicy } from '../dist/policy.js'
import { MemoryStore } from '../dist/store.js'

const args = process.argv.slice(2)
if (args.length > 1 || args[0]?.startsWith('-')) throw new Error('Usage: npm run demo -- [NEW_DIRECTORY]')
const dir = args[0] ? resolve(args[0]) : mkdtempSync(join(tmpdir(), 'registry-demo-'))
if (args[0]) mkdirSync(dir, { mode: 0o700 })

const fixture = JSON.parse(readFileSync(new URL('../../../fixtures/attestation-anchor-v1.json', import.meta.url)))
const passport = fixture.claim.passportId
const subject = encodeURIComponent(passport)
const policy = demoPolicy()
const identity = policy.signer.toPublicKey().toString()
const store = new MemoryStore()
const archive = join(dir, 'evidence.json')
const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })

async function exercise() {
  const server = createRegistry({ policy, store })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const base = 'http://127.0.0.1:' + server.address().port
    async function request(path, status = 200, body) {
      const response = await fetch(base + path, body && {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      assert.equal(response.status, status, path)
      return response.json()
    }
    const caps = await request('/capabilities')
    assert.equal(caps.exporterIdentityKey, identity)
    const validation = await request('/validate?subject=' + subject, 200, fixture.claim)
    assert.equal(validation.outcome, 'verified')
    assert.equal(await store.head(), 0)
    const receipt = await request('/attestations', 202, fixture.claim)
    assert.equal(receipt.anchored, false)
    assert.equal(receipt.attestationId, 'urn:sha256:' + fixture.digest)
    await request('/attestations', 409, fixture.claim)
    const list = await request('/attestations?subject=' + subject)
    assert.equal(list.items.length, 1)
    assert.equal(list.items[0].attestationId, receipt.attestationId)
    const proof = await request('/attestations/' + encodeURIComponent(receipt.attestationId) + '/proof')
    assert.equal(proof.securedBytes, fixture.representationBytes)
    const chain = await request('/chain?passportId=' + subject)
    assert.equal(chain.records[0].envelope, proof.securedBytes)
    save(archive, await request('/passports/' + subject + '/evidence-package'))
    save(join(dir, 'receipt.json'), receipt)
    console.log('Verified and stored one native claim. Duplicate refused. Retrieved the original signed bytes.')
  } finally {
    await new Promise(resolve => server.close(resolve))
    await store.close()
  }
}

try {
  await exercise()
  console.log('Registry stopped. Checking the export in a separate process.')
  const output = execFileSync(process.execPath,
    ['dist/check.js', archive, '--passport', passport, '--exporter', identity],
    { encoding: 'utf8', env: { NODE_ENV: 'production' } })
  const result = JSON.parse(output)
  assert(result.structureValid && result.signatureValid && result.inventoryVerified)
  assert.equal(result.claims[0].claimVerification, 'verified')
  assert.equal(result.claims[0].anchor.inclusion.status, 'unknown')
  save(join(dir, 'verification.json'), result)
  console.log('Signed export verified. No transaction was broadcast. Block inclusion remains unknown.')
  if (args[0]) console.log(JSON.stringify({ directory: dir, passport, exporter: identity }, null, 2))
} finally {
  if (!args[0]) rmSync(dir, { recursive: true, force: true })
}
