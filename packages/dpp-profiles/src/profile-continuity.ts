import { BUNDLED_BINDINGS, type CURRENT_SECTOR_BINDINGS } from './bundled-bindings.js'
import { isRetiredProfile, RETIRED_PROFILE_REPLACEMENTS } from './retired-profiles.js'
import { parseStrictJson } from './strict-json.js'

/** The fields used to plan a route from a decoded tip to a proposed state. */
export interface ContinuityState {
  version: '1' | '2'
  op: string
  passportId: string
  ownerIdentityKey: string
  payloadPublic: string
  payloadOwnerHash: string
}

export type ProfileContinuityRoute =
  | { route: 'maintain' | 'migrate' | 'linked-issue'; from: string; to: string }
  | { route: 'refuse'; reason: 'lineage-retired' | 'profile-retired' | 'edition-unresolved' |
      'unsupported-transition' | 'identifier-changed' | 'controller-changed' | 'retirement-payload-changed' }

// The original designation stays frozen. Selecting an edition for a linked issue is a separate decision.
const issueEdition = new Map<string, (typeof CURRENT_SECTOR_BINDINGS)[number]['profile']>([
  ['eu-battery@1', 'eu-battery@2'],
  ['eu-textile@1', 'eu-textile@2'],
])

/** Read only the declaration. A retired manifest's rules are never applied. */
function editionOf(text: string): string | undefined {
  const parsed = parseStrictJson(text)
  if (!parsed.ok || parsed.value === null || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) return
  const declaration = parsed.value as Record<string, unknown>
  const { profile, profile_version: version } = declaration
  if (typeof profile !== 'string' || !Number.isSafeInteger(version)) return
  const edition = profile + '@' + version
  const binding = BUNDLED_BINDINGS.find(entry => entry.profile === edition)
  if (binding != null) return declaration.profile_binding_sha256 === binding.bindingDigest ? edition : undefined
  if (Object.hasOwn(declaration, 'profile_binding_sha256')) return
  if (isRetiredProfile(edition) || edition === 'general@1' || edition === 'general@2') return edition
}

/**
 * Proposed writer policy in spec/profile-continuity.md for the bundled editions.
 * This selects a route only. It cannot verify a history, a spend, a complete
 * target payload, the signers' authority or a reciprocal link. A linked issue
 * requires independent evidence for both directions and starts a new history.
 */
export function profileContinuityRoute(previous: ContinuityState, proposed: ContinuityState): ProfileContinuityRoute {
  if (previous.version === '2' && previous.op === 'RETIRE') return { route: 'refuse', reason: 'lineage-retired' }
  if ((previous.version !== '1' && previous.version !== '2') || !previous.passportId || !proposed.passportId) {
    return { route: 'refuse', reason: 'unsupported-transition' }
  }
  const from = editionOf(previous.payloadPublic)
  const to = editionOf(proposed.payloadPublic)
  if (from == null || to == null) return { route: 'refuse', reason: 'edition-unresolved' }
  if (isRetiredProfile(from)) {
    const replacement = issueEdition.get(RETIRED_PROFILE_REPLACEMENTS[from])
    if (proposed.version === '2' && proposed.op === 'ISSUE' && replacement === to &&
        proposed.passportId !== previous.passportId) return { route: 'linked-issue', from, to }
    return { route: 'refuse', reason: 'profile-retired' }
  }
  if (isRetiredProfile(to)) return { route: 'refuse', reason: 'profile-retired' }
  if (proposed.version !== '2' || !['UPDATE', 'TRANSFER', 'RETIRE'].includes(proposed.op) ||
      (previous.version === '1' && proposed.op !== 'UPDATE')) return { route: 'refuse', reason: 'unsupported-transition' }
  if (proposed.passportId !== previous.passportId) return { route: 'refuse', reason: 'identifier-changed' }
  if (proposed.op !== 'TRANSFER' && proposed.ownerIdentityKey !== previous.ownerIdentityKey) {
    return { route: 'refuse', reason: 'controller-changed' }
  }
  if (from === 'general@1' && to === 'general@2' && proposed.op === 'UPDATE') return { route: 'migrate', from, to }
  if (from !== to || from === 'general@1') return { route: 'refuse', reason: 'unsupported-transition' }
  if (proposed.op === 'RETIRE' &&
      (proposed.payloadPublic !== previous.payloadPublic || proposed.payloadOwnerHash !== previous.payloadOwnerHash)) {
    return { route: 'refuse', reason: 'retirement-payload-changed' }
  }
  return { route: 'maintain', from, to }
}
