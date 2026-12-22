// Run with node --test apps/web/test/passport.test.mjs in the generated app.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { identifierErrors, identityFromDocument, mintIdentity } from '../src/lib/bound/identity.ts'
import { emptyEventForm, eventFromForm } from '../src/lib/lifecycle.ts'
import { parseIdentifier, publicPathOf } from '../src/lib/format.ts'

const policy = { host: 'issuer.example', prefix: '952' }
const reference = '000000001'

test('an invalid reference or serial blocks the preview and targets the right input', () => {
  for (const [item, serial, fields] of [
    ['12', 'EX-1', ['itemReference']],
    [reference, 'has spaces', ['serial']],
    [reference, 'a'.repeat(21), ['serial']],
    ['00000000A', '', ['itemReference', 'serial']],
  ]) {
    const errors = identifierErrors(policy.prefix, item, serial)
    assert.deepEqual(errors.map(error => error.id), fields)
    assert.deepEqual(mintIdentity(policy, item, serial), { ok: false, problem: errors[0].message })
  }
})

test('an imported identifier preserves leading zeroes, punctuation and the serial as one path component', () => {
  for (const serial of ['A/B?C%', '!"&\'()*+,-.:;<=>_', '0'.repeat(20)]) {
    const result = mintIdentity(policy, reference, serial)
    assert.equal(result.ok, true)
    assert.equal(result.gtin, '09520000000011')
    assert.deepEqual(identityFromDocument(policy, result.passportId), { itemReference: reference, serial })
    assert.deepEqual(parseIdentifier(result.passportId), { gtin: result.gtin, serial })
    assert.equal(publicPathOf(result.passportId, policy.host), '/passport/01/' + result.gtin + '/21/' + encodeURIComponent(serial))
  }
})

test('a product, another issuer or a non-canonical address cannot become a local item', () => {
  const item = '/01/09520000000011/21/AB-0042'
  for (const address of [
    'https://issuer.example/01/09520000000011',
    'https://another.example' + item,
    'https://issuer.example:8080' + item,
    'http://issuer.example' + item,
    'https://issuer.example' + item + '?other=1',
    'invalid',
  ]) assert.equal(publicPathOf(address, policy.host), undefined)
})

test('the suggested time fits the signing clock and an entered timestamp keeps its precision', () => {
  const form = emptyEventForm('https://issuer.example/01/09520000000011/21/ABC')
  assert.equal(new Date(form.eventTime).getUTCMilliseconds(), 0)
  const eventTime = '2026-03-20T10:00:00.456Z'
  const built = eventFromForm({ ...form, eventTime })
  assert.equal(built.event.eventTime, eventTime)
})
