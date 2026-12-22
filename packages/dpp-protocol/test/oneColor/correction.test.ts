import { readFileSync } from 'node:fs'
import { ProtoWallet, Transaction } from '@bsv/sdk'
import { describe, expect, it, vi } from 'vitest'
import { readGeneralPassport } from '../../oneColor/index.js'
import { canonicalJson } from '../../src/canonicalJson.js'
import {
  CORRECTION_FORMAT, FORMAT, correctionRequirements, publisherProof, requirements, type Body,
} from '../../oneColor/record.js'
import { signGeneralCorrection } from '../../experimental/oneColor/correction.js'
import {
  bicycle, envelope, identity, issuer, makeExample, proposedSpend, publisher, receiver, recordScript, senderSpend, sign,
} from './bicycle.js'
import { signedAlternative } from './branches.js'
import { correctionFlow, correct, exercise, request, updatedCare } from './correction.js'
import { refuse } from './refuseUpdate.js'
import { local, web } from './walletHarness.js'
import { time } from './walletJourney.js'

describe('authorised General corrections', () => {
  it('preserves an explicitly selected model when correcting the issue directly', async () => {
    const sample = await makeExample(JSON.parse(readFileSync(new URL('./holder.json', import.meta.url), 'utf8')))
    const model = { subject: 'model:CITY-01', passportId: 'https://passports.example/models/006' }
    const raw = await signedAlternative(sample, 0, {
      ...model, format: CORRECTION_FORMAT, req: correctionRequirements,
      publicJSON: canonicalJson({ ...bicycle, serialNumber: undefined, careNote: 'Cltoh only.' }),
    })
    const tx = Transaction.fromHex(raw)
    const trust = { ...sample.example.trust, ...model, publisher: identity(publisher), assetId: tx.id('hex') + '_0' }
    const proposal = await signGeneralCorrection([raw], trust, new Map(), {
      previous: tx.id('hex') + ':0', careNote: 'Cloth only.', fee: 100,
      timestamp: time(1), expiresAt: time(1, '10'), nonce: 'aa'.repeat(32), requestId: 'correct-model',
    }, new ProtoWallet(issuer), time(1, '05'))
    const publisherSignature = await sign(publisher, publisherProof(proposal.body, proposal.actorSignature))
    const edit = proposedSpend({ tx, index: 0 }, senderSpend, [{
      satoshis: 400, lockingScript: recordScript({ ...proposal, publisherSignature }),
    }])
    await edit.sign()
    const result = readGeneralPassport([raw, edit.toHex()], trust)
    expect(result.continuity).toBe('verified')
    expect(result.history[1]).toMatchObject({ body: model, correction: { after: 'Cloth only.' } })
    expect(JSON.parse(result.history[1].body.publicJSON)).not.toHaveProperty('serialNumber')
  })

  it.each([web, local])('keeps the signed original and requires a separate holder decision from %s', async origin => {
    const { fixture, review } = await exercise(origin)
    expect(fixture).toEqual(JSON.parse(readFileSync(new URL('./correction.json', import.meta.url), 'utf8')))
    const { trust, transactions, acceptances } = fixture
    const report = readGeneralPassport(transactions, trust, acceptances)
    expect(report.continuity).toBe('verified')
    expect(report.reportVersion).toBe('dpp-1color-general-report@2')
    const [issue, transfer, hold, correction, release, retirement] = report.history
    expect(correction.correction).toEqual({
      field: '/careNote', before: 'Wipe the frame with a damp cltoh.', after: updatedCare, target: issue.recordId,
    })
    expect(correction.body.previous).toBe(hold.recordId)
    expect(correction.holds).toEqual([hold.recordId])
    expect(correction.body.status).toBe('inactive')
    expect(correction.body.actor).toBe(trust.issuer)
    expect(correction.body.controller).toBe(transfer.body.controller)
    expect(correction.body.controller).not.toBe(trust.issuer)
    expect(correction.body.destinationScript).toBe(hold.body.destinationScript)
    expect(correction.body.protectedDigest).toBe(issue.body.protectedDigest)
    expect(review).toMatchObject({ approval: 'correct', actorRole: 'issuer', correction: correction.correction,
      target: issue.recordId, input: hold.recordId, statusBefore: 'inactive', statusAfter: 'inactive' })
    expect(release).toMatchObject({ holds: [], body: { status: 'active', publicJSON: correction.body.publicJSON } })
    expect(retirement.body.status).toBe('archived')
    expect(readGeneralPassport(transactions, trust)).toMatchObject({ history: report.history, continuity: 'incomplete' })
  })

  it('corrects the previous record by default and rejects superseded targets', async () => {
    const f = await correctionFlow(web)
    const { record, pending } = await correct(f)
    expect(record.body.event).toEqual({ eventFormat: 'dpp-event@1', changeReason: 'correction' })
    await pending.release()
    const report = readGeneralPassport(f.history, f.pins, Object.fromEntries(f.receipts))
    expect(report.history[2].correction?.target).toBe(report.history[1].recordId)
    expect(report.history[2].holds).toEqual([])
    expect(report.history[2].body.status).toBe('active')
    f.recipientHost.facts.history = [...f.history]
    const careNote = 'Wipe the frame with a soft cloth.'
    await expect(correct(f, { target: report.history[0].recordId, careNote })).rejects.toThrow('superseded-target')
    await expect(correct(f, { target: f.pins.funding.outpoint, careNote })).rejects.toThrow('unknown-target')
    await (await correct(f, { careNote })).pending.release()
    const latest = readGeneralPassport(f.history, f.pins, Object.fromEntries(f.receipts))
    expect(latest.history[3].correction).toMatchObject({ target: report.history[2].recordId, before: updatedCare, after: careNote })
  })
})

describe('correction boundaries', () => {
  it('cannot reopen an archived passport to correct it', async () => {
    const fixture = JSON.parse(readFileSync(new URL('./correction.json', import.meta.url), 'utf8'))
    const { transactions, trust, acceptances } = fixture as Awaited<ReturnType<typeof exercise>>['fixture']
    const wallet = new ProtoWallet(issuer)
    const sign = vi.spyOn(wallet, 'createSignature')
    const last = readGeneralPassport(transactions, trust, acceptances).history.at(-1)!
    await expect(signGeneralCorrection(transactions, trust, new Map(Object.entries(acceptances)), {
      previous: last.recordId, careNote: 'Another edit.', fee: 0,
      timestamp: time(6), expiresAt: time(6, '10'), nonce: 'ab'.repeat(32), requestId: 'late-edit',
    }, wallet, time(6, '05'))).rejects.toThrow('after-retirement')
    expect(sign).not.toHaveBeenCalled()
  })

  it('checks authority, the exact input, time, evidence and the field before an issuer signature', async () => {
    const f = await correctionFlow(web)
    const wallet = new ProtoWallet(issuer)
    const sign = vi.spyOn(wallet, 'createSignature')
    const args = request(f)
    for (const [reason, change] of [
      ['bad-request', { status: 'active' }],
      ['wrong-predecessor', { previous: f.tx.id('hex') + ':0' }],
      ['unknown-target', { target: f.pins.funding.outpoint }],
      ['replayed-request', { requestId: 'wallet-1' }],
      ['replayed-request', { nonce: '40'.repeat(32) }],
      ['fee-limit', { fee: 101 }],
      ['bad-time', { timestamp: time(1) }],
      ['outside-window', { expiresAt: time(2, '05') }],
      ['invalid-correction', { careNote: '   ' }],
      ['bad-product', { careNote: 'x'.repeat(601) }],
    ] as const) {
      await expect(signGeneralCorrection(f.history, f.pins, f.receipts, { ...args, ...change }, wallet, time(2, '05')))
        .rejects.toThrow(reason)
    }
    await expect(signGeneralCorrection(f.history, f.pins, new Map(), args, wallet, time(2, '05')))
      .rejects.toThrow('incomplete-history')
    expect(sign).not.toHaveBeenCalled()
    for (const key of [receiver, publisher]) {
      const other = new ProtoWallet(key)
      const attempt = vi.spyOn(other, 'createSignature')
      await expect(signGeneralCorrection(f.history, f.pins, f.receipts, args, other, time(2, '05')))
        .rejects.toThrow('unauthorised-actor')
      expect(attempt).not.toHaveBeenCalled()
    }
  })

  it('requires a distinct holder approval even with both data signatures', async () => {
    const f = await correctionFlow(local)
    const { pending } = await correct(f)
    f.recipientHost.answer = 'release'
    await expect(pending.release()).rejects.toThrow('declined')
    expect(f.recipientHost.prompts.at(-1)?.approval).toBe('correct')
    expect(f.recipient.counts.signatures).toBe(0)
    expect(f.history).toHaveLength(2)
  })

  it('refuses a holder-authored correction before prompting or signing', async () => {
    const f = await correctionFlow(web)
    const { body } = await signGeneralCorrection(
      f.history, f.pins, f.receipts, request(f), new ProtoWallet(issuer), time(2, '05'),
    )
    const wrong = await envelope({ ...body, actor: identity(receiver) }, receiver)
    const pending = await f.prepareRecord(2, wrong).create()
    const prompts = f.recipientHost.prompts.length
    await expect(pending.release()).rejects.toThrow('unauthorised-actor')
    expect(f.recipientHost.prompts).toHaveLength(prompts)
    expect(f.recipient.counts.signatures).toBe(0)
  })
})

describe('independent verification', () => {
  it('rejects signed changes outside the issuer scope or recorded branch', async () => {
    const f = await correctionFlow(web)
    const { record: { body } } = await correct(f)
    const product = JSON.parse(body.publicJSON)
    const event = body.event!
    const ref = { purpose: 'target' as const, recordId: body.previous! }
    const edits: [string, Partial<Body>][] = [
      ['wrong-processor', { req: requirements }],
      ['format-changed', { format: FORMAT, req: requirements }],
      ['wrong-subject', { publicJSON: canonicalJson({ ...product, serialNumber: 'BIKE-99' }) }],
      ['unauthorised-field', { publicJSON: canonicalJson({ ...product, name: 'A different bicycle' }) }],
      ['invalid-correction', { publicJSON: body.publicJSON.replace('cloth.', 'cltoh.') }],
      ['product-changed', { protectedDigest: 'bb'.repeat(32) }],
      ['wrong-controller', { controller: f.pins.issuer }],
      ['wrong-status', { status: 'inactive' }],
      ['wrong-destination', { destinationScript: f.pins.destinations[f.pins.issuer] }],
      ['unknown-target', { event: { ...event, references: [{ ...ref, recordId: f.pins.funding.outpoint }] } }],
      ['bad-event', { event: { ...event, references: [ref, ref] } }],
      ['bad-event', { event: { ...event, references: [] } }],
      ['bad-event', { event: { ...event, scope: 'transfer-and-retirement' } }],
    ]
    for (const [reason, edit] of edits) await refuse(f, { ...body, ...edit }, reason)
    for (const key of [receiver, publisher]) {
      await refuse(f, { ...body, actor: identity(key) }, 'unauthorised-actor', key)
    }
    await refuse(f, body, 'bad-actor-signature', receiver)
    await refuse(f, { ...body, actor: identity(receiver), event: {
      eventFormat: 'dpp-event@1', changeReason: 'hold', scope: 'transfer-and-retirement',
    }, status: 'inactive' }, 'product-changed', receiver)
  })

  it('requires a fresh correction against the latest value and keeps an outstanding hold', async () => {
    const f = await correctionFlow(web)
    const hold = await (await f.prepare(2)).create()
    await hold.release()
    f.recipientHost.facts.history = [...f.history]
    const { record, pending } = await correct(f)
    await refuse(f, { ...record.body, status: 'active' }, 'wrong-status')
    await pending.release()
    const { body } = await signGeneralCorrection(f.history, f.pins, f.receipts,
      request(f, { careNote: 'Use a clean cloth.' }), new ProtoWallet(issuer), time(4, '05'))
    await refuse(f, { ...body, event: { ...body.event!, references: [
      { purpose: 'target', recordId: record.body.previous! },
    ] } }, 'superseded-target')
    await refuse(f, { ...body, previous: record.body.previous }, 'wrong-link')
  })

  it('preserves the original processing rules, even with a newly signed record', async () => {
    const f = await correctionFlow(web, false)
    await expect(correct(f, { careNote: 'New instructions' })).rejects.toThrow('unsupported-correction')
    const change = await f.prepare(2, {
      actor: identity(issuer), status: 'active', event: { eventFormat: 'dpp-event@1', changeReason: 'correction' },
    })
    const body = { ...change.body, publicJSON: change.body.publicJSON.replace('cloth.', 'towel.') }
    await refuse(f, body, 'unsupported-correction')
    await refuse(f, { ...body, format: CORRECTION_FORMAT, req: correctionRequirements }, 'format-changed')
  })
})
