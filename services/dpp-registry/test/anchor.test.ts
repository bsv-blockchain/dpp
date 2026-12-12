import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { buildAttestationAnchor, lifecycleClaimBytes, signLifecycleClaim } from '@bsv/dpp-protocol'
import { LockingScript, PrivateKey, ProtoWallet, Transaction, UnlockingScript } from '@bsv/sdk'
import { buildScripts, checkAnchor, readAnchor } from '../src/anchor.js'
import type { SecuredClaim } from '../src/model.js'
import { Problem, sha256 } from '../src/util.js'

const read = (path: string) => JSON.parse(readFileSync(new URL('../../../fixtures/' + path, import.meta.url), 'utf8'))
const fixture = read('attestation-anchor-v1.json')
const { anchor, claim, representationBytes, lockingScript } = fixture
const native: SecuredClaim = {
  attestationId: anchor.attestationId, digest: anchor.digest, representation: anchor.representation,
  mediaType: anchor.mediaType, securedBytes: representationBytes, issuer: claim.issuer,
  subjects: [claim.passportId], attestationType: claim.eventType, timestamp: claim.timestamp, tokenRecordId: claim.recordId,
}
const vector = read('vectors/dpp/epcis-lifecycle/v1.json').vectors
  .find(({ id }: { id: string }) => id === 'association-event-component-removed')
const event = JSON.parse(vector.input.claim)
const epcis: SecuredClaim = {
  attestationId: vector.expected.attestation_id, digest: vector.expected.digest_hex,
  subjects: vector.expected.bound_passports, attestationType: vector.expected.event_type,
  representation: 'dpp-epcis-lifecycle-json@1', mediaType: 'application/json',
  securedBytes: vector.input.claim, issuer: event.issuer, timestamp: event.issuedAt,
}
const key = anchor.anchoredBy
const wallet = new ProtoWallet(PrivateKey.fromHex(fixture.anchoringPrivateKey))
const other = PrivateKey.fromHex(fixture.issuerPrivateKey)
const broadcastAt = '2026-12-12T04:21:59.654321+04:00'

// Local, unfunded transactions exercise the output commitments only.
function transaction(...scripts: string[]) {
  const tx = new Transaction()
  tx.addInput({ sourceTXID: 'ab'.repeat(32), sourceOutputIndex: 0, unlockingScript: new UnlockingScript() })
  for (const hex of scripts) tx.addOutput({ satoshis: 1, lockingScript: LockingScript.fromHex(hex) })
  return tx
}

const raw = (...scripts: string[]) => transaction(...scripts).toHex()
const hex = raw(lockingScript)

test('the published native script and delegated signer commit to the same secured claim', async () => {
  const scripts = await buildScripts(native, key, wallet)
  assert.deepEqual(scripts, [{ subject: claim.passportId, lockingScript }])
  const tx = transaction('51', lockingScript, '51')
  const retained = readAnchor(native, tx.toHex(), key, broadcastAt)
  assert.deepEqual(retained, {
    rawTransaction: tx.toHex(), recordId: tx.id('hex'), anchoredBy: key, broadcastAt,
    outputs: [{ subject: claim.passportId, outputIndex: 1, lockingScript }],
  })
  checkAnchor(native, retained, key)
  await assert.rejects(buildScripts(native, key, new ProtoWallet(other)), /signer does not match/)
  assert.throws(() => readAnchor(native, hex, other.toPublicKey().toString(), broadcastAt), /Unexpected/)
  assert.throws(() => readAnchor(native, hex, '', broadcastAt), /anchoring key/)
})

test('EPCIS requires every bound subject exactly once in one transaction, regardless of output order', async () => {
  const scripts = await buildScripts(epcis, key, wallet)
  assert.deepEqual(scripts.map(s => s.subject), epcis.subjects)
  assert.equal(scripts.length, 2)
  const first = scripts[0]!.lockingScript
  const second = scripts[1]!.lockingScript
  const retained = readAnchor(epcis, raw(second, '51', first), key, broadcastAt)
  assert.deepEqual(retained.outputs, [{ ...scripts[1], outputIndex: 0 }, { ...scripts[0], outputIndex: 2 }])
  checkAnchor(epcis, retained, key)
  assert.throws(() => readAnchor(epcis, raw(first), key, broadcastAt), /Missing/)
  assert.throws(() => readAnchor(epcis, raw(first, first), key, broadcastAt), /duplicate/)
  assert.throws(() => readAnchor(epcis, raw(first, second, lockingScript), key, broadcastAt), /Unexpected/)
  await assert.rejects(buildScripts({ ...epcis, subjects: epcis.subjects.slice(0, 1) }, key, wallet), /metadata/)
})

test('a valid anchor signature cannot substitute an unrelated subject, issuer, digest or claim', async () => {
  for (const replacement of [
    { subject: 'urn:example:other' }, { attestationId: epcis.attestationId }, { digest: epcis.digest },
    { issuer: epcis.issuer }, { attestationType: 'Transfer' },
    { representation: epcis.representation }, { mediaType: 'text/plain' },
  ]) {
    const substituted = await buildAttestationAnchor({ ...anchor, ...replacement }, wallet)
    assert.throws(() => readAnchor(native, raw(substituted.toHex()), key, broadcastAt), /Unexpected/)
  }
})

test('altered locking keys, signatures and malformed extra anchors are rejected', () => {
  const wrongKey = lockingScript.slice(0, 2) + key + lockingScript.slice(68)
  const altered = Buffer.from(lockingScript, 'hex')
  altered[altered.length - 6] = altered.at(-6)! ^ 1
  for (const script of [wrongKey, altered.toString('hex'), lockingScript.slice(0, -2)]) {
    assert.throws(() => readAnchor(native, raw(script), key, broadcastAt), /Invalid anchor script/)
    assert.throws(() => readAnchor(native, raw(lockingScript, script), key, broadcastAt), /Invalid anchor script/)
  }
})

test('the original issuer signature and canonical bytes are checked even with recomputed commitments', async () => {
  for (const data of [native, epcis]) {
    const modified = JSON.parse(data.securedBytes)
    modified.signature = modified.signature.slice(0, -1) + (modified.signature.endsWith('0') ? '1' : '0')
    for (const securedBytes of [JSON.stringify(modified), data.securedBytes + ' ']) {
      const digest = sha256(securedBytes)
      const altered = { ...data, securedBytes, digest, attestationId: 'urn:sha256:' + digest }
      await assert.rejects(buildScripts(altered, key, wallet))
    }
  }
  for (const change of [
    { issuer: epcis.issuer }, { subjects: [] }, { tokenRecordId: undefined }, { attestationId: epcis.attestationId },
    { digest: epcis.digest }, { timestamp: epcis.timestamp }, { attestationType: 'Transfer' },
  ]) {
    assert.throws(() => readAnchor({ ...native, ...change }, hex, key, broadcastAt), /metadata/)
  }
})

test('stored evidence must agree with the transaction id, signer, scripts and absolute output positions', () => {
  const proof = readAnchor(native, hex, key, broadcastAt)
  const output = proof.outputs[0]!
  for (const change of [
    { rawTransaction: raw('51', lockingScript) }, { recordId: '00'.repeat(32) }, { anchoredBy: fixture.issuerKey },
    { outputs: [] }, { outputs: [output, output] }, { outputs: [{ ...output, outputIndex: 1 }] },
    { outputs: [{ ...output, subject: 'other' }] }, { outputs: [{ ...output, lockingScript: '51' }] },
  ]) {
    assert.throws(() => checkAnchor(native, { ...proof, ...change }, key), /differs/)
  }
})

test('transaction parsing rejects malformed, unbounded, truncated or empty transactions', () => {
  for (const bytes of ['', 'gg', hex + '0', hex + '00', hex + '\n', hex.slice(0, -2), hex.toUpperCase(),
    '00'.repeat(2 * 1024 * 1024 + 1), new Transaction().toHex(), raw(), raw('51')]) {
    assert.throws(() => readAnchor(native, bytes, key, broadcastAt))
  }
})

test('structurally invalid funding inputs cannot be attached as operator transactions', () => {
  const duplicate = transaction(lockingScript)
  duplicate.addInput({ ...duplicate.inputs[0]! })
  const coinbase = new Transaction()
  coinbase.addInput({ sourceTXID: '00'.repeat(32), sourceOutputIndex: 0xffff_ffff, unlockingScript: new UnlockingScript() })
  coinbase.addOutput({ satoshis: 1, lockingScript: LockingScript.fromHex(lockingScript) })
  for (const tx of [duplicate, coinbase]) {
    assert.throws(() => readAnchor(native, tx.toHex(), key, broadcastAt), /Invalid funding input/)
  }
})

test('a signed claim must name a token output within the unsigned 32-bit index range', async () => {
  const recordId = 'ac'.repeat(32) + ':4294967296'
  const signed = await signLifecycleClaim({ ...fixture.unsignedClaim, recordId }, new ProtoWallet(other))
  const securedBytes = Buffer.from(lifecycleClaimBytes(signed)).toString('utf8')
  const digest = sha256(securedBytes)
  await assert.rejects(buildScripts({
    ...native, tokenRecordId: recordId, securedBytes, digest, attestationId: 'urn:sha256:' + digest,
  }, key, wallet), /Invalid signed native claim/)
})

test('broadcast timestamps must be real calendar instants with a timezone', () => {
  for (const value of ['', 'today', '2026-02-30T00:00:00Z', '2026-10-01T25:00:00Z', '2026-11-01T00:00:00']) {
    assert.throws(() => readAnchor(native, hex, key, value), (err) => err instanceof Problem && err.code === 'time-invalid')
  }
})
