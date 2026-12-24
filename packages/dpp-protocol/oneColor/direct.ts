// Shared, deterministic review for the limited direct v4 branch. No keys or I/O.
import { canonicalJson } from '../src/canonicalJson.js'
import type { Body, ProofBody } from './record.js'

export type Change = 'hold' | 'release' | 'correction' | 'retire'
export type DirectIntent = Pick<Body, 'controller' | 'destinationScript' | 'timestamp' | 'expiresAt' | 'requestId' | 'nonce'> & {
  change?: Change
  careNote?: string
}
export type Previous = { body: ProofBody, assetId: string, recordId: string, recordDigest: string, hold?: string }
export type DirectStep = Omit<Body, 'network' | 'op' | 'format'> & ({ network: 'main' } | { network: 'test' }) & {
  outputIndex: 0, op: 'UPDATE' | 'TRANSFER' | 'RETIRE', format: 'dpp-1color@4',
  assetId: string, previous: string, previousDigest: string
}

function requireRule(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error(reason)
}

export function intentFrom(body: DirectStep): DirectIntent {
  const { controller, destinationScript, requestId, nonce, timestamp, expiresAt } = body
  const reason = body.event?.changeReason
  requireRule(reason === undefined || reason === 'hold' || reason === 'release' || reason === 'correction' ||
    reason === 'profile:voluntary-closure', 'unsupported-change')
  return { controller, destinationScript, requestId, nonce, timestamp, expiresAt,
    change: reason === 'profile:voluntary-closure' ? 'retire' : reason,
    ...(reason === 'correction' && { careNote: JSON.parse(body.publicJSON).careNote }) }
}

export function directStep(tip: Previous, r: DirectIntent, cost: number): DirectStep {
  const prev = tip.body
  const { requestId, nonce, timestamp, expiresAt, controller, destinationScript, change, careNote } = r
  requireRule(prev.format === 'dpp-1color@4' && prev.units === 1 && !prev.custodian &&
    (prev.status === 'inactive' ? tip.hold : prev.status === 'active' && !tip.hold), 'closed-or-unsupported')
  requireRule(!tip.hold || change === 'release' || change === 'correction', 'outstanding-hold')
  requireRule(change === 'correction' || careNote === undefined, 'unexpected-correction')
  requireRule(Number.isSafeInteger(cost) && cost >= 0 && cost < prev.carrierSatoshis, 'insufficient-carrier')
  const body: DirectStep = {
    ...prev, outputIndex: 0, format: prev.format, op: 'UPDATE', previous: tip.recordId, previousDigest: tip.recordDigest,
    assetId: tip.assetId, actor: prev.controller, controller, destinationScript, requestId, nonce, timestamp,
    expiresAt, feeLimitSatoshis: cost, carrierSatoshis: prev.carrierSatoshis - cost,
  }
  delete body.event
  const eventFormat = 'dpp-event@1'
  if (change === 'retire') {
    requireRule(controller === prev.controller && destinationScript === '', 'wrong-retirement')
    return { ...body, op: 'RETIRE', actor: prev.issuer, units: 0, status: 'archived', carrierSatoshis: 0,
      event: { eventFormat, changeReason: 'profile:voluntary-closure' } }
  }
  requireRule(typeof destinationScript === 'string' && /^76a914[0-9a-f]{40}88ac$/.test(destinationScript), 'wrong-destination')
  if (change === undefined) {
    requireRule(typeof controller === 'string' && /^0[23][a-f0-9]{64}$/.test(controller) &&
      ![prev.controller, prev.publisher, prev.issuer].includes(controller), 'wrong-controller')
    requireRule(destinationScript !== prev.destinationScript, 'wrong-destination')
    return { ...body, op: 'TRANSFER' }
  }
  requireRule(controller === prev.controller, 'wrong-controller')
  requireRule(prev.op === 'ISSUE' ? destinationScript !== prev.destinationScript :
    destinationScript === prev.destinationScript, 'wrong-destination')
  if (change === 'hold') return { ...body, status: 'inactive', event: { eventFormat, changeReason: 'hold' } }
  if (change === 'release') {
    requireRule(tip.hold, 'wrong-hold')
    return { ...body, status: 'active', event: { eventFormat, changeReason: 'release',
      references: [{ purpose: 'target', recordId: tip.hold }] } }
  }
  const product = JSON.parse(prev.publicJSON)
  requireRule(change === 'correction' && typeof careNote === 'string' && careNote.trim() &&
    careNote.length <= 320 && careNote !== product.careNote, 'invalid-correction')
  return { ...body, actor: prev.issuer, publicJSON: canonicalJson({ ...product, careNote }),
    event: { eventFormat, changeReason: 'correction' } }
}
