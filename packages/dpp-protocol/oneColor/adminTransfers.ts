/** Private server adapter for direct v4 handovers. No keys, network I/O or
 * broadcast. The host supplies the journal, authenticated session and wallets. */
import { LockingScript, Transaction, UnlockingScript, Utils } from '@bsv/sdk'
import { encodeStrictCbor, OneColor } from '@bsv/templates'
import { openAdminMainnetPilot, type AdminAccess, type MainnetExpectations, type MainnetEvidence } from './adminMainnet.js'
import { minimumFee, unlockBytes, type FeeTerms } from './funding.js'
import { readGeneralPassport, verifyDirectIssueOrigin, type GeneralExpectations } from './index.js'
import { verifyAcceptance } from './reader.js'
import {
  actorProof, check, digest, DIRECT_FORMAT, publisherProof, utc, verifies,
  type Acceptance, type Body, type MainnetTransfer, type ProofBody,
} from './record.js'
import { livePayload, parseTransaction, plainLock, verifySpend, type Source } from './transaction.js'

type Network = 'test' | 'main'
export type TransferOrigin =
  | { network: 'main', expected: MainnetExpectations, evidence: MainnetEvidence }
  | { network: 'test', expected: GeneralExpectations, evidence: MainnetEvidence }
export type TransferRequest = {
  requestId: string, nonce: string, timestamp: string, expiresAt: string,
  controller: string, destinationScript: string, miningFee: FeeTerms['miningFee'],
}
export type TransferProof = { actorSignature: string, publisherSignature: string }
export type TransferEvidence = TransferProof & { request: TransferRequest, acceptance: Acceptance, signed: string }
type Tip = { body: ProofBody, assetId: string, recordId: string, recordDigest: string, source: Source }

function sourceOf(signed: string): Source {
  const tx = parseTransaction(signed)
  const output = tx.outputs[0]
  return { outpoint: tx.id('hex') + ':0', satoshis: output.satoshis!, lockingScript: output.lockingScript.toHex() }
}

function signature(value: string) {
  check(typeof value === 'string' && /^(?:[a-f0-9]{2}){1,72}$/.test(value), 'bad-signature')
  return Uint8Array.from(Utils.toArray(value, 'hex'))
}

function layout(body: Body | MainnetTransfer, actorSignature: Uint8Array, publisherSignature: Uint8Array) {
  const tx = new Transaction()
  tx.addInput({ sourceTXID: body.previous!.split(':')[0], sourceOutputIndex: 0,
    sequence: 0xffffffff, unlockingScript: new UnlockingScript() })
  tx.addOutput({ satoshis: body.carrierSatoshis, lockingScript: OneColor.lockRemainder(body.assetId!, 1n,
    LockingScript.fromHex(body.destinationScript), livePayload({ body, actorSignature, publisherSignature })) })
  return tx
}

function terms(tip: Tip, r: TransferRequest) {
  const prev = tip.body
  const { requestId, nonce, timestamp, expiresAt, controller, destinationScript, miningFee } = r
  check(typeof requestId === 'string' && /^[a-z0-9-]{1,64}$/.test(requestId) &&
    typeof nonce === 'string' && /^[a-f0-9]{64}$/.test(nonce), 'bad-request')
  check(utc(timestamp) && utc(expiresAt) && timestamp > prev.timestamp && expiresAt > timestamp &&
    Date.parse(expiresAt) - Date.parse(timestamp) <= 600000, 'bad-time')
  check(typeof controller === 'string' && /^0[23][a-f0-9]{64}$/.test(controller) &&
    ![prev.controller, prev.publisher, prev.issuer].includes(controller), 'wrong-controller')
  check(typeof destinationScript === 'string' && plainLock(destinationScript) &&
    destinationScript !== prev.destinationScript, 'wrong-destination')
  const body = {
    ...prev, op: 'TRANSFER' as const, previous: tip.recordId, previousDigest: tip.recordDigest,
    assetId: tip.assetId, actor: prev.controller, controller, destinationScript,
    requestId, nonce, timestamp, expiresAt, feeLimitSatoshis: tip.source.satoshis,
  }
  // Both integer fields can only shrink. Charge a single bounded fee from
  // the carrier. No secondary inputs, external payments or change outputs.
  const pad = new Uint8Array(72)
  const draft = layout(body, pad, pad)
  draft.inputs[0].unlockingScript = UnlockingScript.fromHex('00'.repeat(unlockBytes))
  const fee = minimumFee(draft.toBinary().length, miningFee)
  check(fee < tip.source.satoshis && fee <= 500, 'insufficient-carrier')
  body.feeLimitSatoshis = fee
  body.carrierSatoshis = tip.source.satoshis - fee
  return body
}

type Review = ReturnType<typeof terms>
function authorised(body: Review, proof: TransferProof) {
  const actor = signature(proof.actorSignature)
  const publisher = signature(proof.publisherSignature)
  check(verifies(body.actor, actorProof(body), actor), 'bad-actor-signature')
  check(verifies(body.publisher, publisherProof(body, actor), publisher), 'bad-publisher-signature')
  return layout(body, actor, publisher)
}

function inspect(tip: Tip, body: Review, evidence: TransferEvidence): Tip {
  const expected = authorised(body, evidence)
  verifyAcceptance(expected, [tip.source], body, evidence.acceptance)
  const tx = parseTransaction(evidence.signed)
  check(tx.inputs.length === 1 && tx.inputs[0].unlockingScript!.toBinary().length <= unlockBytes, 'unsupported-layout')
  expected.inputs[0].unlockingScript = tx.inputs[0].unlockingScript
  check(expected.toHex() === evidence.signed, 'review-changed')
  check(verifySpend(tx, [tip.source]) === body.feeLimitSatoshis, 'wrong-fee')
  const recordDigest = digest(encodeStrictCbor({ body, actorSignature: signature(evidence.actorSignature),
    publisherSignature: signature(evidence.publisherSignature) }))
  const source = sourceOf(evidence.signed)
  return { body, source, recordId: source.outpoint, recordDigest, assetId: tip.assetId }
}

export async function openAdminTransfers(access: Omit<AdminAccess, 'network'> & { network: Network }) {
  const network = access.network
  const session = await access.currentAdmin()
  async function guard() {
    check(access.enabled === true && (network === 'main' || network === 'test') && access.network === network, 'pilot-disabled')
    check(typeof session === 'string' && session.trim().length > 0 && await access.currentAdmin() === session, 'admin-required')
  }
  await guard()

  async function origin(input: TransferOrigin): Promise<Tip> {
    check(input.network === network, 'wrong-network')
    const { signed, acceptance, confirmation } = input.evidence
    const source = sourceOf(signed)
    if (input.network === 'main') {
      const pilot = await openAdminMainnetPilot({ enabled: true, network: 'main', currentAdmin: () => access.currentAdmin() })
      const { body, recordId, recordDigest, assetId } = await pilot.read(input.expected, input.evidence)
      return { body, recordId, recordDigest, assetId, source }
    }
    const trust = input.expected
    const assetId = verifyDirectIssueOrigin(signed, trust, confirmation)
    check(assetId === trust.assetId, 'wrong-origin')
    const requestId = readGeneralPassport([signed], trust).history[0]?.body.requestId
    check(requestId, 'wrong-origin')
    const report = readGeneralPassport([signed], trust, { [requestId]: acceptance })
    const issue = report.history[0]
    check(report.continuity === 'verified' && report.checks[0].acceptance === 'verified' &&
      issue.body.op === 'ISSUE' && issue.body.format === DIRECT_FORMAT && issue.body.status === 'active' &&
      issue.body.outputIndex === 0 && issue.body.carrierSatoshis <= 500 && !issue.body.event, 'wrong-origin')
    return { ...issue, assetId, source }
  }

  // A checked branch is evidence of authorisation, never proof of an unspent output.
  async function read(input: TransferOrigin, history: readonly TransferEvidence[]) {
    await guard()
    let tip = await origin(input)
    const requests = new Set([tip.body.requestId])
    const nonces = new Set([tip.body.nonce])
    const destinations: Record<string, string> = {}
    const acceptances: Record<string, Acceptance> = { [tip.body.requestId]: input.evidence.acceptance }
    let limit = tip.body.feeLimitSatoshis
    for (const entry of history) {
      const body = terms(tip, entry.request)
      check(!requests.has(body.requestId) && !nonces.has(body.nonce), 'replayed-request')
      tip = inspect(tip, body, entry)
      requests.add(body.requestId)
      nonces.add(body.nonce)
      check(!Object.hasOwn(destinations, body.controller), 'reused-recipient')
      destinations[body.controller] = body.destinationScript
      acceptances[body.requestId] = entry.acceptance
      limit = Math.max(limit, body.feeLimitSatoshis)
    }
    if (input.network === 'test' && history.length) {
      const report = readGeneralPassport([input.evidence.signed, ...history.map(e => e.signed)],
        { ...input.expected, destinations, feeLimitSatoshis: limit }, acceptances)
      check(report.continuity === 'verified' && report.history.at(-1)?.recordDigest === tip.recordDigest &&
        report.checks.every(c => c.acceptance === 'verified'), 'broken-history')
    }
    await guard()
    return tip
  }

  async function prepare(input: TransferOrigin, history: readonly TransferEvidence[], request: TransferRequest, now: () => string) {
    const tip = await read(input, history)
    const body = terms(tip, request)
    const current = async () => {
      await guard()
      const time = now()
      check(utc(time) && time >= body.timestamp && time < body.expiresAt, 'outside-window')
      return time
    }
    await current()
    check(!history.some(e => e.request.controller === body.controller), 'reused-recipient')
    check(!history.some(e => e.request.requestId === body.requestId || e.request.nonce === body.nonce) &&
      body.requestId !== tip.body.requestId && body.nonce !== tip.body.nonce, 'replayed-request')
    const verifyActor = async (value: string) => {
      await current()
      const actor = signature(value)
      check(verifies(body.actor, actorProof(body), actor), 'bad-actor-signature')
      return publisherProof(body, actor)
    }
    const offer = async (proof: TransferProof, acceptance?: Acceptance) => {
      const time = await current()
      const tx = authorised(body, proof)
      if (acceptance) {
        verifyAcceptance(tx, [tip.source], body, acceptance)
        check(acceptance.decision.decisionAt <= time, 'outside-window')
      }
      return tx.toHex()
    }
    async function complete(proof: TransferProof, acceptance: Acceptance, unlockingScript: string) {
      check(acceptance && typeof unlockingScript === 'string' && /^(?:[0-9a-f]{2}){1,108}$/.test(unlockingScript), 'bad-spend')
      const tx = parseTransaction(await offer(proof, acceptance))
      tx.inputs[0].unlockingScript = UnlockingScript.fromHex(unlockingScript)
      const evidence = { request: structuredClone(request), actorSignature: proof.actorSignature,
        publisherSignature: proof.publisherSignature, acceptance, signed: tx.toHex() }
      const report = await read(input, [...history, evidence])
      await current()
      return { evidence, report }
    }
    return { body: structuredClone(body), source: structuredClone(tip.source), verifyActor, offer, complete }
  }
  return { read, prepare }
}
