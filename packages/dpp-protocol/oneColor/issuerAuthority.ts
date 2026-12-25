// A private, detached assertion. No DID or additional requirement is
// inserted into an existing v4 deployment.
import { ProtoWallet, Utils, type WalletInterface, type WalletProtocol } from '@bsv/sdk'
import { encodeStrictCbor } from '@bsv/templates'
import { check, digest, type ProofBody } from './record.js'
import { checkDirectProfile } from './walletPolicy.js'

export type EntityAssertion = {
  network: 'main' | 'test', did: string, versionId: string, assertionKey: string
}
export type IssuerRecord = { body: ProofBody, recordId: string }
export type IssuerAuthority = EntityAssertion & {
  format: 'dpp-1color-issuer@1', recordId: string, bodyDigest: string, signature: string
}

const protocolID: WalletProtocol = [1, 'dpp 1color issuer authority']
const format = 'dpp-1color-issuer@1'

function statement(entity: EntityAssertion, record: IssuerRecord) {
  const { network, did, versionId, assertionKey } = entity
  const { body, recordId } = record
  check(Object.keys(entity).length === 4 && /^did:bsv:[0-9a-f]{64}$/.test(did) && /^[0-9a-f]{64}$/.test(versionId) &&
    /^0[23][0-9a-f]{64}$/.test(assertionKey), 'invalid-entity-assertion')
  checkDirectProfile(body, network)
  check(/^[0-9a-f]{64}:0$/.test(recordId) && body.actor === body.issuer &&
    ![body.issuer, body.publisher].includes(assertionKey) &&
    (body.op === 'ISSUE' || body.op === 'UPDATE' && body.event?.changeReason === 'correction' ||
      body.op === 'RETIRE' && body.event?.changeReason === 'profile:voluntary-closure'), 'not-issuer-action')
  const bodyDigest = digest(encodeStrictCbor(body))
  return { format, network, did, versionId, assertionKey, recordId, bodyDigest } as const
}

function args(statement: Omit<IssuerAuthority, 'signature'>) {
  return { protocolID, keyID: statement.recordId, data: encodeStrictCbor(statement) }
}

/** Supply the assertion from an independently authenticated DID document
 * and the record from the direct reader. Historical verification deliberately
 * makes no claim about today's authority or when a signature was made. */
export async function verifyIssuerAuthority(entity: EntityAssertion, record: IssuerRecord, proof: IssuerAuthority) {
  const expected = statement(entity, record)
  check(proof && Object.keys(proof).length === Object.keys(expected).length + 1 &&
    Object.entries(expected).every(([key, value]) => proof[key as keyof IssuerAuthority] === value) &&
    typeof proof.signature === 'string' && /^(?:[0-9a-f]{2}){8,72}$/.test(proof.signature), 'wrong-issuer-authority')
  const result = await new ProtoWallet('anyone').verifySignature({
    ...args(expected), counterparty: expected.assertionKey, signature: Utils.toArray(proof.signature, 'hex'),
  })
  check(result.valid, 'invalid-issuer-authority')
}

export async function signIssuerAuthority(wallet: Pick<WalletInterface, 'getPublicKey' | 'createSignature'>,
  entity: EntityAssertion, record: IssuerRecord) {
  const payload = statement(entity, record)
  check((await wallet.getPublicKey({ identityKey: true })).publicKey === payload.assertionKey, 'wrong-assertion-wallet')
  const { signature } = await wallet.createSignature({ ...args(payload), counterparty: 'anyone' })
  const proof = { ...payload, signature: Utils.toHex(signature) }
  await verifyIssuerAuthority(entity, record, proof)
  return proof
}
