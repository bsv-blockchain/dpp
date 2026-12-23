import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { Decision, requireThat as check, sha } from './wire.mjs'

export function schemaValidator() {
  const ajv = new Ajv2020({ strict: true, ownProperties: true })
  addFormats(ajv)
  return ajv
}

export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object') {
    const fields = Object.keys(value).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
    return '{' + fields.map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}'
  }
  check(typeof value === 'string' || typeof value === 'boolean' || Number.isSafeInteger(value), 'bad-product')
  return JSON.stringify(value)
}

export function general(manifest, schema) {
  const pin = '70bbcaa8d145dd8928dcc61fc5e44343784c97d71783695e2b46cf91531b1c7d'
  check(sha(manifest) === pin && sha(schema) === JSON.parse(manifest).schemaDigest, 'untrusted-edition')
  const valid = schemaValidator().compile(JSON.parse(schema))
  return {
    profile: 'general@2', bindingDigest: pin, schemaDigest: JSON.parse(manifest).schemaDigest,
    accept(product, trust) {
      check(valid(product), 'bad-product')
      const { serialNumber, modelIdentifier } = product
      check(typeof modelIdentifier === 'string' && modelIdentifier.isWellFormed(), 'bad-product')
      const model = encodeURIComponent(modelIdentifier)
      // The expected tracking level comes from the verifier. A missing serial
      // cannot turn an item into a model, and a slash cannot change levels.
      if (trust.subject.startsWith('model:')) {
        check(serialNumber === undefined, 'bad-product')
        check('model:' + model === trust.subject, 'wrong-subject')
      } else {
        check(typeof serialNumber === 'string' && serialNumber.isWellFormed(), 'bad-product')
        check('item:' + model + '/' + encodeURIComponent(serialNumber) === trust.subject, 'wrong-subject')
      }
    },
  }
}

function lotIdentity(p, subject, passportId) {
  const { gtin, lotNumber } = p
  if (!/^\d{14}$/.test(gtin) || !/^[A-Z0-9-]{1,20}$/.test(lotNumber) ||
    [...gtin].reduce((n, digit, i) => n + Number(digit) * (i % 2 ? 1 : 3), 0) % 10 !== 0) return false
  const path = '/01/' + gtin + '/10/' + lotNumber
  return subject === 'lot:01:' + gtin + '|10:' + lotNumber && [p.id, passportId].every(text => {
    try {
      const url = new URL(text)
      return url.protocol === 'https:' && url.origin + path === text
    } catch { return false }
  })
}

// These two fictional editions are the entire supported external vocabulary.
// Resolve fixed local names only. Never follow an artefact path or remote $ref.
export function rice(pin, files) {
  const { profile, bindingDigest, publisher } = pin
  const edition = { profile, bindingDigest, status: 'verified' }
  try {
    check(['example-rice-lot@1', 'example-rice-lot@2'].includes(profile), 'unknown-edition', true)
    check(pin.state === 'active', 'profile-retired', true)
    check(Object.keys(files).length <= 32 && Object.values(files).every(v => v.length <= 32768) &&
      Object.values(files).reduce((n, data) => n + data.length, 0) <= 131072, 'bundle-limit')
    const bundle = JSON.parse(files['profile-bundle.json'])
    check(bundle.format === 'dpp-profile-bundle' && bundle.version === '1' && bundle.profiles.length === 1 &&
      bundle.profiles[0].profile === profile && bundle.profiles[0].bindingDigest === bindingDigest, 'untrusted-edition')
    check(sha(files['binding.json']) === bindingDigest, 'binding-mismatch')
    const binding = JSON.parse(files['binding.json'])
    check(binding.profile === profile && binding.publisher === publisher && binding.granularity === 'lot', 'untrusted-edition')
    const artefact = name => {
      const expected = binding.artefacts.filter(item => item.path === name)
      check(expected.length === 1 && files[name], 'artefact-unavailable', true)
      check(files[name].length === expected[0].byteLength, 'artefact-length-mismatch')
      check(sha(files[name]) === expected[0].sha256, 'artefact-digest-mismatch')
      return JSON.parse(files[name])
    }
    const ajv = schemaValidator()
    ajv.addSchema(artefact('mass.schema.json'))
    const valid = ajv.compile(artefact('product.schema.json'))
    const { positive, negative, subject } = artefact('vectors.json')
    const passes = p => valid(p) && lotIdentity(p, subject, positive.id)
    check(passes(positive) && !negative.some(passes), 'bad-vectors')
    function checkRecord(body) {
      const { op, event } = body
      const ordinary = op === 'UPDATE' ? event?.changeReason === 'hold' && !event.references ||
        event?.changeReason === 'release' : op === 'RETIRE' ? event?.changeReason === 'profile:voluntary-closure' : !event
      const related = profile === 'example-rice-lot@2' && (op === 'UPDATE'
        ? ['hold', 'profile:allocation'].includes(event?.changeReason)
        : ['ISSUE', 'RETIRE'].includes(op) && event?.changeReason === 'succession')
      check(body.format === 'dpp-1color@8' && !body.custodian && !body.grantDigest && !body.findingGrounds &&
        !body.recoveryAuthority && (ordinary || related), 'unsupported-lot-action')
    }
    return { profile, bindingDigest, edition, checkRecord, accept(p, trust) {
      check(valid(p), 'bad-product')
      check(lotIdentity(p, trust.subject, trust.passportId), 'wrong-subject')
    } }
  } catch (e) {
    if (!(e instanceof Decision)) throw e
    Object.assign(edition, { status: e.incomplete ? 'unknown' : 'failed', reason: e.message })
    return { profile, bindingDigest, edition, accept() { throw e } }
  }
}
