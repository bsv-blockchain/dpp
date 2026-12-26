import { buildEpcisLifecycleClaim, epcisLifecycleClaimBytes, jcsBytes, parseEpcisLifecycleClaim,
  signEpcisLifecycleClaim, verifyEpcisLifecycleClaim } from '@bsv/dpp-credentials/epcis-lifecycle'
import { didKeyFromIdentityKey } from '../src/did.js'
import type { Previous } from './direct.js'
import { inspectionRules } from './inspection.js'
import { check, digest, utc } from './record.js'

// A self-reported repair is an observation by the issuer. It never moves the
// unit, changes status, or counts as an independent inspection or an anchor.
function repair(state: Previous, eventId: string, at: string, artefactsDir?: string) {
  const { recordId, recordDigest, assetId, body } = state
  const { network, passportId, subject, profile, profileDigest, issuer } = body
  check(subject.startsWith('item:') && body.format === 'dpp-1color@4' && body.units === 1 && profile === 'general@2' &&
    utc(at) && at >= body.timestamp && /^urn:uuid:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(eventId), 'bad-repair')
  const event = { type: 'ObjectEvent', action: 'OBSERVE', bizStep: 'repairing', eventID: eventId,
    eventTime: at, eventTimeZoneOffset: '+00:00', epcList: [subject] }
  const source = jcsBytes({ format: 'dpp-repair-source@1', network, passportId, assetId, subject, profile,
    profileDigest, recordId, recordDigest, event })
  const claim = buildEpcisLifecycleClaim({
    event, issuer: didKeyFromIdentityKey(issuer), assertedRole: 'observer', authorityScope: [passportId], issuedAt: at,
    bindings: [{ passportId, field: 'epcList', level: 'instance', identifier: subject }],
    source: { relation: 'captured', sourceDigest: digest(source), mediaType: 'application/json', eventPointer: '/event' },
  })
  const observer = { identityKey: issuer, validFrom: body.timestamp, validUntil: '9999-12-31T23:59:59.999Z' }
  return { claim, source, rules: inspectionRules(body, { eventId, observer }, artefactsDir) }
}

export async function signRepair(state: Previous, id: string, at: string,
  signer: Parameters<typeof signEpcisLifecycleClaim>[1], artefactsDir?: string) {
  const { claim, rules } = repair(state, id, at, artefactsDir)
  const signed = await signEpcisLifecycleClaim(claim, signer, rules)
  const bytes = epcisLifecycleClaimBytes(signed)
  await readRepair([state], bytes, artefactsDir)
  return bytes
}

export async function readRepair(history: Previous[], bytes: number[], artefactsDir?: string) {
  const signed = parseEpcisLifecycleClaim(bytes)
  const { issuedAt, event } = signed
  const state = [...history].reverse().find(entry => entry.body.timestamp <= issuedAt)
  check(state && typeof event.eventID === 'string', 'wrong-state')
  const { claim, source, rules } = repair(state, event.eventID, issuedAt, artefactsDir)
  check(digest(epcisLifecycleClaimBytes({ ...claim, signature: signed.signature })) === digest(bytes), 'wrong-repair')
  const { findings, issuerKey } = await verifyEpcisLifecycleClaim(bytes, rules)
  check(issuerKey === state.body.issuer && findings.signature.status === 'pass' &&
    findings.authority.status === 'supported' && findings.productBinding.status === 'pass' &&
    findings.eventStructure.status === 'pass' && findings.eventSemantics.status === 'pass', 'unverified-repair')
  return { id: event.eventID, recordId: state.recordId, at: issuedAt, source }
}
