import Ajv from 'ajv'
import addFormats from 'ajv-formats'
import { MerklePath, ProtoWallet, Utils } from '@bsv/sdk'
import { bytes, equal, keys, parseTransaction, requireThat as check, sha, time } from './wire.mjs'
import { canonical } from './profiles.mjs'
import { readBranch } from './reader.mjs'

const wallet = new ProtoWallet('anyone')
const verdict = ok => ok ? 'verified' : 'failed'
const schemaUrl = 'https://ref.gs1.org/standards/epcis/2.0.1/'
const schemaPin = '0f46ff694efffd8d8ce840a33dfde84228add11b516b8b258f3200740ae210af'
const contextPin = '5056c65f991425b1d3a35e35edf4f7d0c7ff56cf688c2912b930f93494713737'

export function epcis(schema, context, definition = 'ObjectEvent') {
  check(sha(schema) === schemaPin && sha(context) === contextPin, 'untrusted-epcis')
  const ajv = new Ajv({ strict: false, ownProperties: true })
  addFormats(ajv)
  ajv.addSchema(JSON.parse(schema))
  return ajv.getSchema(schemaUrl + 'epcis-json-schema.json#/definitions/' + definition)
}

// The exercise uses the ASCII member names and safe-integer subset shared
// by the profile's canonical JSON and RFC 8785.
export function jsonBytes(data) {
  const value = JSON.parse(data)
  check(Buffer.from(canonical(value)).equals(data), 'noncanonical-json')
  return value
}
export async function verifyData(protocol, keyID, signer, data, sig, child) {
  const args = { protocolID: [1, protocol], counterparty: signer, keyID }
  try {
    if (child && (await wallet.getPublicKey({ ...args, forSelf: false })).publicKey !== child) return false
    if (!/^(?:[0-9a-f]{2}){8,72}$/.test(sig)) return false
    return (await wallet.verifySignature({ ...args, data: [...data], signature: [...bytes(sig)] })).valid
  } catch { return false }
}

export function inclusion(txid, hex, roots) {
  if (hex == null) return 'unknown'
  if (typeof hex !== 'string' || !hex.length || hex.length > 131072) return 'failed'
  try {
    const path = MerklePath.fromHex(hex)
    if (path.toHex() !== hex || !path.path[0].some(leaf => leaf.hash === txid)) return 'failed'
    return roots ? verdict(path.computeRoot(txid) === roots[path.blockHeight]) : 'unknown'
  } catch { return 'failed' }
}

async function anchor(raw, pin, passportId) {
  const tx = parseTransaction(raw)
  const chunks = tx.outputs[0].lockingScript.chunks
  check(tx.id('hex') + ':0' === pin.anchorPoint && chunks.length === 17 && chunks[0].op === 33 &&
    chunks[1].op === 172 && chunks.slice(12).every(c => c.op === 109), 'bad-anchor')
  const fields = chunks.slice(2, 11).map(chunk => {
    const value = Buffer.from(chunk.data)
    check(value.length === chunk.op && value.every(b => b >= 32 && b <= 126), 'bad-anchor')
    return value.toString()
  })
  const [prefix, hash, id, issuer, subject, type, representation, media, service] = fields
  check(prefix === 'bsv-attestation-anchor-v1' && service === pin.anchoredBy && subject === passportId &&
    id === 'urn:sha256:' + hash && representation === 'dpp-epcis-lifecycle-json@1' &&
    media === 'application/json' && type === 'ObjectEvent', 'wrong-anchor')
  const writer = new Utils.Writer()
  for (const field of fields) {
    writer.writeVarIntNum(field.length)
    writer.write([...Buffer.from(field)])
  }
  check(await verifyData('bsv attestation anchor v1', id, service, writer.toArray(),
    Buffer.from(chunks[11].data).toString('hex'), Buffer.from(chunks[0].data).toString('hex')), 'wrong-anchor-key')
  return { hash, issuer, txid: tx.id('hex') }
}

// The selected observation rules are deliberately narrower than EPCIS.
// Capture the signed state independently of the supplied source bytes.
export function capture(state, assetId, event) {
  const { profile, profileDigest, network, subject, passportId } = state.body
  return Buffer.from(canonical({ format: 'dpp-inspection-source@1', event, assetId,
    recordId: state.recordId, recordDigest: state.recordDigest, profile, profileDigest, network, subject, passportId }))
}

const eventSchema = { sha256: schemaPin, uri: schemaUrl + 'epcis-json-schema.json' }
const eventContext = [{ iri: schemaUrl + 'epcis-context.jsonld', sha256: contextPin }]
const independent = (key, body) => ![body.issuer, body.publisher, body.controller, body.custodian].includes(key)
const appointed = (observer, at, issued) => time(observer.validFrom) && time(observer.validUntil) &&
  observer.validFrom <= at && at <= issued && issued < observer.validUntil

export function observation(state, asset, identity, pin, now, request, validate) {
  const { recordId, recordDigest, eventTime, disposition, eventId } = request
  const { subject, passportId } = state.body
  check(keys(request, 'recordId recordDigest eventId eventTime disposition') &&
    recordId === state.recordId && recordDigest === state.recordDigest && pin.recordId === recordId &&
    state.body.units === 1 && subject.startsWith('item:'), 'wrong-inspection-state')
  check(pin.observer?.identityKey === identity && independent(identity, state.body), 'wrong-observer')
  check(time(eventTime) && state.body.timestamp <= eventTime && appointed(pin.observer, eventTime, now),
    'outside-appointment')
  const event = { type: 'ObjectEvent', action: 'OBSERVE', disposition, bizStep: 'inspecting',
    eventTime, eventTimeZoneOffset: '+00:00', eventID: eventId, epcList: [subject] }
  check(eventId === pin.eventId && ['conformant', 'non_conformant'].includes(disposition) &&
    validate(event), 'wrong-inspection-event')
  const source = capture(state, asset, event)
  const issuer = 'did:key:z' + Utils.toBase58([231, 1, ...bytes(identity)])
  const statement = { claimFormat: 'dpp-epcis-lifecycle@1', issuer, assertedRole: 'observer',
    authorityScope: [passportId], issuedAt: now, event, eventContext, eventSchema,
    bindings: [{ field: 'epcList', identifier: subject, level: 'instance', passportId }],
    source: { eventPointer: '/event', relation: 'captured', mediaType: 'application/json', sourceDigest: sha(source) } }
  return { source, statement }
}

export async function inspect({ history, passport, pin, files, roots, rules, validateEvent }) {
  const read = await readBranch({ ...history, trust: passport }, rules)
  const state = read.history.find(s => s.recordId === pin.recordId)
  const checks = Object.fromEntries('state source event schema subject signature authority anchor commitment inclusion'
    .split(' ').map(k => [k, 'unknown']))
  const report = { reportVersion: 'dpp-1color-inspection@1', checks }
  if (state) report.recordId = state.recordId
  if (read.continuity === 'broken' || !state && read.continuity === 'verified') checks.state = 'failed'
  function finish() {
    const statuses = Object.values(checks)
    report.outcome = statuses.includes('failed') ? 'failed' : statuses.includes('unknown') ? 'unknown' : 'verified'
    return report
  }
  let commit
  if (files['inspection/anchor.hex']) {
    try {
      commit = await anchor(files['inspection/anchor.hex'].toString(), pin, passport.passportId)
      checks.anchor = 'verified'
    } catch { checks.anchor = 'failed' }
  }
  const raw = files['inspection/claim.json'], source = files['inspection/source.json']
  if (!raw) return finish()
  let claim, signer
  try {
    check(raw.length <= 65536, 'claim-limit')
    claim = jsonBytes(raw)
    check(keys(claim, 'claimFormat issuer assertedRole authorityScope issuedAt event eventContext eventSchema bindings source signature'),
      'bad-claim')
    const { signature, issuer, ...rest } = claim
    const key = Utils.fromBase58(issuer.slice('did:key:z'.length))
    signer = Buffer.from(key.slice(2)).toString('hex')
    report.claimDigest = sha(raw)
    checks.signature = verdict(issuer === 'did:key:z' + Utils.toBase58(key) && key[0] === 231 && key[1] === 1 &&
      key.length === 35 && await verifyData('dpp epcis lifecycle v1', 'event', signer,
        Buffer.from(canonical({ ...rest, issuer })), signature))
  } catch {
    checks.signature = 'failed'
    return finish()
  }
  const { event: e, issuer, issuedAt, bindings } = claim
  if (commit) {
    checks.inclusion = inclusion(commit.txid, files['inspection/anchor.proof']?.toString(), roots)
    checks.commitment = verdict(commit.hash === report.claimDigest && issuer === commit.issuer)
  }
  checks.schema = verdict(claim.claimFormat === 'dpp-epcis-lifecycle@1' && equal(claim.eventSchema, eventSchema) &&
    equal(claim.eventContext, eventContext) && validateEvent(e))
  checks.subject = verdict(passport.subject.startsWith('item:') &&
    equal(bindings, [{ field: 'epcList', identifier: passport.subject, level: 'instance',
      passportId: passport.passportId }]) && equal(e?.epcList, [passport.subject]))
  const next = read.history[read.history.indexOf(state) + 1]
  checks.event = verdict(keys(e, 'eventID action type bizStep disposition eventTime eventTimeZoneOffset epcList') &&
    e.eventID === pin.eventId && e.action === 'OBSERVE' && e.type === 'ObjectEvent' && e.bizStep === 'inspecting' &&
    e.eventTimeZoneOffset === '+00:00' && ['conformant', 'non_conformant'].includes(e.disposition) &&
    time(e.eventTime) && time(issuedAt) && e.eventTime <= issuedAt && state && state.body.timestamp <= e.eventTime &&
    (!next || e.eventTime < next.body.timestamp))
  if (pin.observer && state) {
    checks.authority = verdict(signer === pin.observer.identityKey && independent(signer, state.body) &&
      claim.assertedRole === 'observer' && equal(claim.authorityScope, [passport.passportId]) &&
      appointed(pin.observer, e?.eventTime, issuedAt))
  }
  const ref = claim.source
  if (!keys(ref, 'eventPointer relation mediaType sourceDigest') || ref.eventPointer !== '/event' ||
    ref.relation !== 'captured' || ref.mediaType !== 'application/json') checks.source = 'failed'
  else {
    if (state && checks.signature === 'verified') {
      checks.state = verdict(read.continuity !== 'broken' && ref.sourceDigest === sha(capture(state, passport.assetId, e)))
    }
    if (source) checks.source = verdict(source.length <= 65536 && sha(source) === ref.sourceDigest)
  }
  if (checks.event === 'verified' && checks.signature === 'verified') report.issuedAt = issuedAt
  if (finish().outcome === 'verified') report.disposition = e.disposition
  return report
}

export function retained(data) {
  const { policy, verifiedAt, roots } = data.example('delivery/expectations')
  const files = {}
  for (const name of ['manifest.json', 'history.json', 'proofs.json', 'profiles/general.json', 'profiles/public.schema.json',
    'inspection/claim.json', 'inspection/source.json', 'inspection/anchor.hex', 'inspection/anchor.proof',
    'images/product-v1.webp', 'images/promotion.webp']) files[name] = data.blob('example/delivery/public/' + name)
  return { policy, verifiedAt, roots, files, rules: data.generalRules,
    history: JSON.parse(files['history.json']), passport: policy.passport, pin: policy.inspection,
    validateEvent: epcis(data.blob('gs1/epcis-json-schema-2.0.1.json'), data.blob('gs1/epcis-context-2.0.1.jsonld')) }
}
