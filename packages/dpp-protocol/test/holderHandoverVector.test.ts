import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PublicKey, Signature, Spend, Transaction } from '@bsv/sdk'
import { describe, expect, it } from 'vitest'
import {
  canonicalJson, findDppOutputs, inspectHolderDestination, type HolderDestinationProof, type HolderDestinationRequest,
} from '../src/index.js'

// Three separate synthetic exchanges produced by another writer. Only the test
// identities may disclose their item linkage. No wallet or live network is used.
interface Vector {
  id: string
  candidate: string
  challenge: { purpose: string; decisionAt: string; quote?: string; nonce?: string; evidenceHash?: string }
  terms: Record<string, unknown>
  request: HolderDestinationRequest
  proof: HolderDestinationProof
}
const vectors = JSON.parse(readFileSync(new URL('./fixtures/holder-handover.json', import.meta.url), 'utf8')) as Vector[]
const digest = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex')

function checkSpend(tx: Transaction, index: number, parent: Transaction) {
  const input = tx.inputs[index]
  expect(input.sourceTXID).toBe(parent.id('hex'))
  const source = parent.outputs[input.sourceOutputIndex]
  const spend = new Spend({
    sourceTXID: parent.id('hex'), sourceOutputIndex: input.sourceOutputIndex,
    sourceSatoshis: source.satoshis!, lockingScript: source.lockingScript, transactionVersion: tx.version,
    otherInputs: tx.inputs.filter((_, i) => i !== index), outputs: tx.outputs,
    unlockingScript: input.unlockingScript!, inputSequence: input.sequence!, inputIndex: index, lockTime: tx.lockTime,
  })
  expect(spend.validate()).toBe(true)
  return source.satoshis!
}

describe('private handover across implementations', () => {
  it('includes the three agreed examples', () => {
    expect(vectors.map(v => v.id)).toEqual(['recipient-issue', 'managed-exit', 'first-transfer'])
  })

  for (const { id, candidate, challenge, request, terms, proof } of vectors) {
    it('binds the terms, decision, destination and final transaction for ' + id, () => {
      const at = new Date(challenge.decisionAt)
      const inspect = (change: Partial<HolderDestinationRequest> = {}) =>
        inspectHolderDestination(candidate, { ...request, ...change } as HolderDestinationRequest, at, proof)
      expect(digest(terms)).toBe(request.termsDigest)
      expect(digest(challenge)).toBe(request.nonce)
      expect(inspect()).toBe('matched')
      expect(inspect({ network: 'main' })).toBe('proof')
      expect(inspect({ nonce: digest({ ...challenge, decisionAt: new Date(at.getTime() + 1).toISOString() }) })).toBe('proof')
      expect(inspectHolderDestination(candidate, request, new Date(request.expiresAt), proof)).toBe('window')
      const tx = Transaction.fromHex(candidate)
      const { state, lockingPublicKey } = findDppOutputs(tx)[0]
      expect(lockingPublicKey.toString()).toBe(state.ownerIdentityKey)

      if (request.op === 'ISSUE') {
        expect(terms).toMatchObject({ purpose: 'dpp-wallet-issue@2', destinationKey: state.ownerIdentityKey,
          ownerHash: state.payloadOwnerHash, feePayer: 'service' })
        return
      }

      expect(inspect({ receipt: undefined })).toBe('receipt')
      expect(inspect({ recipientIdentityKey: request.actorIdentityKey })).toBe('recipient')
      expect(inspect({ termsDigest: digest({ ...terms, feePayer: 'someone else' }) })).toBe('receipt')
      const previous = Transaction.fromHex(request.predecessor)
      const value = checkSpend(tx, 0, previous)
      if (id === 'managed-exit') {
        expect(terms).toMatchObject({ purpose: 'dpp-wallet-exit@2', ownerHash: state.payloadOwnerHash })
        const presentation = Buffer.from(String(terms.terms), 'hex')
        expect(JSON.parse(presentation.toString())).toMatchObject({ purpose: 'dpp-wallet-offer@2', feePayer: 'service',
          destination: state.ownerIdentityKey, recipient: request.recipientIdentityKey, publisher: request.publisherIdentityKey })
        const offer = terms.offer as { signature: string }
        expect(PublicKey.fromString(state.ownerIdentityKey).verify([...presentation], Signature.fromDER(offer.signature, 'hex'))).toBe(true)
      } else {
        expect(terms).toMatchObject({ purpose: 'dpp-onward-terms@2', genesis: request.lineageGenesis,
          predecessor: request.lineageGenesis, publisher: request.publisherIdentityKey, sender: request.actorIdentityKey,
          request: { destination: state.ownerIdentityKey, recipient: request.recipientIdentityKey, nonce: challenge.nonce } })
        expect(inspect({ nonce: digest({ ...challenge, evidenceHash: '00'.repeat(32) }) })).toBe('proof')
        expect(tx.inputs).toHaveLength(2)
        expect(tx.outputs).toHaveLength(1)
        const funding = Transaction.fromHex(String(terms.feeParent))
        expect(funding.inputs).toHaveLength(0) // Synthetic fee parent, no settlement.
        const fee = value + checkSpend(tx, 1, funding) - tx.outputs[0].satoshis!
        expect(fee).toBe(terms.syntheticFee)
      }
    })
  }
})
