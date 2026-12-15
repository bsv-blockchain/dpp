import assert from 'node:assert/strict'
import { Transaction } from '@bsv/sdk'
import { findDppOutputs, ownerBlobHash } from '@bsv/dpp-protocol'
import { headers, holderWallet } from './lifecycle.js'
import { unpack, verify } from './recovery.js'
import type { VerifyHeld } from './retained.js'

export const requireArchive: VerifyHeld = async ({ envelope, anchorBeef, custody, body, notes }, roots, ids) => {
  const { states } = unpack(envelope)
  const held = await verify({
    states, anchor: Transaction.fromBEEF(anchorBeef), body, notes, ...custody, reader: holderWallet,
  }, headers(roots), ids)
  const required = ['actorSignatures', 'publisherSignatures', 'subjectBinding', 'linkage', 'inclusion',
    'anchorSignature', 'anchorKeyDerivation', 'externalCredentialProof', 'anchorDigestAndMetadataBinding', 'evidenceAvailability']
  for (const name of required) assert.equal(held.checks[name], 'pass', name)
  assert.equal(held.anchorInclusion, 'pass')
  assert.equal(held.receipts, 2)
  assert(held.protectedAccess && (!ids.length || held.snapshotComplete))
  // No extra fields are permitted in these profiles. These bytes have a separate inventory pin.
  assert.equal(held.attachment, false)
  assert.equal(ownerBlobHash(notes), ownerBlobHash([...Buffer.from('Assembly instructions')]))
  const payload = findDppOutputs(states[0])[0].state.payloadPublic
  assert(states.every(t => findDppOutputs(t)[0].state.payloadPublic === payload))
}
