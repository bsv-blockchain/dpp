import { readFileSync } from 'node:fs'
import { ProtoWallet } from '@bsv/sdk'
import { describe, expect, it, vi } from 'vitest'
import { readGeneralPassport } from '../../oneColor/index.js'
import { generalItem } from '../../oneColor/general.js'
import { replacementEvent } from '../../oneColor/links.js'
import { readHistory } from '../../oneColor/reader.js'
import {
  CORRECTION_FORMAT, FINDING_FORMAT, FORMAT, correctionRequirements, type Body,
} from '../../oneColor/record.js'
import { signGeneralCorrection, signGeneralDecision, type DecisionRequest } from '../../experimental/oneColor/issuerUpdate.js'
import { envelope, identity, issuer, publisher, receiver } from './bicycle.js'
import { correct } from './correction.js'
import { applyDecision, decide, duplicate, exerciseFindings, mismatch, point, release, request, reverse } from './findings.js'
import { refuse } from './refuseUpdate.js'
import { local, web } from './walletHarness.js'
import { time, transferred } from './walletJourney.js'

describe('formal General passport decisions', () => {
  it.each([web, local])('preserves each finding and every unrelated hold through review from %s', async origin => {
    const { fixture, reviews } = await exerciseFindings(origin)
    const { transactions, trust, acceptances } = fixture
    const report = readGeneralPassport(transactions, trust, acceptances)
    expect(report.continuity).toBe('verified')
    expect(report.reportVersion).toBe('dpp-1color-general-report@3')
    const [issue, transfer, hold, first, second, partial, last, reviewed, released] = report.history
    expect(report.history.map(s => s.body.status)).toEqual([
      'active', 'active', 'inactive', 'invalid', 'invalid', 'invalid', 'inactive', 'inactive', 'active',
    ])
    expect(first.findings).toEqual([first.recordId])
    expect(second.findings).toEqual([first.recordId, second.recordId])
    expect(partial.findings).toEqual([second.recordId])
    expect(partial.holds).toEqual([hold.recordId])
    expect(last.findings).toEqual([])
    expect(last.holds).toEqual([hold.recordId, last.recordId])
    expect(reviewed.holds).toEqual([hold.recordId])
    expect(released.holds).toEqual([])
    expect(released.findings).toEqual([])
    for (const [index, state] of report.history.entries()) {
      expect(state.body.publicJSON).toBe(issue.body.publicJSON)
      expect(state.body.protectedDigest).toBe(issue.body.protectedDigest)
      if (!index) continue
      expect(state.body.previous).toBe(report.history[index - 1].recordId)
      expect(state.body.destinationScript).toBe(transfer.body.destinationScript)
      expect(state.body.controller).toBe(transfer.body.controller)
      expect(state.body.units).toBe(1)
    }
    expect(reviews.map(r => r.approval)).toEqual([
      'hold', 'invalidate', 'invalidate', 'reverse-invalidation', 'reverse-invalidation', 'release-review', 'release',
    ])
    expect(reviews[1]).toMatchObject({
      actorRole: 'issuer', actor: trust.issuer, grounds: 'duplicate-issuance', statusAfter: 'invalid',
    })
    expect(reviews[3]).toMatchObject({ target: first.recordId, findingsAfter: 1, opensReviewHold: false })
    expect(reviews[4]).toMatchObject({
      target: second.recordId, statusBefore: 'invalid', statusAfter: 'inactive',
      opensReviewHold: true, findingsAfter: 0, holdsAfter: 2,
    })
    expect(reviews[5]).toMatchObject({ target: last.recordId, actorRole: 'issuer', holdsAfter: 1 })
    expect(reviews[6]).toMatchObject({ target: hold.recordId, actorRole: 'controller', holdsAfter: 0 })
    expect(readGeneralPassport(transactions, trust)).toMatchObject({
      history: report.history, continuity: 'incomplete', settlement: 'unknown', spendability: 'unknown',
    })
    expect(fixture).toEqual(JSON.parse(readFileSync(new URL('./findings.json', import.meta.url), 'utf8')))
  }, 15000)
})

describe('issuer and wallet decisions', () => {
  it('preserves a review hold through a correction without carrying the reversal grounds forward', async () => {
    const f = await transferred(web, FINDING_FORMAT)
    const finding = await applyDecision(f, duplicate)
    const review = await applyDecision(f, reverse(finding))
    const { pending } = await correct(f, { careNote: 'Clean the frame with a damp cloth.' })
    await pending.release()
    f.recipientHost.facts.history = [...f.history]
    await applyDecision(f, release(review))
    const report = readGeneralPassport(f.history, f.pins, Object.fromEntries(f.receipts))
    expect(report.continuity).toBe('verified')
    expect(report.history[4]).toMatchObject({
      body: { status: 'inactive' }, correction: { target: review }, holds: [review], findings: [],
    })
    expect(report.history[4].body).not.toHaveProperty('findingGrounds')
    expect(report.history[5]).toMatchObject({ body: { status: 'active' }, holds: [], findings: [] })
  })

  it('requires a later review even if no voluntary hold exists', async () => {
    const f = await transferred(web, FINDING_FORMAT)
    const finding = await applyDecision(f, duplicate)
    const review = await applyDecision(f, reverse(finding))
    await applyDecision(f, release(review))
    const result = readGeneralPassport(f.history, f.pins, Object.fromEntries(f.receipts))
    expect(result.continuity).toBe('verified')
    expect(result.history.slice(2).map(s => [s.body.status, s.findings, s.holds])).toEqual([
      ['invalid', [finding], []], ['inactive', [], [review]], ['active', [], []],
    ])
    const again = await applyDecision(f, duplicate)
    expect(again).not.toBe(finding)
    await expect(decide(f, reverse(finding))).rejects.toThrow('wrong-finding')
    const secondReview = await applyDecision(f, reverse(again))
    await expect(decide(f, release(review))).rejects.toThrow('wrong-hold')
    await applyDecision(f, release(secondReview))
    const close = await (await f.prepare(4)).create()
    await close.release()
    await expect(decide(f, duplicate)).rejects.toThrow('after-retirement')
    const archived = readGeneralPassport(f.history, f.pins, Object.fromEntries(f.receipts))
    expect(archived.history.at(-1)).toMatchObject({ body: { status: 'archived' }, holds: [], findings: [] })
  })

  it('keeps both review holds when a second finding arrives before the first review finishes', async () => {
    const f = await transferred(web, FINDING_FORMAT)
    const first = await applyDecision(f, duplicate)
    const firstReview = await applyDecision(f, reverse(first))
    const second = await applyDecision(f, mismatch)
    await expect(decide(f, release(firstReview))).rejects.toThrow('outstanding-finding')
    const secondReview = await applyDecision(f, reverse(second, 'subject-confirmed'))
    await applyDecision(f, release(firstReview))
    await applyDecision(f, release(secondReview))
    const report = readGeneralPassport(f.history, f.pins, Object.fromEntries(f.receipts))
    expect(report.continuity).toBe('verified')
    expect(report.history[5].holds).toEqual([firstReview, secondReview])
    expect(report.history[6]).toMatchObject({ holds: [secondReview], body: { status: 'inactive' } })
    expect(report.history[7]).toMatchObject({ holds: [], body: { status: 'active' } })
  })

  it('verifies issuer authority, exact grounds, targets and history before requesting any signature', async () => {
    const f = await transferred(web, FINDING_FORMAT)
    const wallet = new ProtoWallet(issuer)
    const sign = vi.spyOn(wallet, 'createSignature')
    const authorise = (input: DecisionRequest) => signGeneralDecision(
      f.history, f.pins, f.receipts, input, wallet, time(f.history.length, '05'),
    )
    const proposal = request(f, duplicate)
    const suppliedStatus = { ...proposal, status: 'invalid' }
    await expect(authorise(suppliedStatus)).rejects.toThrow('bad-request')
    await expect(authorise({ ...proposal, fee: 101 })).rejects.toThrow('fee-limit')
    await expect(authorise({ ...proposal, requestId: 'wallet-1' })).rejects.toThrow('replayed-request')
    await expect(authorise({ ...proposal, expiresAt: time(2, '05') })).rejects.toThrow('outside-window')
    await expect(authorise(request(f, { ...duplicate, grounds: 'unverified' }))).rejects.toThrow('bad-grounds')
    await expect(authorise(request(f, reverse(point(f))))).rejects.toThrow('wrong-finding')
    await expect(signGeneralDecision(f.history, f.pins, new Map(), proposal, wallet, time(2, '05')))
      .rejects.toThrow('incomplete-history')
    for (const key of [receiver, publisher]) {
      const other = new ProtoWallet(key)
      const attempt = vi.spyOn(other, 'createSignature')
      await expect(signGeneralDecision(f.history, f.pins, f.receipts, proposal, other, time(2, '05')))
        .rejects.toThrow('unauthorised-actor')
      expect(attempt).not.toHaveBeenCalled()
    }
    const finding = await applyDecision(f, duplicate)
    await expect(authorise(proposal)).rejects.toThrow('wrong-predecessor')
    await expect(authorise(request(f, reverse(finding, 'subject-confirmed')))).rejects.toThrow('bad-grounds')
    await expect(authorise(request(f, release(finding)))).rejects.toThrow('outstanding-finding')
    await expect(signGeneralCorrection(f.history, f.pins, f.receipts, {
      previous: finding, timestamp: time(3), expiresAt: time(3, '10'), nonce: 'ca'.repeat(32),
      requestId: 'blocked-correction', fee: 15, careNote: 'Use a towel.',
    }, wallet, time(3, '05'))).rejects.toThrow('outstanding-finding')
    const review = await applyDecision(f, reverse(finding))
    await expect(authorise(request(f, reverse(finding)))).rejects.toThrow('wrong-finding')
    await expect(authorise(request(f, release(finding)))).rejects.toThrow('wrong-hold')
    await applyDecision(f, release(review))
    await expect(authorise(request(f, release(review)))).rejects.toThrow('wrong-hold')
    expect(sign).not.toHaveBeenCalled()
  })

  it.each(['invalidate', 'reverse-invalidation', 'release-review'] as const)(
    'rejects a generic release decision for %s', async approval => {
      const f = await transferred(local, FINDING_FORMAT)
      if (approval !== 'invalidate') await applyDecision(f, duplicate)
      if (approval === 'release-review') await applyDecision(f, reverse(point(f)))
      const record = await decide(f, approval === 'invalidate' ? duplicate
        : approval === 'reverse-invalidation' ? reverse(point(f)) : release(point(f)))
      const pending = await f.prepareRecord(f.history.length, record).create()
      const before = f.recipient.counts.signatures
      f.recipientHost.answer = 'release'
      await expect(pending.release()).rejects.toThrow('declined')
      expect(f.recipientHost.prompts.at(-1)?.approval).toBe(approval)
      expect(f.recipient.counts.signatures).toBe(before)
    },
  )

  it('withholds the spend if the profile forbids reversal when the wallet rechecks after the prompt', async () => {
    const f = await transferred(local, FINDING_FORMAT)
    const target = await applyDecision(f, duplicate)
    const reversal = await decide(f, reverse(target))
    const pending = await f.prepareRecord(f.history.length, reversal).create()
    f.recipientHost.duringPrompt = () => {
      f.recipientHost.profile = { ...generalItem, issuerFindings: { 'duplicate-issuance': null } }
    }
    const before = f.recipient.counts.signatures
    await expect(pending.release()).rejects.toThrow('reversal-forbidden')
    expect(f.recipient.counts.signatures).toBe(before)
    expect(point(f)).toBe(target)
  })
})

describe('independent enforcement of signed decisions', () => {
  it('retains the active prefix on a bad signature, unsupported grounds or an unauthorised finding', async () => {
    const f = await transferred(web, FINDING_FORMAT)
    const { body } = await decide(f, duplicate)
    for (const signer of [publisher, receiver]) {
      await refuse(f, { ...body, actor: identity(signer) }, 'unauthorised-actor', signer)
    }
    await refuse(f, body, 'bad-actor-signature', receiver)
    await refuse(f, body, 'bad-publisher-signature', issuer, receiver)
    await refuse(f, { ...body, status: 'inactive' }, 'wrong-status')
    const { findingGrounds, ...withoutGrounds } = body
    await refuse(f, withoutGrounds, 'bad-grounds')
    await refuse(f, { ...body, findingGrounds: 'failed-verification' }, 'bad-grounds')
    const extra = { ...body.event!, grounds: findingGrounds }
    await refuse(f, { ...body, event: extra }, 'bad-event')
    await refuse(f, { ...body, event: { ...body.event!, references: [] } }, 'bad-event')
    await refuse(f, { ...body, publicJSON: body.publicJSON.replace('cloth.', 'towel.') }, 'product-changed')
    await refuse(f, { ...body, protectedDigest: 'ff'.repeat(32) }, 'product-changed')
    await refuse(f, { ...body, controller: f.pins.issuer }, 'wrong-controller')
    await refuse(f, { ...withoutGrounds, format: CORRECTION_FORMAT, req: correctionRequirements }, 'format-changed')
    const wrong = await envelope({ ...body, actor: identity(receiver) }, receiver)
    const pending = await f.prepareRecord(2, wrong).create()
    const prompts = f.recipientHost.prompts.length
    await expect(pending.release()).rejects.toThrow('unauthorised-actor')
    expect(f.recipientHost.prompts).toHaveLength(prompts)
    expect(f.recipient.counts.signatures).toBe(0)
  })

  it('blocks all ordinary changes while invalid and rejects an incomplete or misdirected reversal', async () => {
    const f = await transferred(web, FINDING_FORMAT)
    const first = await applyDecision(f, duplicate)
    const { body } = await decide(f, reverse(first))
    const target = { purpose: 'target' as const, recordId: first }
    await refuse(f, { ...body, status: 'active' }, 'wrong-status')
    await refuse(f, { ...body, actor: identity(receiver) }, 'unauthorised-actor', receiver)
    await refuse(f, { ...body, findingGrounds: 'subject-confirmed' }, 'bad-grounds')
    const badReversals: [string, Body['event']][] = [
      ['wrong-finding', { eventFormat: 'dpp-event@1', changeReason: 'invalidation-reversal' }],
      ['wrong-finding', { ...body.event!, references: [{ ...target, recordId: f.pins.funding.outpoint }] }],
      ['bad-event', { ...body.event!, references: [target, target] }],
      ['bad-event', { ...body.event!, scope: 'transfer-and-retirement' }],
    ]
    for (const [reason, event] of badReversals) await refuse(f, { ...body, event }, reason)
    const { event, findingGrounds, ...ordinary } = body
    const actor = identity(receiver)
    await refuse(f, { ...ordinary, op: 'TRANSFER', actor, status: 'active',
      controller: f.pins.issuer, destinationScript: f.pins.destinations[f.pins.issuer] }, 'outstanding-finding', receiver)
    await refuse(f, { ...ordinary, op: 'RETIRE', status: 'archived', units: 0, carrierSatoshis: 0,
      destinationScript: '', event: { eventFormat: 'dpp-event@1', changeReason: 'profile:voluntary-closure' } },
    'outstanding-finding')
    await refuse(f, { ...ordinary, actor, event: { eventFormat: 'dpp-event@1', changeReason: 'hold' } },
      'outstanding-finding', receiver)
    await refuse(f, { ...ordinary, actor, event: replacementEvent({ role: 'reservation', digest: 'bb'.repeat(32) },
      FINDING_FORMAT) }, 'outstanding-finding', receiver)
    await refuse(f, { ...ordinary, event: { eventFormat: 'dpp-event@1', changeReason: 'correction' },
      publicJSON: body.publicJSON.replace('cloth.', 'towel.') }, 'outstanding-finding')
    await refuse(f, { ...ordinary, actor, status: 'active',
      event: { eventFormat: 'dpp-event@1', changeReason: 'release', references: [target] } },
    'outstanding-finding', receiver)
    const second = await applyDecision(f, mismatch)
    const partial = await decide(f, reverse(first))
    await refuse(f, { ...partial.body, status: 'inactive' }, 'wrong-status')
    await applyDecision(f, reverse(first))
    const last = await decide(f, reverse(second, 'subject-confirmed'))
    await refuse(f, { ...last.body, event }, 'wrong-finding')
    await refuse(f, { ...last.body, status: 'active' }, 'wrong-status')
  })

  it('prevents the controller from releasing the review hold or the issuer from lifting a voluntary hold', async () => {
    const f = await transferred(local, FINDING_FORMAT)
    const pending = await (await f.prepare(2)).create()
    await pending.release()
    f.recipientHost.facts.history = [...f.history]
    const voluntary = point(f)
    const finding = await applyDecision(f, duplicate)
    const review = await applyDecision(f, reverse(finding))
    const { body } = await decide(f, release(review))
    await refuse(f, { ...body, findingGrounds: 'duplicate-ruled-out' }, 'bad-grounds')
    await expect(decide(f, release(voluntary))).rejects.toThrow('wrong-issuer-action')
    await refuse(f, { ...body, status: 'active' }, 'wrong-status')
    await refuse(f, { ...body, actor: identity(receiver) }, 'unauthorised-actor', receiver)
    await refuse(f, { ...body, event: { ...body.event!, references: [
      { purpose: 'target', recordId: voluntary },
    ] } }, 'unauthorised-actor')
    const change = { ...body, actor: identity(receiver), status: 'inactive' as const,
      event: { ...body.event!, references: [{ purpose: 'target' as const, recordId: voluntary }] } }
    const plan = f.prepareRecord(f.history.length, await envelope(change, receiver))
    await (await plan.create()).release()
    f.recipientHost.facts.history = [...f.history]
    const result = readGeneralPassport(f.history, f.pins, Object.fromEntries(f.receipts))
    expect(result.history.at(-1)).toMatchObject({ holds: [review], body: { status: 'inactive' } })
    const final = await decide(f, release(review))
    const { event, ...transfer } = final.body
    await refuse(f, { ...transfer, op: 'TRANSFER', actor: identity(receiver), controller: f.pins.issuer,
      destinationScript: f.pins.destinations[f.pins.issuer] }, 'outstanding-hold', receiver)
    await applyDecision(f, release(review))
    const complete = readGeneralPassport(f.history, f.pins, Object.fromEntries(f.receipts))
    expect(complete.history.at(-1)).toMatchObject({ holds: [], body: { status: 'active' } })
  })

  it('allows the profile to withhold decision powers or prohibit reversal without erasing earlier evidence', async () => {
    const f = await transferred(web, FINDING_FORMAT)
    const finding = await applyDecision(f, duplicate)
    await applyDecision(f, reverse(finding))
    const denied = readHistory(f.history, f.pins, { ...generalItem, issuerFindings: undefined }, f.receipts)
    expect(denied.refusal).toBe('unsupported-invalidation')
    expect(denied.history.at(-1)?.body.status).toBe('active')
    const restricted = { ...generalItem, issuerFindings: { 'duplicate-issuance': null } }
    const result = readHistory(f.history, f.pins, restricted, f.receipts)
    expect(result.refusal).toBe('reversal-forbidden')
    expect(result.history.at(-1)).toMatchObject({ findings: [finding], body: { status: 'invalid' } })
  })

  it.each([FORMAT, CORRECTION_FORMAT] as const)('does not grant the issuer new powers on %s', async format => {
    const f = await transferred(web, format)
    await expect(decide(f, duplicate)).rejects.toThrow('unsupported-invalidation')
    const { body } = await f.prepare(2, {
      status: 'invalid', actor: identity(issuer), event: { eventFormat: 'dpp-event@1', changeReason: 'invalidation' },
    })
    await refuse(f, body, 'unsupported-invalidation')
  })
})
