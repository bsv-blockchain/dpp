import { describe, expect, it } from 'vitest'
import { verifyInspection } from '../../oneColor/inspection.js'
import { branch, funded, inspected, states, TestHeaders } from './inspection.js'
import { identity, issuer, publisher, receiver } from './bicycle.js'

const { trust } = funded
const trial = inspected()

describe('an observer reporting on the held item', () => {
  it('authenticates the event, exact state, captured source and independently funded anchor', async () => {
    const { policy, evidence, headers, tx, cost } = await trial
    const before = structuredClone(branch)
    const publicHistory = { ...branch, acceptances: undefined }
    const checked = await verifyInspection(publicHistory, trust, policy, evidence, { headers })
    expect(checked.outcome).toBe('verified')
    expect(checked.disposition).toBe('conformant')
    expect(checked.recordId).toBe(states[1].recordId)
    expect(Object.values(checked.checks).every(v => v === 'verified')).toBe(true)
    expect(states[1].holds).toEqual([checked.recordId])
    expect(states[1].body.status).toBe('inactive')
    expect(states[2].body.event?.changeReason).toBe('release')
    expect(tx.inputs.some(i => states.some(s => s.recordId.startsWith(i.sourceTXID!)))).toBe(false)
    expect(cost.feeSatoshis).toBe(1)
    expect(branch).toEqual(before)
  })

  it('authenticates an adverse observation without creating a new hold or releasing the existing one', async () => {
    const { evidence, policy, headers } = await inspected({ disposition: 'non_conformant' })
    const r = await verifyInspection(branch, trust, policy, evidence, { headers })
    expect(r).toMatchObject({ outcome: 'verified', disposition: 'non_conformant', recordId: states[1].recordId })
    expect(states[1].holds).toEqual([r.recordId])
  })

  it.each([
    [{ target: 0 }, 'state'], [{ target: 2 }, 'state'], [{ signer: issuer }, 'authority'],
    [{ signer: receiver }, 'authority'], [{ role: 'owner' as const }, 'authority'],
    [{ subject: 'item:CITY-01/BIKE-13' }, 'subject'], [{ step: 'repairing' }, 'event'],
    [{ eventId: 'https://inspections.example/another' }, 'event'],
    [{ eventTime: '2026-12-19T09:59:00.000Z' }, 'event'], [{ anchorKey: publisher }, 'anchor'],
  ] as const)('refuses a signed and anchored alternative with the wrong %j', async (options, check) => {
    const { policy, evidence, headers } = await inspected(options)
    const r = await verifyInspection(branch, trust, policy, evidence, { headers })
    expect(r.checks.signature).toBe('verified')
    expect(r.checks[check]).toBe('failed')
    expect(r.outcome).toBe('failed')
  })

  it('does not infer observer authority from a signature or anchor', async () => {
    const { policy, evidence, headers } = await trial
    const noAuthority = await verifyInspection(branch, trust, { ...policy, observer: undefined }, evidence, { headers })
    expect(noAuthority).toMatchObject({ outcome: 'unknown', checks: { authority: 'unknown', signature: 'verified' } })
    const observer = { ...policy.observer!, validUntil: '2026-12-19T10:20:00.000Z' }
    const expired = await verifyInspection(branch, trust, { ...policy, observer }, evidence, { headers })
    expect(expired.checks.authority).toBe('failed')
  })

  it.each([
    ['issuer', issuer], ['publisher', publisher], ['controller', receiver],
  ] as const)('rejects an appointment of the %s as independent observer', async (_, signer) => {
    const { policy, evidence, headers } = await inspected({ signer })
    const observer = { ...policy.observer!, identityKey: identity(signer) }
    const r = await verifyInspection(branch, trust, { ...policy, observer }, evidence, { headers })
    expect(r.checks).toMatchObject({ signature: 'verified', commitment: 'verified', authority: 'failed' })
    expect(r.disposition).toBeUndefined()
  })

  it.each(['claim', 'source', 'anchor', 'proof'] as const)('distinguishes a missing %s from changed bytes', async key => {
    const { policy, evidence, headers } = await trial
    const missing = await verifyInspection(branch, trust, policy, { ...evidence, [key]: undefined }, { headers })
    expect(missing.outcome).toBe('unknown')
    if (key === 'claim') expect(missing.checks.state).toBe('unknown')
    expect(missing.disposition).toBeUndefined()
    const tampered = structuredClone(evidence)
    if (key === 'source' || key === 'claim') tampered[key][3] ^= 1
    else tampered[key] += '00'
    const bad = await verifyInspection(branch, trust, policy, tampered, { headers })
    expect(bad.outcome).toBe('failed')
  })

  it('rejects another valid claim retrieved for the right anchor', async () => {
    const { policy, evidence, headers } = await trial
    const other = await inspected({ target: 0 })
    const replaced = { ...evidence, claim: other.evidence.claim, source: other.evidence.source }
    const r = await verifyInspection(branch, trust, policy, replaced, { headers })
    expect(r.checks).toMatchObject({ signature: 'verified', commitment: 'failed', inclusion: 'verified', state: 'failed' })
  })

  it('requires independent headers and the pinned GS1 rules', async () => {
    const { policy, evidence, headers } = await trial
    const read = (options: Parameters<typeof verifyInspection>[4]) => verifyInspection(branch, trust, policy, evidence, options)
    expect((await read({})).checks.inclusion).toBe('unknown')
    const offline = new TestHeaders()
    offline.isValidRootForHeight = async () => { throw new Error('Header source offline') }
    expect((await read({ headers: offline })).checks.inclusion).toBe('unknown')
    expect((await read({ headers: new TestHeaders() })).checks.inclusion).toBe('failed')
    const r = await read({ headers, artefactsDir: '/unavailable/gs1' })
    expect(r).toMatchObject({ outcome: 'unknown', checks: { schema: 'unknown', commitment: 'verified' } })
  })
})
