// Public inputs for test-recovery.sh. All transactions here are synthetic and unfunded.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { LockingScript, Transaction, UnlockingScript } from '@bsv/sdk'

const json = name => JSON.parse(readFileSync(new URL('../../../fixtures/' + name, import.meta.url), 'utf8'))

function sample() {
  if (process.env.DPP_GS1_ARTEFACTS_DIR) {
    const { input, expected } = json('vectors/dpp/epcis-lifecycle/v1.json').vectors
      .find(v => v.id === 'association-event-component-removed')
    return {
      body: { representation: input.representation, claim: input.claim },
      securedBytes: input.claim, digest: expected.digest_hex, id: expected.attestation_id,
      subjects: expected.bound_passports, issuer: JSON.parse(input.claim).issuer,
    }
  }
  const native = json('attestation-anchor-v1.json')
  return {
    body: native.claim, securedBytes: native.representationBytes, digest: native.digest,
    id: native.anchor.attestationId, subjects: [native.claim.passportId], issuer: native.claim.issuer,
  }
}

export const fixture = sample()

export function syntheticReceipt(prepared, exporter) {
  assert.equal(prepared.attestationId, fixture.id)
  assert.equal(prepared.anchoredBy, exporter)
  assert.equal(prepared.broadcast, 'none')
  assert.deepEqual(prepared.outputs.map(o => o.subject), fixture.subjects)
  const tx = new Transaction()
  tx.addInput({ sourceTXID: 'ab'.repeat(32), sourceOutputIndex: 7, unlockingScript: new UnlockingScript() })
  // An unrelated output ensures a reader cannot assume the first anchor is at index zero.
  tx.addOutput({ satoshis: 1, lockingScript: LockingScript.fromHex('51') })
  const outputs = prepared.outputs.map((output, index) => {
    tx.addOutput({ satoshis: 1, lockingScript: LockingScript.fromHex(output.lockingScript) })
    return { ...output, outputIndex: index + 1 }
  })
  return {
    recordId: tx.id('hex'), rawTransaction: tx.toHex(), broadcastAt: new Date().toISOString(), anchoredBy: exporter, outputs,
  }
}

export function checkCommitment(view, receipt, subject) {
  const { recordId, broadcastAt, anchoredBy, outputs } = receipt
  const output = outputs.find(o => o.subject === subject)
  assert.ok(output)
  assert.equal(view.anchored, true)
  assert.equal(view.inclusion, 'not-evaluated')
  assert.deepEqual(view.anchor, { recordId, broadcastAt, anchoredBy, ...output, format: 'bsv-attestation-anchor-v1' })
}
