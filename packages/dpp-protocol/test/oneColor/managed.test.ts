import { readFileSync } from 'node:fs'
import { ProtoWallet, Transaction } from '@bsv/sdk'
import { describe, expect, it, vi } from 'vitest'
import { readGeneralPassport, verifyDirectIssueOrigin } from '../../oneColor/index.js'
import { type Body, DIRECT_FORMAT, directRequirements, MANAGED_FORMAT } from '../../oneColor/record.js'
import { signDirectIssue, signManagedIssue } from '../../experimental/oneColor/directIssue.js'
import {
  signGeneralDecision, signManagedInstruction, type Decision, type ManagedInstruction,
} from '../../experimental/oneColor/issuerUpdate.js'
import { acceptOffer, reviewWalletAction } from '../../experimental/oneColor/walletReview.js'
import { accepted, identity, issuer, publisher, receiver } from './bicycle.js'
import { directOffer } from './direct.js'
import { custodian, exerciseManaged, instruction, managedDeployment } from './managed.js'
import { sandbox } from './recovery.js'
import { refuse } from './refuseUpdate.js'
import { local, web } from './walletHarness.js'
import { time } from './walletJourney.js'

const operator = identity(custodian)
const controller = identity(receiver)
const exit = 'profile:managed-exit'
type Flow = Awaited<ReturnType<typeof managedDeployment>>
const proposeExit = (f: Flow): ManagedInstruction => ({
  ...instruction(f.history.length, f.current().recordId), changeReason: exit,
})

describe('managed General custody', () => {
  it.each([web, local])('hands over one continuous passport and spends without the custodian from %s', async origin => {
    const { fixture, holder, manager, issuer: sender } = await exerciseManaged(origin)
    expect(fixture).toEqual(JSON.parse(readFileSync(new URL('./managed.json', import.meta.url), 'utf8')))
    const { transactions, trust, acceptances, confirmation } = fixture
    const { assetId, ...offer } = trust
    expect(verifyDirectIssueOrigin(transactions[0], offer, confirmation)).toBe(assetId)
    expect(sender.fundingSignatures).toBe(1)
    expect(sender.reviews.map(r => r.approval)).toEqual(['fund-managed-issue'])
    expect(manager.reviews.map(r => r.approval)).toEqual([
      'accept-managed-issue', 'receive-managed', 'hold', 'release', 'exit-custody',
    ])
    expect(holder.reviews.map(r => r.approval)).toEqual(['accept-exit', 'receive-exit', 'hold'])
    expect(manager.counts).toEqual({ credits: 1, signatures: 3, releases: 3 })
    expect(holder.counts).toEqual({ credits: 1, signatures: 1, releases: 1 })
    expect(sender.reviews[0]).toMatchObject({
      controllerAfter: controller, custodianAfter: operator, layoutDigest: manager.reviews[0].layoutDigest,
    })
    expect(manager.reviews.at(-1)).toMatchObject({
      originator: origin, operation: 'TRANSFER', actorRole: 'controller', actor: controller,
      custodianBefore: operator, custodianAfter: null, controllerBefore: controller, controllerAfter: controller,
      acceptedAt: time(3, '05'), layoutDigest: holder.reviews[0].layoutDigest, reason: exit, dataAccess: 'public-only',
      destinationScript: trust.destinations[controller], feeSatoshis: 100, changeSatoshis: 0,
    })
    const result = readGeneralPassport(transactions, trust, acceptances)
    expect(result).toMatchObject({ continuity: 'verified', access: 'public-only', spendability: 'unknown', settlement: 'unknown' })
    expect(result.checks.map(c => c.acceptance)).toEqual(['verified', 'not-required', 'not-required', 'verified', 'not-required'])
    const [issue, hold, release, transfer, personal] = result.history
    expect(result.history.map(s => s.body.custodian)).toEqual([operator, operator, operator, undefined, undefined])
    expect(result.history.every(s => s.body.controller === controller && s.body.publicJSON === issue.body.publicJSON &&
      s.body.protectedDigest === issue.body.protectedDigest)).toBe(true)
    expect(result.history.slice(1).every(s => s.body.assetId === assetId)).toBe(true)
    expect(hold.holds).toEqual([hold.recordId])
    expect(release.holds).toEqual([])
    expect(transfer.body.previous).toBe(release.recordId)
    expect(transfer.body.destinationScript).not.toBe(release.body.destinationScript)
    expect(personal.body.previous).toBe(transfer.recordId)
    expect(personal.holds).toEqual([personal.recordId])
  })

  it('requires independent custody pins and a custodian receipt before funding', async () => {
    const f = await directOffer(web, undefined, custodian)
    const initial = f.trust.initialHolder!
    const ask = vi.spyOn(f.issuerWallet, 'createSignature')
    for (const key of [controller, identity(issuer), identity(publisher)]) {
      await expect(signManagedIssue({ ...f.trust, initialHolder: { ...initial, custodian: key } },
        f.body, f.issuerWallet, time(0, '02'))).rejects.toThrow('bad-custodian')
    }
    await expect(signDirectIssue(f.trust, f.body, f.issuerWallet, time(0, '02'))).rejects.toThrow('wrong-custody')
    expect(ask).not.toHaveBeenCalled()
    await expect(acceptOffer(f.recipientHost, new ProtoWallet(receiver), f.request, f.unsigned, f.first.custody))
      .rejects.toThrow('wrong-wallet')
    await expect(f.fund()).rejects.toThrow('missing-acceptance')
    const wrong = await accepted(f.tx, f.trust.funding.satoshis, f.body, receiver, time(0, '02'))
    f.host.facts.acceptances = new Map([[f.request.requestId, wrong]])
    await expect(f.fund()).rejects.toThrow('bad-acceptance')
    expect(f.calls()).toBe(0)
    expect(f.host.prompts).toEqual([])
    expect(f.recipientHost.prompts).toEqual([])
  })

  it('requires the same independently pinned controller, custodian and deployment lock on replay', async () => {
    const f = await managedDeployment()
    const start = f.pins.initialHolder!
    for (const [change, reason] of [
      [{ custodian: undefined }, 'wrong-custody'], [{ custodian: identity(issuer) }, 'bad-custodian'],
      [{ controller: identity(publisher) }, 'wrong-controller'], [{ destinationScript: f.personal.script }, 'wrong-destination'],
    ] as const) {
      const pins = { ...f.pins, initialHolder: { ...start, ...change } }
      expect(readGeneralPassport(f.history, pins).refusal).toBe(reason)
      expect(() => verifyDirectIssueOrigin(f.signed, pins, f.confirmation)).toThrow(reason)
    }
    expect(readGeneralPassport(f.history, { ...f.pins, initialHolder: undefined }).refusal).toBe('wrong-custody')
  })

  it('checks the instruction before releasing a controller signature and never grants that role to the custodian', async () => {
    const f = await managedDeployment()
    const input = proposeExit(f)
    const wallet = new ProtoWallet(receiver)
    const ask = vi.spyOn(wallet, 'createSignature')
    for (const [change, reason] of [
      [{ previous: 'other' }, 'wrong-predecessor'], [{ fee: 101 }, 'fee-limit'],
      [{ expiresAt: time(1, '04') }, 'outside-window'], [{ requestId: 'wallet-0' }, 'replayed-request'],
      [{ controller: operator }, 'bad-request'], [{ destinationScript: f.next.script }, 'bad-request'],
    ] as const) {
      await expect(signManagedInstruction(f.history, f.pins, f.receipts, { ...input, ...change }, wallet, time(1, '05')))
        .rejects.toThrow(reason)
    }
    await expect(signManagedInstruction(f.history, f.pins, new Map(), input, wallet, time(1, '05')))
      .rejects.toThrow('incomplete-history')
    for (const script of [f.first.script, f.managed.script]) {
      const destinations = { ...f.pins.destinations, [controller]: script }
      await expect(signManagedInstruction(f.history, { ...f.pins, destinations }, f.receipts, input, wallet, time(1, '05')))
        .rejects.toThrow('wrong-destination')
    }
    expect(ask).not.toHaveBeenCalled()
    for (const key of [custodian, issuer, publisher]) {
      const other = new ProtoWallet(key)
      const signature = vi.spyOn(other, 'createSignature')
      await expect(signManagedInstruction(f.history, f.pins, f.receipts, input, other, time(1, '05')))
        .rejects.toThrow('unauthorised-actor')
      expect(signature).not.toHaveBeenCalled()
    }
  })

  it('rejects a signed custodian spend that exceeds its authority, including an implicit or redirected exit', async () => {
    const f = await managedDeployment()
    const { body } = await f.exit()
    const source = { ...f, next: f.first }
    const reject = (change: Partial<Body>, reason: string, actor = receiver) =>
      refuse(source, { ...body, ...change }, reason, actor, publisher, custodian)
    const { event, ...implicit } = body
    expect(event?.changeReason).toBe(exit)
    await refuse(source, implicit, 'missing-exit-instruction', receiver, publisher, custodian)
    await reject({ actor: operator }, 'unauthorised-actor', custodian)
    await reject({ actor: identity(issuer) }, 'unauthorised-actor', issuer)
    await reject({}, 'bad-actor-signature', custodian)
    await reject({ controller: identity(issuer) }, 'wrong-controller')
    await reject({ destinationScript: f.managed.script }, 'wrong-destination')
    await reject({ custodian: operator }, 'wrong-custody')
    await reject({ event: { ...event!, references: [] } }, 'missing-exit-instruction')
    await refuse(source, { ...implicit, format: DIRECT_FORMAT, req: directRequirements },
      'format-changed', receiver, publisher, custodian)
    await reject({ op: 'UPDATE', event: { eventFormat: 'dpp-event@1', changeReason: 'hold' } }, 'wrong-custody')
    await reject({ op: 'UPDATE', custodian: identity(issuer) }, 'wrong-custody')
    await reject({
      op: 'UPDATE', custodian: operator, destinationScript: f.managed.script,
      event: { eventFormat: 'dpp-event@1', changeReason: 'hold', references: [
        { purpose: 'approval', representation: 'dpp-replacement@1', digest: '00'.repeat(32) },
      ] },
    }, 'unsupported-managed-action')
    await reject({ feeLimitSatoshis: 99, carrierSatoshis: body.carrierSatoshis + 2 }, 'wrong-managed-fee')
    await reject({
      op: 'RETIRE', status: 'archived', actor: identity(issuer), units: 0, carrierSatoshis: 0, destinationScript: '',
      custodian: operator, event: { eventFormat: 'dpp-event@1', changeReason: 'profile:voluntary-closure' },
    }, 'unsupported-managed-action', issuer)
  })

  it('keeps voluntary holds, issuer findings and review holds independent throughout custody', async () => {
    const f = await managedDeployment()
    const { body: exitTemplate } = await signManagedInstruction(
      f.history, f.pins, f.receipts, proposeExit(f), new ProtoWallet(receiver), time(1, '05'),
    )
    const decision = async (decision: Decision) => {
      const i = f.history.length
      const proposal = await signGeneralDecision(f.history, f.pins, f.receipts,
        { ...instruction(i, f.current().recordId), ...decision }, f.issuerWallet, time(i, '01'))
      await (await f.prepareSigned(proposal)).commit()
    }
    const blocked = async (reason: string) => {
      await expect(f.exit()).rejects.toThrow(reason)
      const state = f.current()
      const { fee, ...request } = instruction(f.history.length, state.recordId)
      await refuse(f, {
        ...exitTemplate, ...request, previousDigest: state.recordDigest, carrierSatoshis: state.body.carrierSatoshis - fee,
      }, reason, receiver, publisher, custodian)
      expect(f.current().body.custodian).toBe(operator)
    }
    await (await f.prepare({ ...instruction(1, f.current().recordId), changeReason: 'hold' })).commit()
    const voluntary = f.current().recordId
    await blocked('outstanding-hold')
    await decision({ changeReason: 'invalidation', grounds: 'subject-mismatch' })
    const finding = f.current().recordId
    expect(f.current().findings).toEqual([finding])
    expect(f.current().holds).toEqual([voluntary])
    await blocked('outstanding-finding')
    await decision({ changeReason: 'invalidation-reversal', grounds: 'subject-confirmed', target: finding })
    const review = f.current().recordId
    expect(f.current().holds).toEqual([voluntary, review])
    await expect(f.prepare({ ...instruction(4, review), changeReason: 'release', target: review }))
      .rejects.toThrow('wrong-controller-action')
    await (await f.prepare({ ...instruction(4, review), changeReason: 'release', target: voluntary })).commit()
    expect(f.current().holds).toEqual([review])
    const next = { ...proposeExit(f), fee: 50 }
    await expect(signManagedInstruction(f.history, f.pins, f.receipts, next, new ProtoWallet(receiver), time(5, '03')))
      .rejects.toThrow('outstanding-hold')
    expect(f.controllerHost.prompts).toEqual([])
    expect(f.managerHost.prompts.slice(2).map(r => r.actorRole)).toEqual(['controller', 'issuer', 'issuer', 'controller'])
  })

  it('requires the receiving wallet to derive its own output and the sender to be the named custodian', async () => {
    const f = await managedDeployment()
    const offer = await f.exit()
    const receive = (key: typeof receiver, custody = f.personal.custody) =>
      acceptOffer(f.controllerHost, new ProtoWallet(key), offer.review, offer.unsigned, custody)
    await expect(receive(custodian)).rejects.toThrow('wrong-wallet')
    await expect(receive(receiver, { ...f.personal.custody, senderIdentityKey: identity(issuer) })).rejects.toThrow('wrong-sender')
    await expect(receive(receiver, { ...f.personal.custody, derivationPrefix: 'other' })).rejects.toThrow('uncontrolled-destination')
    expect(f.controllerHost.prompts).toEqual([])
    await offer.accept()
    await expect(reviewWalletAction(f.managerHost, offer.review, controller, 'spend', offer.unsigned)).rejects.toThrow('wrong-wallet')
    expect(f.manager.counts.signatures).toBe(0)
  })

  it.each([
    ['declined recipient', 'missing-acceptance'], ['custodian receipt', 'bad-acceptance'],
    ['generic transfer', 'declined'], ['withdrawn evidence', 'evidence-unavailable'],
    ['expired', 'outside-window'], ['spent input', 'unconfirmed-output'], ['withdrawn receipt', 'missing-acceptance'],
  ])('prevents release for %s', async (fault, reason) => {
    const f = await managedDeployment()
    const handover = await f.exit()
    const host = f.managerHost
    if (fault === 'declined recipient') {
      f.controllerHost.answer = 'decline'
      await expect(handover.accept()).rejects.toThrow('declined')
    } else if (fault === 'custodian receipt') {
      const forged = await accepted(Transaction.fromHex(handover.unsigned), f.current().body.carrierSatoshis,
        handover.body, custodian, time(1, '05'))
      f.receipts.set(handover.body.requestId, forged)
      host.facts.acceptances = new Map(f.receipts)
    } else {
      await handover.accept()
      if (fault === 'generic transfer') host.answer = 'transfer'
      if (fault === 'withdrawn evidence') host.duringPrompt = () => { host.available = false }
      if (fault === 'expired') host.duringPrompt = () => { host.time = handover.body.expiresAt }
      if (fault === 'spent input') host.duringPrompt = () => { f.provider.live = false }
      if (fault === 'withdrawn receipt') host.duringPrompt = () => {
        host.facts.acceptances = new Map([['wallet-0', f.receipts.get('wallet-0')!]])
      }
    }
    if (fault === 'declined recipient' || fault === 'custodian receipt') {
      const trial = sandbox()
      try {
        trial.clock.time = host.time
        expect(() => trial.open().reserve(handover.draft())).toThrow(reason)
      } finally {
        trial.dispose()
      }
    }
    await expect(handover.release()).rejects.toThrow(reason)
    expect(f.manager.counts).toEqual({ credits: 1, signatures: 0, releases: 0 })
    expect(f.holder.counts.credits).toBe(0)
    expect(f.provider.current.id('hex') + '_0').toBe(f.assetId)
  })

  it('ends managed authority at the actual handover and rejects re-entry and a second exit', async () => {
    const f = await managedDeployment()
    const offer = await f.exit()
    await offer.accept()
    await offer.commit()
    const state = f.current()
    expect(state.body.format).toBe(MANAGED_FORMAT)
    expect(state.body.custodian).toBeUndefined()
    await expect(f.exit()).rejects.toThrow('not-in-custody')
    const { fee, ...request } = instruction(2, state.recordId)
    const body: Body = {
      ...state.body, ...request, previousDigest: state.recordDigest, carrierSatoshis: state.body.carrierSatoshis - fee,
    }
    const source = { ...f, next: f.personal }
    await refuse(source, body, 'unexpected-exit', receiver)
    const hold: Body = {
      ...body, op: 'UPDATE', status: 'inactive', event: { eventFormat: 'dpp-event@1', changeReason: 'hold' },
    }
    await refuse(source, { ...hold, actor: operator }, 'unauthorised-actor', custodian)
    await refuse(source, { ...hold, custodian: operator, destinationScript: f.managed.script }, 'wrong-custody', receiver)
    await refuse(source, { ...hold, destinationScript: f.managed.script }, 'wrong-destination', receiver)
  })
})
