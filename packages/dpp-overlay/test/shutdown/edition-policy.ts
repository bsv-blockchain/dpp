import { readFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import {
  BUNDLED_BINDINGS, BUNDLED_BINDING_DIGESTS, PROFILE_IDS, authorisedPayloadValidator,
  createProfileRegistry, parseStrictJson, profileBindingDigest, profilePayloadValidator, registerBundledBindings,
} from '@bsv/dpp-profiles'
import { createValidationEngine } from '@bsv/dpp-profiles/validation-engine'

const root = new URL('../', import.meta.resolve('@bsv/dpp-profiles'))
function declaration(payload: string) {
  const parsed = parseStrictJson(payload)
  if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
    throw new Error('Invalid edition declaration')
  }
  const record = parsed.value as Record<string, unknown>
  const profile = record.profile
  const profileVersion = record.profile_version
  if (typeof profile !== 'string' || typeof profileVersion !== 'number' || !Number.isSafeInteger(profileVersion)) {
    throw new Error('Missing edition declaration')
  }
  const edition = profile + '@' + profileVersion
  const manifest = PROFILE_IDS.find(id => id === edition)
  const binding = BUNDLED_BINDINGS.find(entry => entry.profile === edition)
  if (manifest ? Object.hasOwn(record, 'profile_binding_sha256') :
      !binding || record.profile_binding_sha256 !== binding.bindingDigest) {
    throw new Error('Unresolved edition or binding')
  }
  return { profile, profileVersion, edition, manifest, binding }
}

function checked(path: string, digest: string, size?: number): string {
  const bytes = readFileSync(new URL(path, root))
  const text = bytes.toString('utf8')
  if (profileBindingDigest(bytes) !== digest || !bytes.equals(Buffer.from(text)) || (size != null && size !== bytes.length)) {
    throw new Error('Bundled profile file differs from its pin')
  }
  return text
}

/** Retain exact UTF-8 documents. A frozen retired manifest can only support historical inspection. */
export function editionDocuments(payload: string): unknown {
  const { edition, manifest, binding } = declaration(payload)
  if (manifest) {
    const frozen = JSON.parse(readFileSync(new URL('frozen.json', root), 'utf8'))
    const manifestDigest = frozen.manifests[manifest]
    const schemaFile = 'generated/payload-schema/' + manifest + '.public.schema.json'
    const schemaDigest = frozen.generated[schemaFile]
    return {
      edition, manifestDigest, manifest: checked('manifests/' + manifest + '.json', manifestDigest),
      schemaDigest, publicSchema: checked(schemaFile, schemaDigest),
    }
  }
  if (!binding) throw new Error('Missing sector binding')
  const folder = 'bindings/' + ('artefactDirectory' in binding ? binding.artefactDirectory : binding.profile) + '/'
  const file = 'artefactDirectory' in binding ? 'binding.v2.json' : 'binding.json'
  const source = checked(folder + file, binding.bindingDigest)
  const document = JSON.parse(source)
  if (document.profile !== edition) throw new Error('Binding names a different edition')
  const artefacts = document.artefacts.map(({ path, sha256, byteLength }: { path: string, sha256: string, byteLength: number }) => {
    if (!/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(path)) throw new Error('Unexpected bundled artefact path')
    return { path, sha256, text: checked(folder + path, sha256, byteLength) }
  })
  return { edition, bindingDigest: binding.bindingDigest, binding: source, artefacts }
}

const compiler = new Ajv2020({ strict: false })
addFormats.default(compiler)
const byManifest = profilePayloadValidator(compiler)
async function buildBoundValidator() {
  const registry = createProfileRegistry({ trustedBindingDigests: BUNDLED_BINDING_DIGESTS })
  const registrations = await registerBundledBindings(registry)
  if (registrations.length !== BUNDLED_BINDINGS.length || registrations.some(r => !r.ok)) {
    throw new Error('Bundled registration failed')
  }
  return authorisedPayloadValidator({ registry, engines: await createValidationEngine() })
}
let bound: ReturnType<typeof buildBoundValidator> | undefined

export async function validateDeclared({ passportId, payloadPublic }: { passportId: string; payloadPublic: string }) {
  if (!passportId) throw new Error('Missing passport identifier')
  const { profile, profileVersion, binding } = declaration(payloadPublic)
  const validate = binding ? await (bound ??= buildBoundValidator()) : byManifest
  return validate({ profile, profileVersion, passportId, payloadPublic })
}

export async function validateEdition(passportId: string, payloadPublic: string) {
  const { edition } = declaration(payloadPublic)
  const result = await validateDeclared({ passportId, payloadPublic })
  const cause = result.detail && typeof result.detail === 'object' && 'cause' in result.detail ? result.detail.cause : undefined
  return { edition, status: result.status, ...(typeof cause === 'string' ? { cause } : {}) }
}
