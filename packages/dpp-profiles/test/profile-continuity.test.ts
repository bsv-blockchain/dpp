import { describe, expect, it } from 'vitest'
import {
  BUNDLED_BINDINGS, CURRENT_SECTOR_BINDINGS, HISTORICAL_SECTOR_BINDINGS, RETIRED_PROFILE_IDS,
  profileContinuityRoute, type ContinuityState,
} from '../src/index.js'

const state = (edition: string, op = 'UPDATE', version: '1' | '2' = '2'): ContinuityState => {
  const [profile, number] = edition.split('@')
  const binding = BUNDLED_BINDINGS.find(entry => entry.profile === edition)
  return {
    version, op, passportId: 'urn:item:1', ownerIdentityKey: 'controller', payloadOwnerHash: '',
    payloadPublic: JSON.stringify({ profile, profile_version: Number(number), profile_binding_sha256: binding?.bindingDigest }),
  }
}
const issue = (edition: string) => ({ ...state(edition, 'ISSUE'), passportId: 'urn:replacement:1' })

describe('continuity routes for the published editions', () => {
  it.each(RETIRED_PROFILE_IDS)('%s permits only a separate issue under the current replacement', edition => {
    const old = state(edition, 'RECYCLED', '1')
    const sector = edition.split('@')[0]
    const replacement = 'eu-' + sector + '@2'
    for (const op of ['UPDATE', 'TRANSFER', 'RETIRE']) {
      expect(profileContinuityRoute(old, state(edition, op))).toEqual({ route: 'refuse', reason: 'profile-retired' })
    }
    expect(profileContinuityRoute(old, state(replacement))).toEqual({ route: 'refuse', reason: 'profile-retired' })
    expect(profileContinuityRoute(old, issue(replacement))).toEqual({ route: 'linked-issue', from: edition, to: replacement })
    expect(profileContinuityRoute(old, issue('eu-' + sector + '@1')).route).toBe('refuse')
    expect(profileContinuityRoute(old, issue(sector === 'battery' ? 'eu-textile@2' : 'eu-battery@2')).route).toBe('refuse')
    expect(profileContinuityRoute(old, state(replacement, 'ISSUE')).route).toBe('refuse')
    expect(profileContinuityRoute(old, { ...issue(replacement), passportId: '' }).route).toBe('refuse')
  })

  it.each([...BUNDLED_BINDINGS.map(entry => entry.profile), 'general@2'])('%s retains its exact edition for maintenance', edition => {
    const old = state(edition)
    for (const op of ['UPDATE', 'TRANSFER', 'RETIRE']) {
      expect(profileContinuityRoute(old, state(edition, op))).toEqual({ route: 'maintain', from: edition, to: edition })
    }
    expect(profileContinuityRoute(old, issue(edition)).route).toBe('refuse')
    expect(profileContinuityRoute(old, { ...old, op: 'RETIRE', payloadOwnerHash: 'ab'.repeat(32) }).route).toBe('refuse')
    expect(profileContinuityRoute(old, { ...old, op: 'RETIRE', payloadPublic: old.payloadPublic + ' ' }).route).toBe('refuse')
  })

  it.each(HISTORICAL_SECTOR_BINDINGS)('refuses silent edition changes or a substituted digest for $profile', ({ profile, bindingDigest }) => {
    const old = state(profile)
    const next = state(CURRENT_SECTOR_BINDINGS.find(entry => entry.artefactDirectory === profile)!.profile)
    const altered = { ...old, payloadPublic: old.payloadPublic.replace(bindingDigest, 'ab'.repeat(32)) }
    expect(profileContinuityRoute(old, next).route).toBe('refuse')
    expect(profileContinuityRoute(next, old).route).toBe('refuse')
    expect(profileContinuityRoute(altered, old).route).toBe('refuse')
    expect(profileContinuityRoute(old, altered).route).toBe('refuse')
  })

  it('requires an explicit UPDATE from general@1 to general@2, including on a record upgrade', () => {
    const old = state('general@1', 'ACTIVATE', '1')
    const next = state('general@2')
    expect(profileContinuityRoute(old, next)).toEqual({ route: 'migrate', from: 'general@1', to: 'general@2' })
    expect(profileContinuityRoute({ ...old, op: 'ISSUE', version: '2' }, next).route).toBe('migrate')
    for (const bad of [state('general@1'), state('general@2', 'EDIT', '1'), state('eu-battery@2'),
      { ...next, passportId: 'urn:different' }, { ...next, ownerIdentityKey: 'different' },
      { ...next, op: 'TRANSFER' }, { ...next, op: 'RETIRE' }]) {
      expect(profileContinuityRoute(old, bad).route).toBe('refuse')
    }
    expect(profileContinuityRoute({ ...next, version: '1', op: 'SOLD' }, { ...next, op: 'TRANSFER' }).route).toBe('refuse')
  })

  it('refuses unauthorised reinterpretation, missing declarations, ambiguous JSON and unknown editions', () => {
    const current = state('general@2')
    expect(profileContinuityRoute({ ...current, version: '3' } as unknown as ContinuityState, current).route).toBe('refuse')
    for (const payloadPublic of ['{}', 'null', '[]', 'not-json', '{"profile":"battery","profile_version":1}',
      '{"profile":"general","profile_version":"2"}', '{"profile":"battery","profile":"general","profile_version":2}',
      '{"profile":"general","profile_version":2,"profile_binding_sha256":"unexpected"}']) {
      const unknown = { ...current, payloadPublic }
      expect(profileContinuityRoute(unknown, current).route).toBe('refuse')
      expect(profileContinuityRoute(current, unknown).route).toBe('refuse')
    }
  })

  it('gives a terminal predecessor precedence over its declaration and every route', () => {
    for (const next of [state('general@2'), issue('eu-battery@2'), state('general@2', 'TRANSFER'), state('general@2', 'RETIRE')]) {
      for (const edition of ['general@2', 'battery@2', 'unknown@1']) {
        expect(profileContinuityRoute(state(edition, 'RETIRE'), next)).toEqual({ route: 'refuse', reason: 'lineage-retired' })
      }
    }
  })
})
