/**
 * @bsv/dpp-profiles: the canonical industry data profiles (`spec/profiles.md`).
 *
 * The package is data first. `manifests/` holds the immutable profile
 * manifests, `schemas/` their JSON Schema, `generated/` what the deterministic
 * generator derives from them (payload schemas and consumer documents),
 * `frozen.json` the digests a published version is held to, and `bindings/`
 * the profiles defined elsewhere that the package ships, each with the files
 * its binding pins and a notice of where they come from. This module gives
 * a consumer typed access to those files and the GS1 identifier helpers a
 * writer needs. Its one runtime dependency is the RFC 8785 canonicaliser the
 * projection digest uses; it reads its data files through the Node file
 * system, so this entry point is a Node module and the data files are the
 * portable surface for everything else.
 */
import { readFileSync } from 'node:fs'
import { assertProfileNotRetired } from './retired-profiles.js'

export * from './identifiers.js'
export * from './mapping.js'
export * from './combinations.js'
export * from './evidence-shapes.js'
export * from './applicability.js'
export * from './projections.js'
export * from './manifest-v2.js'
export * from './profile-changes.js'
export * from './profile-data-review.js'
export * from './gs1-resolution.js'
export * from './gs1-artefacts.js'
export * from './payload-validator.js'
export * from './strict-json.js'
export * from './profile-binding.js'
export * from './product-identity.js'
export * from './profile-registry.js'
export * from './binding-update-check.js'
export * from './binding-validator.js'
export * from './bundled-bindings.js'
export * from './profile-bundle.js'
export { assembleProduct, splitProductByAccess, type AccessBinding, type ProductAssembly, type ProductAssemblyRefusal, type ProductAssemblyRefusalCode, type SplitProduct } from './access-tiers.js'
export * from './bound-payload.js'
export * from './retired-profiles.js'
export * from './profile-continuity.js'

export type ValueType = 'id' | 'text' | 'enum' | 'multi' | 'decimal' | 'integer' | 'percent' | 'monthYear' | 'date' | 'url' | 'document' | 'graphic' | 'country' | 'record' | 'any'
export type AccessTier = 'public' | 'owner' | 'legitimate' | 'authority'
export type Obligation = 'required' | 'recommended' | 'optional'
export type Granularity = 'model' | 'batch' | 'item'
export type Capture = 'form' | 'brand' | 'platform' | 'event' | 'derived' | 'deferred'

export interface Option { value: string; label: string }
export interface CodeList { closed: boolean; options: Option[] }
export interface Constraints { minimum?: number; maximum?: number; step?: number; pattern?: string; patternHint?: string; maxLength?: number }
export interface Part { key: string; label: string; valueType: 'text' | 'decimal' | 'percent' | 'integer' | 'enum' | 'country'; unit?: string; codeList?: CodeList; constraints?: Constraints; required?: boolean }
export interface ApplicabilityRule { rule: 'always' | 'category-in' | 'needs-review'; categories?: string[]; condition?: string }

export interface ProfileField {
  key: string
  pointer: string
  label: string
  semanticUri?: string
  valueType: ValueType
  unit?: string
  codeList?: CodeList
  constraints?: Constraints
  cardinality: 'one' | 'many'
  granularity: Granularity
  provenance: { capture: Capture; dynamic?: boolean; prose?: boolean; onLabel?: boolean; needsBms?: boolean; kind?: 'fact' | 'declaration' | 'calculation' | 'assessment' }
  accessTier: AccessTier
  obligation: Obligation
  legalBasis: string
  applicability: ApplicabilityRule
  sourceRefs?: Array<{ source: string; clause?: string; name?: string; property?: string }>
  awaitingAct?: string
  supersedes?: string
  group?: string
  parts?: Part[]
  note?: string
}

export interface ProfileManifest {
  manifestVersion: '1'
  id: string
  version: number
  profile: string
  kind: 'industry'
  status: 'draft' | 'current' | 'superseded'
  supersededBy?: string
  title: string
  description?: string
  regulatoryLine: string
  baseline: string
  roles: string[]
  applicability: { categories: Option[]; categoryKey?: string; jurisdictions: string[]; statements: Array<{ text: string; status: 'enacted' | 'anticipated' | 'needs-review' | 'guidance'; source?: string; effectiveDate?: string }> }
  schemaDialect: 'https://json-schema.org/draft/2020-12/schema'
  schemaUri: string
  schemaDigest: string
  restrictedSchemaUri: string
  restrictedSchemaDigest: string
  contextRefs: Array<{ id: string; name: string; version: string; repository?: string; licence?: string; retrieved?: string; urnPattern?: string; use: string }>
  extends: string | null
  stamps: Array<{ key: string; description: string; valueType: 'text' | 'id' | 'integer' | 'enum'; const?: string | number; codeList?: CodeList; pattern?: string }>
  fields: ProfileField[]
  eventMappings: Array<{ nativeOperation: string; eventType: string; externalEvent: string; requires: string; withoutEvidence: 'insufficient-data' | 'unsupported' | 'transformed' }>
  accessPolicyRef: string
  accessTiers: Array<{ id: AccessTier; description: string; storage: 'on-chain public payload' | 'off-chain encrypted' }>
  sourceRefs: Array<{ id: string; name: string; reference?: string; version?: string; licence?: string; licensedText?: boolean; use: string; fields?: string[] }>
  groups?: Array<{ id: string; title: string; blurb?: string }>
  identity: { passportIdentifier: string; granularities: Granularity[]; itemIdentifier?: string; modelIdentifier?: string; batchIdentifier?: string; parentRelations: Array<{ child: 'item' | 'batch'; parent: 'model' | 'batch' }> }
}

/**
 * Every manifest-format profile this package publishes, the retired ones
 * included, because a published manifest stays in the package for good. This
 * is the list the file readers below check an identifier against. It is not
 * the list of profiles a payload may be written or validated under: that is
 * `SUPPORTED_PROFILE_IDS`.
 *
 * `readManifest` is typed for manifest version 1. A version 2 manifest read
 * through it carries keys the type does not name, and `readManifestAny` types
 * both.
 */
export const PROFILE_IDS = ['battery@2', 'textile@2', 'general@2', 'battery@4', 'textile@4', 'battery@3', 'textile@3', 'textile@1', 'general@1'] as const
export type ProfileId = (typeof PROFILE_IDS)[number]

/**
 * The manifest-format profiles a payload is written and validated under: the
 * published ones that are not retired (`RETIRED_PROFILE_IDS`). The current
 * version first, then the superseded one, which is read and never written.
 */
export const SUPPORTED_PROFILE_IDS = ['general@2', 'general@1'] as const
export type SupportedProfileId = (typeof SUPPORTED_PROFILE_IDS)[number]

const packageRoot = new URL('../', import.meta.url)

function readJson<T>(relative: string): T {
  return JSON.parse(readFileSync(new URL(relative, packageRoot), 'utf8')) as T
}

/**
 * The identifier, once it is known to be one this package publishes. The
 * types already say which identifiers are valid, but a reader that labels a
 * record by the profile the record declares holds only a string, so every
 * reader checks it against its list before it becomes part of a path.
 */
function published<T extends string>(ids: readonly T[], profile: string, kind: string): T {
  if (!(ids as readonly string[]).includes(profile)) {
    throw new Error(`${JSON.stringify(profile)} is not a published ${kind} profile; expected one of ${ids.join(', ')}`)
  }
  return profile as T
}

/**
 * The immutable manifest of one published profile. For a retired profile
 * this and the three readers below are historical: they return the frozen
 * file for inspection, and nothing in the package applies it to a payload.
 */
export function readManifest(profile: ProfileId): ProfileManifest {
  return readJson<ProfileManifest>(`manifests/${published(PROFILE_IDS, profile, 'industry')}.json`)
}

/** The generated JSON Schema (2020-12) for the profile's public payload. */
export function readPublicPayloadSchema(profile: ProfileId): Record<string, unknown> {
  return readJson(`generated/payload-schema/${published(PROFILE_IDS, profile, 'industry')}.public.schema.json`)
}

/** The generated JSON Schema (2020-12) for the profile's restricted tiers. */
export function readRestrictedPayloadSchema(profile: ProfileId): Record<string, unknown> {
  return readJson(`generated/payload-schema/${published(PROFILE_IDS, profile, 'industry')}.restricted.schema.json`)
}

/** The generated consumer document in the legacy registry and application shape. */
export function readConsumerDocument(profile: ProfileId): Record<string, unknown> {
  return readJson(`generated/consumer/${published(PROFILE_IDS, profile, 'industry').replace('@', '-v')}.json`)
}

/** Exchange profiles this package catalogues (spec/exchange.md section 2). */
export const EXCHANGE_PROFILE_IDS = ['untp-0.7.0-jose@1', 'untp-0.8.0-jose@1', 'untp-dcc-0.8.0-jose@1', 'untp-dte-0.8.0-jose@1', 'dpp-passport-di@1', 'vsc-draft-compat@0.1.0', 'vc-di-ecdsa-rdfc-2019@1', 'epcis-event-vc@1'] as const
export type ExchangeProfileId = (typeof EXCHANGE_PROFILE_IDS)[number]

/** Operator profiles this package catalogues: the reference index's labels, documented in `packages/dpp-overlay/README.md` and outside the standard. */
export const OPERATOR_PROFILE_IDS = ['single-operator@1', 'single-operator@2', 'federated-operators@1'] as const
export type OperatorProfileId = (typeof OPERATOR_PROFILE_IDS)[number]

/** The manifest of one exchange profile: representation, artefacts with their retrieval state, proof suites, anchoring, mappings. */
export function readExchangeProfile(profile: ExchangeProfileId): Record<string, unknown> {
  return readJson(`manifests/exchange/${published(EXCHANGE_PROFILE_IDS, profile, 'exchange')}.json`)
}

/** The manifest of one operator profile: admission, publisher policy, discovery, synchronisation, retention and acceptance exercises. */
export function readOperatorProfile(profile: OperatorProfileId): Record<string, unknown> {
  return readJson(`manifests/operator/${published(OPERATOR_PROFILE_IDS, profile, 'operator')}.json`)
}

/**
 * Interoperability profiles this package catalogues
 * (`schemas/interoperability-profile.schema.json`): how a passport is
 * discovered (spec/gs1-discovery.md), how source events are exchanged and how
 * a source is mapped into an existing credential profile
 * (spec/epcis-interoperability.md). Neither industry profiles nor signed
 * credential formats, and never a mapping to a native operation.
 */
export const INTEROPERABILITY_PROFILE_IDS = ['gs1-digital-link@1', 'epcis-json@1', 'epcis-vsc@1', 'epcis-vsc@2'] as const
export type InteroperabilityProfileId = (typeof INTEROPERABILITY_PROFILE_IDS)[number]

/** The manifest of one interoperability profile: role, pinned standards and artefacts, formats, dependencies, limits, what it cannot map and, for a mapping profile with one, its crosswalk. */
export function readInteroperabilityProfile(profile: InteroperabilityProfileId): Record<string, unknown> {
  return readJson(`manifests/interoperability/${published(INTEROPERABILITY_PROFILE_IDS, profile, 'interoperability')}.json`)
}

/** The frozen digests every published manifest and generated file is held to. */
export function readFrozen(): { frozenAt: string; manifests: Record<string, string>; generated: Record<string, string> } {
  return readJson('frozen.json')
}

/**
 * The fields of a manifest that apply to one product category, the rule
 * `spec/profiles.md` §3 sets: `always` applies, `category-in` applies to the
 * named categories, and `needs-review` is returned separately because no code
 * can decide it. The caller shows the review list rather than treating it as
 * satisfied or as universally required. It describes a definition and takes
 * no payload, so it also answers for a retired manifest, as history.
 */
export function fieldsFor(manifest: ProfileManifest, category?: string): { applies: ProfileField[]; needsReview: ProfileField[]; notApplicable: ProfileField[] } {
  const applies: ProfileField[] = []
  const needsReview: ProfileField[] = []
  const notApplicable: ProfileField[] = []
  for (const field of manifest.fields) {
    const rule = field.applicability
    const inCategory = rule.categories == null || category == null || rule.categories.includes(category)
    if (!inCategory) notApplicable.push(field)
    else if (rule.rule === 'needs-review') needsReview.push(field)
    else applies.push(field)
  }
  return { applies, needsReview, notApplicable }
}

/**
 * Which required fields a public payload is missing, under the same three-way
 * rule: a field under review is listed separately and never blocks. Values are
 * read at the field's pointer; a value counts as present when it is not
 * undefined, null, an empty string or an empty array. Throws
 * `ProfileRetiredError` for a retired manifest.
 */
export function missingRequired(manifest: ProfileManifest, payload: Record<string, unknown>, category?: string): { missing: ProfileField[]; needsReview: ProfileField[] } {
  // This is a check a writer makes before it issues, so it is not made under a retired profile.
  assertProfileNotRetired(manifest.profile)
  const { applies, needsReview } = fieldsFor(manifest, category)
  const present = (field: ProfileField): boolean => {
    const value = payload[field.key]
    if (value === undefined || value === null || value === '') return false
    if (Array.isArray(value) && value.length === 0) return false
    return true
  }
  return {
    missing: applies.filter((f) => f.obligation === 'required' && ['form', 'brand', 'platform'].includes(f.provenance.capture) && !present(f)),
    needsReview: needsReview.filter((f) => f.obligation === 'required' && !present(f)),
  }
}
