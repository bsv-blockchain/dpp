import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'
import {
  authorisedPayloadValidator, bindingPayloadValidator, createProfileRegistry, exportProfileBundle,
  gs1KeyTuple, openProfileBundle, parseGs1DigitalLinkUri, profileBundleFiles, registerProfileBundle, splitProductByAccess,
} from '@bsv/dpp-profiles'
import { canonicalJson } from '../../packages/dpp-protocol/src/canonicalJson.js'
import { check, FUNDED_FORMAT } from '../../packages/dpp-protocol/oneColor/record.js'

const input = name => readFileSync(new URL('../profile/' + name, import.meta.url))
const edition = 'example-rice-handover@1'
const pin = '2bb51c48c79b26cb8e275015167cf88dee49fc7cc7b7ddd58d929c36d12711ea'
const trusted = () => createProfileRegistry({ trustedBindingDigests: [pin] })
export const label = 'https://passports.example/01/09529876000101/21/DEMO-01'

function itemKey(id) {
  const parsed = parseGs1DigitalLinkUri(id)
  assert(parsed.kind === 'uncompressed' && parsed.origin.startsWith('https://') &&
    parsed.primaryKey.ai === '01' && parsed.primaryKey.checkDigitValid &&
    parsed.qualifiers.length === 1 && parsed.qualifiers[0].ai === '21')
  return gs1KeyTuple(parsed)
}

// The public projection has enough information to match a label. Only the
// authorised validator can decide whether all required evidence was supplied.
function policy(binding, schema) {
  const properties = Object.fromEntries(binding.access.public.map(k => [k, schema.properties[k]]))
  const valid = new Ajv2020({ strict: true, ownProperties: true }).compile({
    ...schema, properties, required: binding.access.public,
  })
  return {
    edition, manifestDigest: pin,
    checkRecord: body => check(body.format === FUNDED_FORMAT && body.passportId === label, 'wrong-pack'),
    subjectOf(product) {
      assert(valid(product))
      const key = itemKey(product.id)
      assert.equal(key, itemKey(label))
      assert.equal(key, '01:' + product.gtin + '|21:' + product.serialNumber)
      return 'item:' + product.gtin + '/' + encodeURIComponent(product.serialNumber)
    },
  }
}

function validators(registry, binding) {
  const engines = { jsonSchema: new Ajv2020({ strict: true, ownProperties: true }) }
  const full = authorisedPayloadValidator({ registry, engines })
  const visible = bindingPayloadValidator({ registry, engines })
  return async (product, restrictedProduct, passportId = label) => {
    const payload = { notice: 'Demonstration record: this passport describes no real product.',
      profile: binding.id, profile_version: binding.version, profile_binding_sha256: pin, product }
    const request = { profile: binding.id, profileVersion: binding.version, passportId, payloadPublic: canonicalJson(payload) }
    return (await (restrictedProduct ? full({ ...request, restrictedProduct }) : visible(request))).status
  }
}

export async function restore(files, registry = trusted()) {
  const opened = await openProfileBundle(profileBundleFiles(files))
  assert(opened.ok, opened.code)
  const results = await registerProfileBundle(registry, opened.bundle, { expected: [{ profile: edition, bindingDigest: pin }] })
  assert(results.length === 1 && results[0].ok, results[0]?.code)
  const file = name => JSON.parse(Buffer.from(files.get('profiles/' + edition + '/' + name)))
  const binding = file('binding.json')
  return { profile: policy(binding, file('product.schema.json')), validate: validators(registry, binding) }
}

export async function prepare() {
  const registry = trusted()
  const bindingBytes = input('binding.json'), binding = JSON.parse(bindingBytes)
  const registered = await registry.register({ bindingBytes, resolveArtefact: entry => {
    assert.equal(entry.path, 'product.schema.json')
    return input('product.schema.json')
  } })
  assert(registered.ok, registered.code)
  assert.equal(registered.profile.bindingDigest, pin)
  const bundle = await exportProfileBundle({ registry })
  assert(bundle.ok, bundle.code)
  const restored = await restore(bundle.files)
  const checks = [validators(registry, binding), restored.validate]
  const split = product => splitProductByAccess({ binding, product })
  const { publicProduct, restrictedProduct } = split(JSON.parse(input('vectors/item.json')).product)
  const subject = restored.profile.subjectOf(publicProduct)
  for (const validate of checks) {
    assert.equal(await validate(publicProduct), 'unknown')
    assert.equal(await validate({ ...publicProduct, ...restrictedProduct }), 'fail')
    for (const [kind, names] of Object.entries(binding.vectors)) for (const name of names) {
      const { passportId, product } = JSON.parse(input(name))
      const parts = split(product)
      const state = await validate(parts.publicProduct, parts.restrictedProduct ?? {}, passportId)
      const wrongLevel = name === 'vectors/lot-as-item.json'
      if (wrongLevel) assert.throws(() => itemKey(passportId))
      assert.equal(state, kind === 'positive' ? 'pass' : wrongLevel ? 'unknown' : 'fail', name)
    }
  }
  await assert.rejects(restore(bundle.files, createProfileRegistry({ trustedBindingDigests: [] })))
  const broken = new Map(bundle.files)
  broken.delete('profiles/' + edition + '/product.schema.json')
  await assert.rejects(restore(broken))
  return { ...restored, publicProduct, restrictedProduct, subject, files: bundle.files }
}
