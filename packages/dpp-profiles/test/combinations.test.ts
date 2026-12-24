import { describe, expect, it } from 'vitest'
import { checkSelection, type ProfileSelection } from '../src/index.js'

const codes = (s: ProfileSelection): string[] => checkSelection(s).conflicts.map((c) => c.code)

describe('profile combinations (conformance.md §4)', () => {
  it('accepts the combinations the reference deployment runs', () => {
    const supported: ProfileSelection[] = [
      { baseline: 'native-baseline@1', industry: 'general@2', exchange: ['vsc-draft-compat@0.1.0'], operator: 'single-operator@1', purpose: 'write' },
      { baseline: 'native-baseline@1', industry: 'general@2', operator: 'single-operator@1', deployment: { operators: 1, discovery: 'none', gasp: false }, purpose: 'write' },
      { baseline: 'native-baseline@1', industry: 'general@2', purpose: 'read' },
      { baseline: 'native-baseline@1', industry: 'general@2', exchange: ['vsc-draft-compat@0.1.0'], operator: 'single-operator@1', purpose: 'claim' },
      { baseline: 'native-baseline@1', industry: 'general@2', exchange: ['untp-0.7.0-jose@1'], operator: 'federated-operators@1', deployment: { operators: 2, discovery: 'static-peers', gasp: true }, purpose: 'write' },
    ]
    for (const s of supported) expect(checkSelection(s), JSON.stringify(s)).toMatchObject({ ok: true, conflicts: [] })
  })

  it('reads a superseded version and refuses to write under it', () => {
    const read = checkSelection({ baseline: 'native-baseline@1', industry: 'general@1', purpose: 'read' })
    expect(read.ok).toBe(true)
    expect(read.notes[0]).toMatch(/superseded by general@2/)
    expect(codes({ baseline: 'native-baseline@1', industry: 'general@1', purpose: 'write' })).toEqual(['industry-superseded'])
    expect(codes({ baseline: 'native-baseline@1', industry: 'general@1', purpose: 'claim' })).toEqual(['industry-superseded'])
  })

  it('lets a proposed exchange profile run a pilot and refuses a claim on it', () => {
    const pilot = checkSelection({ baseline: 'native-baseline@1', exchange: ['untp-0.7.0-jose@1'], purpose: 'write' })
    expect(pilot.ok).toBe(true)
    expect(pilot.notes[0]).toMatch(/proposed with unpinned artefacts/)
    expect(codes({ baseline: 'native-baseline@1', exchange: ['untp-0.7.0-jose@1'], purpose: 'claim' })).toEqual(['exchange-proposed', 'exchange-artefacts-unpinned'])
    expect(codes({ baseline: 'native-baseline@1', exchange: ['vsc-draft-compat@0.1.0', 'vsc-draft-compat@0.1.0'], purpose: 'read' })).toEqual(['exchange-duplicate'])
  })

  it('lets a claim on a current exchange profile with unretrieved artefacts cover the implemented subset only', () => {
    const claim = checkSelection({ baseline: 'native-baseline@2', exchange: ['vc-di-ecdsa-rdfc-2019@1'], purpose: 'claim' })
    expect(claim).toMatchObject({ ok: true, conflicts: [] })
    expect(claim.notes).toHaveLength(1)
    expect(claim.notes[0]).toMatch(/^vc-di-ecdsa-rdfc-2019@1: the claim covers the implemented subset; artefacts not retrieved \(vc-data-model-2, vc-di-ecdsa, rdf-canon\)/)
    const read = checkSelection({ baseline: 'native-baseline@2', exchange: ['vc-di-ecdsa-rdfc-2019@1'], purpose: 'read' })
    expect(read.ok).toBe(true)
    expect(read.notes[0]).toMatch(/^vc-di-ecdsa-rdfc-2019@1 is current with unpinned artefacts/)
  })

  it('names a parked exchange profile for every purpose, never as current, and refuses nothing for it', () => {
    for (const purpose of ['read', 'write', 'claim'] as const) {
      const result = checkSelection({ baseline: 'native-baseline@1', exchange: ['vsc-draft-compat@0.1.0'], purpose })
      expect(result.ok, purpose).toBe(true)
      expect(result.notes, purpose).toHaveLength(1)
      expect(result.notes[0], purpose).toMatch(/^vsc-draft-compat@0\.1\.0 is parked: required by no release and not under development/)
      expect(result.notes[0], purpose).toMatch(/artefacts not retrieved \(vsc-core, vsc-requirements\)/)
    }
    expect(checkSelection({ baseline: 'native-baseline@1', exchange: ['vsc-draft-compat@0.1.0'], purpose: 'claim' }).notes[0]).toMatch(/a claim on it rests on its own ledger rows/)
  })

  it('refuses a single operator with federation options and a federation of one or without discovery', () => {
    expect(codes({ baseline: 'native-baseline@1', operator: 'single-operator@1', deployment: { gasp: true }, purpose: 'write' })).toEqual(['operator-single-with-federation-options'])
    expect(codes({ baseline: 'native-baseline@1', operator: 'single-operator@1', deployment: { operators: 2 }, purpose: 'write' })).toEqual(['operator-single-with-federation-options'])
    expect(codes({ baseline: 'native-baseline@1', operator: 'federated-operators@1', deployment: { operators: 1, discovery: 'ship-slap' }, purpose: 'write' })).toEqual(['operator-federation-needs-two'])
    expect(codes({ baseline: 'native-baseline@1', operator: 'federated-operators@1', deployment: { operators: 2 }, purpose: 'write' })).toEqual(['operator-federation-without-discovery'])
    expect(codes({ baseline: 'native-baseline@1', operator: 'federated-operators@1', deployment: { operators: 2, discovery: 'ship-slap' }, purpose: 'claim' })).toEqual(['operator-proposed'])
    expect(checkSelection({ baseline: 'native-baseline@1', operator: 'federated-operators@1', deployment: { operators: 2, discovery: 'ship-slap' }, purpose: 'write' }).notes).toEqual(['federated-operators@1 is parked: required by no release and not under development'])
  })

  it('takes one administration with named or discovered peers as single-operator@2, and nothing else', () => {
    for (const deployment of [{ operators: 1, discovery: 'static-peers' as const, gasp: true }, { discovery: 'ship-slap' as const, gasp: true }, { gasp: true }]) {
      expect(checkSelection({ baseline: 'native-baseline@2', operator: 'single-operator@2', deployment, purpose: 'claim' }).ok).toBe(true)
    }
    expect(codes({ baseline: 'native-baseline@2', operator: 'single-operator@2', deployment: { operators: 1, discovery: 'none', gasp: false }, purpose: 'write' })).toEqual(['operator-single-without-peers'])
    expect(codes({ baseline: 'native-baseline@2', operator: 'single-operator@2', deployment: { operators: 2, gasp: true }, purpose: 'write' })).toEqual(['operator-single-with-two-operators'])
  })

  it('refuses a retired industry profile for every purpose, a draft and a superseded one included', () => {
    // The drafts could once be selected by explicit version, and textile@1 read as superseded. Retirement comes first.
    for (const purpose of ['read', 'write', 'claim'] as const) {
      for (const industry of ['battery@2', 'battery@3', 'textile@1', 'textile@4']) expect(codes({ baseline: 'native-baseline@2', industry, purpose }), `${industry} ${purpose}`).toEqual(['industry-retired'])
    }
    expect(checkSelection({ baseline: 'native-baseline@2', industry: 'battery@3', purpose: 'write' }).conflicts[0]!.detail).toMatch(/eu-battery@1 replaces it/)
    expect(codes({ baseline: 'native-baseline@2', industry: 'general@2', purpose: 'claim' })).toEqual([])
  })

  it('names an unknown baseline or profile instead of guessing', () => {
    expect(codes({ baseline: 'native-baseline@9', industry: 'battery@9', exchange: ['x@1'], operator: 'solo@1', purpose: 'read' })).toEqual(['baseline-unknown', 'industry-unknown', 'exchange-unknown', 'operator-unknown'])
  })
})

it.each(['dpp-passport-di@1', 'untp-0.8.0-jose@1', 'untp-dcc-0.8.0-jose@1', 'untp-dte-0.8.0-jose@1'])('permits a %s pilot without selecting a release claim', profile => {
  const selection = { baseline: 'native-baseline@2' as const, exchange: [profile] }
  expect(checkSelection({ ...selection, purpose: 'write' }).ok).toBe(true)
  expect(codes({ ...selection, purpose: 'claim' })).toEqual(['exchange-proposed'])
})
