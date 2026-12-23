import { Utils } from '@bsv/sdk'
import { encodeStrictCbor } from '@bsv/templates'
import { ALLOCATION, check, digest, message, RESULT, sameMap, utc, verifies, type Endpoint } from './record.js'
import type { LotExpectations } from './lot.js'
import type { Profile, State } from './reader.js'

export type AllocationPin = LotExpectations & { issueDestination: string }

export type Draw = Endpoint & {
  recordDigest: string, controller: string, grams: number, remainingGrams: number
}
export type Output = Pick<LotExpectations, 'passportId' | 'subject' | 'issuer' | 'publisher' | 'funding'> & {
  grams: number, destination: string, evidenceDigest: string
}
export type AllocationPlan = {
  format: typeof ALLOCATION, network: 'test', processId: string, approvedAt: string, expiresAt: string,
  profile: string, profileDigest: string, unit: 'GRM', basis: 'net', toleranceGrams: 0,
  sources: Draw[], outputs: Output[], lossGrams: number, lossReason: 'none' | 'milling'
}
export type Confirmation = {
  format: typeof RESULT, approval: string, measuredAt: string, confirmedAt: string,
  holds: Endpoint[], issues: Endpoint[],
}
export type Approval = { plan: AllocationPlan, signatures: string[] }
export type Receipt = { result: Confirmation, signatures: string[] }

export const commitment = (value: Approval | Receipt) => digest(encodeStrictCbor(value))
export const endpoint = (state: State): Endpoint => ({
  passportId: state.body.passportId, genesis: state.body.assetId?.replace('_', ':') ?? state.recordId,
  recordId: state.recordId,
})

export function outputFor(pin: AllocationPin, grams: number, evidenceDigest: string): Output {
  const { passportId, subject, issuer, publisher, funding } = pin
  return { passportId, subject, issuer, publisher, funding, destination: pin.issueDestination, grams, evidenceDigest }
}

// Each mandate covers one named role and position, even when a single
// organisation is responsible for more than one passport in this process.
export function mandates(plan: AllocationPlan, pins: ReadonlyMap<string, LotExpectations>, result?: Confirmation) {
  const roles = [
    ...plan.sources.flatMap(s => [
      { role: 'source', passportId: s.passportId, key: pins.get(s.passportId)!.issuer },
      { role: 'controller', passportId: s.passportId, key: s.controller },
    ]),
    ...plan.outputs.map(o => ({ role: 'issuer', passportId: o.passportId, key: o.issuer })),
  ]
  return roles.map(({ role, passportId, key }, i) => ({
    key, proof: message(result ? 'allocation-result' : 'allocation-plan', 'allocation ' + plan.processId + ' ' + i,
      encodeStrictCbor({ role, passportId }), encodeStrictCbor(result ?? plan)),
  }))
}

export function checkSignatures(
  plan: AllocationPlan, pins: ReadonlyMap<string, LotExpectations>, signatures: string[], result?: Confirmation,
) {
  const expected = mandates(plan, pins, result)
  check(Array.isArray(signatures) && signatures.length === expected.length, 'wrong-approval-count')
  for (const [i, { key, proof }] of expected.entries()) {
    const sig = signatures[i]
    check(typeof sig === 'string' && /^(?:[a-f0-9]{2}){1,72}$/.test(sig) &&
      verifies(key, proof, Uint8Array.from(Utils.toArray(sig, 'hex'))), 'bad-allocation-signature')
  }
}

export function mass(grams: number, allowZero = false) {
  check(Number.isSafeInteger(grams) && grams >= (allowZero ? 0 : 1) && grams <= 1_000_000_000, 'invalid-mass')
  return grams
}

export function validatePlan(plan: AllocationPlan, profile: Profile, pins: ReadonlyMap<string, AllocationPin>) {
  const { processId, approvedAt, expiresAt, sources, outputs, lossGrams } = plan
  check(typeof processId === 'string' && /^[a-z0-9-]{1,64}$/.test(processId) &&
    utc(approvedAt) && utc(expiresAt) && approvedAt < expiresAt, 'bad-allocation-window')
  check(Array.isArray(sources) && sources.length >= 1 && sources.length <= 16 &&
    Array.isArray(outputs) && outputs.length >= 1 && outputs.length <= 16, 'bad-participant-count')
  const ids = [...sources, ...outputs].map(p => p.passportId)
  check(new Set(ids).size === ids.length, 'cyclic-relationship')
  // The participant and mass limits keep all sums within exact integer range.
  const incoming = sources.reduce((sum, s) => sum + mass(s.grams), 0)
  const produced = outputs.reduce((sum, s) => sum + mass(s.grams), 0)
  check(incoming === produced + mass(lossGrams, true), 'mass-imbalance')
  for (const source of sources) mass(source.remainingGrams, true)
  for (const output of outputs) {
    const pin = pins.get(output.passportId)!
    check(!pin.initialHolder && !!pin.destinations[pin.issuer] && typeof output.evidenceDigest === 'string' &&
      /^[a-f0-9]{64}$/.test(output.evidenceDigest) &&
      sameMap(output, outputFor(pin, output.grams, output.evidenceDigest)), 'wrong-output-mandate')
  }
  check(sameMap(plan, {
    format: ALLOCATION, network: 'test', processId, approvedAt, expiresAt,
    profile: profile.edition, profileDigest: profile.manifestDigest, unit: 'GRM', basis: 'net', toleranceGrams: 0,
    sources, outputs, lossGrams, lossReason: lossGrams === 0 ? 'none' : 'milling',
  }), 'wrong-allocation-plan')
  return { incoming, produced }
}

// Reciprocal discovery uses the same directed edge. Adding an inverse
// lookup as a second edge would turn every valid relationship into a cycle.
export function checkAncestry(edges: ReadonlyMap<string, ReadonlySet<string>>) {
  const done = new Set<string>()
  const visiting = new Set<string>()
  function visit(id: string) {
    if (done.has(id)) return
    check(!visiting.has(id), 'cyclic-relationship')
    visiting.add(id)
    for (const next of edges.get(id) ?? []) visit(next)
    visiting.delete(id)
    done.add(id)
  }
  for (const id of edges.keys()) visit(id)
}
