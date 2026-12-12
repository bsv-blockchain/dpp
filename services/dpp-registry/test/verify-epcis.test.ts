import assert from 'node:assert/strict'
import { copyFileSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { EPCIS_GS1_ARTEFACTS } from '@bsv/dpp-credentials'
import { jcsString, parseEpcisLifecycleClaim, signEpcisLifecycleClaim, type EpcisLifecycleVerification } from '@bsv/dpp-credentials/epcis-lifecycle'
import { didKeyFromIdentityKey, type EvidenceCheckName } from '@bsv/dpp-protocol'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { BadInput, loadSchema, verify } from '../src/verify.js'
import { compareProduct } from '../src/verification/epcis.js'
import type { Decision, VerificationContext } from '../src/model.js'

interface Vector {
  id: string
  input: { claim: string, representation: string, options: { related?: { claims: string[] } } }
  expected: {
    digest_hex: string, attestation_id: string, bound_passports: string[], item_participants: string[],
    relations?: { digest_hex: string, relation: string }[],
    findings: Record<string, { status: string, reason_code?: string }>,
  }
}
const json = (path: string) => JSON.parse(readFileSync(new URL('../../../' + path, import.meta.url), 'utf8'))
const examples = (json('fixtures/vectors/dpp/epcis-lifecycle/v1.json').vectors as Vector[]).filter(v => v.input.claim)
const valid = new Ajv2020({ strict: false }).compile(json('contracts/verification-report.schema.json'))
const sample = (id: string) => examples.find(v => v.id === id)!
const single = sample('object-event-commissioning')
const multiple = sample('association-event-component-removed')
const now = '2026-12-12T00:00:00Z'
const subject = single.expected.bound_passports[0]!
const representation = single.input.representation
const envelope = (v: Vector) => ({ representation, claim: v.input.claim })
const schemaCheck = () => ({ status: 'pass' as const })
const check = (v: Vector, context: Partial<VerificationContext> = {}) =>
  verify(envelope(v), { now, schemaCheck, ...context })

function finding({ result }: Decision, name: EvidenceCheckName) {
  assert.ok(valid(result.report), JSON.stringify(valid.errors))
  return result.report!.checks.find(c => c.name === name)!
}

function details({ result }: Decision) {
  return result.checks as EpcisLifecycleVerification['findings'] &
    Pick<EpcisLifecycleVerification, 'relations' | 'bindings' | 'itemParticipants'>
}

test('a signed event keeps its exact canonical bytes, content address and independent findings', async () => {
  const decision = await check(single)
  assert.equal(decision.result.outcome, 'verified')
  assert.equal(decision.claim?.securedBytes, single.input.claim)
  assert.equal(decision.claim.digest, single.expected.digest_hex)
  assert.equal(decision.claim.timestamp, JSON.parse(single.input.claim).issuedAt)
  assert.equal(decision.claim.attestationId, single.expected.attestation_id)
  assert.deepEqual(decision.claim.subjects, [subject])
  assert.equal(finding(decision, 'subjectBinding').reasonCode, 'subject-not-independent')
  assert.equal(finding(decision, 'externalCredentialProof').status, 'pass')
  assert.equal(finding(decision, 'issuerAuthority').status, 'unknown')
  assert.equal(finding(decision, 'credentialStatus').status, 'unknown')
  assert.equal(finding(decision, 'inclusion').status, 'unknown')
  const separate = details(await check(sample('possession-without-ownership')))
  assert.equal(separate.possession.status, 'asserted')
  assert.equal(separate.ownership.status, 'not-asserted')
})

test('one reporting subject never narrows the signed set of passports', async () => {
  const unscoped = await check(multiple)
  assert.equal(unscoped.result.outcome, 'verified')
  assert.ok(unscoped.result.reportOmitted)
  assert.equal(unscoped.result.report, undefined)
  for (const passport of multiple.expected.bound_passports) {
    const scoped = await verify({ ...envelope(multiple), subject: passport }, { now, schemaCheck })
    assert.deepEqual(scoped.claim?.subjects, multiple.expected.bound_passports)
    assert.equal(finding(scoped, 'subjectBinding').status, 'pass')
    assert.equal(scoped.result.report?.expectedSubject.source, 'request-context')
    const held = await check(multiple, { subject: passport, subjectSource: 'established-binding' })
    assert.equal(held.result.report?.expectedSubject.source, 'established-binding')
    assert.equal(held.claim?.digest, scoped.claim.digest)
  }
  const wrong = await check(multiple, { subject: 'other' })
  assert.equal(wrong.result.outcome, 'invalid')
  assert.equal(finding(wrong, 'subjectBinding').status, 'fail')
  assert.equal(finding(wrong, 'externalCredentialProof').status, 'pass')
  const inconsistent = await verify({ ...envelope(multiple), subject: 'other' }, {
    now, schemaCheck, subject: multiple.expected.bound_passports[0],
  })
  assert.equal(inconsistent.result.outcome, 'invalid')
})

test('a missing schema, unavailable extension or absent required authority is never assumed', async () => {
  const absent = await verify(envelope(single), { now })
  assert.equal(absent.result.outcome, 'indeterminate')
  assert.equal(absent.claim, undefined)
  assert.equal(finding(absent, 'schema').reasonCode, 'schema-unavailable')
  assert.equal(finding(absent, 'externalCredentialProof').status, 'pass')
  const extension = await check(sample('recycling-3-shredding-rule-unavailable'))
  assert.equal(extension.result.outcome, 'indeterminate')
  assert.ok(extension.result.issues.includes('x-extension-rule-unavailable'))
  for (const status of ['supported', 'unsupported', 'unavailable'] as const) {
    const called: string[] = []
    const d = await check(multiple, {
      subject: multiple.expected.bound_passports[0],
      authorityResolver(q) {
        called.push(q.passportId)
        return { status: q.passportId === multiple.expected.bound_passports[1] ? status : 'supported' }
      },
    })
    assert.deepEqual(called.sort(), multiple.expected.bound_passports)
    assert.equal(d.result.outcome, { supported: 'verified', unsupported: 'invalid', unavailable: 'indeterminate' }[status])
    assert.equal(finding(d, 'issuerAuthority').status, { supported: 'pass', unsupported: 'fail', unavailable: 'unknown' }[status])
    assert.equal(finding(d, 'externalCredentialProof').status, 'pass')
  }
})

test('failed signed-profile checks still produce a scoped report', async () => {
  for (const id of ['altered-secured-bytes', 'non-canonical-bytes', 'altered-context-digest', 'altered-profile-digest',
    'event-id-missing', 'source-digest-relabelled-as-cbv-hash', 'local-identity-as-event-id', 'binding-to-another-passport',
    'binding-identifier-absent', 'class-reference-as-item', 'lot-in-epc-list-as-item', 'importer-signing-as-observer',
    'owner-contradicted-by-party-roles', 'authority-scope-without-binding']) {
    const v = sample(id)
    const d = await check(v, { subject: v.expected.bound_passports?.[0] ?? subject })
    assert.equal(d.result.outcome, 'invalid', id)
    assert.equal(d.claim, undefined)
    assert.equal(finding(d, 'externalCredentialProof').status, v.expected.findings.signature!.status, id)
    const refusal = Object.values(v.expected.findings).find(f => ['fail', 'refused'].includes(f.status))!
    assert.ok(d.result.issues.includes(refusal.reason_code), id + ' ' + JSON.stringify(d.result.issues))
  }
})

test('closed transport shape, duplicate fields, unsafe integers, dates and oversized identifiers', async () => {
  const text = single.input.claim
  const parsed = JSON.parse(text)
  assert.equal(text[0], '{')
  const prependField = (field: string) => '{' + field + ',' + text.slice(1)
  for (const claim of [
    text + ' ',
    prependField('"issuer":"other"'),
    prependField('"value":9007199254740993'),
    prependField('"value":"\\ud800"'),
    jcsString({ ...parsed, issuedAt: '2026-02-30T12:00:00Z' }),
    jcsString({ ...parsed, issuer: 'did:web:' + 'a'.repeat(512) }), parsed,
  ]) {
    const d = await verify({ representation, claim }, { now, schemaCheck, subject })
    assert.equal(d.result.outcome, 'invalid')
    assert.ok(d.result.report)
    assert.equal(d.claim, undefined)
  }
  for (const extra of [{ issuerKeys: {} }, { related: [] }, { subject: null }, { mediaType: 'application/json' }]) {
    assert.equal((await verify({ ...envelope(single), ...extra }, { now, schemaCheck })).result.outcome, 'invalid')
  }
  await assert.rejects(check(single, { subject: '' }), BadInput)
})

test('conflicts, restatements and corrections do not replace or erase signed observations', async () => {
  for (const id of ['duplicate-and-conflicting-observations', 'error-declaration-applies', 'error-declaration-itself',
    'error-declaration-by-another-issuer', 'error-declaration-by-unsound-claim', 'no-declaration-in-a-complete-set']) {
    const v = sample(id)
    const d = await check(v, { related: v.input.options.related?.claims })
    assert.equal(d.result.outcome, 'verified')
    assert.equal(d.claim?.securedBytes, v.input.claim)
    const correction = v.expected.findings.correction!.status
    assert.equal(details(d).correction.status, correction)
    assert.deepEqual(details(d).relations.map(r => ({ digest_hex: r.digest, relation: r.relation })), v.expected.relations ?? [])
    assert.equal(finding(d, 'credentialStatus').status, correction === 'none' ? 'pass' : correction === 'unknown' ? 'unknown' : 'fail')
  }
  const partial = await check(single, { related: [], relatedComplete: false })
  assert.equal(finding(partial, 'credentialStatus').reasonCode, 'x-related-incomplete')
  const v = sample('error-declaration-applies')
  const corrected = await check(v, { related: v.input.options.related!.claims, relatedComplete: false })
  assert.equal(finding(corrected, 'credentialStatus').reasonCode, 'x-declared-in-error')
  const other = sample('error-declaration-by-another-issuer')
  const authorised = await check(other, { related: other.input.options.related!.claims, authorityResolver: () => ({ status: 'supported' }) })
  assert.equal(finding(authorised, 'credentialStatus').reasonCode, 'x-declared-in-error')
})

test('item comparison parses the GTIN and serial once and never infers an item from a class', () => {
  const compare = (identifier: string, level: 'instance' | 'class' = 'instance') => compareProduct({
    passportId: subject, identifier, level, field: level === 'class' ? 'quantityList' : 'epcList', eventType: 'ObjectEvent',
  })
  assert.equal(compare(subject.replace('id.gs1.org', 'example.org').replace('BAT', '%42AT')).status, 'pass')
  assert.equal(compare(subject.replace('BAT', 'bat')).status, 'fail')
  assert.notEqual(compare(subject.replace('BAT', '%2542AT')).status, 'pass')
  assert.equal(compare(subject.replace('43213', '43211')).status, 'fail')
  assert.equal(compare('urn:epc:id:sgtin:9521234.054321.BAT-0001').status, 'pass')
  assert.equal(compare('urn:epc:class:lgtin:9521234.054321.LOT-7').status, 'fail')
  assert.equal(compare('urn:epc:class:lgtin:9521234.054321.LOT-7', 'class').status, 'pass')
  assert.equal(compare('urn:example:other').status, 'unknown')
})

test('offline GS1 loader refuses missing and substituted artefacts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'registry-test-'))
  try {
    await assert.rejects(loadSchema(dir))
    for (const item of EPCIS_GS1_ARTEFACTS) writeFileSync(join(dir, item.fileName), '{}')
    await assert.rejects(loadSchema(dir))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

const artefacts = process.env.DPP_GS1_ARTEFACTS_DIR
test('provisioned GS1 files validate all signed vector inputs offline', { skip: !artefacts }, async () => {
  const temp = mkdtempSync(join(tmpdir(), '.registry-gs1-'))
  try {
    for (const item of EPCIS_GS1_ARTEFACTS.slice(0, 2)) {
      copyFileSync(join(artefacts!, item.fileName), join(temp, item.fileName))
    }
    const vanished = await loadSchema(temp)
    rmSync(join(temp, EPCIS_GS1_ARTEFACTS[0].fileName))
    const failed = await check(single, { schemaCheck: vanished })
    assert.equal(failed.result.outcome, 'indeterminate')
    assert.equal(finding(failed, 'schema').reasonCode, 'schema-unavailable')
    assert.equal(JSON.stringify(failed).includes(temp), false)
  } finally { rmSync(temp, { recursive: true, force: true }) }

  const validate = await loadSchema(artefacts!)
  assert.equal(examples.length, 50)
  for (const v of examples) {
    const d = await check(v, { schemaCheck: validate, related: v.input.options.related?.claims })
    // The HTTP body conveys neither an independently expected event ID nor
    // extension rules, resolver answers or anchor transactions.
    const wanted = v.expected.findings.event_structure!.status
    const structure = ['event-id-not-expected', 'without-caller-evidence'].includes(v.id) ? 'pass' : wanted
    assert.equal(details(d).eventStructure.status, structure, v.id)
    assert.equal(details(d).signature.status, v.expected.findings.signature!.status, v.id)
    if (d.result.report) assert.ok(valid(d.result.report), JSON.stringify(valid.errors))
    if (d.claim) assert.equal(d.claim.digest, v.expected.digest_hex)
  }
})

test('the key signing a named EPCIS issuer must match an independent binding', async () => {
  const { signature: _old, ...event } = parseEpcisLifecycleClaim(single.input.claim)
  const issuer = 'did:web:example.org'
  const key = PrivateKey.fromHex(json('fixtures/attestation-anchor-v1.json').issuerPrivateKey)
  const issuerKeyDid = didKeyFromIdentityKey(key.toPublicKey().toString())
  const signed = await signEpcisLifecycleClaim({ ...event, issuer, issuerKeyDid }, new ProtoWallet(key), {
    compareProduct, eventSchemaValidator: schemaCheck, authorityResolver: () => ({ status: 'supported' }),
  })
  const run = (issuerKeys: Record<string, string>) =>
    verify({ representation, claim: jcsString(signed) }, { now, schemaCheck, subject, issuerKeys })
  const absent = await run({})
  assert.equal(absent.result.outcome, 'indeterminate')
  assert.equal(finding(absent, 'externalCredentialProof').status, 'pass')
  assert.equal(finding(absent, 'issuerAuthority').status, 'unknown')
  const wrong = await run({ [issuer]: event.issuer })
  assert.equal(wrong.result.outcome, 'invalid')
  assert.equal(finding(wrong, 'issuerAuthority').status, 'fail')
  const bound = await run({ [issuer]: issuerKeyDid })
  assert.equal(bound.result.outcome, 'verified')
  assert.equal(finding(bound, 'issuerAuthority').status, 'unknown')
})
