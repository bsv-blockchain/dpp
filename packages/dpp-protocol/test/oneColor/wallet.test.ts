import { assetBasket, assetTag, ColorPlan, ISSUE } from '@bsv/color-permission-module'
import { LockingScript, PrivateKey, ProtoWallet, Transaction } from '@bsv/sdk'
import { decodeStrictCbor, encodeStrictCbor, OneColor } from '@bsv/templates'
import { describe, expect, it } from 'vitest'
import { generalItem } from '../../experimental/oneColor/general.js'
import { readHistory } from '../../experimental/oneColor/reader.js'
import { isMap, PROCESSOR } from '../../experimental/oneColor/record.js'
import { signReplacementAction } from '../../experimental/oneColor/signReplacement.js'
import { acceptOffer, fundIssue, reviewWalletAction, unsignedLayout } from '../../experimental/oneColor/walletReview.js'
import {
  accepted, envelope, identity, issuer, receiver, receiverSpend, recordScript, proposedSpend, senderSpend, sourceOf,
} from './bicycle.js'
import { replacement } from './replacement.js'
import { Admission, local, TestHost, testWallet, web } from './walletHarness.js'
import { destination, issueFixture, journey, runWalletTrial } from './walletJourney.js'

describe('BRC-207 General passport permissions', () => {
  it.each([web, local])('hands over, holds, releases and retires from %s', async origin => {
    const report = await runWalletTrial(origin)
    const { sender, recipient } = report
    expect(report.signaturesBeforeAcceptance).toBe(0)
    expect([report.settlement, report.spendability]).toEqual(['unknown', 'unknown'])
    expect(report.refusal).toBeUndefined()
    expect(report.continuity).toBe('verified')
    expect(report.steps.at(-1)?.status).toBe('archived')
    expect(sender.reviews.map(p => p.approval)).toEqual(['fund-issue', 'receive', 'transfer'])
    expect(recipient.reviews.map(p => p.approval)).toEqual(['accept-offer', 'receive', 'hold', 'release', 'retire-and-burn'])
    expect(recipient.reviews.every(p => p.originator === origin)).toBe(true)
    expect(recipient.reviews.at(-1)).toMatchObject({
      operation: 'RETIRE', irreversibleBurn: true, statusAfter: 'archived',
      feeSatoshis: 100, changeSatoshis: 100, dataAccess: 'public-only',
    })
    expect(recipient.counts).toEqual({ credits: 1, signatures: 3, releases: 3 })
    expect(sender.counts).toEqual({ credits: 1, signatures: 1, releases: 1 })
  })
})

describe('consent before funding, receipt or signature', () => {
  it('keeps the issue ID unknown until funding and withholds a declined signature', async () => {
    const f = await issueFixture()
    f.host.answer = 'decline'
    let signed = false
    await expect(f.fund(() => {
      signed = true
      return f.sign()
    })).rejects.toThrow('declined')
    expect(signed).toBe(false)
    expect(f.host.prompts[0]).toMatchObject({ approval: 'fund-issue', assetId: '', controllerBefore: null })
    expect(readHistory([f.unsigned], f.trust, generalItem).refusal).toBe('bad-spend')
  })

  it('requires the actual ISSUE derivation before funding', async () => {
    const f = await issueFixture()
    await expect(fundIssue(f.host, new ProtoWallet(issuer), f.request, f.unsigned,
      { ...f.first.custody, derivationSuffix: 'different' }, f.sign)).rejects.toThrow('uncontrolled-destination')
    expect(f.host.prompts).toHaveLength(0)
  })

  it('checks the actual signed transaction returned by the funding wallet', async () => {
    const f = await issueFixture()
    await expect(f.fund(async () => {
      f.tx.outputs[0].satoshis = 499
      return f.sign()
    })).rejects.toThrow('review-changed')
  })

  it('retains the built-in protected deployment limitation', async () => {
    const { tx, senderWallet } = await journey()
    await expect(senderWallet.client.createAction({
      description: 'Proposed deployment',
      labels: ColorPlan.toLabels({
        version: 1, assets: [ISSUE], ownedOutputs: [], operations: [{ assetId: ISSUE, operation: 'deploy-fixed' }],
        inputPositions: [], changePositions: [], sighashTypes: [],
      }),
      outputs: [{ lockingScript: tx.outputs[0].lockingScript.toHex(), satoshis: 500, outputDescription: 'Deployment' }],
      options: { randomizeOutputs: false, signAndProcess: false },
    })).rejects.toThrow(/built outside this module/)
    expect(senderWallet.counts.signatures).toBe(0)
  })

  it.each(['recipient', 'sender', 'expiry', 'authority', 'provider'] as const)(
    'withholds the spend after a refusal or change involving %s', async kind => {
      const f = await journey()
      const tx = await (await f.transferOffer()).create()
      if (kind === 'recipient') {
        f.recipientHost.answer = 'decline'
        await expect(tx.accept()).rejects.toThrow('declined')
      } else {
        await tx.accept()
        if (kind === 'sender') f.host.answer = 'decline'
        if (kind === 'expiry') f.host.duringPrompt = () => { f.host.time = '2026-12-19T10:10:00.000Z' }
        if (kind === 'authority') f.host.duringPrompt = () => { f.host.available = false }
        if (kind === 'provider') f.host.duringPrompt = () => { f.provider.live = false }
      }
      const reason = {
        recipient: 'missing-acceptance', sender: 'declined', expiry: 'outside-window',
        authority: 'evidence-unavailable', provider: 'unconfirmed-output',
      }
      await expect(tx.release()).rejects.toThrow(reason[kind])
      expect(f.senderWallet.counts).toEqual({ signatures: 0, releases: 0, credits: 1 })
      expect(f.host.prompts.filter(p => p.operation === 'TRANSFER')).toHaveLength(kind === 'recipient' ? 0 : 1)
    })

  it('obtains fresh approval after cancelling a declined action, then signs once', async () => {
    const f = await journey()
    const offer = await f.transferOffer()
    const tx = await offer.create()
    await tx.accept()
    f.host.answer = 'decline'
    await expect(tx.release()).rejects.toThrow('declined')
    await expect(tx.release()).rejects.toThrow(/reference/)
    f.host.answer = undefined
    const retry = await offer.create()
    expect(retry.unsigned).toBe(tx.unsigned)
    await retry.release()
    await expect(retry.release()).rejects.toThrow()
    expect(f.host.prompts.filter(p => p.approval === 'transfer')).toHaveLength(2)
    expect(f.senderWallet.counts).toEqual({ signatures: 1, releases: 1, credits: 1 })
  })

  it('will not accept for the wrong receiving key or controller', async () => {
    const f = await journey()
    const { unsigned } = await (await f.transferOffer()).create()
    const request = { assetId: f.assetId, requestId: 'wallet-1', originator: web }
    await expect(acceptOffer(f.recipientHost, new ProtoWallet(receiver), request, unsigned, {
      ...f.next.custody, derivationSuffix: 'wrong',
    })).rejects.toThrow('uncontrolled-destination')
    await expect(acceptOffer(f.recipientHost, new ProtoWallet(issuer), request, unsigned, f.next.custody))
      .rejects.toThrow('wrong-wallet')
    expect(f.recipientHost.prompts).toHaveLength(0)
  })

  it('refuses a private acceptance made for a different layout', async () => {
    const f = await journey()
    const offer = await f.transferOffer()
    const tx = await offer.create()
    await tx.accept()
    await f.senderWallet.client.abortAction({ reference: tx.reference })
    // A change output reduces the actual fee, still within both ceilings.
    offer.args.outputs!.push({ lockingScript: f.first.script, satoshis: 1, outputDescription: 'Additional change' })
    const changed = await offer.create()
    expect(changed.unsigned).not.toEqual(tx.unsigned)
    await expect(changed.release()).rejects.toThrow('bad-acceptance')
    expect(f.senderWallet.counts.signatures).toBe(0)
  })

  it('rejects a signature scope that does not commit to every output', async () => {
    const f = await journey()
    const offer = await f.transferOffer()
    offer.plan.sighashTypes = [{ outpoint: offer.args.inputs![0].outpoint, sighashType: 0x42 }]
    offer.args.labels = ColorPlan.toLabels(offer.plan)
    const tx = await offer.create()
    await tx.accept()
    await expect(tx.release()).rejects.toThrow('unsafe-signature')
    expect(f.senderWallet.counts.signatures).toBe(0)
  })
})

describe('receiving and retaining one unit', () => {
  it.each(['no requirement', 'unknown handler', 'mismatched version', 'unknown version', 'parameters'] as const)(
    'rejects a real deployment with %s before credit', async problem => {
      const seed = await issueFixture()
      const token = OneColor.decode(seed.tx.outputs[0].lockingScript)
      const original = decodeStrictCbor(token.payload!)
      if (!isMap(original)) throw new Error('Expected the deployment map')
      const payload = { ...original }
      if (problem === 'no requirement') delete payload.req
      else payload.req = {
        [problem === 'unknown handler' ? 'https://unknown.example/profile' : PROCESSOR]: {
          version: problem === 'mismatched version' ? 2 : problem === 'unknown version' ? 8 : 1,
          params: problem === 'parameters' ? {} : null,
        },
      }
      const changed = proposedSpend({ tx: seed.tx.inputs[0].sourceTransaction!, index: 0 }, senderSpend, [{
        satoshis: 500, lockingScript: new OneColor().lock(null, 1n, token.restPubKeyHash!, encodeStrictCbor(payload)),
      }])
      await changed.sign()
      seed.host.facts.trust.assetId = changed.id('hex') + '_0'
      const wallet = testWallet(issuer, new Admission(changed), seed.host)
      await expect(wallet.receive(changed, seed.first.custody)).rejects.toThrow(/profile|processor/i)
      expect(wallet.counts.credits).toBe(0)
      expect(seed.host.prompts).toHaveLength(0)
    })

  it('requires current membership separately from deployment admission', async () => {
    const f = await journey()
    f.provider.live = false
    await expect(f.senderWallet.receive(f.tx, f.first.custody)).rejects.toThrow('unconfirmed-output')
    expect(f.senderWallet.counts.credits).toBe(0)
    f.provider.live = true
    await f.senderWallet.receive(f.tx, f.first.custody)
    expect(f.senderWallet.counts.credits).toBe(1)
  })

  it('cannot credit a valid transfer without the independent decision or matching custody', async () => {
    const f = await journey()
    const offer = await (await f.transferOffer()).create()
    await offer.accept()
    const transferred = await offer.release()
    await expect(f.recipient.receive(transferred, {
      ...f.next.custody, derivationSuffix: 'unknown',
    })).rejects.toThrow(/key|custody|own/i)
    f.recipientHost.facts.acceptances = new Map()
    await expect(f.recipient.receive(transferred, f.next.custody)).rejects.toThrow('incomplete-history')
    expect(f.recipient.counts.credits).toBe(0)
    f.recipientHost.facts.acceptances = new Map(f.receipts)
    // Delayed delivery is different from newly signing an expired offer.
    f.recipientHost.time = '2026-12-21T10:00:00.000Z'
    await f.recipient.receive(transferred, f.next.custody)
    expect(f.recipient.counts.credits).toBe(1)
  })

  it('rejects a handover which drops the passport but carries the unit', async () => {
    const f = await journey()
    const offer = await f.transferOffer()
    offer.args.outputs![0].lockingScript = OneColor.lockRemainder(f.assetId, 1n,
      LockingScript.fromHex(f.next.script)).toHex()
    await expect(offer.create()).rejects.toThrow('invalid-passport-record')
    expect(f.senderWallet.counts.signatures).toBe(0)
  })

  it('does not let an application pass a movement of custody off as an update', async () => {
    const f = await journey()
    await f.transferOffer()
    const disguised = await f.prepare(1, { op: 'UPDATE', status: 'inactive',
      event: { eventFormat: 'dpp-event@1', changeReason: 'hold', scope: 'transfer-and-retirement' } })
    const action = await disguised.create()
    await expect(action.release()).rejects.toThrow('wrong-controller')
    expect(f.senderWallet.counts.signatures).toBe(0)
  })

  it('rejects an unknown product edition even with a valid processing profile', async () => {
    const f = await journey()
    await f.transferOffer()
    const changed = await f.prepare(1, { profile: 'general@99' })
    await expect((await changed.create()).release()).rejects.toThrow('untrusted-edition')
    expect(f.senderWallet.counts.signatures).toBe(0)
  })
})

async function transferred(origin = web) {
  const f = await journey(origin)
  const offer = await (await f.transferOffer()).create()
  await offer.accept()
  const signed = await offer.release()
  await f.recipient.receive(signed, f.next.custody)
  f.recipientHost.facts.history = [...f.history]
  return f
}

describe('holder control and issuer closure authority', () => {
  it('refuses a burn that pays the remaining satoshis back but omits the signed receipt', async () => {
    const f = await transferred()
    const burn = await f.prepare(4)
    burn.args.outputs!.shift()
    await expect((await burn.create()).release()).rejects.toThrow('unexpected-spend')
    expect(f.recipient.counts.signatures).toBe(0)
  })

  it('will not treat a transfer approval as consent to an irreversible burn', async () => {
    const f = await transferred()
    f.recipientHost.answer = 'transfer'
    const burn = await f.prepare(4)
    await expect((await burn.create()).release()).rejects.toThrow('declined')
    expect(f.recipient.counts.signatures).toBe(0)
    expect(f.recipientHost.prompts.at(-1)).toMatchObject({
      approval: 'retire-and-burn', actor: f.pins.issuer, controllerBefore: f.recipientHost.prompts[0].controllerAfter,
      controllerAfter: null, irreversibleBurn: true,
    })
  })

  it('will not retire while a hold remains, even if the issuer approved retirement', async () => {
    const f = await transferred()
    const hold = await f.prepare(2)
    await (await hold.create()).release()
    f.recipientHost.facts.history = [...f.history]
    const burn = await f.prepare(4)
    await expect((await burn.create()).release()).rejects.toThrow('outstanding-hold')
    expect(f.recipient.counts.signatures).toBe(1)
    expect(f.recipientHost.prompts.at(-1)?.approval).toBe('hold')
  })

  it('will not let the holder replace issuer authorisation for retirement', async () => {
    const f = await transferred()
    const burn = await f.prepare(4, { actor: f.recipientHost.prompts[0].controllerAfter! })
    await expect((await burn.create()).release()).rejects.toThrow('unauthorised-actor')
    expect(f.recipient.counts.signatures).toBe(0)
  })
})

describe('permission boundaries', () => {
  it('excludes a protected output from ordinary payment funding even without a colour request', async () => {
    const f = await journey()
    const { args } = await f.transferOffer()
    await expect(f.senderWallet.client.createAction({
      description: 'Pay for goods', inputs: args.inputs, inputBEEF: args.inputBEEF,
      outputs: [{ satoshis: 400, lockingScript: f.first.script, outputDescription: 'Payment' }],
      options: { signAndProcess: false, randomizeOutputs: false, noSend: true },
    })).rejects.toThrow('protected-funding')
    expect(f.senderWallet.counts.signatures).toBe(0)
    expect(f.host.prompts.map(p => p.approval)).toEqual(['fund-issue', 'receive'])
  })

  it('refuses to create a managed action without its DPP request ID', async () => {
    const f = await journey()
    const offer = await f.transferOffer()
    delete offer.plan.profileData
    offer.args.labels = ColorPlan.toLabels(offer.plan)
    await expect(offer.create()).rejects.toThrow('invalid-passport-plan')
    expect(f.senderWallet.counts.signatures).toBe(0)
  })

  it('will not let another origin use the pending wallet action', async () => {
    const f = await journey()
    const action = await (await f.transferOffer()).create()
    await action.accept()
    await expect(f.senderWallet.other.signAction({ reference: action.reference, spends: {}, options: { noSend: true } }))
      .rejects.toThrow(/originator/)
    expect(f.senderWallet.counts.signatures).toBe(0)
    await action.release()
    expect(f.senderWallet.counts.signatures).toBe(1)
  })

  it('allows a specific balance disclosure without granting wallet access or a spend', async () => {
    const { senderWallet, tx, first, assetId, host } = await journey()
    await senderWallet.receive(tx, first.custody)
    const args = { basket: 'p color balance ' + assetTag(assetId), seekPermission: false }
    await expect(senderWallet.client.listOutputs(args)).rejects.toThrow(/declin/i)
    host.discloseBalance = async (app, asset) => app === web && asset === assetId
    await expect(senderWallet.client.listOutputs(args)).resolves.toEqual({ totalOutputs: 1, outputs: [] })
    await expect(senderWallet.client.listOutputs({ basket: 'p color assets' })).rejects.toThrow('unsupported-wallet-request')
    await expect(senderWallet.client.listOutputs({ basket: assetBasket(assetId, 'value'), includeCustomInstructions: true }))
      .rejects.toThrow('unsupported-wallet-request')
    host.discloseBalance = undefined
    await expect(senderWallet.client.listOutputs(args)).rejects.toThrow(/declin/i)
    expect(senderWallet.counts.signatures).toBe(0)
  })

  it('withholds a substituted result even after the signer acted', async () => {
    const f = await journey()
    const offer = await (await f.transferOffer()).create()
    await offer.accept()
    f.senderWallet.faults.changeResult = tx => new Transaction(tx.version, tx.inputs,
      tx.outputs.map(o => ({ ...o, satoshis: o.satoshis! - 1 })))
    await expect(offer.release()).rejects.toThrow(/review-changed|authori[sz]ed|output|transaction/i)
    expect(f.history).toHaveLength(1)
    expect(f.senderWallet.counts.signatures).toBe(1)
    expect(f.recipient.counts.credits).toBe(0)
  })
})

describe('onward transfer controlled by the new holder', () => {
  it('can send to a third wallet when the original application is absent', async () => {
    const f = await transferred(local)
    f.host.available = false
    const finalKey = PrivateKey.fromHex('23'.repeat(32))
    const finalId = identity(finalKey)
    const final = await destination(f.assetId, finalId, receiver)
    const trust = f.recipientHost.facts.trust
    trust.destinations = { ...trust.destinations, [finalId]: final.script }
    const newHost = new TestHost({
      trust: structuredClone(trust), history: [...f.history], acceptances: new Map(f.receipts),
    }, '2026-12-19T11:03:00.000Z', local)
    const third = testWallet(finalKey, f.provider, newHost, local)
    const request = await f.prepare(2, { op: 'TRANSFER', controller: finalId, destinationScript: final.script, status: 'active' })
    const pending = await request.create()
    await pending.accept(newHost, finalKey, final.custody)
    const signed = await pending.release()
    await third.receive(signed, final.custody)
    const result = readHistory(f.history, newHost.facts.trust, generalItem, newHost.facts.acceptances)
    expect(result.continuity).toBe('verified')
    expect(result.history.map(s => s.body.controller)).toEqual([identity(issuer), identity(receiver), finalId])
    expect(f.recipientHost.prompts.at(-1)).toMatchObject({
      approval: 'transfer', originator: local, actor: identity(receiver), actorRole: 'controller', controllerAfter: finalId,
    })
    expect(newHost.prompts.map(p => p.approval)).toEqual(['accept-offer', 'receive'])
    expect(third.counts.credits).toBe(1)
    expect(f.senderWallet.counts.signatures).toBe(1)
  })
})

describe('replacement evidence at the wallet review', () => {
  it('requires the matching closure before onward use and refuses an already observed spend', async () => {
    const pair = await replacement()
    const { issue, evidence, trust } = pair
    const { body } = await signReplacementAction(pair, generalItem, {
      op: 'TRANSFER', recipient: identity(issuer), fee: 100,
      requestId: 'transfer-04', nonce: 'ab'.repeat(32),
      timestamp: '2026-12-19T12:00:00.000Z', expiresAt: '2026-12-19T12:10:00.000Z',
    }, new ProtoWallet(receiver))
    const record = await envelope(body, receiver)
    const tx = proposedSpend(issue, receiverSpend, [{ satoshis: body.carrierSatoshis, lockingScript: recordScript(record) }])
    const layout = unsignedLayout(tx)
    const proof = await accepted(tx, sourceOf(issue).satoshis, body, issuer)
    const host = new TestHost({
      trust: trust.successor, history: evidence.successor, acceptances: new Map([[body.requestId, proof]]),
    }, '2026-12-19T12:05:00.000Z')
    const request = { originator: web, assetId: trust.successor.assetId, requestId: body.requestId }
    const inspect = () => reviewWalletAction(host, request, identity(receiver), 'spend', layout)
    await expect(inspect()).rejects.toThrow('replacement-evidence-required')
    host.facts.replacement = {
      source: trust.source, transactions: evidence.source.slice(0, 2), approval: evidence.approval, observations: [],
    }
    await expect(inspect()).rejects.toThrow('missing-closure')
    host.facts.replacement.transactions = evidence.source
    expect((await inspect()).review.replacementClosure).toBe(sourceOf(pair.close).outpoint)
    await tx.sign()
    host.facts.replacement.observations = [{
      trust, evidence: { ...evidence, successor: [...evidence.successor, tx.toHex()] },
    }]
    await expect(inspect()).rejects.toThrow('observed-spend')
  })
})
