import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Utils, Transaction } from '@bsv/sdk'
import { generalItem } from '../../experimental/oneColor/general.js'
import { Writer } from '../../experimental/oneColor/writer.js'
import { admit, handover, inclusion, issueAttempt, policy, publish, reply, sandbox, secondIssue, start } from './recovery.js'

let trial: ReturnType<typeof sandbox>
beforeEach(() => { trial = sandbox() })
afterEach(() => trial.dispose())

describe('a durable single writer', () => {
  it('keeps one attempt across connections and a restart', async () => {
    const f = await issueAttempt()
    const a = trial.open()
    const b = trial.open('mobile')
    const { key } = a.reserve(f.draft)
    expect(b.reserve(f.draft)).toEqual({ created: false, key })
    await expect(b.sign(key, f.release)).rejects.toThrow('signing-unavailable')
    const txid = await a.sign(key, f.release)
    trial.stop(a)
    const c = trial.open()
    expect(c.status(key)).toMatchObject({ txid, phase: 'signed', network: 'unsent', currentUnit: false })
    expect(c.restore(key).draft.custody).toEqual(f.draft.custody)
    expect(c.reserve(f.draft).created).toBe(false)
    await expect(c.sign(key, f.release)).rejects.toThrow('signing-unavailable')
    expect(f.calls()).toBe(1)
  })

  it('serialises two different funding inputs for the same logical issue', async () => {
    const [one, two] = await Promise.all([issueAttempt(), issueAttempt(secondIssue)])
    const a = trial.open()
    const b = trial.open('mobile')
    const { key } = a.reserve(one.draft)
    expect(one.draft.trust.funding.outpoint).not.toBe(two.draft.trust.funding.outpoint)
    expect(() => b.reserve(two.draft)).toThrow('writer-pending')
    expect(() => b.cancel(key)).toThrow('cannot-cancel')
    a.cancel(key)
    const later = b.reserve(two.draft)
    expect(() => a.cancel(key)).toThrow('cannot-cancel')
    await expect(a.sign(key, one.release)).rejects.toThrow('signing-unavailable')
    await b.sign(later.key, two.release)
    expect([one.calls(), two.calls()]).toEqual([0, 1])
    expect(a.reserve(one.draft)).toEqual({ key, created: false })
    expect(a.status(key).phase).toBe('cancelled')
  })

  it('keeps inputs exclusive across passports without serialising independent work', async () => {
    const a = await issueAttempt()
    const passportId = 'https://passports.example/bikes/005'
    const shared = await issueAttempt({ passportId })
    const unrelated = await issueAttempt({ passportId, fundingSatoshis: 598 })
    const writer = trial.open()
    const { key } = writer.reserve(a.draft)
    const other = trial.open('mobile')
    expect(() => other.reserve(shared.draft)).toThrow('input-or-nonce-reserved')
    await other.sign(other.reserve(unrelated.draft).key, unrelated.release)
    expect(writer.status(key).phase).toBe('reserved')
  })

  it('preserves a used nonce after cancellation and refuses another request using it', async () => {
    const a = await issueAttempt()
    const changed = await issueAttempt({ requestId: 'changed' })
    const writer = trial.open()
    writer.cancel(writer.reserve(a.draft).key)
    expect(() => writer.reserve(changed.draft)).toThrow('input-or-nonce-reserved')
  })

  it('binds retry identity to the complete draft, including the retained key instructions', async () => {
    const f = await issueAttempt()
    const writer = trial.open()
    writer.reserve(f.draft)
    expect(() => writer.reserve({
      ...f.draft, custody: { ...f.draft.custody!, derivationSuffix: 'changed' },
    })).toThrow('request-changed')
    expect(() => new Writer(trial.file, 'second', generalItem, { ...policy, required: 2 }, () => start))
      .toThrow('policy-changed')
  })

  it('reserves before the asynchronous wallet call even for two workers under the same owner', async () => {
    const f = await issueAttempt()
    const a = trial.open()
    const b = trial.open()
    const { key } = a.reserve(f.draft)
    let resume!: () => void
    const waiting = new Promise<void>(resolve => { resume = resolve })
    const first = a.sign(key, async () => {
      await waiting
      return f.release()
    })
    expect(b.status(key).phase).toBe('signing')
    await expect(b.sign(key, f.release)).rejects.toThrow('signing-unavailable')
    expect(() => b.cancel(key)).toThrow('cannot-cancel')
    resume()
    await first
    expect(f.calls()).toBe(1)
  })

  it('preserves an uncertain outcome after a restart, even beyond expiry', async () => {
    const f = await issueAttempt()
    const a = trial.open()
    const { key } = a.reserve(f.draft)
    let walletCopy = ''
    await expect(a.sign(key, async () => {
      walletCopy = await f.release()
      throw new Error('lost wallet reply')
    })).rejects.toThrow('lost wallet reply')
    trial.stop(a)
    trial.clock.time = '2026-12-24T09:00:00.000Z'
    const b = trial.open()
    expect(b.requests()).toEqual([key])
    expect(trial.open('mobile').requests()).toEqual([])
    expect(b.status(key)).toMatchObject({ phase: 'signing', currentUnit: false })
    expect(() => b.cancel(key)).toThrow('cannot-cancel')
    expect(() => b.begin(key, 'network')).toThrow('delivery-unavailable')
    await expect(b.sign(key, f.release)).rejects.toThrow('signing-unavailable')
    const rival = await issueAttempt(secondIssue)
    const wrong = await rival.release()
    expect(() => b.recover(key, wrong)).toThrow('review-changed')
    expect(() => b.recover(key, walletCopy + '00')).toThrow('bad-wallet-result')
    expect(b.status(key).phase).toBe('signing')
    const txid = b.recover(key, walletCopy)
    expect(b.recover(key, walletCopy)).toBe(txid)
    expect(() => b.recover(key, wrong)).toThrow('different-wallet-result')
    expect(b.restore(key).signed).toMatchObject({ atomicBeef: walletCopy, raw: f.fixture.tx.toHex() })
    expect(() => b.begin(key, 'network')).toThrow('outside-window')
    expect(f.calls()).toBe(1)
  })

  it('does not send an expired request to the wallet', async () => {
    const f = await issueAttempt()
    const a = trial.open()
    const { key } = a.reserve(f.draft)
    trial.clock.time = f.fixture.body.expiresAt
    await expect(a.sign(key, f.release)).rejects.toThrow('outside-window')
    expect(f.calls()).toBe(0)
    a.cancel(key)
  })

  it('rejects a result with a missing spending signature', async () => {
    const f = await issueAttempt()
    const writer = trial.open()
    const { key } = writer.reserve(f.draft)
    const tx = Transaction.fromHex(f.draft.unsigned)
    tx.inputs[0].sourceTransaction = f.fixture.tx.inputs[0].sourceTransaction
    await expect(writer.sign(key, async () => Utils.toHex(tx.toAtomicBEEF()))).rejects.toThrow('bad-spend')
    expect(writer.status(key).phase).toBe('signing')
  })
})

async function signedIssue() {
  const f = await issueAttempt()
  const writer = trial.open()
  const { key } = writer.reserve(f.draft)
  const txid = await writer.sign(key, f.release)
  return { ...f, writer, key, txid, point: txid + ':0' }
}

describe('separate delivery and proof observations', () => {
  it('reconciles an interrupted network hand-off after expiry without sending twice', async () => {
    const { writer, key, calls, txid } = await signedIssue()
    writer.begin(key, 'network')
    trial.stop(writer)
    trial.clock.time = '2026-12-20T10:00:00.000Z'
    const resume = trial.open()
    const [request] = resume.requests()
    const [pending] = resume.status(request).deliveries
    expect(pending).toMatchObject({ txid, target: 'network', answer: 'requested' })
    expect(() => resume.begin(request, 'network')).toThrow('already-requested')
    resume.answer(request, pending, 'seen')
    admit(resume, request, 'discovery')
    admit(resume, request, 'passport')
    admit(resume, request, 'colour')
    expect(resume.status(request)).toMatchObject({ admitted: true, currentUnit: false, inclusion: 'pending' })
    expect(calls()).toBe(1)
  })

  it('distinguishes a queue, an outage and an actual network observation', async () => {
    const { writer, key } = await signedIssue()
    const { ticket } = writer.begin(key, 'network')
    writer.answer(key, ticket, 'queued')
    expect(() => writer.begin(key, 'discovery')).toThrow('network-state')
    writer.answer(key, ticket, 'unavailable')
    expect(() => writer.begin(key, 'network')).toThrow('already-requested')
    expect(() => writer.answer(key, { ...ticket, txid: 'bb'.repeat(32) }, 'seen')).toThrow('wrong-delivery')
    expect(() => writer.answer(key, ticket, 'admitted')).toThrow('wrong-answer')
    writer.answer(key, ticket, 'seen')
    expect(writer.status(key)).toMatchObject({ visible: true, admitted: false, currentUnit: false, inclusion: 'pending' })
    expect(() => writer.begin(key, 'network')).toThrow('network-state')
  })

  it('continues an interrupted delivery without exposing protected material or broadcasting again', async () => {
    const { writer, key, point, txid, calls } = await signedIssue()
    const net = writer.begin(key, 'network')
    expect(Object.keys(net).sort()).toEqual(['atomicBeef', 'raw', 'route', 'ticket'])
    writer.answer(key, net.ticket, 'seen')
    expect(() => writer.begin(key, 'colour')).toThrow('discovery-pending')
    admit(writer, key, 'discovery')
    const passport = writer.begin(key, 'passport')
    expect(passport).toMatchObject({ route: 'tm_dpp', atomicBeef: net.atomicBeef })
    trial.stop(writer)
    const other = trial.open('mobile')
    expect(() => other.begin(key, 'colour')).toThrow('delivery-unavailable')
    const resume = trial.open()
    expect(resume.status(key)).toMatchObject({ discovery: 'admitted', passport: 'requested', currentUnit: false })
    expect(() => resume.begin(key, 'passport')).toThrow('already-requested')
    const last = resume.status(key).deliveries.at(-1)!
    resume.answer(key, last, 'admitted')
    resume.answer(key, last, 'admitted')
    const lookup = resume.begin(key, 'colour')
    const assetId = txid + '_0'
    expect(lookup.lookup).toEqual({
      service: 'ls_color_' + assetId,
      query: { type: 'color-admission', version: 1, assetId, topic: 'tm_color_' + assetId, outpoints: [txid + '.0'] },
    })
    expect(lookup.raw).toBeUndefined()
    resume.answer(key, lookup.ticket, 'missing')
    expect(resume.status(key)).toMatchObject({ admitted: false, currentUnit: false })
    const retry = resume.begin(key, 'discovery')
    expect(retry).toMatchObject({ route: 'tm_color', raw: net.raw, atomicBeef: net.atomicBeef })
    resume.answer(key, retry.ticket, 'admitted')
    expect(() => resume.begin(key, 'discovery')).toThrow('already-requested')
    admit(resume, key, 'colour')
    expect(resume.status(key)).toMatchObject({ admitted: true, currentUnit: false })
    resume.observe(key, point, { a: reply(point), b: 'offline' })
    expect(resume.status(key)).toMatchObject({ currentUnit: true, inclusion: 'pending' })
    expect(calls()).toBe(1)
  })

  it('retries the identical packet and rejects stale or crossed tickets', async () => {
    const { writer, key } = await signedIssue()
    const a = writer.begin(key, 'network')
    writer.answer(key, a.ticket, 'missing')
    const b = writer.begin(key, 'network')
    expect(b).toMatchObject({ raw: a.raw, atomicBeef: a.atomicBeef })
    expect(a.ticket.sequence).not.toBe(b.ticket.sequence)
    expect(() => writer.answer(key, a.ticket, 'seen')).toThrow('wrong-delivery')
    writer.answer(key, b.ticket, 'seen')
    admit(writer, key, 'discovery')
    const first = writer.begin(key, 'passport')
    writer.answer(key, first.ticket, 'missing')
    const again = writer.begin(key, 'passport')
    expect(again.atomicBeef).toBe(first.atomicBeef)
    expect(() => writer.answer(key, first.ticket, 'admitted')).toThrow('wrong-delivery')
    expect(writer.status(key).passport).toBe('requested')
  })

  it.each(['rejected', 'competing'] as const)('retains a %s finding on restart', async answer => {
    const { writer, key } = await signedIssue()
    const ticket = admit(writer, key, 'network')
    writer.answer(key, ticket, answer)
    trial.stop(writer)
    const b = trial.open()
    expect(b.status(key)).toMatchObject({ network: answer, blocked: true, currentUnit: false })
    expect(() => b.answer(key, ticket, 'seen')).toThrow('settled-observation')
    expect(() => b.begin(key, 'network')).toThrow('reconciliation-required')
    expect(() => b.cancel(key)).toThrow('cannot-cancel')
  })

  it('attaches late proof, withdraws it on a changed root and retains both proofs without a new spend', async () => {
    const { writer, key, txid, point, calls } = await signedIssue()
    publish(writer, key)
    writer.observe(key, point, { a: reply(point), b: reply(point) })
    const other = inclusion('ff'.repeat(32))
    await expect(writer.proof(key, other.path, other.tracker)).rejects.toThrow('wrong-proof')
    await expect(writer.proof(key, other.path, other.tracker, 'ff'.repeat(32))).rejects.toThrow('unknown-competitor')
    const first = inclusion(txid)
    expect(await writer.proof(key, first.path, first.tracker)).toBe(true)
    first.roots.clear()
    expect(await writer.proof(key, first.path, first.tracker)).toBe(false)
    expect(writer.status(key)).toMatchObject({ currentUnit: false, inclusion: 'withdrawn' })
    const later = inclusion(txid, 900_003)
    expect(await writer.proof(key, later.path, later.tracker)).toBe(true)
    expect(writer.status(key)).toMatchObject({ currentUnit: true, inclusion: 'verified' })
    expect(writer.restore(key).publication.proofs.map(p => p.valid)).toEqual([true, false, true])
    expect(calls()).toBe(1)
  })
})

async function transfer(store = trial, alternative = false) {
  const f = await handover(alternative)
  store.clock.time = f.flow.host.time
  const writer = store.open(alternative ? 'mobile' : 'desktop')
  const { key } = writer.reserve(f.draft)
  const source = writer.status(key).point
  const good = reply(source, store.clock.time)
  writer.observe(key, source, { a: good, b: 'offline' })
  return { ...f, writer, key, source, good }
}

describe('competing authorised devices', () => {
  it('withholds the signature through a complete outage and a stale source after a restart', async () => {
    const { writer, key, source, release, flow } = await transfer()
    writer.observe(key, source, { a: 'offline', b: 'offline' })
    await expect(writer.sign(key, release)).rejects.toThrow('source-unconfirmed')
    writer.observe(key, source, { a: reply(source, trial.clock.time), b: 'offline' })
    trial.stop(writer)
    trial.clock.time = '2026-12-19T10:08:00.000Z'
    const resume = trial.open()
    await expect(resume.sign(key, release)).rejects.toThrow('source-unconfirmed')
    expect(flow.senderWallet.counts.signatures).toBe(0)
    resume.observe(key, source, { a: 'offline', b: reply(source, trial.clock.time) })
    await resume.sign(key, release)
    expect(flow.senderWallet.counts.signatures).toBe(1)
  })

  it('requires recipient consent and rejects a competing transfer before and after handover', async () => {
    const f = await handover(true)
    const other = trial.open('mobile')
    expect(() => other.reserve({ ...f.draft, acceptances: [] })).toThrow('missing-acceptance')
    const { writer, key, release } = await transfer()
    expect(() => other.reserve(f.draft)).toThrow('writer-pending')
    await expect(other.sign(key, f.release)).rejects.toThrow('signing-unavailable')
    await writer.sign(key, release)
    publish(writer, key)
    expect(() => other.reserve(f.draft)).toThrow('stale-source')
    expect(f.flow.senderWallet.counts.signatures).toBe(0)
  })

  it('requires acceptance to be effective at the writer clock before opening the signer', async () => {
    const { writer, key, release, flow } = await transfer()
    trial.clock.time = '2026-12-19T10:04:00.000Z'
    await expect(writer.sign(key, release)).rejects.toThrow('future-acceptance')
    expect(flow.senderWallet.counts.signatures).toBe(0)
  })

  it('keeps a disagreement during wallet release across restart, outages and replayed answers', async () => {
    const { writer, key, source, good, release, flow } = await transfer()
    const watcher = trial.open('observer')
    const txid = await writer.sign(key, async () => {
      trial.clock.time = '2026-12-19T10:06:01.000Z'
      watcher.observe(key, source, { a: good, b: { at: trial.clock.time, passport: source, spendable: null } })
      return release()
    })
    trial.stop(writer)
    const resume = trial.open()
    const fresh = reply(source, trial.clock.time)
    expect(() => resume.begin(key, 'network')).toThrow('source-unconfirmed')
    resume.observe(key, source, { a: fresh, b: 'offline' })
    resume.observe(key, source, { a: good, b: good })
    expect(() => resume.begin(key, 'network')).toThrow('source-unconfirmed')
    expect(resume.status(key)).toMatchObject({ txid, phase: 'signed', network: 'unsent' })
    resume.observe(key, source, { a: fresh, b: fresh })
    expect(resume.begin(key, 'network').ticket.txid).toBe(txid)
    expect(flow.senderWallet.counts.signatures).toBe(1)
  })

  it('does not weaken a two-route policy or accept stale, empty, conflicting or future results', async () => {
    const strict = sandbox({ ...policy, required: 2 })
    try {
      const { writer, key, source, good, release, flow } = await transfer(strict)
      await expect(writer.sign(key, release)).rejects.toThrow('source-unconfirmed')
      for (const b of [
        { at: strict.clock.time, passport: null, spendable: null },
        { at: strict.clock.time, passport: 'ab'.repeat(32) + ':0', spendable: source },
        reply(source, '2026-12-19T10:06:01.000Z'),
        reply(source, '2026-12-19T10:04:59.999Z'),
      ]) {
        expect(writer.observe(key, source, { a: good, b }).disputed).toBe(true)
        await expect(writer.sign(key, release)).rejects.toThrow('source-unconfirmed')
      }
      writer.observe(key, source, { a: good, b: good })
      strict.clock.time = '2026-12-19T10:07:01.000Z'
      await expect(writer.sign(key, release)).rejects.toThrow('source-unconfirmed')
      expect(flow.senderWallet.counts.signatures).toBe(0)
      const fresh = reply(source, strict.clock.time)
      writer.observe(key, source, { a: fresh, b: fresh })
      await writer.sign(key, release)
    } finally {
      strict.dispose()
    }
  })

  it('detects independent signed spends of one output without assuming a shared device lock', async () => {
    const remote = sandbox()
    try {
      const left = await transfer()
      const right = await transfer(remote, true)
      expect(left.source).toBe(right.source)
      const txid = await left.writer.sign(left.key, left.release)
      const other = await right.writer.sign(right.key, right.release)
      expect(txid).not.toBe(other)
      const { writer, key } = left
      publish(writer, key)
      const point = writer.status(key).point
      writer.observe(key, point, { a: reply(point, trial.clock.time), b: 'offline' })
      expect(writer.status(key).currentUnit).toBe(true)
      expect(() => writer.competingSpend(key, left.draft.history[0])).toThrow('wrong-predecessor')
      const rival = right.writer.restore(right.key).signed!.raw
      writer.competingSpend(key, rival)
      writer.competingSpend(key, rival)
      right.writer.competingSpend(right.key, writer.restore(key).signed!.raw)
      expect(writer.restore(key).publication.competitors).toEqual([rival])
      expect(writer.status(key)).toMatchObject({ disputed: true, blocked: true, currentUnit: false })
      expect(() => right.writer.begin(right.key, 'network')).toThrow('reconciliation-required')
      const winner = inclusion(txid)
      await writer.proof(key, winner.path, winner.tracker)
      expect(writer.status(key)).toMatchObject({ blocked: false, inclusion: 'verified' })
      await right.writer.proof(right.key, winner.path, winner.tracker, txid)
      remote.stop(right.writer)
      const loser = remote.open('mobile')
      expect(loser.status(right.key)).toMatchObject({
        txid: other, includedCompetitors: [txid], blocked: true, currentUnit: false,
      })
      expect(() => loser.begin(right.key, 'network')).toThrow('reconciliation-required')
      winner.roots.clear()
      await loser.proof(right.key, winner.path, winner.tracker, txid)
      expect(loser.status(right.key)).toMatchObject({ includedCompetitors: [], blocked: true })
    } finally {
      remote.dispose()
    }
  })
})

describe('continuation of the same history', () => {
  it('pauses successors if a parent proof is withdrawn and resumes with the original layout', async () => {
    const parent = await signedIssue()
    publish(parent.writer, parent.key)
    const original = inclusion(parent.txid)
    await parent.writer.proof(parent.key, original.path, original.tracker)
    const { writer, key, release, flow, source } = await transfer()
    expect(source).toBe(parent.point)
    expect(parent.writer.status(parent.key).currentUnit).toBe(false)
    original.roots.clear()
    await parent.writer.proof(parent.key, original.path, original.tracker)
    expect(writer.status(key).ancestorsClear).toBe(false)
    await expect(writer.sign(key, release)).rejects.toThrow('reconciliation-required')
    const later = inclusion(parent.txid, 900_002)
    await parent.writer.proof(parent.key, later.path, later.tracker)
    await writer.sign(key, release)
    later.roots.clear()
    await parent.writer.proof(parent.key, later.path, later.tracker)
    expect(() => writer.begin(key, 'network')).toThrow('ancestor-unresolved')
    const final = inclusion(parent.txid, 900_003)
    await parent.writer.proof(parent.key, final.path, final.tracker)
    publish(writer, key)
    expect(writer.status(key)).toMatchObject({ ancestorsClear: true, admitted: true })
    expect(flow.senderWallet.counts.signatures).toBe(1)
  })

  it('does not apply a delayed header response over newer competing evidence', async () => {
    const { writer, key, txid } = await signedIssue()
    const ticket = admit(writer, key, 'network')
    const { path, tracker } = inclusion(txid)
    const verifying = writer.proof(key, path, tracker)
    trial.open('observer').answer(key, ticket, 'competing')
    await expect(verifying).rejects.toThrow('stale-proof-check')
    expect(writer.status(key)).toMatchObject({ blocked: true, inclusion: 'pending' })
  })

  it('resumes hold, release and terminal delivery without treating the retirement receipt as a live unit', async () => {
    const { writer, key, release, flow } = await transfer()
    await writer.sign(key, release)
    publish(writer, key)
    await flow.recipient.receive(flow.provider.current, flow.next.custody)
    const holder = trial.open('holder')
    for (const step of [2, 3, 4] as const) {
      flow.recipientHost.facts.history = [...flow.history]
      const pending = await (await flow.prepare(step)).create()
      trial.clock.time = flow.recipientHost.time
      const { key: next } = holder.reserve({
        trust: flow.pins, history: [...flow.history], acceptances: [...flow.receipts],
        unsigned: pending.unsigned, custody: step === 4 ? null : flow.next.custody,
      })
      const point = holder.status(next).point
      holder.observe(next, point, { a: reply(point, trial.clock.time), b: 'offline' })
      await holder.sign(next, async () => Utils.toHex((await pending.release()).toAtomicBEEF()))
      const resume = trial.open('holder')
      publish(resume, next)
      expect(resume.status(next)).toMatchObject({ op: step === 4 ? 'RETIRE' : 'UPDATE', admitted: true })
      if (step === 4) {
        const receipt = resume.status(next).point
        expect(() => resume.observe(next, receipt, { a: reply(receipt, trial.clock.time), b: 'offline' }))
          .toThrow('wrong-observation')
        expect(resume.status(next).currentUnit).toBe(false)
      }
      trial.stop(resume)
    }
  })
})
