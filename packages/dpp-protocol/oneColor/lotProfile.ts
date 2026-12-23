// Local, declarative lot extension. The published binding validator only
// accepts serialised items. Never adapt a lot by manufacturing a serial.
import { Ajv2020 } from 'ajv/dist/2020.js'
import {
  createProfileRegistry, describeArtefact, granularityOf, gs1KeyOf, gs1KeyTuple,
  openProfileBundle, parseGs1DigitalLinkUri, parseStrictJson, profileBindingDigest,
  profileBundleFiles, uncompressedUri, type BindingArtefact, type ProfileRegistry,
} from '@bsv/dpp-profiles'
import { check, FUNDED_FORMAT, Refusal, type Body } from './record.js'
import { UnavailableProfile, type Profile } from './reader.js'
import { allocationBinding, lotApproval, lotBinding } from './lotSchemas.js'

export type LotApproval = {
  profile: string
  bindingDigest: string
  publisher: string
  state: 'active' | 'retired'
}

type Binding = {
  profile: string
  publisher: string
  access: { public: string[] }
  artefacts: BindingArtefact[]
}

const builtins = createProfileRegistry({ trustedBindingDigests: [] })
const compiler = new Ajv2020({ strict: true, ownProperties: true })
const validBinding = compiler.compile<Binding>(lotBinding)
const validAllocation = compiler.compile<Binding>(allocationBinding)
const validApproval = compiler.compile<LotApproval>(lotApproval)

function available(value: unknown, reason: string): asserts value {
  if (!value) throw new UnavailableProfile(reason)
}

type Json = Record<string, unknown>
const object = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)
function document(bytes: Uint8Array): Json {
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { throw new Refusal('invalid-profile-json') }
  const read = parseStrictJson(text)
  check(read.ok && object(read.value), 'invalid-profile-json')
  return read.value
}

// Only flat, closed documents with bounded scalar fields. A reference can
// point to one supplied, versioned scalar definition. No recursive resolution,
// executable keywords, user-defined patterns or remote loaders.
function only(data: Json, keys: string[]) {
  available(Object.keys(data).every(key => keys.includes(key)), 'unsupported-schema')
}
function scalar(field: Json) {
  if (field.type === 'integer') {
    only(field, ['type', 'minimum', 'maximum'])
    const { minimum, maximum } = field
    check(typeof minimum === 'number' && Number.isSafeInteger(minimum) &&
      typeof maximum === 'number' && Number.isSafeInteger(maximum) && minimum <= maximum, 'invalid-schema')
    return
  }
  available(field.type === 'string', 'unsupported-schema')
  only(field, ['type', 'minLength', 'maxLength', 'enum'])
  const { maxLength, enum: choices } = field
  check(field.minLength === 1 && typeof maxLength === 'number' && Number.isInteger(maxLength) &&
    maxLength >= 1 && maxLength <= 512, 'invalid-schema')
  if (choices !== undefined) check(Array.isArray(choices) && choices.length > 0 && choices.length <= 64 &&
    choices.every(v => typeof v === 'string' && v.length > 0 && v.length <= maxLength), 'invalid-schema')
}

function compileProduct(binding: Binding, documents: Map<string, Json>) {
  const product = documents.get('product.schema.json')
  const vectors = documents.get('vectors.json')
  check(product && vectors, 'invalid-inventory')
  only(product, ['$schema', 'type', 'required', 'properties', 'additionalProperties'])
  const dialect = 'https://json-schema.org/draft/2020-12/schema'
  available(product.$schema === dialect, 'unsupported-schema')
  const { properties, required } = product
  const names = binding.access.public
  check(product.type === 'object' && product.additionalProperties === false && object(properties) &&
    Array.isArray(required) && required.length <= names.length && required.every(key => names.includes(key)) &&
    ['id', 'gtin', 'lotNumber'].every(key => required.includes(key)) &&
    !names.includes('serialNumber') && !names.includes('constructor') &&
    Object.keys(properties).length === names.length && names.every(key => Object.hasOwn(properties, key)), 'invalid-access')
  const definitions = new Map<string, Json>()
  for (const [name, schema] of documents) {
    if (name === 'product.schema.json' || name === 'vectors.json') continue
    const { $schema, $id, ...field } = schema
    available($schema === dialect && typeof $id === 'string' &&
      /^urn:[a-z][a-z0-9:-]{0,100}:[1-9][0-9]{0,8}$/.test($id), 'unsupported-dependency')
    check(!definitions.has($id), 'conflicting-dependency')
    scalar(field)
    definitions.set($id, schema)
  }
  const used = new Set<string>()
  for (const field of Object.values(properties)) {
    check(object(field), 'invalid-schema')
    if ('$ref' in field) {
      only(field, ['$ref'])
      available(typeof field.$ref === 'string' && definitions.has(field.$ref), 'unsupported-dependency')
      used.add(field.$ref)
    } else scalar(field)
  }
  check(used.size === definitions.size, 'unused-dependency')
  const ajv = new Ajv2020({ strict: true, ownProperties: true })
  for (const schema of definitions.values()) ajv.addSchema(schema)
  const valid = ajv.compile<Json>(product)
  function subjectOf(data: unknown) {
    check(valid(data), 'bad-product')
    const id = lotKey(data.id)
    check(id.primaryKey.value === data.gtin && id.qualifiers[0].value === data.lotNumber, 'wrong-subject')
    return 'lot:' + gs1KeyTuple(id)
  }

  const { subject, positive, negative } = vectors
  check(typeof subject === 'string' && Array.isArray(negative) && negative.length > 0 && negative.length <= 16 &&
    object(positive) && negative.every(object) && Object.keys(vectors).length === 3, 'invalid-vectors')
  const accepts = (example: Json) => {
    try { return subjectOf(example) === subject } catch { return false }
  }
  check(accepts(positive) && !negative.some(accepts), 'invalid-vectors')
  return subjectOf
}

function lotKey(uri: unknown) {
  check(typeof uri === 'string' && uri.length <= 512, 'invalid-lot-id')
  const key = parseGs1DigitalLinkUri(uri)
  check(key.kind === 'uncompressed' && key.origin.startsWith('https://') && key.primaryKey.checkDigitValid &&
    granularityOf(key.qualifiers) === 'lot' && key.qualifiers.length === 1 &&
    /^[A-Z0-9-]{1,20}$/.test(key.qualifiers[0].value) &&
    uncompressedUri(key.origin, gs1KeyOf(key)) === uri, 'invalid-lot-id')
  return key
}

function checkRecord(body: Body, allocation: boolean) {
  const { event, op } = body
  // Only the allocation edition permits a hold with approval references.
  const ordinary = op === 'UPDATE'
    ? (event?.changeReason === 'hold' && !event.references) || event?.changeReason === 'release'
    : op === 'RETIRE' ? event?.changeReason === 'profile:voluntary-closure' : !event
  const allowed = ordinary || (allocation && (
    (op === 'UPDATE' && (event?.changeReason === 'hold' || event?.changeReason === 'profile:allocation')) ||
    ((op === 'RETIRE' || op === 'ISSUE') && event?.changeReason === 'succession')))
  check(body.format === FUNDED_FORMAT && !body.custodian && !body.grantDigest && !body.recoveryAuthority &&
    !body.findingGrounds && allowed, 'unsupported-lot-action')
  check('lot:' + gs1KeyTuple(lotKey(body.passportId)) === body.subject, 'wrong-subject')
}

async function load(
  pin: LotApproval, files: ReadonlyMap<string, Uint8Array>, allocation: boolean, registry?: Pick<ProfileRegistry, 'status'>,
) {
  const [id, version] = pin.profile.split('@')
  const statuses = [builtins, registry].map(source => source?.status(id, Number(version)).state)
  available(pin.state !== 'retired' && !statuses.includes('retired'), 'profile-retired')
  check(!statuses.includes('registered'), 'binding-conflict')

  const local = new Map<string, Uint8Array>()
  let total = 0
  for (const [path, bytes] of files) {
    check(typeof path === 'string' && path.length <= 512 && bytes instanceof Uint8Array &&
      bytes.length <= 32768 && (total += bytes.length) <= 131072 && local.size < 32, 'bundle-limit')
    local.set(path, Uint8Array.from(bytes))
  }
  const opened = await openProfileBundle(profileBundleFiles(local))
  if (!opened.ok) {
    available(opened.code !== 'bundle-descriptor-missing', 'missing-edition')
    throw new Refusal(opened.code)
  }
  const { bundle } = opened
  const listed = bundle.descriptor.profiles.find(entry => entry.profile === pin.profile)
  available(listed, 'missing-edition')
  check(listed.bindingDigest === pin.bindingDigest, 'binding-untrusted')
  const bytes = await bundle.bindingBytes(pin.profile)
  available(bytes, 'missing-binding')
  check(profileBindingDigest(bytes) === pin.bindingDigest, 'binding-digest-mismatch')
  const binding = document(bytes)
  const validate = allocation ? validAllocation : validBinding
  if (!validate(binding)) {
    const at = validate.errors?.[0]?.instancePath
    if (['/bindingVersion', '/recordFormat', '/capabilities', '/identity', '/granularity', '/lifecycle'].includes(at ?? '')) {
      throw new UnavailableProfile('unsupported-profile')
    }
    throw new Refusal('invalid-binding')
  }
  check(binding.profile === pin.profile && binding.publisher === pin.publisher, 'wrong-profile-source')
  const resolve = bundle.resolverFor(pin.profile)
  const documents = new Map<string, Json>()
  for (const artefact of binding.artefacts) {
    const vectors = artefact.path === 'vectors.json'
    check(!documents.has(artefact.path) && (vectors
      ? artefact.role === 'background' && artefact.mediaType === 'application/json'
      : artefact.role === 'schema' && artefact.path.endsWith('.schema.json') &&
        artefact.mediaType === 'application/schema+json'), 'invalid-inventory')
    const raw = await resolve(artefact)
    available(raw, 'artefact-unavailable')
    const actual = describeArtefact(raw)
    check(actual.byteLength === artefact.byteLength, 'artefact-length-mismatch')
    check(actual.sha256 === artefact.sha256, 'artefact-digest-mismatch')
    documents.set(artefact.path, document(raw))
  }
  return compileProduct(binding, documents)
}

export type EditionCheck = {
  profile: string
  bindingDigest: string
  status: 'verified' | 'unknown' | 'failed'
  reason?: string
}

// One exact edition per reader. An unresolved edition can still report a
// valid observed spend. It cannot produce a usable signer or accepted state.
export async function resolveLot(
  approval: LotApproval, files: ReadonlyMap<string, Uint8Array>,
  registry?: Pick<ProfileRegistry, 'status'>,
) {
  return resolveEdition(false, approval, files, registry)
}

export async function resolveEdition(
  allocation: boolean, approval: LotApproval, files: ReadonlyMap<string, Uint8Array>,
  registry?: Pick<ProfileRegistry, 'status'>,
) {
  if (!validApproval(approval)) throw new TypeError('invalid-profile-approval')
  const pin = { ...approval }
  const common = { edition: pin.profile, manifestDigest: pin.bindingDigest }
  const edition: EditionCheck = { profile: pin.profile, bindingDigest: pin.bindingDigest, status: 'verified' }
  let profile: Profile
  try {
    const subjectOf = await load(pin, files, allocation, registry)
    profile = { ...common, subjectOf, checkRecord: body => checkRecord(body, allocation), ...(allocation && { allocation }) }
  } catch (error) {
    const failure = error instanceof Refusal ? error : new Refusal('invalid-profile')
    edition.status = failure instanceof UnavailableProfile ? 'unknown' : 'failed'
    edition.reason = failure.message
    profile = { ...common, subjectOf() { throw failure } }
  }
  return { profile: Object.freeze(profile), edition: Object.freeze(edition) }
}
