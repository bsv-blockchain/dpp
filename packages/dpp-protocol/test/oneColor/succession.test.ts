import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { P2PKH, ProtoWallet } from '@bsv/sdk'
import { generalItem } from '../../experimental/oneColor/general.js'
import { replacementEvent } from '../../experimental/oneColor/links.js'
import { readHistory } from '../../experimental/oneColor/reader.js'
import { CORRECTION_FORMAT, correctionRequirements, publisherProof, type Body } from '../../experimental/oneColor/record.js'
import { signReplacementAction } from '../../experimental/oneColor/signReplacement.js'
import { approvalDigest, reviewReplacements, type Replacement } from '../../experimental/oneColor/succession.js'
import {
  accepted, envelope, identity, issuer, proposedSpend, publisher, receiver, receiverSpend, recordScript, senderSpend, sign, sourceOf,
} from './bicycle.js'
import { replacement } from './replacement.js'

const stored: Replacement = {
  trust: JSON.parse(readFileSync(new URL('replacement-trust.json', import.meta.url), 'utf8')),
  evidence: JSON.parse(readFileSync(new URL('replacement-evidence.json', import.meta.url), 'utf8')),
}
const { trust, evidence } = stored
const pending = { trust, evidence: { ...evidence, source: evidence.source.slice(0, 2) } }
const review = (record: Replacement) => reviewReplacements([record], generalItem)[0]
const transfer = {
  op: 'TRANSFER', recipient: identity(issuer), fee: 100,
  requestId: 'transfer-04', nonce: 'ab'.repeat(32),
  timestamp: '2026-12-19T12:00:00.000Z', expiresAt: '2026-12-19T12:10:00.000Z',
} as const
const request = ({ requestId, nonce, timestamp, expiresAt }: Body) => ({ requestId, nonce, timestamp, expiresAt, fee: 100 })

describe('authorised replacement of one General item passport', () => {
  it('reproduces the signed pair and resolves the same relationship from either end', async () => {
    const rebuilt = await replacement()
    expect(rebuilt.trust).toEqual(trust)
    expect(rebuilt.evidence).toEqual(evidence)
    const { status, source, successor } = review(stored)
    expect(status).toBe('verified')
    expect([source.continuity, successor.continuity]).toEqual(['verified', 'verified'])
    expect(source.history.map(s => s.body.status)).toEqual(['active', 'inactive', 'archived'])
    expect(successor.history[0].body.status).toBe('active')
    expect(source.history[2].link).toEqual({
      role: 'closure', digest: approvalDigest(evidence.approval!), target: source.history[1].recordId,
      successor: { passportId: trust.successor.passportId, genesis: successor.history[0].recordId, recordId: successor.history[0].recordId },
    })
    expect(successor.history[0].link).toEqual({
      role: 'successor', digest: approvalDigest(evidence.approval!),
      source: { passportId: trust.source.passportId, genesis: source.history[0].recordId, recordId: source.history[1].recordId },
    })
    expect(source.checks[2].token).toBe('consumed')
    expect(successor.checks[0].token).toBe('unit')
    expect(trust.source.assetId).not.toBe(trust.successor.assetId)
    expect(trust.source.issuer).not.toBe(trust.successor.issuer)
    expect(successor).toMatchObject({ spendability: 'unknown', settlement: 'unknown' })
  })

  it('keeps a single visible result incomplete and resumes from the signed bytes', () => {
    const single = readHistory(evidence.successor, trust.successor, generalItem)
    expect(single.history[0].body.status).toBe('active')
    expect(single.continuity).toBe('incomplete')
    for (const [patch, reason] of [
      [{ source: [] }, 'missing-source'], [{ source: evidence.source.slice(0, 1) }, 'missing-reservation'],
      [{ approval: undefined }, 'missing-approval'], [{ successor: [] }, 'missing-issue'],
      [{ source: pending.evidence.source }, 'missing-closure'],
    ] as const) {
      expect(review({ trust, evidence: { ...evidence, ...patch } })).toMatchObject({ status: 'incomplete', reason })
    }
    expect(review(pending).source.history.at(-1)?.body.status).toBe('inactive')
    expect(reviewReplacements([stored, stored], generalItem).map(r => r.status)).toEqual(['verified', 'verified'])
  })

  it('reproduces the authorised issuer and retirement signatures at their respective stages', async () => {
    const { issue, close } = await replacement()
    const held = {
      trust: { ...trust, successor: { ...trust.successor, assetId: '' } },
      evidence: { ...pending.evidence, successor: [] },
    }
    const issuance = { op: 'ISSUE', ...request(issue.record.body) } as const
    const closure = { op: 'RETIRE', ...request(close.record.body) } as const
    const issuing = await signReplacementAction(held, generalItem, issuance, new ProtoWallet(receiver))
    const closing = await signReplacementAction(pending, generalItem, closure, new ProtoWallet(issuer))
    expect(issuing).toEqual({ body: issue.record.body, actorSignature: issue.record.actorSignature })
    expect(closing).toEqual({ body: close.record.body, actorSignature: close.record.actorSignature })
    const wallet = new ProtoWallet(receiver)
    const sign = vi.spyOn(wallet, 'createSignature')
    await expect(signReplacementAction(stored, generalItem, issuance, wallet)).rejects.toThrow('already-issued')
    await expect(signReplacementAction(held, generalItem, issuance, wallet, [stored])).rejects.toThrow('already-recorded')
    const childOnly = { trust, evidence: { ...evidence, source: [] } }
    await expect(signReplacementAction(held, generalItem, issuance, wallet, [childOnly])).rejects.toThrow('already-recorded')
    await expect(signReplacementAction(held, generalItem, closure, wallet)).rejects.toThrow('missing-issue')
    await expect(signReplacementAction(pending, generalItem, transfer, wallet)).rejects.toThrow('missing-closure')
    expect(sign).not.toHaveBeenCalled()
  })

  it('allows an onward handover after closure and keeps the dependency visible on a later record', async () => {
    const { issue } = await replacement()
    const signed = await signReplacementAction(stored, generalItem, transfer, new ProtoWallet(receiver))
    const publisherSignature = await sign(publisher, publisherProof(signed.body, signed.actorSignature))
    const script = recordScript({ ...signed, publisherSignature })
    const tx = proposedSpend(issue, receiverSpend, [{ satoshis: signed.body.carrierSatoshis, lockingScript: script }])
    const decision = await accepted(tx, sourceOf(issue).satoshis, signed.body, issuer)
    await tx.sign()
    const successor = [...evidence.successor, tx.toHex()]
    const successorAcceptances = new Map([[transfer.requestId, decision]])
    expect(readHistory(successor, trust.successor, generalItem, successorAcceptances).continuity).toBe('incomplete')
    expect(review({ trust, evidence: { ...evidence, successor } }).reason).toBe('missing-successor-consent')
    const full = review({ trust, evidence: { ...evidence, successor, successorAcceptances } })
    expect(full.status).toBe('verified')
    expect(full.successor.history[1].body.controller).toBe(identity(issuer))
    expect(full.successor.history[1].body.event).toBeUndefined()
    expect(review({ trust, evidence: { ...pending.evidence, successor, successorAcceptances } }).status).toBe('incomplete')
  })

  it('refuses a fully signed premature spend even after the closing receipt arrives', async () => {
    const { issue } = await replacement()
    const early = { ...transfer, timestamp: '2026-12-19T10:10:00.000Z', expiresAt: '2026-12-19T10:20:00.000Z' }
    await expect(signReplacementAction(stored, generalItem, early, new ProtoWallet(receiver))).rejects.toThrow('premature-continuation')
    const { body } = await signReplacementAction(stored, generalItem, transfer, new ProtoWallet(receiver))
    const invalid = await envelope({ ...body, timestamp: early.timestamp, expiresAt: early.expiresAt }, receiver)
    const tx = proposedSpend(issue, receiverSpend, [{ satoshis: body.carrierSatoshis, lockingScript: recordScript(invalid) }])
    const decision = await accepted(tx, sourceOf(issue).satoshis, invalid.body, issuer, '2026-12-19T10:13:00.000Z')
    await tx.sign()
    const result = review({ trust, evidence: {
      ...evidence, successor: [...evidence.successor, tx.toHex()], successorAcceptances: new Map([[transfer.requestId, decision]]),
    } })
    expect(result.successor.checks.at(-1)?.acceptance).toBe('verified')
    expect(result.reason).toBe('premature-continuation')
  })

  it.each([
    [{ approveAs: publisher }, 'bad-source-approval'],
    [{ acceptAs: issuer }, 'bad-issuer-approval'],
    [{ passportId: trust.source.passportId }, 'cyclic-relationship'],
    [{ issue: { format: CORRECTION_FORMAT, req: correctionRequirements } }, 'format-changed'],
    [{ issue: { protectedDigest: '10'.repeat(32) } }, 'product-changed'],
    [{ issue: { timestamp: '2026-12-19T08:40:00.000Z' } }, 'issue-window'],
    [{ closure: { timestamp: '2026-12-19T09:30:00.000Z' } }, 'closure-window'],
    [{ closure: { timestamp: '2026-12-19T11:30:00.000Z', expiresAt: '2026-12-19T11:35:00.000Z' } }, 'closure-window'],
  ] as const)('checks authority, distinct histories, evidence and timing (%#)', async (options, reason) => {
    const example = await replacement(options)
    expect(review(example)).toMatchObject({ status: 'refused', reason })
  })

  it('refuses to substitute a plan after the source is held', async () => {
    const other = await replacement({ id: 'different-process' })
    expect(review({ trust, evidence: { ...evidence, approval: other.evidence.approval } }).reason).toBe('wrong-approval')
    const changed = structuredClone(evidence)
    changed.approval!.plan.source.recordId = 'aa'.repeat(32) + ':0'
    expect(review({ trust, evidence: changed }).reason).toBe('wrong-plan')
  })

  it('does not authorise a second action on a stale successor or a passport with missing approval', async () => {
    const wallet = new ProtoWallet(receiver)
    const signing = vi.spyOn(wallet, 'createSignature')
    const without = { trust, evidence: { ...evidence, approval: undefined } }
    await expect(signReplacementAction(without, generalItem, transfer, wallet)).rejects.toThrow('missing-approval')
    await expect(signReplacementAction(stored, generalItem, { ...transfer, fee: 101 }, wallet)).rejects.toThrow('fee-limit')
    await expect(signReplacementAction(stored, generalItem, { ...transfer, recipient: identity(publisher) }, wallet))
      .rejects.toThrow('wrong-destination')
    await expect(signReplacementAction(stored, generalItem, { ...transfer, requestId: 'replace-2' }, wallet))
      .rejects.toThrow('replayed-request')
    expect(signing).not.toHaveBeenCalled()
  })

  it('preserves a conflicting spend even when it carries no passport record', async () => {
    const { hold } = await replacement()
    const burn = proposedSpend(hold, senderSpend, [
      { lockingScript: new P2PKH().lock(senderSpend.toPublicKey().toHash()), satoshis: 200 },
    ])
    await burn.sign()
    const vector = new URL('../../../../examples/one-color/replacement-spend.json', import.meta.url)
    expect(burn.toHex()).toBe(JSON.parse(readFileSync(vector, 'utf8')))
    const competing = { trust, evidence: { ...evidence, source: [...pending.evidence.source, burn.toHex()] } }
    const [proposed, spent] = reviewReplacements([stored, competing], generalItem)
    expect(spent.reason).toBe('unexpected-spend')
    expect(proposed).toMatchObject({ status: 'refused', reason: 'competing-replacement' })
    expect(proposed.successor.continuity).toBe('incomplete')
  })

  it('blocks signing from a stale copy after another reader observed the new unit being spent', async () => {
    const { issue } = await replacement()
    const burn = proposedSpend(issue, receiverSpend, [
      { lockingScript: new P2PKH().lock(receiverSpend.toPublicKey().toHash()), satoshis: 250 },
    ])
    await burn.sign()
    const observed = { trust, evidence: { ...evidence, successor: [...evidence.successor, burn.toHex()] } }
    expect(review(observed).reason).toBe('unexpected-spend')
    const wallet = new ProtoWallet(receiver)
    const signing = vi.spyOn(wallet, 'createSignature')
    await expect(signReplacementAction(stored, generalItem, transfer, wallet, [observed])).rejects.toThrow('observed-spend')
    expect(signing).not.toHaveBeenCalled()
  })

  it('binds the exact held source and the actual successor outpoint in the reciprocal receipt', async () => {
    const { original, hold, issue } = await replacement()
    const digest = approvalDigest(evidence.approval!)
    for (const edit of [
      { genesis: '11'.repeat(32) + ':0' }, { passportId: 'other' }, { recordId: sourceOf(original).outpoint },
    ]) {
      const event = replacementEvent({ role: 'successor', digest, source: {
        passportId: trust.source.passportId, genesis: sourceOf(original).outpoint, recordId: sourceOf(hold).outpoint, ...edit,
      } })
      expect(review(await replacement({ issue: { event } })).reason).toBe('wrong-source')
    }
    const event = replacementEvent({ role: 'closure', digest, target: sourceOf(hold).outpoint, successor: {
      passportId: trust.successor.passportId, genesis: sourceOf(issue).outpoint, recordId: sourceOf(issue).outpoint,
    } })
    event.references!.reverse()
    expect(review(await replacement({ closure: { event } })).reason).toBe('bad-relationship')
    const other = await replacement({ issue: { requestId: 'another-deployment' } })
    expect(review({ trust: other.trust, evidence: { ...other.evidence, source: evidence.source } }).reason).toBe('wrong-successor')
  })

  it('does not let a routine release or voluntary closure spend a reserved source', async () => {
    const { hold } = await replacement()
    const voluntary = await replacement({ closure: { event: { eventFormat: 'dpp-event@1', changeReason: 'profile:voluntary-closure' } } })
    expect(review(voluntary).reason).toBe('source-reserved')
    const release = await replacement({ closure: {
      op: 'UPDATE', status: 'active', units: 1, outputIndex: 0, carrierSatoshis: 200,
      destinationScript: hold.record.body.destinationScript, event: {
        eventFormat: 'dpp-event@1', changeReason: 'release', references: [{ purpose: 'target', recordId: sourceOf(hold).outpoint }],
      },
    } })
    expect(review(release).reason).toBe('source-reserved')
  })

  it('blocks all contenders for a source or plan position, regardless of arrival order', async () => {
    for (const alternate of [
      await replacement({ id: 'another-plan', passportId: 'https://passports.example/bikes/005' }),
      await replacement({ issue: { requestId: 'second-issue' } }),
    ]) {
      expect(review(alternate).status).toBe('verified')
      for (const order of [[stored, alternate], [alternate, stored]]) {
        const results = reviewReplacements(order, generalItem)
        expect(results.map(r => r.reason)).toEqual(['competing-replacement', 'competing-replacement'])
        const wallet = new ProtoWallet(receiver)
        const signing = vi.spyOn(wallet, 'createSignature')
        await expect(signReplacementAction(order[0], generalItem, transfer, wallet, [order[1]])).rejects.toThrow('competing-replacement')
        expect(signing).not.toHaveBeenCalled()
      }
    }
  })
})
