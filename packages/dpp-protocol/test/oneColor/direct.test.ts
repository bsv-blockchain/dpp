import { readFileSync } from 'node:fs'
import { ProtoWallet } from '@bsv/sdk'
import { describe, expect, it, vi } from 'vitest'
import { readGeneralPassport, verifyDirectIssueOrigin } from '../../oneColor/index.js'
import { CORRECTION_FORMAT, DIRECT_FORMAT, FINDING_FORMAT, FORMAT } from '../../oneColor/record.js'
import { confirmDirectIssue, signDirectIssue } from '../../experimental/oneColor/directIssue.js'
import { acceptOffer, fundIssue, unsignedLayout } from '../../experimental/oneColor/walletReview.js'
import { signGeneralCorrection } from '../../experimental/oneColor/issuerUpdate.js'
import { accepted, identity, issuer, publisher, receiver } from './bicycle.js'
import { directDeployment, directOffer, exerciseDirectIssue } from './direct.js'
import { sandbox } from './recovery.js'
import { Admission, local, testWallet, web } from './walletHarness.js'
import { issueFixture, issueTerms, time } from './walletJourney.js'

describe('direct General issuance', () => {
  it.each([web, local])('issues directly to the accepting holder and lets them act from %s', async origin => {
    const { fixture, holder, issuer: sender } = await exerciseDirectIssue(origin)
    expect(fixture).toEqual(JSON.parse(readFileSync(new URL('./direct.json', import.meta.url), 'utf8')))
    const { transactions, trust, acceptances, confirmation } = fixture
    const { assetId, ...offer } = trust
    expect(verifyDirectIssueOrigin(transactions[0], offer, confirmation)).toBe(assetId)
    expect(holder.reviews.map(p => p.approval)).toEqual(['accept-issue', 'receive', 'hold', 'release', 'transfer'])
    expect(sender.reviews.map(p => p.approval)).toEqual(['fund-direct-issue', 'accept-offer', 'receive'])
    const [accept, receive] = holder.reviews
    const [fund] = sender.reviews
    expect(accept).toMatchObject({
      originator: origin, assetId: '', operation: 'ISSUE', controllerBefore: null, controllerAfter: identity(receiver),
      issuer: identity(issuer), actor: identity(issuer), actorRole: 'issuer', feeSatoshis: 80, changeSatoshis: 15,
      input: trust.funding.outpoint, changeScript: trust.funding.lockingScript, carrierSatoshis: 500,
      destinationScript: trust.initialHolder!.destinationScript, dataAccess: 'public-only',
    })
    expect(fund).toMatchObject({ assetId: '', layoutDigest: accept.layoutDigest, acceptedAt: time(0, '03') })
    expect(receive).toMatchObject({ assetId, controllerAfter: identity(receiver), acceptedAt: time(0, '03') })
    expect(sender.fundingSignatures).toBe(1)
    expect(holder.counts).toEqual({ signatures: 3, credits: 1, releases: 3 })
    const report = readGeneralPassport(transactions, trust, acceptances)
    const [first, hold, release, transfer] = report.history
    expect(report.continuity).toBe('verified')
    expect(report.history.map(s => s.body.op)).toEqual(['ISSUE', 'UPDATE', 'UPDATE', 'TRANSFER'])
    expect(report.checks.map(s => s.acceptance)).toEqual(['verified', 'not-required', 'not-required', 'verified'])
    expect(first.body).not.toHaveProperty('assetId')
    expect(first.body.controller).toBe(identity(receiver))
    expect(first.body.destinationScript).toBe(trust.initialHolder!.destinationScript)
    expect(hold.body.destinationScript).not.toBe(first.body.destinationScript)
    expect(hold.body.controller).toBe(first.body.controller)
    expect(hold.body.previous).toBe(first.recordId)
    expect(release.holds).toEqual([])
    expect(transfer.body.controller).toBe(identity(issuer))
    expect(transfer.body.assetId).toBe(assetId)
    for (const receipt of Object.values(acceptances)) {
      expect(transactions.join('')).not.toContain(receipt.signature)
      expect(JSON.stringify(report)).not.toContain(receipt.signature)
    }
  })

  it('requires acceptance before reserving the issue or requesting a funding signature', async () => {
    const f = await directOffer()
    const trial = sandbox()
    try {
      const writer = trial.open()
      expect(() => writer.reserve(f.draft())).toThrow('missing-acceptance')
      await expect(f.fund()).rejects.toThrow('missing-acceptance')
      expect(f.host.prompts).toHaveLength(0)
      expect(f.calls()).toBe(0)
      await f.accept()
      expect(f.calls()).toBe(0)
      const { key } = writer.reserve(f.draft())
      trial.clock.time = time(0, '02')
      await expect(writer.sign(key, f.release)).rejects.toThrow('future-acceptance')
      trial.clock.time = time(0, '10')
      await expect(writer.sign(key, f.release)).rejects.toThrow('outside-window')
      expect(f.calls()).toBe(0)
    } finally {
      trial.dispose()
    }
  })

  it('refuses generic acceptance, wrong identities and incorrect destination derivations before funding', async () => {
    const f = await directOffer()
    const recipient = new ProtoWallet(receiver)
    const signature = vi.spyOn(recipient, 'createSignature')
    const accept = (wallet = recipient, custody = f.first.custody) =>
      acceptOffer(f.recipientHost, wallet, f.request, f.unsigned, custody)
    await expect(accept(f.issuerWallet)).rejects.toThrow('wrong-wallet')
    await expect(accept(recipient, { ...f.first.custody, assetId: '42'.repeat(32) + '_0' })).rejects.toThrow('wrong-selector')
    await expect(accept(recipient, { ...f.first.custody, derivationSuffix: 'wrong' })).rejects.toThrow('uncontrolled-destination')
    await expect(accept(recipient, { ...f.first.custody, senderIdentityKey: identity(publisher) })).rejects.toThrow('wrong-sender')
    expect(f.recipientHost.prompts).toHaveLength(0)
    for (const answer of ['decline', 'receive', 'accept-offer'] as const) {
      f.recipientHost.answer = answer
      await expect(accept()).rejects.toThrow('declined')
    }
    f.recipientHost.answer = 'accept-issue'
    f.recipientHost.duringPrompt = () => { f.recipientHost.time = f.body.expiresAt }
    await expect(accept()).rejects.toThrow('outside-window')
    expect(signature).not.toHaveBeenCalled()
    expect(f.calls()).toBe(0)
  })

  it('requires current consent and a separate issuer decision even after the holder accepts', async () => {
    const f = await directOffer()
    await f.accept()
    const fund = (wallet: ProtoWallet, custody = f.first.custody) =>
      fundIssue(f.host, wallet, f.request, f.unsigned, custody, f.release)
    await expect(fund(new ProtoWallet(receiver))).rejects.toThrow('wrong-wallet')
    await expect(fund(f.issuerWallet, { ...f.first.custody, derivationSuffix: 'other' })).rejects.toThrow('uncontrolled-destination')
    f.host.time = time(0, '02')
    await expect(f.fund()).rejects.toThrow('future-acceptance')
    f.host.time = time(0, '05')
    expect(f.host.prompts).toHaveLength(0)
    for (const answer of ['decline', 'fund-issue', 'accept-issue'] as const) {
      f.host.answer = answer
      await expect(f.fund()).rejects.toThrow('declined')
    }
    f.host.answer = 'fund-direct-issue'
    f.host.duringPrompt = () => { f.host.facts.acceptances = new Map() }
    await expect(f.fund()).rejects.toThrow('missing-acceptance')
    expect(f.calls()).toBe(0)
  })
})

describe('offer, receipt and origin are separate checks', () => {
  it('rejects a changed fee, new funding input, substituted signer or invalid decision', async () => {
    const f = await directOffer()
    const proof = await f.accept()
    const other = await issueTerms({ fundingSatoshis: 594 })
    const trial = sandbox()
    try {
      const writer = trial.open()
      for (const tx of [f.layout(14), f.layout(15, other.funding)]) {
        const unsigned = unsignedLayout(tx)
        const trust = tx.inputs[0].sourceTXID === f.trust.funding.outpoint.slice(0, 64)
          ? f.trust : { ...f.trust, funding: other.trust.funding }
        f.host.facts.trust = trust
        expect(() => writer.reserve({ ...f.draft(), trust, unsigned })).toThrow('bad-acceptance')
        await expect(fundIssue(f.host, f.issuerWallet, f.request, unsigned, f.first.custody, f.release))
          .rejects.toThrow('bad-acceptance')
      }
      f.host.facts.trust = f.trust
      const wrong = await accepted(f.tx, f.trust.funding.satoshis, f.body, issuer, time(0, '03'))
      const expired = await accepted(f.tx, f.trust.funding.satoshis, f.body, receiver, f.body.expiresAt)
      for (const bad of [
        wrong, expired, { ...proof, decision: { ...proof.decision, evidenceDigest: '12'.repeat(32) } },
        { ...proof, decision: { ...proof.decision, decisionAt: time(0, '04') } },
      ]) {
        f.host.facts.acceptances = new Map([[f.body.requestId, bad]])
        await expect(f.fund()).rejects.toThrow('bad-acceptance')
      }
      expect(f.host.prompts).toHaveLength(0)
      expect(f.calls()).toBe(0)
    } finally {
      trial.dispose()
    }
  })

  it('requires the independent holder pin and both signatures before requesting acceptance', async () => {
    const f = await directOffer()
    const first = f.trust.initialHolder!
    const recipient = new ProtoWallet(receiver)
    const signature = vi.spyOn(recipient, 'createSignature')
    const accept = () => acceptOffer(f.recipientHost, recipient, f.request, f.unsigned, f.first.custody)
    const trust = f.recipientHost.facts.trust
    delete trust.initialHolder
    await expect(accept()).rejects.toThrow('wrong-controller')
    trust.initialHolder = { ...first, controller: identity(publisher) }
    await expect(accept()).rejects.toThrow('wrong-controller')
    trust.initialHolder = { ...first, destinationScript: trust.funding.lockingScript }
    await expect(accept()).rejects.toThrow('wrong-destination')
    trust.initialHolder = first
    trust.publisher = identity(receiver)
    await expect(accept()).rejects.toThrow('wrong-publisher')
    expect(f.recipientHost.prompts).toHaveLength(0)
    expect(signature).not.toHaveBeenCalled()
  })

  it('authenticates the exact signed deployment and preserves existing origin pins', async () => {
    const f = await directDeployment()
    const { assetId, signed, confirmation, trust, pins } = f
    expect(verifyDirectIssueOrigin(signed, trust, confirmation)).toBe(assetId)
    expect(() => verifyDirectIssueOrigin(signed, { ...pins, assetId: '12'.repeat(32) + '_0' }, confirmation))
      .toThrow('wrong-origin')
    expect(() => verifyDirectIssueOrigin(signed, trust, f.receipts.get(f.body.requestId)!.signature))
      .toThrow('bad-origin-confirmation')
    // Same signed product and passport, another fee inside the permitted ceiling.
    const changed = f.layout(14)
    await changed.sign()
    const changedId = changed.id('hex') + '_0'
    expect(() => verifyDirectIssueOrigin(changed.toHex(), trust, confirmation)).toThrow('bad-origin-confirmation')
    expect(readGeneralPassport([changed.toHex()], { ...pins, assetId: changedId }, Object.fromEntries(f.receipts)))
      .toMatchObject({ refusal: 'bad-acceptance', history: [] })
    const sign = vi.spyOn(f.issuerWallet, 'createSignature')
    await expect(confirmDirectIssue(signed, pins, new Map(), f.issuerWallet)).rejects.toThrow('incomplete-history')
    await expect(confirmDirectIssue(changed.toHex(), pins, f.receipts, f.issuerWallet)).rejects.toThrow('wrong-origin')
    await expect(confirmDirectIssue(signed, pins, f.receipts, new ProtoWallet(receiver))).rejects.toThrow('unauthorised-actor')
    expect(sign).not.toHaveBeenCalled()
  })

  it('withholds wallet credit if the acceptance is unavailable, wrong or withdrawn during review', async () => {
    const f = await directDeployment()
    const host = f.recipientHost
    const recipient = testWallet(receiver, new Admission(f.tx), host)
    const receive = () => recipient.receive(f.tx, f.first.custody)
    host.facts.acceptances = new Map()
    await expect(receive()).rejects.toThrow('incomplete-history')
    const wrong = await accepted(f.tx, f.trust.funding.satoshis, f.body, issuer, time(0, '03'))
    host.facts.acceptances = new Map([[f.body.requestId, wrong]])
    await expect(receive()).rejects.toThrow('bad-acceptance')
    expect(host.prompts.map(p => p.approval)).toEqual(['accept-issue'])
    host.facts.acceptances = f.receipts
    host.duringPrompt = () => { host.facts.acceptances = new Map() }
    await expect(receive()).rejects.toThrow('incomplete-history')
    expect(recipient.counts.credits).toBe(0)
  })

  it('checks terms and authority before signing and uses the asset destination for an issuer correction', async () => {
    const f = await directDeployment()
    const sign = vi.spyOn(f.issuerWallet, 'createSignature')
    const first = f.trust.initialHolder!
    const terms = await issueTerms({ direct: true, format: DIRECT_FORMAT })
    const offer = terms.body
    const propose = (trust = f.trust, body = offer) => signDirectIssue(trust, body, f.issuerWallet, time(0, '01'))
    await expect(propose(f.pins)).rejects.toThrow('expected-direct-issue')
    await expect(propose({ ...f.trust, initialHolder: { ...first, controller: identity(issuer) } }))
      .rejects.toThrow('expected-direct-issue')
    await expect(propose(f.trust, { ...offer, expiresAt: time(0, '01') })).rejects.toThrow('outside-window')
    await expect(propose(f.trust, { ...offer, publicJSON: offer.publicJSON.replace('BIKE-08', 'BIKE-09') }))
      .rejects.toThrow('wrong-subject')
    const correction = {
      previous: f.assetId.replace('_', ':'), requestId: 'direct-edit', nonce: 'ef'.repeat(32),
      timestamp: time(1), expiresAt: time(1, '10'), fee: 50, careNote: 'Clean the frame with a damp cloth.',
    }
    const edit = (destinations: Record<string, string>) =>
      signGeneralCorrection([f.signed], { ...f.pins, destinations }, f.receipts, correction, f.issuerWallet, time(1, '05'))
    await expect(edit({})).rejects.toThrow('wrong-destination')
    await expect(edit({ [first.controller]: first.destinationScript })).rejects.toThrow('wrong-destination')
    expect(sign).not.toHaveBeenCalled()
    const { body } = await edit(f.pins.destinations)
    expect(body.destinationScript).toBe(f.next.script)
    expect(body.controller).toBe(first.controller)
  })

  it.each([FORMAT, CORRECTION_FORMAT, FINDING_FORMAT] as const)('prevents a direct handover under %s', async format => {
    const old = await issueFixture({ format, direct: true })
    await expect(old.fund()).rejects.toThrow('unsupported-direct-issue')
    const signed = await old.sign()
    const trust = { ...old.trust, assetId: old.tx.id('hex') + '_0' }
    expect(readGeneralPassport([signed], trust)).toMatchObject({ history: [], refusal: 'unsupported-direct-issue' })
  })

  it('keeps self-issuance distinct and refuses to substitute it for an agreed handover', async () => {
    const f = await issueFixture({ format: DIRECT_FORMAT })
    const offer = await directOffer()
    await expect(acceptOffer(f.host, new ProtoWallet(issuer), f.request, f.unsigned, f.first.custody))
      .rejects.toThrow('expected-transfer')
    const { signed, assetId } = await f.fund()
    const trust = { ...f.trust, assetId }
    expect(readGeneralPassport([signed], trust).checks[0].acceptance).toBe('not-required')
    expect(readGeneralPassport([signed], { ...trust, initialHolder: offer.trust.initialHolder }).refusal)
      .toBe('wrong-controller')
  })
})
