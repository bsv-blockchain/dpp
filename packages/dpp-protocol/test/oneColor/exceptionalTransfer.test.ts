import { readFileSync } from 'node:fs'
import { ProtoWallet } from '@bsv/sdk'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { describe, expect, it, vi } from 'vitest'
import { readGeneralPassport } from '../../oneColor/index.js'
import { generalItem } from '../../oneColor/general.js'
import { readHistory } from '../../oneColor/reader.js'
import { recoveryEvent } from '../../oneColor/lifecycle.js'
import { actorProof, DELEGATED_FORMAT, RECOVERY_FORMAT, recoveryProof, type Body } from '../../oneColor/record.js'
import { approveRecoveryTransfer, signRecoveryInstruction } from '../../experimental/oneColor/exceptionalTransfer.js'
import { signInheritedRelease } from '../../experimental/oneColor/issuerUpdate.js'
import { identity, issuer, publisher, receiver, sign } from './bicycle.js'
import { authority, counterSign, exceptionalFlow, exerciseRecoveryTransfer, incoming, pin, recipient } from './exceptionalTransfer.js'
import { decide, point, release } from './findings.js'
import { instruction, managedDeployment } from './managed.js'
import { reply, sandbox } from './recovery.js'
import { refuse, refuseRecord } from './refuseUpdate.js'
import { local, web } from './walletHarness.js'
import { time, transferred } from './walletJourney.js'

type Fixture = Awaited<ReturnType<typeof exerciseRecoveryTransfer>>['fixture']
const load = (): Fixture => JSON.parse(readFileSync(new URL('./exceptional-transfer.json', import.meta.url), 'utf8'))
const compile = (name: string) => new Ajv2020({ strict: true }).compile(JSON.parse(
  readFileSync(new URL('../../oneColor/' + name + '.schema.json', import.meta.url), 'utf8')))
const valid = compile('general-report')
const expected = compile('expectations')
const read = (f: Fixture) => {
  const report = readGeneralPassport(f.transactions, f.trust, f.acceptances)
  expect(valid(report), JSON.stringify(valid.errors)).toBe(true)
  return report
}

async function signed(body: Body, controller = receiver, authoriser = authority) {
  const actorSignature = await sign(controller, actorProof(body))
  const recoverySignature = await sign(authoriser, recoveryProof(body, actorSignature))
  return counterSign({ body, actorSignature, recoverySignature })
}

describe('exceptional transfer of a held General passport', () => {
  it.each([web, local])('preserves every hold and its release authority from %s', async origin => {
    const { fixture, sending, receiving, counts } = await exerciseRecoveryTransfer(origin)
    expect(fixture).toEqual(load())
    expect(expected(fixture.trust)).toBe(true)
    const report = read(fixture)
    expect(report).toMatchObject({
      reportVersion: 'dpp-1color-general-report@7', continuity: 'verified', spendability: 'unknown', settlement: 'unknown',
    })
    const [, , hold, finding, reversal, recovery, reviewRelease, voluntaryRelease] = report.history
    const holds = [hold.recordId, reversal.recordId]
    expect(finding.findings).toEqual([finding.recordId])
    expect(reversal.holds).toEqual(holds)
    expect(recovery.body).toMatchObject({
      op: 'TRANSFER', actor: identity(receiver), controller: recipient, recoveryAuthority: pin, event: recoveryEvent(holds),
      previous: reversal.recordId, previousDigest: reversal.recordDigest, status: 'inactive',
      subject: hold.body.subject, assetId: hold.body.assetId, publicJSON: hold.body.publicJSON,
      protectedDigest: hold.body.protectedDigest, units: 1, issuer: identity(issuer),
    })
    expect(recovery.body.destinationScript).not.toBe(hold.body.destinationScript)
    expect(recovery.holds).toEqual(holds)
    expect(recovery.findings).toEqual([])
    expect(report.checks[5]).toMatchObject({ spent: reversal.recordId, authority: 'verified', acceptance: 'verified' })
    expect(reviewRelease.body).toMatchObject({ actor: identity(issuer), status: 'inactive', controller: recipient })
    expect(reviewRelease.body.recoveryAuthority).toBeUndefined()
    expect(reviewRelease.holds).toEqual([hold.recordId])
    expect(voluntaryRelease.body).toMatchObject({ actor: identity(receiver), controller: recipient, status: 'active' })
    expect(voluntaryRelease.holds).toEqual([])
    expect(sending.approval).toBe('transfer-recovery')
    expect(sending.acceptedAt).toBe(time(5, '05'))
    expect(receiving.map(r => r.approval)).toEqual(['accept-recovery', 'receive-recovery', 'release-review', 'release-inherited-hold'])
    for (const review of [sending, ...receiving.slice(0, 2)]) {
      expect(review).toMatchObject({
        originator: origin, statusBefore: 'inactive', statusAfter: 'inactive', reason: 'recovery', recoveryAuthority: pin,
        controllerBefore: identity(receiver), controllerAfter: recipient, input: reversal.recordId, target: null,
        actorRole: 'controller', holdsAfter: 2, findingsAfter: 0, feeSatoshis: 15, changeSatoshis: 0,
        carriedHolds: [
          { recordId: hold.recordId, reason: 'hold', releaseBy: identity(receiver) },
          { recordId: reversal.recordId, reason: 'invalidation-reversal', releaseBy: identity(issuer) },
        ],
      })
    }
    expect(sending.layoutDigest).toBe(receiving[0].layoutDigest)
    expect(receiving[3]).toMatchObject({ actorRole: 'hold-originator', target: hold.recordId })
    expect(counts).toEqual({ signatures: 2, releases: 2, credits: 1 })
    const receipt = fixture.acceptances[recovery.body.requestId]
    expect(fixture.transactions.join('')).not.toContain(receipt.signature)
  }, 30000)

  it('requires independent authority and separates public replay from private acceptance', () => {
    const f = load()
    const original = read(f)
    const { recoveryAuthority, ...old } = f.trust
    expect(recoveryAuthority).toBe(pin)
    const unknown = readGeneralPassport(f.transactions, old, f.acceptances)
    expect(unknown).toMatchObject({ continuity: 'incomplete', refusal: 'missing-recovery-authority' })
    expect(unknown.history).toEqual(original.history.slice(0, 5))
    expect(unknown.checks[5]).toMatchObject({ authority: 'unverified', token: 'unit', spent: original.history[4].recordId })
    const other = readGeneralPassport(f.transactions, { ...old, recoveryAuthority: identity(publisher) }, f.acceptances)
    expect(other).toMatchObject({ continuity: 'broken', refusal: 'wrong-recovery-authority' })
    expect(readHistory(f.transactions, f.trust, { ...generalItem, recoveryWhileHeld: false },
      new Map(Object.entries(f.acceptances))).refusal).toBe('unsupported-recovery')
    const first = f.acceptances['wallet-1']
    const open = readGeneralPassport(f.transactions, f.trust, { 'wallet-1': first })
    expect(open.continuity).toBe('incomplete')
    expect(open.history).toEqual(original.history)
    expect(open.checks[5]).toMatchObject({ acceptance: 'undisclosed', authority: 'verified' })
    f.acceptances['recovery-5'] = first
    expect(read(f)).toMatchObject({ continuity: 'broken', refusal: 'bad-acceptance' })
  })

  it('keeps the report contract specific to the processor, standing and distinct hold references', () => {
    const original = read(load())
    for (const change of [
      { status: 'active' }, { recoveryAuthority: undefined }, { format: DELEGATED_FORMAT },
      { event: recoveryEvent([]) }, { event: recoveryEvent(Array(2).fill(original.history[2].recordId)) },
    ]) {
      const altered = structuredClone(original)
      Object.assign(altered.history[5].body, change)
      expect(valid(altered)).toBe(false)
    }
  })

  it('rejects normal transfer and missing, substituted or replayed recovery approvals', async () => {
    const f = await exceptionalFlow()
    const record = await f.approve()
    const { body, actorSignature } = record
    const { recoveryAuthority, event, ...ordinary } = body
    expect(recoveryAuthority).toBe(pin)
    expect(event?.changeReason).toBe('recovery')
    await refuse(f, ordinary, 'outstanding-hold', receiver)
    await refuse(f, body, 'missing-recovery-approval', receiver)
    await refuseRecord(f, await signed(body, receiver, issuer), 'bad-recovery-signature')
    await refuseRecord(f, await signed({ ...body, actor: identity(issuer) }, issuer), 'unauthorised-actor')
    await refuseRecord(f, await signed({ ...body, recoveryAuthority: identity(publisher) }, receiver, publisher),
      'bad-recovery-authority')
    await refuseRecord(f, await counterSign({ body, actorSignature, recoverySignature: actorSignature }), 'bad-recovery-signature')
    const retry = { ...body, requestId: 'retry' }
    await refuseRecord(f, await counterSign({ ...record, body: retry, actorSignature: await sign(receiver, actorProof(retry)) }),
      'bad-recovery-signature')
  })

  it('rejects a false account of the holds on a recovery transfer', async () => {
    const f = await exceptionalFlow()
    const { body } = await f.approve()
    const [a, b] = f.request.holds
    for (const holds of [[], [a], [b], [a, a], [b, a], [a, b, point(f)]]) {
      await refuseRecord(f, await signed({ ...body, event: recoveryEvent(holds) }), 'wrong-recovery-holds')
    }
  })

  it('rejects changes to the approved recovery terms, product or predecessor', async () => {
    const f = await exceptionalFlow()
    const { body } = await f.approve()
    for (const [change, reason] of [
      [{ status: 'active' }, 'wrong-status'], [{ feeLimitSatoshis: 16 }, 'wrong-recovery-fee'],
      [{ controller: identity(receiver) }, 'wrong-controller'], [{ destinationScript: f.next.script }, 'wrong-destination'],
      [{ publicJSON: body.publicJSON.replace('Example Cycles', 'Other Cycles') }, 'product-changed'],
      [{ protectedDigest: 'cc'.repeat(32) }, 'product-changed'], [{ grantDigest: 'aa'.repeat(32) }, 'outside-delegation'],
      [{ previousDigest: 'ff'.repeat(32) }, 'wrong-link'],
    ] as const) await refuseRecord(f, await signed({ ...body, ...change }), reason)
  })

  it('allows a single voluntary hold and rejects active passports, open findings and older processors', async () => {
    const active = await exceptionalFlow(web, 'active')
    await expect(active.instruct()).rejects.toThrow('recovery-requires-hold')
    const finding = await exceptionalFlow(web, 'invalid')
    await expect(finding.instruct()).rejects.toThrow('outstanding-finding')
    const held = await exceptionalFlow(web, 'hold')
    const { body } = await held.approve()
    const pending = await held.prepareRecovery()
    await pending.accept()
    await pending.release()
    await pending.receive()
    expect(held.current().holds).toEqual(held.request.holds)
    expect(held.current().body.status).toBe('inactive')
    const last = finding.current()
    await refuseRecord(finding, await signed({
      ...body, previous: last.recordId, previousDigest: last.recordDigest, timestamp: time(4), expiresAt: time(4, '10'),
      status: 'invalid', carrierSatoshis: last.body.carrierSatoshis - 15,
    }), 'outstanding-finding')
    const old = await transferred(web, DELEGATED_FORMAT)
    await (await (await old.prepare(2)).create()).release()
    await expect(signRecoveryInstruction(old.history, {
      ...old.pins, recoveryAuthority: pin, destinations: { ...old.pins.destinations, [recipient]: held.destination.script },
    }, old.receipts, { ...held.request, previous: point(old), holds: [point(old)] }, held.sender, () => time(3, '02')))
      .rejects.toThrow('unsupported-recovery')
  })

  it('never uses exceptional transfer to bypass a managed exit or its outstanding hold', async () => {
    const f = await managedDeployment(web, undefined, RECOVERY_FORMAT)
    const hold = await f.prepare({ ...instruction(1, f.current().recordId), changeReason: 'hold' })
    await hold.commit()
    await expect(f.exit()).rejects.toThrow('outstanding-hold')
    const current = f.current()
    const sender = new ProtoWallet(receiver)
    const ask = vi.spyOn(sender, 'createSignature')
    await expect(signRecoveryInstruction(f.history, { ...f.pins, recoveryAuthority: pin }, f.receipts, {
      ...instruction(2, current.recordId), recipient: identity(issuer), holds: current.holds,
    }, sender, () => time(2, '01'))).rejects.toThrow('unsupported-recovery')
    expect(ask).not.toHaveBeenCalled()
    expect(f.current()).toEqual(current)
  })

  it('checks both signers independently and again after awaiting the wallet', async () => {
    const f = await exceptionalFlow()
    const { history, pins, receipts, request, sender, reviewer } = f
    const now = () => time(5, '03')
    const issue = (change = {}, wallet = sender) =>
      signRecoveryInstruction(history, pins, receipts, { ...request, ...change }, wallet, now)
    const instruction = await issue()
    const ask = vi.spyOn(reviewer, 'createSignature')
    const approve = (value = instruction, signer = reviewer) =>
      approveRecoveryTransfer(history, pins, receipts, request, value, signer, now)
    await expect(issue({ holds: [] })).rejects.toThrow('wrong-recovery-holds')
    await expect(issue({ previous: f.request.holds[0] })).rejects.toThrow('wrong-predecessor')
    await expect(issue({ status: 'active' })).rejects.toThrow('bad-request')
    await expect(issue({}, reviewer)).rejects.toThrow('unauthorised-actor')
    await expect(approve(await issue({ nonce: 'de'.repeat(32) }))).rejects.toThrow('bad-recovery-instruction')
    await expect(approve({ ...instruction, actorSignature: new Uint8Array() })).rejects.toThrow('bad-recovery-instruction')
    await expect(approve(instruction, sender)).rejects.toThrow('unauthorised-actor')
    expect(ask).not.toHaveBeenCalled()
    const original = reviewer.createSignature.bind(reviewer)
    ask.mockImplementationOnce(async args => {
      const signed = await original(args)
      pins.recoveryAuthority = identity(issuer)
      return signed
    })
    await expect(approve()).rejects.toThrow('wrong-recovery-authority')
  })

  it('prevents the recipient and the former controller from overriding release powers', async () => {
    const f = await exceptionalFlow()
    const pending = await f.prepareRecovery()
    await pending.accept()
    await pending.release()
    await pending.receive()
    const [voluntary, review] = f.request.holds
    const request = {
      target: voluntary, previous: point(f), requestId: 'remove', nonce: 'ed'.repeat(32),
      timestamp: time(6), expiresAt: time(6, '10'), fee: 15,
    }
    const signRelease = (target: string, signer = f.sender) =>
      signInheritedRelease(f.history, f.pins, f.receipts, { ...request, target }, signer, time(6, '02'))
    await expect(signRelease(review)).rejects.toThrow('not-inherited-hold')
    await expect(signRelease(voluntary, new ProtoWallet(incoming))).rejects.toThrow('unauthorised-actor')
    await expect(decide(f, release(voluntary))).rejects.toThrow('wrong-issuer-action')
    const { body } = await signRelease(voluntary)
    const fromNew = { ...f, next: f.destination }
    await refuse(fromNew, { ...body, actor: recipient }, 'unauthorised-actor', incoming, publisher, incoming)
    const formal = await decide(f, release(review))
    await refuse(fromNew, { ...formal.body, actor: identity(receiver) }, 'unauthorised-actor', receiver, publisher, incoming)
    await refuse(fromNew, { ...body, status: 'active' }, 'wrong-status', receiver, publisher, incoming)
    const ordinary: Body = { ...body, op: 'TRANSFER', actor: recipient, controller: identity(receiver), destinationScript: f.next.script }
    delete ordinary.event
    await refuse(fromNew, ordinary, 'outstanding-hold', incoming, publisher, incoming)
    await f.releaseHold(await counterSign(await signRelease(voluntary)))
    expect(f.current().holds).toEqual([review])
    await f.releaseHold(await decide(f, release(review)))
    expect(f.current().body.status).toBe('active')
  }, 30000)

  it.each([
    ['accept', 'declined'], ['sender', 'declined'], ['withdrawn', 'missing-recovery-authority'],
    ['expired', 'outside-window'], ['missing receipt', 'missing-acceptance'], ['receiver', 'declined'],
  ])('refuses a generic or stale wallet approval at %s', async (where, reason) => {
    const f = await exceptionalFlow()
    const pending = await f.prepareRecovery()
    const before = { ...f.recipient.counts }
    if (where === 'accept') {
      f.incomingHost.answer = 'accept-offer'
      await expect(pending.accept()).rejects.toThrow(reason)
      expect(f.receipts.has(f.request.requestId)).toBe(false)
    } else {
      if (where !== 'missing receipt') await pending.accept()
      if (where === 'sender') f.outgoingHost.answer = 'transfer'
      f.outgoingHost.duringPrompt = () => {
        if (where === 'withdrawn') delete f.outgoingHost.facts.trust.recoveryAuthority
        if (where === 'expired') f.outgoingHost.time = f.request.expiresAt
      }
      if (where === 'receiver') {
        await pending.release()
        f.incomingHost.answer = 'receive'
        await expect(pending.receive()).rejects.toThrow(reason)
        expect(f.holder.counts.credits).toBe(0)
        return
      }
      await expect(pending.release()).rejects.toThrow(reason)
    }
    expect(f.recipient.counts).toEqual(before)
    expect(f.history).toHaveLength(5)
  })

  it.each(['reserve', 'sign', 'submit'] as const)('requires current authority at the writer before %s', async stage => {
    const f = await exceptionalFlow()
    const pending = await f.prepareRecovery()
    const trial = sandbox()
    const spend = vi.fn(pending.spend)
    let current: string | undefined = pin
    try {
      trial.clock.time = time(5, '06')
      const writer = trial.open('desktop', undefined, () => current)
      expect(() => writer.reserve(pending.draft())).toThrow('missing-acceptance')
      await pending.accept()
      if (stage === 'reserve') {
        current = undefined
        expect(() => writer.reserve(pending.draft())).toThrow('missing-recovery-authority')
        expect(writer.requests()).toEqual([])
        return
      }
      const { key } = writer.reserve(pending.draft())
      const input = f.request.previous
      writer.observe(key, input, { a: reply(input, trial.clock.time), b: 'offline' })
      if (stage === 'sign') {
        current = identity(issuer)
        await expect(writer.sign(key, spend)).rejects.toThrow('wrong-recovery-authority')
        expect(spend).not.toHaveBeenCalled()
        return
      }
      const txid = await writer.sign(key, spend)
      trial.stop(writer)
      const restarted = trial.open()
      expect(() => restarted.begin(key, 'network')).toThrow('missing-recovery-authority')
      expect(restarted.status(key)).toMatchObject({ phase: 'signed', txid, deliveries: [] })
      await expect(restarted.sign(key, spend)).rejects.toThrow('signing-unavailable')
      expect(spend).toHaveBeenCalledTimes(1)
    } finally {
      trial.dispose()
    }
  })
})
