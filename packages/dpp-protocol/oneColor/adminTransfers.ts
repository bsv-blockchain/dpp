// Modified for the DPP app General Mainnet pilot.
import { reviewDirectPermission } from './walletPolicy.js'
/** Private server adapter for direct v4 handovers. No keys, network I/O or
 * broadcast. The host supplies the journal, authenticated session and wallets. */
import { LockingScript, Transaction, UnlockingScript, Utils } from '@bsv/sdk'
import { encodeStrictCbor, OneColor } from '@bsv/templates'
import { openAdminMainnetPilot, type AdminAccess, type MainnetExpectations, type MainnetEvidence } from './adminMainnet.js'
import { minimumFee, unlockBytes, type FeeTerms } from './funding.js'
import { readGeneralPassport, verifyDirectIssueOrigin, type GeneralExpectations } from './index.js'
import { signRepair } from './repair.js'
import { isPilotBranch } from './mainnetSample.js'
import { directStep, type DirectIntent, type DirectStep } from './direct.js'
import { generalItem } from './general.js'
import { verifyAcceptance } from './reader.js'
import {
  actorProof, check, digest, DIRECT_FORMAT, publisherProof, utc, verifies,
  type Acceptance, type ProofBody,
} from './record.js'
import { livePayload, parseTransaction, terminalScript, verifySpend, type Source } from './transaction.js'

type Network = 'test' | 'main'
export type TransferOrigin =
  | { network: 'main', expected: MainnetExpectations, evidence: MainnetEvidence }
  | { network: 'test', expected: GeneralExpectations, evidence: MainnetEvidence }
export type TransferRequest = DirectIntent & { miningFee: FeeTerms['miningFee'] }
export type TransferProof = { actorSignature: string, publisherSignature: string }
export type TransferEvidence = TransferProof & { request: TransferRequest, acceptance?: Acceptance, signed: string }
type Tip = {
  initial?: { requestId: string, nonce: string, destinationScript: string }
  hold?: string
  key?: { requestId: string, counterparty: string }
  body: ProofBody, assetId: string, recordId: string, recordDigest: string, source: Source }

function sourceOf(signed: string): Source {
  const tx = parseTransaction(signed)
  const output = tx.outputs[0]
  return { outpoint: tx.id('hex') + ':0', satoshis: output.satoshis!, lockingScript: output.lockingScript.toHex() }
}

function signature(value: string) {
  check(typeof value === 'string' && /^(?:[a-f0-9]{2}){1,72}$/.test(value), 'bad-signature')
  return Uint8Array.from(Utils.toArray(value, 'hex'))
}

function layout(body: DirectStep, tip: Tip, actorSignature: Uint8Array, publisherSignature: Uint8Array) {
  const tx = new Transaction()
  tx.addInput({ sourceTXID: body.previous!.split(':')[0], sourceOutputIndex: 0,
    sequence: 0xffffffff, unlockingScript: new UnlockingScript() })
  if (body.op === 'RETIRE') {
    tx.addOutput({ satoshis: 0, lockingScript: terminalScript(encodeStrictCbor({ body, actorSignature, publisherSignature }), DIRECT_FORMAT) })
    tx.addOutput({ satoshis: tip.source.satoshis - body.feeLimitSatoshis,
      lockingScript: LockingScript.fromHex(tip.body.destinationScript) })
    return tx
  }
  tx.addOutput({ satoshis: body.carrierSatoshis, lockingScript: OneColor.lockRemainder(body.assetId!, 1n,
    LockingScript.fromHex(body.destinationScript), livePayload({ body, actorSignature, publisherSignature })) })
  return tx
}

function terms(tip: Tip, r: TransferRequest) {
  const prev = tip.body
  const { requestId, nonce, timestamp, expiresAt, miningFee } = r
  check(typeof requestId === 'string' && /^[a-z0-9-]{1,64}$/.test(requestId) &&
    typeof nonce === 'string' && /^[a-f0-9]{64}$/.test(nonce), 'bad-request')
  check(utc(timestamp) && utc(expiresAt) && timestamp > prev.timestamp && expiresAt > timestamp &&
    Date.parse(expiresAt) - Date.parse(timestamp) <= 600000, 'bad-time')
  const body = directStep(tip, r, 0)
  check(!tip.initial || body.destinationScript !== tip.initial.destinationScript, 'wrong-destination')
  if (r.change === 'correction') generalItem.issuerCorrection!(JSON.parse(prev.publicJSON), JSON.parse(body.publicJSON))
  // Bound the fee field as well as both signatures before deriving the final amount.
  const pad = new Uint8Array(72)
  const draft = layout({ ...body, feeLimitSatoshis: tip.source.satoshis }, tip, pad, pad)
  draft.inputs[0].unlockingScript = UnlockingScript.fromHex('00'.repeat(unlockBytes))
  const fee = minimumFee(draft.toBinary().length, miningFee)
  check(fee < tip.source.satoshis && fee <= 500, 'insufficient-carrier')
  return directStep(tip, r, fee)
}

type Review = ReturnType<typeof terms>
function authorised(tip: Tip, body: Review, proof: TransferProof) {
  const actor = signature(proof.actorSignature)
  const publisher = signature(proof.publisherSignature)
  check(verifies(body.actor, actorProof(body), actor), 'bad-actor-signature')
  check(verifies(body.publisher, publisherProof(body, actor), publisher), 'bad-publisher-signature')
  return layout(body, tip, actor, publisher)
}

function inspect(tip: Tip, body: Review, evidence: TransferEvidence): Tip {
  const expected = authorised(tip, body, evidence)
  if (body.op === 'TRANSFER') {
    check(evidence.acceptance, 'missing-acceptance')
    verifyAcceptance(expected, [tip.source], body, evidence.acceptance)
  } else check(!evidence.acceptance, 'unexpected-acceptance')
  const tx = parseTransaction(evidence.signed)
  check(tx.inputs.length === 1 && tx.inputs[0].unlockingScript!.toBinary().length <= unlockBytes, 'unsupported-layout')
  expected.inputs[0].unlockingScript = tx.inputs[0].unlockingScript
  check(expected.toHex() === evidence.signed, 'review-changed')
  check(verifySpend(tx, [tip.source]) === body.feeLimitSatoshis, 'wrong-fee')
  const recordDigest = digest(encodeStrictCbor({ body, actorSignature: signature(evidence.actorSignature),
    publisherSignature: signature(evidence.publisherSignature) }))
  const source = sourceOf(evidence.signed)
  const key = body.op === 'TRANSFER' ? { requestId: body.requestId, counterparty: body.actor }
    : tip.key ?? { requestId: body.requestId, counterparty: body.issuer }
  const hold = body.event?.changeReason === 'hold' ? source.outpoint : tip.hold
  return { body, source, recordId: source.outpoint, recordDigest, assetId: tip.assetId,
    initial: tip.initial ?? { requestId: tip.body.requestId, nonce: tip.body.nonce, destinationScript: tip.body.destinationScript },
    ...(body.op !== 'RETIRE' && { key }), ...(body.status === 'inactive' && { hold }) }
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
      if (body.op === 'TRANSFER') {
        check(!Object.hasOwn(destinations, body.controller), 'reused-recipient')
        acceptances[body.requestId] = entry.acceptance!
      }
      if (body.op !== 'RETIRE') destinations[body.controller] = body.destinationScript
      limit = Math.max(limit, body.feeLimitSatoshis)
    }
    if (input.network === 'test' && history.length) {
      const report = readGeneralPassport([input.evidence.signed, ...history.map(e => e.signed)],
        { ...input.expected, destinations, feeLimitSatoshis: limit }, acceptances)
      check(report.continuity === 'verified' && report.history.at(-1)?.recordDigest === tip.recordDigest &&
        report.checks.every(c => c.acceptance === 'verified' || c.acceptance === 'not-required'), 'broken-history')
    }
    await guard()
    return tip
  }

  async function prepare(input: TransferOrigin, history: readonly TransferEvidence[], request: TransferRequest, now: () => string) {
    request = structuredClone(request)
    const tip = await read(input, history)
    if (input.network === 'main') {
      check(isPilotBranch(input.expected, [...history.map(e => e.request), request]), 'mainnet-pilot-item-required')
    }
    const body = terms(tip, request)
    const current = async () => {
      await guard()
      const time = now()
      check(utc(time) && time >= body.timestamp && time < body.expiresAt, 'outside-window')
      reviewDirectPermission({ permission: body.actor === body.issuer ? 'endorse' : 'offer',
        network, identity: body.actor, body, previous: tip, now: Date.parse(time) })
      return time
    }
    await current()
    check(body.op !== 'TRANSFER' || !history.some(e => e.request.controller === body.controller), 'reused-recipient')
    check(request.requestId !== tip.initial?.requestId && request.nonce !== tip.initial?.nonce, 'replayed-request')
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
      const tx = authorised(tip, body, proof)
      if (acceptance) {
        check(body.op === 'TRANSFER', 'unexpected-acceptance')
        verifyAcceptance(tx, [tip.source], body, acceptance)
        check(acceptance.decision.decisionAt <= time, 'outside-window')
      }
      return tx.toHex()
    }
    async function complete(proof: TransferProof, acceptance: Acceptance | undefined, unlockingScript: string) {
      check((body.op !== 'TRANSFER' || acceptance) && typeof unlockingScript === 'string' && /^(?:[0-9a-f]{2}){1,108}$/.test(unlockingScript), 'bad-spend')
      const tx = parseTransaction(await offer(proof, acceptance))
      tx.inputs[0].unlockingScript = UnlockingScript.fromHex(unlockingScript)
      const evidence = { request: structuredClone(request), actorSignature: proof.actorSignature,
        publisherSignature: proof.publisherSignature, ...(acceptance && { acceptance }), signed: tx.toHex() }
      const report = await read(input, [...history, evidence])
      await current()
      return { evidence, report }
    }
    return { actor: actorProof(body), body: structuredClone(body), source: structuredClone(tip.source), verifyActor, offer, complete }
  }
  async function observeRepair(input: TransferOrigin, history: readonly TransferEvidence[], id: string, at: string,
    signer: Parameters<typeof signRepair>[3], artefactsDir?: string) {
    const state = await read(input, history)
    if (input.network === 'main') check(isPilotBranch(input.expected, history.map(e => e.request)), 'mainnet-pilot-item-required')
    const bytes = await signRepair(state, id, at, {
      async createSignature(args) {
        await guard()
        return signer.createSignature(args)
      },
    }, artefactsDir)
    await guard()
    return bytes
  }
  return { read, prepare, observeRepair }
}
