import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { Beef, LockingScript, MerklePath, PrivateKey, ProtoWallet, Transaction, Utils } from '@bsv/sdk'
import {
  canonicalBytes, EVIDENCE_CHECK_NAMES, findDppOutputs, LIFECYCLE_CLAIM_PROTOCOL, signLifecycleClaim,
  type EvidenceCheckName, type LifecycleClaim, type SignedLifecycleClaim,
} from '@bsv/dpp-protocol'
import { BadInput, verify } from '../src/verify.js'
import { lifecycleMapping } from '../src/verification/history.js'
import type { Decision } from '../src/model.js'

const read = (path: string) => JSON.parse(readFileSync(new URL('../../../' + path, import.meta.url), 'utf8'))
const validReport = new Ajv2020({ strict: false }).compile(read('contracts/verification-report.schema.json'))
const now = '2026-12-12T00:00:00Z'
const { claim, unsignedClaim, issuerPrivateKey, representationBytes, digest } = read('fixtures/attestation-anchor-v1.json') as {
  claim: SignedLifecycleClaim, unsignedClaim: LifecycleClaim, issuerPrivateKey: string, representationBytes: string, digest: string
}
const signer = new ProtoWallet(PrivateKey.fromHex(issuerPrivateKey))
const subject = claim.passportId
const run = (input: object, context = {}) => verify({ ...input }, { now, ...context })

function finding({ result }: Decision, name: EvidenceCheckName) {
  assert.ok(validReport(result.report), JSON.stringify(validReport.errors))
  assert.deepEqual(result.report!.checks.map(c => c.name), EVIDENCE_CHECK_NAMES)
  return result.report!.checks.find(c => c.name === name)!
}

test('native bytes, caller scope and key attribution remain independent', async () => {
  const current = await run(Object.fromEntries(Object.entries(claim).reverse()))
  assert.equal(current.result.outcome, 'verified')
  assert.equal(current.claim?.securedBytes, representationBytes)
  assert.equal(current.claim.digest, digest)
  assert.equal(current.claim.attestationId, 'urn:sha256:' + digest)
  assert.equal(current.result.report?.checkedAt, now)
  assert.equal(current.result.report?.expectedSubject.source, 'none')
  assert.equal(finding(current, 'subjectBinding').reasonCode, 'subject-not-independent')
  assert.equal(finding(current, 'issuerAuthority').status, 'unknown')
  assert.equal(finding(current, 'nativeAttestationSignature').status, 'pass')
  const scoped = await run(claim, { subject })
  assert.equal(finding(scoped, 'subjectBinding').status, 'pass')
  const wrong = await run(claim, { subject: 'other' })
  assert.equal(wrong.result.outcome, 'invalid')
  assert.equal(wrong.claim, undefined)
  assert.equal(finding(wrong, 'subjectBinding').status, 'fail')
  assert.equal(finding(wrong, 'nativeAttestationSignature').status, 'pass')
})

test('a nominated issuer key needs an independently supplied binding', async () => {
  const issuer = 'did:web:example.org'
  const named = await signLifecycleClaim({ ...unsignedClaim, issuer, issuerKeyDid: claim.issuer }, signer)
  const missing = await run(named)
  assert.equal(missing.result.outcome, 'indeterminate')
  assert.equal(missing.claim, undefined)
  assert.equal(finding(missing, 'issuerAuthority').status, 'unknown')
  const conflict = await run(named, { issuerKeys: { [issuer]: 'did:key:different' } })
  assert.equal(conflict.result.outcome, 'invalid')
  assert.equal(finding(conflict, 'issuerAuthority').status, 'fail')
  assert.equal((await run(named, { issuerKeys: { [issuer]: claim.issuer } })).result.outcome, 'verified')
})

test('closed shape, invalid signature and explicit selectors', async () => {
  for (const bad of [{ ...claim, unrecognised: 1 }, { ...claim, issuerKeyId: 'different' }, { ...claim, profile_version: 0 }]) {
    const response = await run(bad)
    assert.equal(response.result.outcome, 'invalid')
    assert.equal(response.claim, undefined)
    assert.equal(finding(response, 'nativeAttestationSignature').status, 'fail')
  }
  for (const value of [{}, { recordId: claim.recordId }, { ...claim, representation: 'dpp-epcis-lifecycle-json@1' }]) {
    const response = await run(value)
    assert.equal(response.result.outcome, 'invalid')
    assert.ok(response.result.issues.includes('unsupported representation; an explicit claimFormat or representation is required'))
    assert.ok(response.result.reportOmitted)
  }
  for (const value of [{ representation: 'epcis-event-vc@1' }, { representation: 'vsc-seal-json-v1' }, { type: ['VerifiableCredential', 'VSC-SEAL'] }]) {
    const response = await run(value)
    assert.equal(response.result.outcome, 'unsupported')
    assert.ok(response.result.issues.includes('representation-unsupported'))
    assert.ok(response.result.reportOmitted)
  }
})

test('a transaction identifier alone has no place in new intake, even if correctly signed and backdated', async () => {
  for (const timestamp of ['2026-10-12T00:00:00Z', '2026-11-15T00:00:00Z']) {
    const data = { ...unsignedClaim, timestamp, recordId: claim.recordId.slice(0, 64) }
    const { signature } = await signer.createSignature({
      data: canonicalBytes(data), protocolID: LIFECYCLE_CLAIM_PROTOCOL, keyID: subject, counterparty: 'anyone',
    })
    const result = await run({ ...data, signature: Utils.toHex(signature) })
    assert.equal(result.result.outcome, 'invalid')
    assert.equal(result.claim, undefined)
    assert.equal(finding(result, 'nativeAttestationSignature').status, 'pass')
  }
})

interface State {
  txid: string
  outputIndex: number
  rawTx: string
  data: { passportId: string, op: string }
}
const v1: State[] = read('fixtures/chain-v1.json').states
const v2: State[] = read('fixtures/chain-v2.json').states
const history = (states: State[]) => {
  const beef = new Beef()
  for (const state of states) beef.mergeRawTx(Buffer.from(state.rawTx, 'hex'))
  return beef.toHex()
}
const stateClaim = (state: State, eventType: LifecycleClaim['eventType'], outputIndex = state.outputIndex) =>
  signLifecycleClaim({ ...unsignedClaim, recordId: state.txid + ':' + outputIndex, passportId: state.data.passportId, eventType }, signer)

test('strict BEEF parsing precedes verification, even for an unsupported profile', async () => {
  for (const tokenHistory of [null, [], '', '0', 'zz', '00', history(v1) + '00']) {
    for (const input of [claim, { representation: 'vc-di-ecdsa-rdfc-2019@1' }, { type: 'VSC-SEAL' }]) {
      await assert.rejects(run({ ...input, tokenHistory }), BadInput)
    }
  }
})

test('supplied version 1 and version 2 history select the signed output, including a non-zero index', async () => {
  for (const [states, index, eventType] of [[v1, 0, 'Origin'], [v2, 1, 'Transformation'], [v2, 2, 'Transfer'], [v2, 4, 'Disposition']] as const) {
    const state = states[index]!
    const signed = await stateClaim(state, eventType)
    const response = await run({ ...signed, tokenHistory: history(states) }, { subject: signed.passportId })
    assert.equal(response.result.outcome, 'verified', JSON.stringify(response.result.issues))
    assert.equal(finding(response, 'linkage').status, 'pass')
    assert.equal(finding(response, 'actorSignatures').status, 'pass')
    assert.equal(finding(response, 'inclusion').status, 'unknown')
    assert.deepEqual(JSON.parse(response.claim!.securedBytes), signed)
    const mapping = response.result.lifecycleMapping as { nativeOperation: string, nativeOperationSource: string, losses: string[] }
    assert.equal(mapping.nativeOperationSource, 'token-state')
    assert.equal(mapping.nativeOperation, state.data.op)
    if (state.data.op === 'UPDATE') assert.match(mapping.losses.join(' '), /metadata/)
  }
})

test('a different output, foreign passport or incomplete history cannot supply a mapping', async () => {
  const target = v2[1]!
  const signed = await stateClaim(target, 'Transformation')
  for (const candidate of [
    { ...await stateClaim(target, 'Transformation', 1), tokenHistory: history(v2) },
    { ...signed, tokenHistory: history(v1) },
    { ...signed, tokenHistory: history(v2.slice(1)) },
  ]) {
    const response = await run(candidate, { subject: signed.passportId })
    assert.notEqual(response.result.outcome, 'verified')
    assert.equal(response.claim, undefined)
    assert.equal(response.result.lifecycleMapping, undefined)
    assert.ok(response.result.report)
  }
})

test('invalid dates, excessive bounds and malformed issuer identifiers fail validation', async () => {
  for (const change of [{ timestamp: '2026-11-31T00:00:00Z' }, { passportId: 'x'.repeat(513) },
    { issuer: 'example.org' }, { issuerKeyId: 'x'.repeat(257) }, { profile: 'x'.repeat(257) }]) {
    const bad = await run({ ...claim, ...change }, { subject })
    assert.equal(bad.result.outcome, 'invalid')
    assert.equal(finding(bad, 'nativeAttestationSignature').status, 'fail')
  }
  const overflow = await stateClaim(v2[0]!, 'Origin', 2 ** 32)
  assert.equal((await run(overflow)).result.outcome, 'invalid')
  const end = await signLifecycleClaim({ ...unsignedClaim, timestamp: '2026-11-26T24:00:00Z' }, signer)
  assert.ok((await run(end)).result.issues.includes('time-invalid'))
})

test('external credentials are unimplemented and still report scoped evidence', async () => {
  const d = await run({
    representation: 'vc-di-ecdsa-rdfc-2019@1',
    credential: JSON.stringify({ credentialSubject: { id: subject } }),
  })
  assert.equal(d.result.outcome, 'unsupported')
  assert.equal(finding(d, 'externalCredentialProof').reasonCode, 'representation-unsupported')
  assert.equal(d.result.report?.expectedSubject.source, 'none')
  assert.equal(d.claim, undefined)
})

test('malformed or unsupported DPP outputs may not disappear from a longer supplied history', async () => {
  const data: { refusals: { name: string, lockingScript: string }[] } = read('fixtures/record-v2.json')
  const state = v2[0]!
  const signed = await stateClaim(state, 'Origin')
  for (const candidate of data.refusals) {
    const extra = new Transaction()
    extra.addOutput({ satoshis: 1, lockingScript: LockingScript.fromHex(candidate.lockingScript) })
    const tokenHistory = history([state, { ...state, rawTx: extra.toHex() }])
    const d = await run({ ...signed, tokenHistory }, { subject: signed.passportId })
    assert.equal(d.result.outcome, 'invalid', candidate.name)
    assert.equal(d.result.lifecycleMapping, undefined)
    assert.equal(finding(d, 'recordEncoding').status, 'fail', candidate.name)
    if (candidate.name === 'unsupportedVersion') assert.ok(d.result.issues.includes('x-version-unsupported'))
  }
})

test('the history binds its actor signature and declared proof to the actual transaction', async () => {
  const state = v2[0]!
  const signed = await stateClaim(state, 'Origin')
  const tampered = state.rawTx.replace(Buffer.from('Cell pack 40').toString('hex'), Buffer.from('Cell pack 41').toString('hex'))
  assert.notEqual(tampered, state.rawTx)
  const altered = await run({ ...signed, tokenHistory: history([{ ...state, rawTx: tampered }]) }, { subject: signed.passportId })
  assert.equal(altered.result.outcome, 'invalid')
  assert.equal(finding(altered, 'actorSignatures').status, 'fail')
  for (const txid of [state.txid, '1'.repeat(64)]) {
    const beef = new Beef()
    const tx = beef.mergeRawTx(Buffer.from(state.rawTx, 'hex'))
    beef.bumps.push(MerklePath.fromCoinbaseTxidAndHeight(txid, 800000))
    tx.bumpIndex = 0
    const d = await run({ ...signed, tokenHistory: beef.toHex() }, { subject: signed.passportId })
    if (txid === state.txid) {
      assert.equal(d.result.outcome, 'verified')
      assert.equal(finding(d, 'inclusion').status, 'unknown')
    } else {
      assert.equal(d.result.outcome, 'invalid')
      assert.equal(finding(d, 'inclusion').reasonCode, 'proof-refuted')
    }
  }
})

test('mapping reads only actual record references from a state, with no inference from a flag', () => {
  const actual = findDppOutputs(Transaction.fromHex(v2[2]!.rawTx))[0]!.state
  const mapping = (custodyRecord: unknown) => lifecycleMapping(claim, {
    ...actual, eventData: JSON.stringify({ custodyRecord }),
  })
  for (const value of [true, 'yes', 'urn:sha256:invalid', 'https://', 'sent to the workshop']) {
    assert.equal(mapping(value).outcome, 'insufficient-data')
    assert.deepEqual(mapping(value).evidenceFacets, [])
  }
  for (const ref of [digest, 'urn:sha256:' + digest, claim.recordId, 'https://example.org/receipt']) {
    assert.deepEqual(mapping(ref).evidenceFacets, ['custodyRecord'])
    assert.notEqual(mapping(ref).outcome, 'insufficient-data')
  }
})

test('a scoped parked event is reported as unsupported while a SEAL is always omitted', async () => {
  const event = await run({ representation: 'epcis-event-vc@1', subject })
  assert.equal(event.result.outcome, 'unsupported')
  assert.equal(finding(event, 'externalCredentialProof').reasonCode, 'representation-unsupported')
  const seal = await run({ representation: 'vsc-seal-json-v1', subject })
  assert.equal(seal.result.report, undefined)
  assert.ok(seal.result.reportOmitted)
})
