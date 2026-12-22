// A separate synthetic bicycle and two independent funding outputs. The
// second issuer accepts control of its own new unit. Neither history reuses
// the transaction inputs from the ordinary handover example.
import { P2PKH, Transaction, Utils, type PrivateKey } from '@bsv/sdk'
import { encodeStrictCbor } from '@bsv/templates'
import { canonicalJson } from '../../src/canonicalJson.js'
import { generalItem } from '../../experimental/oneColor/general.js'
import { replacementEvent } from '../../experimental/oneColor/links.js'
import { readHistory, type Expectations } from '../../experimental/oneColor/reader.js'
import { fixedPublisher } from '../../experimental/oneColor/publishers.js'
import { digest, FORMAT, PROCESSOR, requirements, type Body, type RecordEnvelope } from '../../experimental/oneColor/record.js'
import {
  approvalDigest, planProof, replacementPlan, type Approval, type Replacement,
} from '../../experimental/oneColor/succession.js'
import {
  bicycle, envelope, identity, issuer, proposedSpend, publisher, receiver, receiverSpend, recordScript,
  senderSpend, sign, sourceOf, type Point,
} from './bicycle.js'

const lock = (key: PrivateKey) => new P2PKH().lock(key.toPublicKey().toHash())
const fund = (satoshis: number, key: PrivateKey): Point => ({
  tx: new Transaction(1, [], [{ lockingScript: lock(key), satoshis }]), index: 0,
})

function expectations(passportId: string, actor: PrivateKey, funding: Point): Expectations {
  return {
    passportId, issuer: identity(actor), publisher: identity(publisher), funding: sourceOf(funding),
    assetId: '', subject: 'item:CITY-01/BIKE-03', feeLimitSatoshis: 100,
    destinations: { [identity(issuer)]: lock(senderSpend).toHex(), [identity(receiver)]: lock(receiverSpend).toHex() },
  }
}

function request(i: number) {
  const hour = String(i + 8).padStart(2, '0')
  return {
    requestId: 'replace-' + i, nonce: String(61 + i).repeat(32),
    timestamp: '2026-12-19T' + hour + ':00:00.000Z', expiresAt: '2026-12-19T' + hour + ':10:00.000Z',
  }
}

function issueBody(trust: Expectations, i: number): Body {
  return {
    format: FORMAT, network: 'test', op: 'ISSUE', status: 'active', ...request(i),
    passportId: trust.passportId, subject: trust.subject, profile: generalItem.edition,
    publicJSON: canonicalJson({ ...bicycle, serialNumber: 'BIKE-03' }),
    // A placeholder commitment only. This case makes no disclosure claim.
    protectedDigest: '5a'.repeat(32), profileDigest: generalItem.manifestDigest,
    profileUri: PROCESSOR, req: requirements, issuer: trust.issuer, actor: trust.issuer,
    publisher: fixedPublisher(trust.publisher), controller: trust.issuer, units: 1, outputIndex: 0,
    carrierSatoshis: trust.funding.satoshis - 100, destinationScript: trust.destinations[trust.issuer],
    feeLimitSatoshis: 100,
  }
}

type SignedPoint = Point & { record: RecordEnvelope }
async function spend(parent: Point, body: Body, actor: PrivateKey, key: PrivateKey): Promise<SignedPoint> {
  const record = await envelope(body, actor)
  const outputs = [{ satoshis: body.carrierSatoshis, lockingScript: recordScript(record) }]
  if (body.outputIndex === 1) outputs.unshift({ satoshis: sourceOf(parent).satoshis - 100, lockingScript: lock(key) })
  const tx = proposedSpend(parent, key, outputs)
  await tx.sign()
  return { tx, index: body.outputIndex, record }
}

const next = (parent: SignedPoint, trust: Expectations, i: number) => ({
  ...parent.record.body, ...request(i), assetId: trust.assetId, previous: sourceOf(parent).outpoint,
  previousDigest: digest(encodeStrictCbor(parent.record)),
})

export async function replacement(options: {
  id?: string, passportId?: string, hold?: Partial<Body>, issue?: Partial<Body>, closure?: Partial<Body>,
  approveAs?: PrivateKey, acceptAs?: PrivateKey,
} = {}) {
  const originalFunds = fund(500, senderSpend)
  const replacementFunds = fund(450, receiverSpend)
  const source = expectations('https://passports.example/bikes/003', issuer, originalFunds)
  const successor = expectations(options.passportId ?? 'https://passports.example/bikes/004', receiver, replacementFunds)
  const trust = { source, successor }
  const original = await spend(originalFunds, issueBody(source, 0), issuer, senderSpend)
  source.assetId = original.tx.id('hex') + '_0'
  const before = readHistory([original.tx.toHex()], source, generalItem).history[0]
  const plan = replacementPlan({
    processId: options.id ?? 'replacement-01',
    approvedAt: '2026-12-19T08:30:00.000Z', expiresAt: '2026-12-19T11:30:00.000Z',
  }, before, trust)
  const approval: Approval = {
    plan,
    sourceSignature: Utils.toHex(Array.from(await sign(options.approveAs ?? issuer, planProof(plan, 'source')))),
    issuerSignature: Utils.toHex(Array.from(await sign(options.acceptAs ?? receiver, planProof(plan, 'issuer')))),
  }
  const hash = approvalDigest(approval)
  const hold = await spend(original, {
    ...next(original, source, 1), op: 'UPDATE', status: 'inactive', carrierSatoshis: 300,
    event: replacementEvent({ role: 'reservation', digest: hash }), ...options.hold,
  }, issuer, senderSpend)
  const issue = await spend(replacementFunds, {
    ...issueBody(successor, 2),
    event: replacementEvent({
      role: 'successor', digest: hash, source: {
        passportId: source.passportId, genesis: sourceOf(original).outpoint, recordId: sourceOf(hold).outpoint,
      },
    }), ...options.issue,
  }, receiver, receiverSpend)
  successor.assetId = issue.tx.id('hex') + '_0'
  const close = await spend(hold, {
    ...next(hold, source, 3), op: 'RETIRE', status: 'archived', carrierSatoshis: 0,
    units: 0, outputIndex: 1, destinationScript: '',
    event: replacementEvent({
      role: 'closure', digest: hash, target: sourceOf(hold).outpoint, successor: {
        passportId: successor.passportId, genesis: sourceOf(issue).outpoint, recordId: sourceOf(issue).outpoint,
      },
    }), ...options.closure,
  }, issuer, senderSpend)
  const evidence = {
    source: [original.tx.toHex(), hold.tx.toHex(), close.tx.toHex()],
    successor: [issue.tx.toHex()], approval,
  }
  return { trust, evidence, original, hold, issue, close } satisfies Replacement & Record<string, unknown>
}
