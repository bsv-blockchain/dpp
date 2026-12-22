import { readFileSync } from 'node:fs'
import { ProtoWallet, Utils } from '@bsv/sdk'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { describe, expect, it, vi } from 'vitest'
import {
  executionProof, grantDigest, grantProof, statusDigest, statusProof, type CareGrant, type DelegationEvidence,
  type DelegationPolicy, type Execution, type GrantStatus,
} from '../../oneColor/delegation.js'
import { readGeneralPassport } from '../../oneColor/index.js'
import { DELEGATED_FORMAT, MANAGED_FORMAT, processors, type Body, type Proof } from '../../oneColor/record.js'
import { advanceStatus, appointCareDelegate, signGrantStatus } from '../../experimental/oneColor/delegation.js'
import { signDelegatedCorrection } from '../../experimental/oneColor/issuerUpdate.js'
import { identity, issuer, publisher, receiver, sign } from './bicycle.js'
import { request } from './correction.js'
import { appointment, delegate, delegatedFlow, exerciseDelegation, observer, proposedCare } from './delegation.js'
import { directDeployment } from './direct.js'
import { custodian, instruction, managedDeployment } from './managed.js'
import { reply, sandbox } from './recovery.js'
import { refuse } from './refuseUpdate.js'
import { local, web } from './walletHarness.js'
import { time } from './walletJourney.js'

type Fixture = Awaited<ReturnType<typeof exerciseDelegation>>['fixture']
const load = (): Fixture => JSON.parse(readFileSync(new URL('./delegated.json', import.meta.url), 'utf8'))
const valid = new Ajv2020({ strict: true }).compile(JSON.parse(
  readFileSync(new URL('../../oneColor/general-report.schema.json', import.meta.url), 'utf8')))
const signature = async (key: typeof issuer, proof: Proof) => Utils.toHex(Array.from(await sign(key, proof)))
const read = (f: Fixture) => {
  const report = readGeneralPassport(f.transactions, f.trust, f.acceptances, f.delegationEvidence)
  expect(valid(report), JSON.stringify(valid.errors)).toBe(true)
  return report
}

function setup() {
  const fixture = load()
  const { delegationEvidence: evidence, trust } = fixture
  const [id] = Object.keys(evidence.grants)
  const [point] = Object.keys(evidence.executions)
  const policy = trust.delegation
  async function observe(change: Partial<Execution>, signer = observer) {
    const statement = { ...evidence.executions[point].statement, ...change }
    evidence.executions[point] = { statement, signature: await signature(signer, executionProof(statement)) }
  }
  async function restate(change: Partial<GrantStatus>, signer = issuer) {
    const statement = { ...evidence.statuses[id].statement, ...change }
    evidence.statuses[id] = { statement, signature: await signature(signer, statusProof(statement)) }
    policy.statusDigests[id] = statusDigest(statement)
  }
  return { fixture, evidence, policy, id, point, observe, restate }
}

describe('one direct appointment for a General public care correction', () => {
  it.each([web, local])('separates delegated approval, publisher and wallet from %s', async origin => {
    const { fixture, counts, reviews } = await exerciseDelegation(origin)
    expect(fixture).toEqual(load())
    const report = read(fixture)
    expect(report).toMatchObject({
      reportVersion: 'dpp-1color-general-report@6', continuity: 'verified', settlement: 'unknown',
      spendability: 'unknown', access: 'public-only',
    })
    const [, transfer, hold, delegated, direct, release] = report.history
    const [id] = Object.keys(fixture.delegationEvidence.grants)
    expect(report.checks[3].delegation).toMatchObject({
      principal: identity(issuer), delegate: identity(delegate), observer: identity(observer), grantDigest: id,
      approvedAt: time(3, '05'), spentAt: time(3, '06'), field: '/careNote', controlRecord: transfer.recordId,
      revokedAt: time(4), statusAsOf: time(4, '05'),
    })
    expect(delegated.body).toMatchObject({
      controller: identity(receiver), issuer: identity(issuer), actor: identity(delegate), grantDigest: id,
      publisher: identity(publisher), destinationScript: hold.body.destinationScript, status: 'inactive',
      protectedDigest: hold.body.protectedDigest, previous: hold.recordId,
    })
    expect(delegated.correction).toMatchObject({ field: '/careNote', after: proposedCare })
    expect(direct.body.actor).toBe(identity(issuer))
    expect(direct.body.grantDigest).toBeUndefined()
    expect(direct.correction?.before).toBe(proposedCare)
    expect(direct.holds).toEqual([hold.recordId])
    expect(release.holds).toEqual([])
    expect(reviews.map(r => r.approval)).toEqual(['accept-offer', 'receive', 'hold', 'delegated-correction', 'correct', 'release'])
    expect(reviews[3]).toMatchObject({
      originator: origin, actorRole: 'delegate', actor: identity(delegate), controllerBefore: identity(receiver),
      delegation: { principal: identity(issuer), delegate: identity(delegate), grantDigest: id, validUntil: time(6),
        observer: identity(observer), statusAsOf: time(3, '05'), revokedAt: null },
      correction: delegated.correction, holdsAfter: 1, dataAccess: 'public-only',
    })
    expect(counts).toEqual({ signatures: 4, releases: 4, credits: 1 })
    expect(JSON.stringify(report)).not.toContain(fixture.delegationEvidence.grants[id].signature)
    expect(fixture.transactions.join('')).not.toContain(fixture.delegationEvidence.grants[id].signature)
    const publicReport = readGeneralPassport(fixture.transactions, fixture.trust, {}, fixture.delegationEvidence)
    expect(publicReport.continuity).toBe('incomplete')
    expect(publicReport.history).toEqual(report.history)
    expect(publicReport.checks[3].authority).toBe('verified')
  })

  it('keeps the verified prefix and the observed spend when appointment evidence is withheld', () => {
    const { fixture, id, evidence, point } = setup()
    const { trust, transactions, acceptances } = fixture
    const noEvidence = readGeneralPassport(transactions, trust, acceptances)
    expect(noEvidence.refusal).toBe('missing-delegation-evidence')
    const noPolicy = readGeneralPassport(transactions, { ...trust, delegation: undefined }, acceptances, evidence)
    expect(noPolicy).toEqual(noEvidence)
    for (const [change, reason] of [
      [{ grants: {} }, 'missing-delegation-evidence'], [{ statuses: {} }, 'delegation-status-unavailable'],
      [{ executions: {} }, 'missing-execution-evidence'],
    ] as const) {
      const result = readGeneralPassport(transactions, trust, acceptances, { ...evidence, ...change })
      expect(result).toMatchObject({ continuity: 'incomplete', refusal: reason })
      expect(result.history).toHaveLength(3)
      expect(result.checks.at(-1)).toMatchObject({ authority: 'unverified', spent: result.history[2].recordId, token: 'unit' })
    }
    expect(read(fixture).history[3].recordId).toBe(point)
    trust.delegation.statusDigests[id] = 'ab'.repeat(32)
    expect(read(fixture)).toMatchObject({ refusal: 'delegation-status-conflict', continuity: 'incomplete' })
  })

  it('uses a half-open interval and preserves proven earlier acts after expiry or later withdrawal', async () => {
    const { fixture, restate, observe } = setup()
    await restate({ asOf: time(8), revokedAt: null })
    expect(read(fixture).continuity).toBe('verified')
    await restate({ revokedAt: time(3, '07') })
    expect(read(fixture).continuity).toBe('verified')
    for (const revokedAt of [time(3), time(3, '05'), time(3, '06')]) {
      await restate({ revokedAt })
      const report = read(fixture)
      expect(report).toMatchObject({ continuity: 'broken', refusal: 'revoked-delegation' })
      expect(report.history.map(s => s.body.status)).toEqual(['active', 'active', 'inactive'])
    }
    await restate({ revokedAt: null, asOf: time(3, '05') })
    expect(read(fixture)).toMatchObject({ continuity: 'incomplete', refusal: 'delegation-status-unavailable' })
    await restate({ asOf: time(5) })
    await observe({ approvedAt: time(3), spentAt: time(3) })
    expect(read(fixture).continuity).toBe('verified')
    await observe({ spentAt: time(3, '10') })
    expect(read(fixture).refusal).toBe('outside-window')
  })

  it('distinguishes an impossible request window from an unobserved earlier spend', async () => {
    const { fixture, restate, evidence } = setup()
    evidence.executions = {}
    await restate({ revokedAt: time(3, '06') })
    expect(read(fixture)).toMatchObject({ continuity: 'incomplete', refusal: 'missing-execution-evidence' })
    await restate({ revokedAt: time(3) })
    expect(read(fixture)).toMatchObject({ continuity: 'broken', refusal: 'revoked-delegation' })
  })

  it('refuses forged, substituted and out-of-order signed evidence', async () => {
    for (const [change, signer] of [
      [{ recordId: 'ab'.repeat(32) + ':0' }, observer], [{ grantDigest: 'ab'.repeat(32) }, observer],
      [{ approvedAt: time(3, '08') }, observer], [{}, issuer], [{}, publisher], [{}, delegate],
    ] as const) {
      const { fixture, observe } = setup()
      await observe(change, signer)
      expect(read(fixture).refusal).toBe('bad-execution-evidence')
    }
    const { fixture, evidence, id, restate, policy } = setup()
    await restate({ revokedAt: null }, delegate)
    expect(read(fixture).refusal).toBe('bad-grant-status')
    await restate({ grantDigest: 'aa'.repeat(32) })
    expect(read(fixture).refusal).toBe('bad-grant-status')
    evidence.grants[id].signature = await signature(delegate, grantProof(evidence.grants[id].statement))
    expect(read(fixture).refusal).toBe('bad-grant')
    policy.observer = identity(delegate)
    expect(read(fixture).refusal).toBe('bad-observer')
  })

  it('refuses a grant outside this exact passport, control period, edition, purpose or field even when signed', async () => {
    const f = await delegatedFlow()
    const { id, pins, grant } = f
    const wallet = new ProtoWallet(delegate)
    const ask = vi.spyOn(wallet, 'createSignature')
    for (const change of [
      { passportId: 'another' }, { assetId: 'ab'.repeat(32) + '_0' }, { subject: 'item:other/1234' },
      { network: 'other' }, { profile: 'other' }, { profileDigest: 'ab'.repeat(32) },
      { controlRecord: f.tx.id('hex') + ':0' }, { field: '/manufacturer' }, { canDelegate: true },
      { operation: 'TRANSFER' }, { reason: 'hold' }, { arbitrary: true },
    ]) {
      const statement = { ...grant.statement, ...change } as CareGrant
      const key = grantDigest(statement)
      pins.delegationEvidence.grants[key] = { statement, signature: await signature(issuer, grantProof(statement)) }
      await expect(signDelegatedCorrection(f.history, pins, f.receipts, request(f, { careNote: proposedCare }), wallet,
        { grantDigest: key, source: f.source, now: () => time(3, '05') })).rejects.toThrow('outside-delegation')
    }
    expect(ask).not.toHaveBeenCalled()
    expect(id).toBe(grantDigest(grant.statement))
  })

  it('allows only the recognised issuer to appoint, with no role conflicts or further delegation', async () => {
    const f = await delegatedFlow()
    const appoint = (terms: typeof appointment, key = issuer) => appointCareDelegate(
      f.history, f.pins, f.receipts, terms, new ProtoWallet(key), time(2, '35'))
    for (const key of [issuer, receiver, publisher, observer]) {
      await expect(appoint({ ...appointment, delegate: identity(key) })).rejects.toThrow(/bad-delegate|bad-observer/)
    }
    await expect(appoint(appointment, delegate)).rejects.toThrow('unauthorised-actor')
    await expect(appoint({ ...appointment, validFrom: time(1) })).rejects.toThrow('outside-grant-window')
    const broader = { ...appointment, canDelegate: true }
    await expect(appoint(broader)).rejects.toThrow('bad-grant')
    await expect(signGrantStatus(new ProtoWallet(delegate), identity(issuer), f.grant, time(3), time(3)))
      .rejects.toThrow('unauthorised-actor')
    await expect(f.propose(new ProtoWallet(issuer))).rejects.toThrow('unauthorised-actor')
    const older = await directDeployment()
    await expect(appointCareDelegate([older.signed], { ...older.pins, delegation: f.inputs.delegation },
      older.receipts, appointment, older.issuerWallet, time(1))).rejects.toThrow('unsupported-delegation')
  })

  it('checks authority after wallet identity resolution and refuses backdating, expiry and unavailability', async () => {
    const f = await delegatedFlow()
    const wallet = new ProtoWallet(delegate)
    const signRequest = vi.spyOn(wallet, 'createSignature')
    const revocation = await f.status(time(3, '06'), time(3, '05'))
    const original = wallet.getPublicKey.bind(wallet)
    vi.spyOn(wallet, 'getPublicKey').mockImplementationOnce(async args => {
      advanceStatus(f.inputs, identity(issuer), revocation)
      return original(args)
    })
    await expect(f.propose(wallet, () => time(3, '06'))).rejects.toThrow('revoked-delegation')
    await expect(f.propose(wallet)).rejects.toThrow('revoked-delegation')
    const options = { grantDigest: f.id, now: () => time(3, '06'), source: f.source }
    const attempt = (change = {}) => signDelegatedCorrection(f.history, f.pins, f.receipts,
      request(f, { careNote: proposedCare, timestamp: time(2, '55') }), wallet, { ...options, ...change })
    await expect(attempt()).rejects.toThrow('outside-grant-window')
    await expect(attempt({ source: () => undefined })).rejects.toThrow('missing-delegation-evidence')
    expect(signRequest).not.toHaveBeenCalled()
    const second = await delegatedFlow()
    await second.update(time(6))
    await expect(signDelegatedCorrection(second.history, second.pins, second.receipts,
      request(second, { careNote: proposedCare, expiresAt: time(7) }), wallet,
      { grantDigest: second.id, now: () => time(6), source: second.source })).rejects.toThrow('outside-grant-window')
    expect(signRequest).not.toHaveBeenCalled()
  })

  it('drops an approval if withdrawal arrives during signing by the delegate', async () => {
    const f = await delegatedFlow()
    const wallet = new ProtoWallet(delegate)
    const sign = wallet.createSignature.bind(wallet)
    vi.spyOn(wallet, 'createSignature').mockImplementationOnce(async args => {
      const signed = await sign(args)
      await f.update(time(3, '06'), time(3, '06'))
      return signed
    })
    await expect(f.propose(wallet, () => time(3, '06'))).rejects.toThrow('revoked-delegation')
  })

  it('ends the appointment on exit from custody even when the controller stays the same', async () => {
    const f = await managedDeployment(web, undefined, DELEGATED_FORMAT)
    const delegation: DelegationPolicy = { observer: identity(observer), maxAgeMs: 120_000, statusDigests: {} }
    const delegationEvidence: DelegationEvidence = { grants: {}, statuses: {}, executions: {} }
    const inputs = { delegation, delegationEvidence }
    const pins = Object.assign(f.pins, inputs)
    const terms = { ...appointment, validFrom: time(1) }
    const grant = await appointCareDelegate(f.history, pins, f.receipts, terms, f.issuerWallet, time(0, '25'))
    const id = grantDigest(grant.statement)
    delegationEvidence.grants[id] = grant
    const now = () => time(f.history.length, '05')
    const refresh = async () => advanceStatus(inputs, pins.issuer,
      await signGrantStatus(f.issuerWallet, pins.issuer, grant, now(), null))
    const propose = () => signDelegatedCorrection(f.history, pins, f.receipts, {
      ...instruction(f.history.length, f.current().recordId), requestId: 'care-test', nonce: 'ee'.repeat(32),
      careNote: proposedCare,
    }, new ProtoWallet(delegate), { grantDigest: id, source: () => inputs, now })
    await refresh()
    expect((await propose()).body).toMatchObject({
      actor: identity(delegate), custodian: identity(custodian), controller: identity(receiver),
    })
    const handover = await f.exit()
    await handover.accept()
    await handover.commit()
    await refresh()
    expect(f.current().body.controller).toBe(identity(receiver))
    expect(f.current().body.custodian).toBeUndefined()
    await expect(propose()).rejects.toThrow('outside-delegation')
  })

  it('does not roll back a withdrawn grant or let a replacement grant revive the earlier instruction', async () => {
    const f = await delegatedFlow()
    const previous = f.inputs.delegationEvidence.statuses[f.id]
    const set = (value: typeof previous) => advanceStatus(f.inputs, identity(issuer), value)
    await f.update(time(3, '06'), time(3, '05'))
    expect(() => set(previous)).toThrow('delegation-status-conflict')
    expect(() => set({ ...previous, signature: '00' })).toThrow('bad-grant-status')
    await expect(f.update(time(3, '06'))).rejects.toThrow('delegation-status-conflict')
    await expect(f.update(time(3, '07'))).rejects.toThrow('delegation-status-conflict')
    const fresh = await appointCareDelegate(f.history, f.pins, f.receipts, {
      ...appointment, validFrom: time(3, '07'), nonce: 'bb'.repeat(32),
    }, new ProtoWallet(issuer), time(3, '07'))
    const id = grantDigest(fresh.statement)
    expect(id).not.toBe(f.id)
    f.inputs.delegationEvidence.grants[id] = fresh
    set(await signGrantStatus(new ProtoWallet(issuer), identity(issuer), fresh, time(3, '07'), null))
    await expect(f.propose(new ProtoWallet(delegate), () => time(3, '07'))).rejects.toThrow('revoked-delegation')
    const approved = await signDelegatedCorrection(f.history, f.pins, f.receipts,
      request(f, { careNote: proposedCare, timestamp: time(3, '07') }), new ProtoWallet(delegate),
      { source: f.source, grantDigest: id, now: () => time(3, '07') })
    expect(approved.body.grantDigest).toBe(id)
  })

  it('rejects fully signed unauthorised changes even when the genuine holder spends the input', async () => {
    const f = await delegatedFlow()
    const { body } = await f.propose()
    const { grantDigest: id, ...ordinary } = body
    const reject = (change: Partial<Body>, reason: string) => refuse(f, { ...body, ...change }, reason, delegate)
    expect(id).toBe(f.id)
    await refuse(f, ordinary, 'unauthorised-actor', delegate)
    await reject({ format: MANAGED_FORMAT, req: processors[MANAGED_FORMAT] }, 'bad-record')
    await reject({ op: 'TRANSFER' }, 'outside-delegation')
    await reject({ op: 'RETIRE', destinationScript: '', units: 0, carrierSatoshis: 0, status: 'archived' }, 'outside-delegation')
    await reject({ event: { eventFormat: 'dpp-event@1', changeReason: 'hold' } }, 'outside-delegation')
    await reject({ event: { eventFormat: 'dpp-event@1', changeReason: 'invalidation' } }, 'outside-delegation')
    await reject({ event: { eventFormat: 'dpp-event@1', changeReason: 'release' } }, 'outside-delegation')
    await reject({ publicJSON: body.publicJSON.replace('Example Cycles', 'Another maker') }, 'unauthorised-field')
    await reject({ protectedDigest: 'ab'.repeat(32) }, 'product-changed')
    await reject({ controller: identity(delegate) }, 'wrong-controller')
    await reject({ status: 'active' }, 'wrong-status')
  })

  it.each([
    ['revoked', 'revoked-delegation'], ['missing', 'delegation-status-unavailable'],
    ['stale', 'delegation-status-unavailable'], ['untrusted replacement', 'delegation-status-conflict'],
    ['changed observer', 'review-changed'], ['ordinary approval', 'declined'],
  ])('withholds the holder signature when the wallet sees %s', async (fault, reason) => {
    const f = await delegatedFlow()
    const { pending } = await f.prepareCorrection()
    const host = f.recipientHost
    const before = { ...f.recipient.counts }
    const revocation = await f.status(time(3, '06'), time(3, '06'))
    if (fault === 'ordinary approval') host.answer = 'correct'
    host.duringPrompt = () => {
      if (fault === 'revoked') advanceStatus(f.inputs, identity(issuer), revocation)
      if (fault === 'missing') delete f.inputs.delegationEvidence.statuses[f.id]
      if (fault === 'stale') host.time = time(3, '07')
      if (fault === 'changed observer') f.inputs.delegation.observer = identity(custodian)
      if (fault === 'untrusted replacement') f.inputs.delegationEvidence.statuses[f.id] = revocation
    }
    await expect(pending.release()).rejects.toThrow(reason)
    expect(f.recipient.counts).toEqual(before)
    expect(host.prompts.at(-1)?.approval).toBe('delegated-correction')
    expect(f.history).toHaveLength(3)
  })

  it.each(['reserve', 'sign', 'submit'] as const)('rechecks the live grant at the writer before %s', async stage => {
    const f = await delegatedFlow()
    const { spend, draft } = await f.prepareCorrection()
    const trial = sandbox()
    const release = vi.fn(spend)
    try {
      trial.clock.time = time(3, '06')
      const offline = trial.open()
      expect(() => offline.reserve(draft)).toThrow('delegation-status-unavailable')
      const writer = trial.open('desktop', f.source)
      if (stage === 'reserve') {
        await f.update(trial.clock.time, trial.clock.time)
        expect(() => writer.reserve(draft)).toThrow('revoked-delegation')
        expect(writer.requests()).toEqual([])
        return
      }
      const { key } = writer.reserve(draft)
      const point = writer.status(key).point
      writer.observe(key, point, { a: reply(point, trial.clock.time), b: 'offline' })
      if (stage === 'sign') {
        await f.update(trial.clock.time, trial.clock.time)
        await expect(writer.sign(key, release)).rejects.toThrow('revoked-delegation')
        expect(release).not.toHaveBeenCalled()
        expect(writer.status(key).phase).toBe('reserved')
        return
      }
      const txid = await writer.sign(key, release)
      trial.clock.time = '2026-12-19T12:06:30.000Z'
      await f.update(trial.clock.time, trial.clock.time)
      trial.stop(writer)
      const reopened = trial.open('desktop', f.source)
      expect(() => reopened.begin(key, 'network')).toThrow('revoked-delegation')
      expect(reopened.status(key)).toMatchObject({ phase: 'signed', txid, deliveries: [] })
      await expect(reopened.sign(key, release)).rejects.toThrow('signing-unavailable')
      expect(release).toHaveBeenCalledTimes(1)
    } finally {
      trial.dispose()
    }
  })
})
