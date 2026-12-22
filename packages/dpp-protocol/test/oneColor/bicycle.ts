// Offline fixtures only. Every key here is public test material. The funding
// output is synthetic and the wallets never connect to a provider.
import { LockingScript, P2PKH, PrivateKey, ProtoWallet, SymmetricKey, Transaction, Utils } from '@bsv/sdk'
import { encodeStrictCbor, OneColor } from '@bsv/templates'
import { canonicalJson } from '../../src/canonicalJson.js'
import {
  actorProof, digest, FORMAT, PROCESSOR, PROTOCOL, publisherProof, recipientProof, requirements,
  type Acceptance, type Body, type Decision, type Proof, type RecordEnvelope,
} from '../../experimental/oneColor/record.js'
import { livePayload, terminalScript, type Source } from '../../experimental/oneColor/transaction.js'
import { evidenceDigest, type Expectations } from '../../experimental/oneColor/reader.js'
import { generalItem, type Disclosure } from '../../experimental/oneColor/general.js'

const testKey = (byte: string) => PrivateKey.fromHex(byte.repeat(32))
export const issuer = testKey('12')
export const publisher = testKey('13')
export const receiver = testKey('21')
export const senderSpend = testKey('31')
export const receiverSpend = testKey('32')
export const identity = (key: PrivateKey) => key.toPublicKey().toString()
const destination = (key: PrivateKey) => new P2PKH().lock(key.toPublicKey().toHash())
const passportId = 'https://passports.example/bikes/001'
export const bicycle = {
  notice: 'Demonstration record: no real product stands behind this passport.',
  careNote: 'Wipe the frame with a damp cloth.', category: 'bicycle', manufacturer: 'Example Cycles',
  manufacturerContact: 'support@cycles.example', materials: [{ part: 'Frame', material: 'Aluminium' }],
  name: 'Demonstration city bicycle', profile: 'general', profile_version: 2,
  modelIdentifier: 'CITY-01', serialNumber: 'BIKE-01',
}

export async function makeDisclosure(forPassport = passportId): Promise<Disclosure> {
  const key = SymmetricKey.fromRandom()
  const json = canonicalJson({ provenance: 'Assembled at the fictional Harbour workshop.' })
  const ciphertext = key.encrypt(Utils.toArray(json, 'utf8')) as number[]
  const wrapped = await new ProtoWallet(issuer).encrypt({
    protocolID: PROTOCOL, keyID: 'evidence ' + forPassport, counterparty: identity(receiver),
    plaintext: key.toArray('be', 32),
  })
  return { ciphertext: Utils.toHex(ciphertext), wrappedKey: Utils.toHex(wrapped.ciphertext) }
}

export async function sign(key: PrivateKey, proof: Proof) {
  const { signature } = await new ProtoWallet(key).createSignature({
    ...proof, protocolID: PROTOCOL, counterparty: 'anyone',
  })
  return Uint8Array.from(signature)
}

export async function envelope(body: Body, actor = issuer, countersigner = publisher): Promise<RecordEnvelope> {
  const actorSignature = await sign(actor, actorProof(body))
  const publisherSignature = await sign(countersigner, publisherProof(body, actorSignature))
  return { body, actorSignature, publisherSignature }
}

export type Point = { tx: Transaction, index: number }
export function sourceOf({ tx, index }: Point): Source {
  const output = tx.outputs[index]
  return { outpoint: tx.id('hex') + ':' + index, satoshis: output.satoshis!, lockingScript: output.lockingScript.toHex() }
}

export function proposedSpend(parent: Point, key: PrivateKey, outputs: { satoshis: number, lockingScript: LockingScript }[]) {
  const tx = new Transaction()
  tx.addInput({
    sourceTransaction: parent.tx, sourceTXID: parent.tx.id('hex'), sourceOutputIndex: parent.index,
    unlockingScriptTemplate: (parent.tx.inputs.length ? new OneColor() : new P2PKH()).unlock(key, 'all', false),
  })
  for (const output of outputs) tx.addOutput(output)
  return tx
}

export function recordScript(record: RecordEnvelope): LockingScript {
  const { body } = record
  if (body.op === 'RETIRE') return terminalScript(encodeStrictCbor(record), body.format)
  return OneColor.lockRemainder(body.assetId ?? null, 1n, LockingScript.fromHex(body.destinationScript), livePayload(record))
}

export async function accepted(tx: Transaction, inputSatoshis: number, body: Body, key = receiver,
  decisionAt = '2026-12-19T12:03:00.000Z'): Promise<Acceptance> {
  const decision: Decision = {
    slot: 'recipient', decision: 'accept', decisionAt, evidenceDigest: evidenceDigest(body),
  }
  const signature = await sign(key, recipientProof(tx, [inputSatoshis], body, decision))
  return { decision, signature: Utils.toHex(Array.from(signature)) }
}

const journey = [
  { op: 'ISSUE', status: 'active', amount: 500, change: 0 },
  { op: 'UPDATE', status: 'inactive', amount: 380, change: 20 },
  { op: 'UPDATE', status: 'active', amount: 280, change: 0 },
  { op: 'TRANSFER', status: 'active', amount: 150, change: 30 },
  { op: 'RETIRE', status: 'archived', amount: 0, change: 50 },
] as const

export type Example = { trust: Expectations, transactions: string[], acceptance: Acceptance }

export async function makeExample(disclosure: Disclosure) {
  const firstLock = destination(senderSpend)
  const nextLock = destination(receiverSpend)
  const funding = { tx: new Transaction(1, [], [{ satoshis: 600, lockingScript: firstLock }]), index: 0 }
  const protectedDigest = digest(Utils.toArray(disclosure.ciphertext, 'hex'))
  const points: Point[] = []
  const records: RecordEnvelope[] = []
  let acceptance: Acceptance | undefined
  for (const [i, { op, status, amount, change }] of journey.entries()) {
    const previous = points.at(-1)
    const parent = previous ?? funding
    const spendKey = op === 'RETIRE' ? receiverSpend : senderSpend
    const hour = String(i + 9).padStart(2, '0')
    const body: Body = {
      format: FORMAT, network: 'test', op, status, passportId, subject: 'item:CITY-01/BIKE-01',
      publicJSON: canonicalJson(bicycle), protectedDigest,
      profile: generalItem.edition, profileDigest: generalItem.manifestDigest, profileUri: PROCESSOR, req: requirements,
      issuer: identity(issuer), actor: identity(issuer), publisher: identity(publisher),
      controller: identity(i >= 3 ? receiver : issuer),
      requestId: 'bike-' + i, nonce: String(40 + i).repeat(32),
      timestamp: '2026-12-19T' + hour + ':00:00.000Z', expiresAt: '2026-12-19T' + hour + ':10:00.000Z',
      outputIndex: change ? 1 : 0, units: amount ? 1 : 0, carrierSatoshis: amount, feeLimitSatoshis: 100,
      destinationScript: amount ? (i === 3 ? nextLock : firstLock).toHex() : '',
    }
    if (previous) {
      body.assetId = points[0].tx.id('hex') + '_0'
      body.previous = sourceOf(previous).outpoint
      body.previousDigest = digest(encodeStrictCbor(records[i - 1]))
    }
    if (i === 1) body.event = { eventFormat: 'dpp-event@1', changeReason: 'hold', scope: 'transfer-and-retirement' }
    if (i === 2) body.event = {
      eventFormat: 'dpp-event@1', changeReason: 'release',
      references: [{ purpose: 'target', recordId: sourceOf(points[1]).outpoint }],
    }
    if (op === 'RETIRE') body.event = { eventFormat: 'dpp-event@1', changeReason: 'profile:voluntary-closure' }
    const record = await envelope(body)
    const outputs: { lockingScript: LockingScript, satoshis: number }[] = [
      { lockingScript: recordScript(record), satoshis: amount },
    ]
    if (change) outputs.unshift({ lockingScript: destination(spendKey), satoshis: change })
    const tx = proposedSpend(parent, spendKey, outputs)
    if (op === 'TRANSFER') acceptance = await accepted(tx, sourceOf(parent).satoshis, body)
    await tx.sign()
    points.push({ tx, index: body.outputIndex })
    records.push(record)
  }
  const trust: Expectations = {
    funding: sourceOf(funding), assetId: points[0].tx.id('hex') + '_0', passportId, subject: 'item:CITY-01/BIKE-01',
    issuer: identity(issuer), publisher: identity(publisher), feeLimitSatoshis: 100,
    destinations: { [identity(issuer)]: firstLock.toHex(), [identity(receiver)]: nextLock.toHex() },
  }
  const example: Example = { trust, transactions: points.map(p => p.tx.toHex()), acceptance: acceptance! }
  return { example, points, records, funding }
}
