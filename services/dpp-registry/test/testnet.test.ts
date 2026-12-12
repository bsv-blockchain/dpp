import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { decodeAttestationAnchor } from '@bsv/dpp-protocol'
import { LockingScript } from '@bsv/sdk'
import type { Archive } from '../src/archive.js'
import { checkArchive } from '../src/check.js'
import { loadSchema } from '../src/verify.js'

const fixture = (name: string) => readFileSync(new URL(`../fixtures/testnet/${name}.json`, import.meta.url))
const proofs = JSON.parse(fixture('proofs').toString())
const roots = JSON.parse(fixture('roots').toString())
const txid = '4238736dcb43003d6fbf27a14524648380332519f19b3832d93169d038dbe662'
const exporter = '029bef506c255d4d015e6468dcbc39beed50b41f37a264c1a53250e37253b84cb2'
const now = '2026-12-12T12:36:58.000Z'

// Take the expected subjects and secured bytes from the pinned standard vector.
const events = JSON.parse(readFileSync(new URL('../../../fixtures/vectors/dpp/epcis-lifecycle/v1.json', import.meta.url), 'utf8'))
const { input, expected } = events.vectors.find((v: { id: string }) => v.id === 'association-event-component-removed')
const [battery, module] = expected.bound_passports

for (const [name, subject] of [['battery', battery], ['module', module]] as const) {
  test(`${name} export binds the same signed removal event to both outputs in testnet block 1774230`, async () => {
    const bytes = fixture(name)
    const dir = process.env.DPP_GS1_ARTEFACTS_DIR
    const schemaCheck = dir ? await loadSchema(dir) : undefined
    const result = await checkArchive(bytes, { subject, exporter, now, proofs, roots, schemaCheck })
    assert.equal(result.passportId, subject)
    assert.ok(result.structureValid && result.inventoryVerified && result.signatureValid)
    assert.equal(result.claims.length, 1)
    const claim = result.claims[0]!
    assert.equal(claim.attestationId, expected.attestation_id)
    assert.equal(claim.representation, input.representation)
    assert.deepEqual(claim.subjects, expected.bound_passports)
    assert.equal(claim.claimVerification, dir ? 'verified' : 'indeterminate')
    assert.deepEqual(claim.issues, dir ? [] : ['schema-unavailable'])
    assert.equal(claim.checks.schema?.status, dir ? 'pass' : 'unknown')
    assert.equal(claim.checks.externalCredentialProof?.status, 'pass')
    assert.equal(claim.checks.subjectBinding?.status, 'pass')
    assert.equal(claim.checks.anchorSignature?.status, 'pass')
    assert.equal(claim.checks.anchorKeyDerivation?.status, 'pass')
    assert.equal(claim.checks.issuerAuthority?.status, 'unknown')
    assert.equal(claim.checks.inclusion?.status, 'unknown')
    assert.equal(claim.anchor.commitment, 'pass')
    assert.equal(claim.anchor.anchoredBy, exporter)
    assert.equal(claim.anchor.txid, txid)
    assert.deepEqual(claim.anchor.outputIndices, [0, 1])
    assert.deepEqual(claim.anchor.inclusion, { status: 'pass', blockHeight: 1774230 })

    const { files }: Archive = JSON.parse(bytes.toString())
    const secured = files[`external-credentials/${expected.digest_hex}.json`]!
    assert.deepEqual(Buffer.from(secured, 'base64'), Buffer.from(input.claim))
    for (const [index, passport] of expected.bound_passports.entries()) {
      const script = files[`transactions/${expected.digest_hex}/${index}.script`]!
      const lockingScript = LockingScript.fromHex(Buffer.from(script, 'base64').toString('hex'))
      assert.equal(decodeAttestationAnchor(lockingScript)?.subject, passport)
    }
  })
}

test('a valid testnet export still needs the expected passport, proof and trusted root', async () => {
  const bytes = fixture('battery')
  const trust = { subject: battery, exporter, now }
  await assert.rejects(checkArchive(bytes, { ...trust, subject: module, proofs, roots }), /Unexpected exporter or passport/)
  const noProof = await checkArchive(bytes, { ...trust, roots })
  assert.deepEqual(noProof.claims[0]?.anchor.inclusion, { status: 'unknown', reason: 'no-merkle-proof' })
  const noRoot = await checkArchive(bytes, { ...trust, proofs })
  assert.deepEqual(noRoot.claims[0]?.anchor.inclusion, { status: 'unknown', reason: 'no-trusted-root', blockHeight: 1774230 })
  const wrong = { '1774230': '0'.repeat(64) }
  await assert.rejects(checkArchive(bytes, { ...trust, proofs, roots: wrong }), /does not match the trusted root/)
})
