// Modified for the DPP app General Mainnet pilot.
// The public projection deliberately has no recipient receipts, access grants or account references.
import { ISSUE } from '@bsv/color-permission-module'
import { Utils } from '@bsv/sdk'
import { decodeStrictCbor, encodeStrictCbor } from '@bsv/templates'
import { canonicalJson } from '../src/canonicalJson.js'
import { directStep, intentFrom, type DirectStep, type Previous } from './direct.js'
import { isPilotBranch } from './mainnetSample.js'
import { readGeneralScope } from './generalScope.js'
import { generalFor, generalItem } from './general.js'
import { verifyAcceptance } from './reader.js'
import { type Acceptance, requiresAcceptance, actorProof, check, digest, isMap, pilotBody, PROCESSOR, publisherProof, verifies } from './record.js'
import { candidate, livePayload, parseTransaction, plainLock, terminalScript, verifySpend, type Source } from './transaction.js'

export type DirectPins = { network: 'main' | 'test', genesis: string, passportId: string, issuer: string, publisher: string, fundingMode?: 'brc100' }
export type PublicBranch = {
  funding: Source, transactions: string[]
  additionalInputs?: Source[]
}

// Callers authenticate the pins and funding output independently. An internally
// consistent branch is neither proof of inclusion nor a claim to be the sole tip.
export function readDirectEvidence(pins: DirectPins, evidence: PublicBranch,
  receipts: Readonly<Record<string, Acceptance>> = {}) {
  const { network, passportId, issuer, publisher, genesis } = pins
  const assetId = genesis + '_0'
  const history: Previous[] = []
  const requests = new Set<string>()
  const nonces = new Set<string>()
  const destinations = new Map<string, string>()
  const undisclosed: string[] = []
  const checked = new Set<string>()
  let receivingKey: { assetId: string, senderIdentityKey: string, derivationPrefix: string, derivationSuffix: string } | undefined
  // The authenticated genesis ID commits to the complete wallet layout.
  // The private issuer confirmation and holder receipts stay off the public path.
  const walletIssue = pins.fundingMode === 'brc100'
  check(walletIssue ? network === 'main' && Array.isArray(evidence.additionalInputs)
    : pins.fundingMode === undefined && evidence.additionalInputs === undefined, 'wrong-funding-mode')
  let source = evidence.funding
  check(plainLock(source.lockingScript) && evidence.transactions.length > 0, 'missing-origin')
  for (const hex of evidence.transactions) {
    const prev = history.at(-1)
    const tx = parseTransaction(hex)
    const id = tx.id('hex')
    const recordId = id + ':0'
    const treasury = !prev && walletIssue
    const effect = candidate(tx, prev?.assetId, treasury)
    const { receipt, token } = effect
    const data = receipt ? decodeStrictCbor(receipt.bytes) : decodeStrictCbor(token!.payload!)
    const envelope = receipt ? data : isMap(data) && isMap(data.ext) ? data.ext[PROCESSOR] : undefined
    check(isMap(envelope) && isMap(envelope.body) && envelope.actorSignature instanceof Uint8Array &&
      envelope.publisherSignature instanceof Uint8Array, 'missing-record')
    const body = pilotBody(envelope.body, network)
    const { actorSignature, publisherSignature } = envelope
    const record = { body, actorSignature, publisherSignature }
    const bytes = encodeStrictCbor(record)
    const recordDigest = digest(bytes)
    check(effect.index === 0 && body.outputIndex === 0 && body.destinationScript === effect.destinationScript &&
      body.carrierSatoshis === tx.outputs[0].satoshis && body.units === (receipt ? 0 : 1), 'wrong-effect')
    check(receipt ? body.op === 'RETIRE' && terminalScript(bytes, body.format).toHex() === receipt.script
      : body.op !== 'RETIRE' && Utils.toHex(token!.payload!) === Utils.toHex(livePayload(record)), 'bad-payload')
    check(verifies(body.actor, actorProof(body), actorSignature) &&
      verifies(publisher, publisherProof(body, actorSignature), publisherSignature), 'bad-signature')
    const sources = treasury ? [source, ...evidence.additionalInputs!] : [source]
    if (treasury) {
      check(network === 'main' && body.op === 'ISSUE' && isPilotBranch(body) &&
        body.feeLimitSatoshis === 1000, 'wrong-origin')
      check(sources.every(s => plainLock(s.lockingScript) && s.lockingScript !== body.destinationScript) &&
        new Set(sources.map(s => s.outpoint)).size === sources.length, 'bad-funding')
      check(tx.outputs.slice(1).every(o => o.lockingScript.toHex() !== body.destinationScript), 'unexpected-change')
    }
    const fee = verifySpend(tx, sources)
    check(fee > 0 && (treasury ? fee <= body.feeLimitSatoshis : fee === body.feeLimitSatoshis) &&
      fee <= (prev ? 500 : 1000), 'wrong-fee')
    check(!requests.has(body.requestId) && !nonces.has(body.nonce), 'replayed-request')
    check(Date.parse(body.expiresAt) - Date.parse(body.timestamp) <= 600000, 'bad-time')
    requests.add(body.requestId)
    nonces.add(body.nonce)
    if (!prev) {
      check(id === genesis && body.passportId === passportId && body.issuer === issuer && body.actor === issuer &&
        body.publisher === publisher && body.op === 'ISSUE' && !body.event && !body.findingGrounds &&
        body.status === 'active' && body.carrierSatoshis === 500, 'wrong-origin')
      const keys = [issuer, publisher, body.controller]
      check(new Set(keys).size === 3 && keys.every(k => /^0[23][a-f0-9]{64}$/.test(k)), 'bad-identities')
      check(treasury || !tx.outputs[1] || tx.outputs[1].lockingScript.toHex() === source.lockingScript, 'unexpected-change')
      const product = JSON.parse(body.publicJSON)
      if (!body.subject.startsWith('item:')) readGeneralScope(network, body, product.modelIdentifier)
      check(body.profile === generalItem.edition && body.profileDigest === generalItem.manifestDigest &&
        canonicalJson(product) === body.publicJSON && generalFor(body.subject).subjectOf(product) === body.subject, 'wrong-subject')
    } else {
      check(body.op !== 'ISSUE' && body.timestamp > prev.body.timestamp, 'wrong-operation')
      const expected = directStep(prev, intentFrom(body as DirectStep), fee)
      check(Utils.toHex(encodeStrictCbor(expected)) === Utils.toHex(encodeStrictCbor(body)), 'wrong-successor')
      if (body.event?.changeReason === 'correction') {
        generalItem.issuerCorrection!(JSON.parse(prev.body.publicJSON), JSON.parse(body.publicJSON))
      }
      check(receipt ? tx.outputs[1]?.lockingScript.toHex() === prev.body.destinationScript : !tx.outputs[1], 'unexpected-change')
      if (body.op === 'TRANSFER') check(!destinations.has(body.controller), 'reused-recipient')
      if (!receipt) {
        check(body.destinationScript !== history[0].body.destinationScript, 'wrong-destination')
        destinations.set(body.controller, body.destinationScript)
      }
    }
    if (requiresAcceptance(body)) {
      if (Object.hasOwn(receipts, body.requestId)) {
        verifyAcceptance(tx, sources, body, receipts[body.requestId])
        checked.add(body.requestId)
      } else undisclosed.push(body.requestId)
    }
    if (!prev || body.op === 'TRANSFER' || (body.op === 'UPDATE' && prev.body.op === 'ISSUE')) {
      receivingKey = { assetId: prev ? assetId : ISSUE, senderIdentityKey: body.op === 'TRANSFER' ? body.actor : issuer,
        derivationPrefix: network === 'main' ? 'dpp4-mainnet-pilot' : 'dpp4', derivationSuffix: body.requestId }
    }
    if (receipt) receivingKey = undefined
    const hold = body.event?.changeReason === 'hold' ? recordId : prev?.hold
    history.push({ body, assetId, recordId, recordDigest, ...(body.status === 'inactive' && { hold }) })
    source = { outpoint: recordId, satoshis: body.carrierSatoshis, lockingScript: tx.outputs[0].lockingScript.toHex() }
  }
  check(Object.keys(receipts).every(id => checked.has(id)), 'unexpected-acceptance')
  return { history, assetId, receivingKey, publicHistory: 'verified' as const, undisclosed,
    continuity: undisclosed.length ? 'incomplete' as const : 'verified' as const,
    inclusion: 'unknown' as const, spendability: 'unknown' as const }
}

export type DirectBundle = {
  evidence: PublicBranch
  repairs: { id: string, at: string, recordId: string, claim: string, source: string }[]
  unavailable: number
}

// Pins never come from the download under review. The caller may have
// received private acceptances by a different, authorised route.
export async function reviewDirectBundle(pins: DirectPins, bundle: DirectBundle,
  receipts?: Readonly<Record<string, Acceptance>>, artefactsDir?: string) {
  const { readRepair } = await import('./publicRepair.js')
  const { history, receivingKey, ...report } = readDirectEvidence(pins, bundle.evidence, receipts)
  const ids = new Set<string>()
  const repairs = []
  check(Array.isArray(bundle.repairs) && Number.isSafeInteger(bundle.unavailable) && bundle.unavailable >= 0, 'bad-bundle')
  for (const observation of bundle.repairs) {
    const result = await readRepair(history, Utils.toArray(observation.claim, 'utf8'), artefactsDir)
    check(!ids.has(result.id) && Utils.toUTF8(result.source) === observation.source && result.id === observation.id &&
      result.recordId === observation.recordId && result.at === observation.at, 'wrong-repair')
    ids.add(result.id)
    repairs.push({ recordId: result.recordId, at: result.at })
  }
  return { ...report, history, receivingKey, repairs, unavailable: bundle.unavailable }
}
