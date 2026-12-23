import { readFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'
import {
  CachedKeyDeriver, LockingScript, P2PKH, SatoshisPerKilobyte, Transaction, UnlockingScript, Utils,
} from '@bsv/sdk'
import { COLOR_KEY_ID, colorProtocolID } from '@bsv/color-permission-module'
import { OneColor } from '@bsv/templates'
import { describe, expect, it, vi } from 'vitest'
import { readGeneralPassport, verifyDirectIssueOrigin } from '../../oneColor/index.js'
import { generalItem } from '../../oneColor/general.js'
import { inspectProposal, readHistory } from '../../oneColor/reader.js'
import { digest, FUNDED_FORMAT } from '../../oneColor/record.js'
import { confirmDirectIssue } from '../../experimental/oneColor/directIssue.js'
import { fundLayout } from '../../experimental/oneColor/funding.js'
import { unsignedLayout } from '../../experimental/oneColor/walletReview.js'
import type { Draft } from '../../experimental/oneColor/writer.js'
import { envelope, receiver, receiverSpend, recordScript } from './bicycle.js'
import { exerciseFunding, fundedIssue, fundedJourney } from './funded.js'
import { reply, sandbox } from './recovery.js'
import { local, web } from './walletHarness.js'
import { issueTerms } from './walletJourney.js'

type Fixture = Awaited<ReturnType<typeof exerciseFunding>>['fixture']
const load = (): Fixture => JSON.parse(readFileSync(new URL('./funded.json', import.meta.url), 'utf8'))
const valid = new Ajv2020({ strict: true }).compile(JSON.parse(
  readFileSync(new URL('../../oneColor/general-report.schema.json', import.meta.url), 'utf8')))
function read(f: Fixture) {
  const report = readGeneralPassport(f.transactions, f.trust, f.acceptances, undefined, f.fundingTransactions)
  expect(valid(report), JSON.stringify(valid.errors)).toBe(true)
  return report
}
const inspect = (d: Draft) => inspectProposal(d.unsigned, d.history, d.trust, generalItem, new Map(d.acceptances))

describe('ordinary wallet funding for the one-satoshi passport', () => {
  it.each([web, local])('reviews, signs and replays exactly the same ordered inputs and outputs from %s', async origin => {
    const { fixture: f, flow } = await exerciseFunding(origin)
    expect(f).toEqual(load())
    const report = read(f)
    expect(report).toMatchObject({
      reportVersion: 'dpp-1color-general-report@8', continuity: 'verified', settlement: 'unknown', spendability: 'unknown',
    })
    expect(report.history.map(s => s.body.status)).toEqual(['active', 'inactive', 'active', 'active', 'archived'])
    expect(verifyDirectIssueOrigin(f.transactions[0], f.trust, f.confirmation)).toBe(f.trust.assetId)
    expect(report.checks.map(c => c.funding!.feeSatoshis)).toEqual([2, 3, 3, 3, 3])
    expect(report.checks.map(c => c.funding!.changeSatoshis)).toEqual([997, 9, 0, 13, 995])
    const { history, issue, fundingSignatures } = flow
    expect(history.map(tx => tx.inputs.length)).toEqual([1, 2, 2, 3, 2])
    expect(fundingSignatures).toEqual(history.slice(1).map(unsignedLayout))
    for (const [i, tx] of history.entries()) {
      const { body } = report.history[i]
      const paid = report.checks[i].funding!
      expect(body.format).toBe(FUNDED_FORMAT)
      expect(body.outputIndex).toBe(0)
      expect(tx.outputs[0].satoshis).toBe(i === 4 ? 0 : 1)
      expect(tx.outputs.length).toBe(paid.changeSatoshis ? 2 : 1)
      expect(tx.getFee()).toBe(paid.feeSatoshis)
      expect(tx.inputs.every(input => input.unlockingScript?.chunks[0].data?.at(-1) === 0x41)).toBe(true)
      const model = new SatoshisPerKilobyte(1)
      expect(await model.computeFee(tx)).toBeLessThanOrEqual(tx.getFee())
      const padded = new Transaction(1, tx.inputs.map(input => ({
        ...input, unlockingScript: UnlockingScript.fromBinary(Array(108).fill(0)),
      })), tx.outputs)
      expect(await model.computeFee(padded)).toBe(tx.getFee())
      expect(paid).toMatchObject({ signedBytes: tx.toBinary().length, draftBytes: padded.toBinary().length })
      const prompts = [...issue.host.prompts, ...issue.recipient.prompts]
        .filter(p => p.requestId === body.requestId && !p.approval.startsWith('receive'))
      expect(prompts.length).toBe(i === 0 || i === 3 ? 2 : 1)
      for (const prompt of prompts) {
        expect(prompt).toMatchObject({
          layoutDigest: digest(Utils.toArray(unsignedLayout(tx), 'hex')), feeSatoshis: tx.getFee(),
          changeSatoshis: paid.changeSatoshis, changeScript: tx.outputs[1]?.lockingScript.toHex() ?? null,
          outputIndex: 0, draftBytes: paid.draftBytes,
        })
        expect(prompt.fundingInputs?.map(s => s.satoshis)).toEqual(tx.inputs.slice(i ? 1 : 0).map(input =>
          input.sourceTransaction!.outputs[input.sourceOutputIndex].satoshis))
      }
    }
    const hidden = read({ ...f, acceptances: {} })
    expect(hidden.continuity).toBe('incomplete')
    expect(hidden.history).toEqual(report.history)
    expect(hidden.checks.map(s => s.acceptance)).toEqual(['undisclosed', 'not-required', 'not-required', 'undisclosed', 'not-required'])
  })

  it('checks both issuer coins before confirming a direct issue and its origin', async () => {
    const f = await fundedIssue(local, [2, 25])
    const trial = sandbox()
    try {
      const writer = trial.open()
      const { key } = writer.reserve(f.draft)
      await writer.sign(key, f.release)
      const { raw, assetId } = writer.restore(key).signed!
      const pins = { ...f.trust, assetId }
      for (const host of [f.host, f.recipient]) {
        expect(host.prompts[0].fundingInputs?.map(s => s.satoshis)).toEqual([2, 25])
        expect(host.prompts[0]).toMatchObject({ feeSatoshis: 3, changeSatoshis: 23 })
      }
      await expect(confirmDirectIssue(raw, pins, f.receipts, f.wallet)).rejects.toThrow('missing-funding-parent')
      const signature = await confirmDirectIssue(raw, pins, f.receipts, f.wallet, f.parents)
      expect(() => verifyDirectIssueOrigin(raw, pins, signature)).toThrow('missing-funding-parent')
      expect(verifyDirectIssueOrigin(raw, pins, signature, f.parents)).toBe(assetId)
    } finally {
      trial.dispose()
    }
  })

  it('requires independent terms and actual funding parents, even with valid receipts', () => {
    const sample = load()
    const other = { ...sample.trust, issuer: sample.trust.publisher }
    expect(read({ ...sample, trust: other })).toMatchObject({ history: [], refusal: 'wrong-issuer' })
    const missing = read({ ...sample, fundingTransactions: {} })
    expect(missing).toMatchObject({ continuity: 'incomplete', refusal: 'missing-funding-parent' })
    expect(missing.history).toHaveLength(1)
    const parent = Object.keys(sample.fundingTransactions)[0]
    expect(read({ ...sample, fundingTransactions: { [parent]: sample.transactions[0] } }))
      .toMatchObject({ continuity: 'broken', refusal: 'wrong-funding-parent' })
    delete sample.trust.feeTerms['wallet-3']
    const unpriced = read(sample)
    expect(unpriced).toMatchObject({ continuity: 'incomplete', refusal: 'missing-fee-terms' })
    expect(unpriced.history).toHaveLength(3)
    expect(unpriced.checks.at(-1)?.spent).toBe(unpriced.history.at(-1)?.recordId)
  })

  it('refuses a bad signature on any input, including a fee coin after the passport', () => {
    const f = load()
    for (const index of [0, 1, 2]) {
      const tx = Transaction.fromHex(f.transactions[3])
      const inputs = tx.inputs.map((input, i) => i === index ? { ...input, unlockingScript: new UnlockingScript() } : input)
      const result = read({ ...f, transactions: [...f.transactions.slice(0, 3), new Transaction(1, inputs, tx.outputs).toHex()] })
      expect(result).toMatchObject({ continuity: 'broken', refusal: 'bad-spend' })
      expect(result.history).toHaveLength(3)
      expect(result.checks[3].spent).toBeUndefined()
    }
  })

  it('prices both serialisations, preserves a one-satoshi return and charges any remainder against the ceiling', async () => {
    const { funding, effect, body, trust } = await fundedIssue()
    const current = trust.feeTerms[body.requestId]
    const terms = { ...current, miningFee: { satoshis: 40, bytes: 1000 } }
    const build = (satoshis: number, limit = 100) => fundLayout(effect, undefined, [{
      tx: new Transaction(1, [], [{ ...funding.tx.outputs[0], satoshis }]), index: 0,
    }], terms, limit)
    const { tx, price: quote } = build(100)
    const estimate = new Transaction(1, [{
      ...tx.inputs[0], unlockingScript: UnlockingScript.fromBinary(Array(108).fill(0)),
    }], [effect])
    const noChange = await new SatoshisPerKilobyte(40).computeFee(estimate)
    expect(quote.feeSatoshis).toBeGreaterThan(noChange)
    expect(build(quote.feeSatoshis + 2).price.changeSatoshis).toBe(1)
    expect(build(quote.feeSatoshis + 1).price).toMatchObject({ changeSatoshis: 0, feeSatoshis: quote.feeSatoshis })
    expect(build(noChange + 1).tx.outputs).toHaveLength(1)
    expect(() => build(noChange)).toThrow('insufficient-funding')
    expect(() => build(100, 1)).toThrow('wrong-funding-terms')
    expect(() => fundLayout(effect, undefined, [funding], { ...terms, miningFee: { satoshis: 100, bytes: 1000 } }, 100))
      .toThrow('fee-limit')
    for (const bytes of [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => fundLayout(effect, undefined, [funding], { ...terms, miningFee: { satoshis: 1, bytes } }, 100))
        .toThrow('bad-fee-rate')
    }
  })

  it('rejects repeated, protected and oversize funding sources before calling the wallet', async () => {
    const { issue, history } = await fundedJourney()
    const { funding, effect, body, trust } = issue
    const price = trust.feeTerms[body.requestId]
    const fund = (coins: { tx: Transaction, index: number }[]) => fundLayout(effect, undefined, coins, price, 100)
    expect(() => fund([])).toThrow('missing-fee-input')
    expect(() => fund([funding, funding])).toThrow('reused-input')
    expect(() => fund([funding, { tx: history[0], index: 0 }])).toThrow('not-ordinary-funding')
    const tx = new Transaction(1, [], [{ ...funding.tx.outputs[0], satoshis: 21e14 }])
    expect(() => fund([funding, { tx, index: 0 }])).toThrow('bad-funding')
  })

  it('requires a passport at input zero even when an ordinary coin carries one satoshi', async () => {
    const f = await fundedJourney()
    const { body, coins } = await f.prepare(1)
    const tx = new Transaction(1, [], [{ ...coins[0].tx.outputs[0], satoshis: 1 }])
    const changed = await envelope({ ...body, previous: tx.id('hex') + ':0' }, receiver)
    const effect = { satoshis: 1, lockingScript: recordScript(changed) }
    expect(() => fundLayout(effect, { tx, index: 0, assetId: f.trust.assetId }, coins,
      f.trust.feeTerms[body.requestId], 100)).toThrow('unexpected-spend')
  })

  it.each(['redirect', 'shuffle', 'suppress', 'extra', 'fee', 'wrong-scope'] as const)(
    'refuses a signed alternative and retains the preceding record for %s', async fault => {
      const flow = await fundedJourney()
      const { draft, coins } = await flow.prepare(1)
      const { assetId, derivationPrefix, derivationSuffix, senderIdentityKey } = flow.issue.custody
      const key = new CachedKeyDeriver(receiver).derivePrivateKey(
        colorProtocolID(assetId, derivationPrefix, derivationSuffix), COLOR_KEY_ID, senderIdentityKey)
      const tx = Transaction.fromHex(draft.unsigned)
      const outputs = [...tx.outputs]
      if (fault === 'redirect') outputs[1] = { ...outputs[1], lockingScript: coins[0].tx.outputs[0].lockingScript }
      if (fault === 'shuffle') outputs.reverse()
      if (fault === 'suppress') outputs.pop()
      if (fault === 'extra') outputs.push({ ...outputs[1], satoshis: 1 })
      if (fault === 'fee') outputs[1] = { ...outputs[1], satoshis: outputs[1].satoshis! - 1 }
      const changed = new Transaction(1, [
        { ...tx.inputs[0], sourceTransaction: flow.issue.tx, unlockingScriptTemplate: new OneColor().unlock(key, 'all', false) },
        { ...tx.inputs[1], sourceTransaction: coins[0].tx,
          unlockingScriptTemplate: new P2PKH().unlock(receiverSpend, 'all', fault === 'wrong-scope') },
      ], outputs)
      const reason = fault === 'shuffle' ? 'wrong-output-order' : fault === 'wrong-scope' ? 'bad-spend' : 'unexpected-change'
      if (fault !== 'wrong-scope') expect(() => inspect({ ...draft, unsigned: unsignedLayout(changed) })).toThrow(reason)
      await changed.sign()
      const result = readHistory([...draft.history, changed.toHex()], draft.trust, generalItem, new Map(draft.acceptances))
      expect(result).toMatchObject({ refusal: reason, continuity: 'broken' })
      expect(result.history).toHaveLength(1)
      if (fault !== 'wrong-scope') expect(result.checks[1].spent).toBe(result.history[0].recordId)
    })

  it('binds every funding input, its position and the change output to the private acceptance', () => {
    const f = load()
    const tx = Transaction.fromHex(f.transactions[3])
    const draft: Draft = { trust: { ...f.trust, fundingTransactions: f.fundingTransactions }, history: f.transactions.slice(0, 3),
      acceptances: Object.entries(f.acceptances), unsigned: unsignedLayout(tx), custody: null }
    expect(inspect(draft).acceptance).toBe('verified')
    const [unit, left, right] = tx.inputs
    const changed = (inputs: typeof tx.inputs) => inspect({ ...draft, unsigned: unsignedLayout(new Transaction(1, inputs, tx.outputs)) })
    expect(() => changed([unit, right, left])).toThrow('bad-acceptance')
    expect(() => changed([right, unit, left])).toThrow('wrong-predecessor')
    expect(() => changed([unit, left, left])).toThrow('reused-input')
    expect(() => changed([unit, left, { ...right, sourceOutputIndex: 1 }])).toThrow('reused-input')
    expect(() => changed([unit, { ...right, sourceOutputIndex: 7 }, left])).toThrow('not-ordinary-funding')
    const alternative = f.trust.feeTerms['wallet-2'].changeScript
    f.trust.feeTerms['wallet-3'].changeScript = alternative
    const outputs = [tx.outputs[0], { ...tx.outputs[1], lockingScript: LockingScript.fromHex(alternative) }]
    expect(() => inspect({ ...draft, unsigned: unsignedLayout(new Transaction(1, tx.inputs, outputs)) })).toThrow('bad-acceptance')
  })
})

describe('withdrawal, reservation and recovery', () => {
  it.each(['network', 'layout', 'rate', 'withdrawal'] as const)('rechecks %s after the prompt before signing', async fault => {
    const f = await fundedJourney()
    const { sender, release, spending } = await f.prepare(1)
    sender.duringPrompt = () => {
      if (fault === 'network') sender.network = 'mainnet'
      if (fault === 'layout') sender.facts.reservedLayout = f.issue.draft.unsigned
      if (fault === 'rate') sender.facts.trust.feeTerms!['wallet-1'].miningFee.satoshis = 2
      if (fault === 'withdrawal') sender.available = false
    }
    await expect(release()).rejects.toThrow(/wrong-network|review-changed|unexpected-change|evidence-unavailable/)
    expect(spending.counts.signatures).toBe(0)
    expect(f.fundingSignatures).toHaveLength(0)
  })

  it('reserves all coins across passports and releases them only on cancellation before signing', async () => {
    const f = await fundedJourney()
    const { draft, coins } = await f.prepare(1)
    const other = await issueTerms({ format: FUNDED_FORMAT, passportId: 'other', fundingSatoshis: 500 })
    const terms = f.trust.feeTerms['wallet-0']
    const effect = { lockingScript: recordScript(await envelope(other.body)), satoshis: 1 }
    const alternate: Draft = {
      trust: { ...other.trust, feeTerms: { 'wallet-0': terms }, fundingTransactions: f.parents },
      unsigned: fundLayout(effect, undefined, [other.funding, ...coins], terms, 100).tx.toHex(),
      history: [], acceptances: [], custody: other.first.custody,
    }
    const trial = sandbox()
    try {
      const first = trial.open()
      const second = trial.open('other')
      const { key } = first.reserve(draft)
      expect(() => second.reserve(alternate)).toThrow('input-or-nonce-reserved')
      expect(second.requests()).toEqual([])
      first.cancel(key)
      expect(second.reserve(alternate).created).toBe(true)
      expect(() => first.cancel(key)).toThrow('cannot-cancel')
    } finally {
      trial.dispose()
    }
  })

  it('recovers the exact multi-input transfer after a lost reply and hands it to one network sender', async () => {
    const f = await fundedJourney()
    for (const i of [1, 2] as const) {
      const step = await f.prepare(i)
      await step.receive(await step.release())
    }
    const { draft, release, sender, body } = await f.prepare(3)
    const trial = sandbox()
    try {
      trial.clock.time = sender.time
      const writer = trial.open()
      const { key } = writer.reserve(draft)
      const point = body.previous!
      writer.observe(key, point, { a: reply(point, sender.time), b: 'offline' })
      let copy = ''
      const signer = vi.fn(async (layout: string) => {
        expect(layout).toBe(draft.unsigned)
        copy = await release()
        throw new Error('Lost reply')
      })
      await expect(writer.sign(key, signer)).rejects.toThrow('Lost reply')
      trial.stop(writer)
      const resume = trial.open()
      expect(resume.status(key).phase).toBe('signing')
      expect(() => resume.cancel(key)).toThrow('cannot-cancel')
      await expect(resume.sign(key, signer)).rejects.toThrow('signing-unavailable')
      expect(signer).toHaveBeenCalledTimes(1)
      const signed = Transaction.fromAtomicBEEF(Utils.toArray(copy, 'hex'))
      const wrong = new Transaction(1, signed.inputs, [...signed.outputs].reverse())
      expect(() => resume.recover(key, Utils.toHex(wrong.toAtomicBEEF()))).toThrow('review-changed')
      const inputs = signed.inputs.map((input, i) => i === 2 ? { ...input, unlockingScript: new UnlockingScript() } : input)
      expect(() => resume.recover(key, Utils.toHex(new Transaction(1, inputs, signed.outputs).toAtomicBEEF()))).toThrow('bad-spend')
      expect(resume.recover(key, copy)).toBe(signed.id('hex'))
      expect(resume.recover(key, copy)).toBe(signed.id('hex'))
      expect(() => trial.open('other').begin(key, 'network')).toThrow('delivery-unavailable')
      const send = resume.begin(key, 'network')
      expect(send.raw).toBe(signed.toHex())
      expect(send.atomicBeef).toBe(copy)
      expect(() => resume.begin(key, 'network')).toThrow('already-requested')
      resume.answer(key, send.ticket, 'missing')
      const retry = resume.begin(key, 'network')
      expect(retry.raw).toBe(send.raw)
      resume.answer(key, retry.ticket, 'seen')
      expect(() => resume.begin(key, 'network')).toThrow('network-state')
      expect(f.fundingSignatures.filter(layout => layout === draft.unsigned)).toHaveLength(1)
    } finally {
      trial.dispose()
    }
  })
})
