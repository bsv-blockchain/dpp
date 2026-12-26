import { canonicalJson } from '../../src/canonicalJson.js'
import { checkDirectPayload, reviewDirectPermission } from '../../oneColor/walletPolicy.js'
import { signIssuerAuthority, verifyIssuerAuthority } from '../../oneColor/issuerAuthority.js'
import { directStep } from '../../oneColor/direct.js'
import { decodeStrictCbor, encodeStrictCbor, OneColor } from '@bsv/templates'
import { isPilotBranch, mainnetGeneral, mainnetSample } from '../../oneColor/mainnetSample.js'
import { readDirectEvidence, reviewDirectBundle } from '../../oneColor/directEvidence.js'
import { readRepair, signRepair } from '../../oneColor/repair.js'
import { prepareGs1 } from './inspection.js'
import type { TransferEvidence } from '../../oneColor/adminTransfers.js'
import { readFileSync } from 'node:fs'
import { COLOR_KEY_ID, colorProtocolID } from '@bsv/color-permission-module'
import { Beef, LockingScript, UnlockingScript, type CreateActionArgs, CachedKeyDeriver, P2PKH, ProtoWallet, Transaction, Utils, type PrivateKey } from '@bsv/sdk'
import { describe, expect, it, vi } from 'vitest'
import {
  openAdminMainnetPilot, type AdminAccess, type MainnetHost, type MainnetRequest, type MainnetReview,
} from '../../oneColor/adminMainnet.js'
import { readGeneralPassport } from '../../oneColor/index.js'
import { openAdminTransfers } from '../../oneColor/adminTransfers.js'
import { evidenceDigest } from '../../oneColor/reader.js'
import { actorProof, recipientProof, DIRECT_FORMAT } from '../../oneColor/record.js'
import { verifySpend } from '../../oneColor/transaction.js'
import { identity, receiverSpend, sign, issuer, proposedSpend, publisher, receiver, senderSpend, sourceOf } from './bicycle.js'
import { issueTerms, time } from './walletJourney.js'

// Test keys, a synthetic parent and in-process wallets only. Nothing is sent.
function wallet(key: PrivateKey) {
  const w = new ProtoWallet(key)
  return {
    getPublicKey: w.getPublicKey.bind(w),
    createSignature: vi.fn(w.createSignature.bind(w)),
    getNetwork: vi.fn(async () => ({ network: 'mainnet' as 'mainnet' | 'testnet' })),
  }
}

function access(): AdminAccess {
  return { enabled: true, network: 'main', currentAdmin: async () => 'admin-session' }
}

async function fixture(satoshis = 2000) {
  const { body, funding, trust } = await issueTerms({ format: DIRECT_FORMAT, direct: true, fundingSatoshis: satoshis })
  const requestId = 'a253d0ff-96b7-454a-863b-cac06963770b'
  const request: MainnetRequest = {
    network: 'main', requestId, nonce: body.nonce, ...mainnetSample(requestId),
    issuer: body.issuer, publisher: body.publisher, controller: body.controller,
    timestamp: body.timestamp, expiresAt: body.expiresAt,
  }
  const session = access()
  const pilot = await openAdminMainnetPilot(session)
  const quote = { network: 'main' as const, funding: trust.funding, miningFee: { satoshis: 1, bytes: 100 } }
  const sign = async (unsigned: string) => {
    const tx = Transaction.fromHex(unsigned)
    tx.inputs[0].sourceTransaction = funding.tx
    tx.inputs[0].unlockingScriptTemplate = new P2PKH().unlock(senderSpend, 'all', false)
    await tx.sign()
    return tx.toHex()
  }
  const reservations = new Set<string>()
  const host = {
    issuer: wallet(issuer), publisher: wallet(publisher),
    holder: { ...wallet(receiver),
      confirmReceipt: vi.fn<MainnetHost['holder']['confirmReceipt']>(async () => 'accept-mainnet-issue') },
    now: () => time(0, '05'), maxFeeSatoshis: 100, maxSpendSatoshis: 600,
    quote: vi.fn(async () => quote),
    confirm: vi.fn<MainnetHost['confirm']>(async () => 'approve-mainnet-issue'),
    reserve: vi.fn(async (review: MainnetReview) => {
      if (reservations.has(review.requestId) || reservations.has(review.funding.outpoint)) return false
      reservations.add(review.requestId)
      reservations.add(review.funding.outpoint)
      return true
    }),
    signReserved: vi.fn(async (_id: string, unsigned: string) => sign(unsigned)),
  } satisfies MainnetHost
  const issue = () => pilot.issue(request, host)
  return { issue, host, request, quote, session, pilot, sign, trust }
}

describe('private entity assertion and wallet permissions', () => {
  it('binds the independently pinned assertion key and version to one exact record', async () => {
    const { issue } = await fixture()
    const { report } = await issue()
    const entity = { did: 'did:bsv:' + '11'.repeat(32), versionId: '22'.repeat(32),
      assertionKey: identity(receiverSpend), network: 'main' as const }
    const proof = await signIssuerAuthority(wallet(receiverSpend), entity, report)
    const copy = JSON.parse(JSON.stringify(proof))
    await verifyIssuerAuthority(entity, report, copy)
    await expect(verifyIssuerAuthority(proof, report, copy)).rejects.toThrow()
    await expect(signIssuerAuthority(wallet(issuer), entity, report)).rejects.toThrow('wrong-assertion-wallet')
    for (const changed of [{ did: 'did:bsv:' + 'aa'.repeat(32) }, { versionId: '33'.repeat(32) },
      { network: 'test' as const }, { assertionKey: identity(senderSpend) }]) {
      await expect(verifyIssuerAuthority({ ...entity, ...changed }, report, copy)).rejects.toThrow()
      await expect(verifyIssuerAuthority({ ...entity, ...changed }, report, { ...proof, ...changed })).rejects.toThrow()
    }
    const recordId = '44'.repeat(32) + ':0'
    await expect(verifyIssuerAuthority(entity, { ...report, recordId }, { ...proof, recordId })).rejects.toThrow()
    for (const changed of [{ controller: identity(senderSpend) }, { actor: identity(receiver) },
      { issuer: identity(senderSpend), actor: identity(senderSpend) }, { publisher: identity(senderSpend) },
      { op: 'TRANSFER' as const }, { passportId: 'different' }]) {
      await expect(verifyIssuerAuthority(entity, { ...report, body: { ...report.body, ...changed } }, proof)).rejects.toThrow()
    }
    expect(JSON.stringify(proof)).not.toContain(report.body.publicJSON)
  })

  it('rejects an unknown processor, stripped deploy, changed evidence and role substitution', async () => {
    const { issue } = await fixture()
    const { report, evidence } = await issue()
    const { body } = report
    const now = Date.parse(body.timestamp)
    const review = { network: body.network, permission: 'accept' as const, identity: body.controller, body, now }
    expect(reviewDirectPermission(review)).toMatchObject({ recipient: body.controller, irreversibleBurn: false })
    expect(() => reviewDirectPermission({ ...review, now: Date.parse(body.expiresAt) })).toThrow('expired-review')
    expect(() => reviewDirectPermission({ ...review, identity: body.publisher })).toThrow('wrong-wallet-role')
    for (const req of [{}, { [body.profileUri]: { version: 5, params: null } }, { ...body.req, extra: { version: 1, params: null } }]) {
      expect(() => reviewDirectPermission({ ...review, body: { ...body, req: req as typeof body.req } })).toThrow()
    }
    const payload = OneColor.decode(Transaction.fromHex(evidence.signed).outputs[0].lockingScript).payload!
    checkDirectPayload(report, payload)
    const { ext } = decodeStrictCbor(payload) as { ext: Record<string, string> }
    expect(() => checkDirectPayload(report, encodeStrictCbor({ dec: 0, ext }))).toThrow('changed-payload')
    expect(() => checkDirectPayload({ ...report, recordDigest: '00'.repeat(32) }, payload)).toThrow('changed-payload')
  })
})

describe('private Mainnet v4 direct issuance', () => {
  it('requires explicit enablement and authenticated administrator access', async () => {
    await expect(openAdminMainnetPilot({ ...access(), enabled: false })).rejects.toThrow('pilot-disabled')
    await expect(openAdminMainnetPilot({ ...access(), network: 'test' as 'main' })).rejects.toThrow('pilot-disabled')
    await expect(openAdminMainnetPilot({ ...access(), currentAdmin: async () => undefined })).rejects.toThrow('admin-required')
    const { issue, host, session } = await fixture()
    session.currentAdmin = async () => undefined
    await expect(issue()).rejects.toThrow('admin-required')
    expect(host.issuer.createSignature).not.toHaveBeenCalled()
    expect(host.quote).not.toHaveBeenCalled()
  })

  it('rejects extra request fields, reused identities and a different item before signing', async () => {
    const { pilot, request, host } = await fixture()
    const untrusted = { ...request, isAdmin: true }
    await expect(pilot.issue(untrusted, host)).rejects.toThrow('bad-request')
    await expect(pilot.issue({ ...request, controller: request.issuer }, host)).rejects.toThrow('bad-identities')
    await expect(pilot.issue({ ...request, subject: 'item:OTHER/01' }, host)).rejects.toThrow('bad-product')
    expect(host.issuer.createSignature).not.toHaveBeenCalled()
    expect(host.quote).not.toHaveBeenCalled()
  })

  it('checks the exact reviewed General fields, subject and instructions on subsequent writes', async () => {
    const { requestId } = (await fixture()).request
    const item = {
      name: 'Studio chair', category: 'Handmade furniture', modelIdentifier: 'A/B', serialNumber: '01',
      manufacturer: 'Example', manufacturerContact: 'care@example.test', part: 'Seat', material: 'Oak', careNote: 'Keep dry.',
    }
    const issue = { requestId, ...mainnetGeneral(requestId, item) }
    const linked = { requestId, ...mainnetGeneral(requestId, item, 'ab'.repeat(32)) }
    expect(isPilotBranch(linked, [{ change: 'correction', careNote: 'Oil every year.' }])).toBe(true)
    expect(isPilotBranch({ ...linked, protectedDigest: issue.protectedDigest })).toBe(false)
    expect(() => mainnetGeneral(requestId, item, 'invalid')).toThrow('bad-product')
    expect(issue.subject).toBe('item:A%2FB/01')
    expect(isPilotBranch(issue, [{ change: 'correction', careNote: 'Oil every year.' }])).toBe(true)
    expect(isPilotBranch(issue, [{ change: 'correction', careNote: 'Keep dry.' }])).toBe(false)
    expect(isPilotBranch(issue, [{ change: 'hold', careNote: 'Other' }])).toBe(false)
    expect(isPilotBranch({ ...issue, subject: 'item:A/B/01' })).toBe(false)
    const extended = canonicalJson({ ...JSON.parse(issue.publicJSON), additional: true })
    expect(isPilotBranch({ ...issue, publicJSON: extended })).toBe(false)
    expect(isPilotBranch({ ...issue, publicJSON: issue.publicJSON.replace('General product demo', 'Other') })).toBe(false)
    expect(isPilotBranch({ ...issue, protectedDigest: '12'.repeat(32) })).toBe(false)
  })

  it.each([
    { level: 'model', host: 'issuer.example', gtin: '09520000000004' },
    { level: 'lot', host: 'issuer.example', gtin: '09520000000004', number: 'A/12' },
  ] as const)('issues one independent General $level unit without an item serial', async scope => {
    const { request, pilot, host } = await fixture()
    const fields = {
      name: 'Chair', category: 'Furniture', modelIdentifier: 'A/B', manufacturer: 'Example',
      manufacturerContact: 'care@example.test', part: 'Seat', material: 'Oak', careNote: 'Keep dry.',
    }
    const digest = 'ab'.repeat(32)
    const selected = mainnetGeneral(request.requestId, fields, digest, scope)
    const issue = { ...request, ...selected }
    const lot = scope.level === 'lot'
    expect(issue.subject).toBe(lot ? 'lot:general:01:09520000000004|10:A%2F12' : 'model:A%2FB')
    expect(issue.passportId).toBe('https://issuer.example/01/09520000000004' + (lot ? '/10/A%2F12' : ''))
    expect(JSON.parse(issue.publicJSON)).not.toHaveProperty('serialNumber')
    expect(isPilotBranch({ ...issue, passportId: issue.passportId + 'x' })).toBe(false)
    expect(isPilotBranch({ ...issue, subject: issue.subject + 'x' })).toBe(false)
    expect(() => mainnetGeneral(request.requestId, fields, undefined, scope)).toThrow()
    expect(() => mainnetGeneral(request.requestId, { ...fields, serialNumber: '1' }, digest, scope)).toThrow()
    expect(() => mainnetGeneral(request.requestId, fields, digest, { ...scope, gtin: '09520000000005' })).toThrow()
    expect(() => mainnetGeneral(request.requestId, fields, digest, { ...scope, host: 'other.example/extra' })).toThrow()
    const { expected, evidence, report } = await pilot.issue(issue, host)
    expect(report.body.units).toBe(1)
    await expect(signRepair(report, 'urn:uuid:' + issue.requestId, report.body.timestamp, host.issuer)).rejects.toThrow('bad-repair')
    const pins = { ...expected, genesis: report.recordId.split(':')[0] }
    const branch = { funding: expected.funding, transactions: [evidence.signed] }
    expect(readDirectEvidence(pins, branch, { [issue.requestId]: evidence.acceptance }).continuity).toBe('verified')
  })

  it('applies the General rules in the receiving wallet review', async () => {
    const { report } = await (await fixture()).issue()
    const item = {
      name: 'Studio chair', category: 'Handmade furniture', modelIdentifier: 'SC-1', serialNumber: '01',
      manufacturer: 'Example', manufacturerContact: 'care@example.test', part: 'Seat', material: 'Oak', careNote: 'Keep dry.',
    }
    const body = { ...report.body, ...mainnetGeneral(report.body.requestId, item, 'ab'.repeat(32)) }
    const now = Date.parse(body.timestamp)
    const review = { network: 'main' as const, permission: 'accept' as const, identity: body.controller, body, now }
    expect(reviewDirectPermission(review).disclosure).toBe(body.publicJSON)
    for (const edit of [{ subject: 'item:SC-1/02' }, { protectedDigest: mainnetGeneral(body.requestId, item).protectedDigest },
      { publicJSON: body.publicJSON.replace('linked public record', 'substituted record') }]) {
      expect(() => reviewDirectPermission({ ...review, body: { ...body, ...edit } })).toThrow('mainnet-pilot-item-required')
    }
    const previous = { ...report, body }
    const correction = (careNote: string) => {
      const start = now + 1000
      const step = directStep(previous, { change: 'correction', controller: body.controller, careNote,
        requestId: '728444e6-89c0-400e-9ebc-7f6229a8fe51', nonce: '12'.repeat(32), destinationScript: '76a914' + '34'.repeat(20) + '88ac',
        timestamp: new Date(start).toISOString(), expiresAt: new Date(start + 600000).toISOString() }, 1)
      return reviewDirectPermission({ network: 'main', permission: 'endorse', identity: body.issuer, body: step, previous, now: start })
    }
    expect(correction('Oil every year.').operation).toBe('correction')
    expect(() => correction(' Oil every year.')).toThrow()
  })

  it('refuses edited sample data and substituted identifiers before quoting or signing', async () => {
    const { request, pilot, host } = await fixture()
    expect(JSON.parse(request.publicJSON).serialNumber).toMatch(/^DEMO-[A-F0-9]{15}$/)
    for (const edit of [
      { publicJSON: request.publicJSON.replace('Example Cycles', 'Another maker') },
      { publicJSON: request.publicJSON.replace('care@cycles.example', 'person@example.org') },
      { passportId: 'urn:uuid:728444e6-89c0-400e-9ebc-7f6229a8fe51' },
      { protectedDigest: '12'.repeat(32) },
      { ...mainnetSample('728444e6-89c0-400e-9ebc-7f6229a8fe51') },
    ]) await expect(pilot.issue({ ...request, ...edit }, host)).rejects.toThrow('mainnet-pilot-item-required')
    expect(host.quote).not.toHaveBeenCalled()
    expect(host.issuer.createSignature).not.toHaveBeenCalled()
  })

  it('checks the real spend, receipt and issuer confirmation, with no settlement claim', async () => {
    const { issue, host, pilot, session, trust } = await fixture()
    const { expected, evidence, report } = await issue()
    expect(report.body).toMatchObject({ format: DIRECT_FORMAT, network: 'main', op: 'ISSUE', units: 1, carrierSatoshis: 500 })
    expect(report).toMatchObject({ settlement: 'unknown', spendability: 'unknown', custody: { assetId: 'ISSUE' } })
    expect(await pilot.read(expected, evidence)).toEqual(report)
    const [review] = host.confirm.mock.calls[0]
    const tx = Transaction.fromHex(evidence.signed)
    expect(report.assetId).toBe(tx.id('hex') + '_0')
    expect(review).toMatchObject({
      network: 'main', format: DIRECT_FORMAT, funding: expected.funding, destinationScript: expected.destinationScript,
      feeSatoshis: report.body.feeLimitSatoshis, totalSatoshis: 500 + report.body.feeLimitSatoshis,
      changeSatoshis: tx.outputs[1].satoshis, changeScript: expected.funding.lockingScript,
    })
    expect(tx.outputs[1].lockingScript.toHex()).toBe(expected.funding.lockingScript)
    expect(host.holder.confirmReceipt.mock.calls[0][0]).toEqual(review)
    expect(review.totalSatoshis + review.changeSatoshis).toBe(expected.funding.satoshis)
    expect(host.reserve.mock.invocationCallOrder[0]).toBeLessThan(host.signReserved.mock.invocationCallOrder[0])
    expect(readGeneralPassport([evidence.signed], { ...trust, assetId: report.assetId }).refusal).toBe('wrong-network')
    session.currentAdmin = async () => undefined
    await expect(pilot.read(expected, evidence)).rejects.toThrow('admin-required')
  })

  it('rejects Testnet packets, changed expectations and forged evidence', async () => {
    const { issue, pilot } = await fixture()
    const { expected, evidence } = await issue()
    await expect(pilot.read({ ...expected, network: 'test' as 'main' }, evidence)).rejects.toThrow('wrong-network')
    await expect(pilot.read({ ...expected, passportId: 'other' }, evidence)).rejects.toThrow('review-changed')
    await expect(pilot.read(expected, { ...evidence, confirmation: '00' })).rejects.toThrow('bad-origin-confirmation')
    await expect(pilot.read(expected, { ...evidence, acceptance: { ...evidence.acceptance, signature: '00' } })).rejects.toThrow('bad-acceptance')
    const testnet = JSON.parse(readFileSync(new URL('./direct.json', import.meta.url), 'utf8'))
    await expect(pilot.read({ ...expected, funding: testnet.trust.funding },
      { ...evidence, signed: testnet.transactions[0] })).rejects.toThrow('wrong-network')
  })

  it('lets the receiving test wallet recover and spend the actual 1Color output offline', async () => {
    const { issue } = await fixture()
    const { evidence, report } = await issue()
    const { assetId, derivationPrefix, derivationSuffix, senderIdentityKey } = report.custody
    const key = new CachedKeyDeriver(receiver).derivePrivateKey(
      colorProtocolID(assetId, derivationPrefix, derivationSuffix), COLOR_KEY_ID, senderIdentityKey)
    const point = { tx: Transaction.fromHex(evidence.signed), index: 0 }
    const spend = proposedSpend(point, key, [{
      satoshis: 475, lockingScript: new P2PKH().lock(receiver.toPublicKey().toHash()),
    }])
    await spend.sign()
    expect(verifySpend(spend, [sourceOf(point)])).toBe(25)
  })

  it('requires both wallets to derive the same destination', async () => {
    const { issue, host } = await fixture()
    const original = host.holder.getPublicKey
    host.holder.getPublicKey = args => args.identityKey ? original(args) : original({ identityKey: true })
    await expect(issue()).rejects.toThrow('uncontrolled-destination')
    expect(host.issuer.createSignature).not.toHaveBeenCalled()
    expect(host.signReserved).not.toHaveBeenCalled()
  })

  it('requires separate holder approval even with admin approval', async () => {
    const { issue, host } = await fixture()
    host.holder.confirmReceipt.mockResolvedValue('decline')
    await expect(issue()).rejects.toThrow('holder-declined')
    expect(host.confirm).toHaveBeenCalledOnce()
    expect(host.holder.createSignature).not.toHaveBeenCalled()
    expect(host.reserve).not.toHaveBeenCalled()
    expect(host.signReserved).not.toHaveBeenCalled()
  })

  it('rechecks the input after the holder prompt before signing a receipt', async () => {
    const { issue, host, quote } = await fixture()
    host.holder.confirmReceipt.mockImplementation(async () => {
      quote.funding.satoshis++
      return 'accept-mainnet-issue'
    })
    await expect(issue()).rejects.toThrow('review-changed')
    expect(host.holder.createSignature).not.toHaveBeenCalled()
    expect(host.signReserved).not.toHaveBeenCalled()
  })

  it('fails before signing when the coin cannot cover the fee and handles exact funding', async () => {
    const low = await fixture(501)
    await expect(low.issue()).rejects.toThrow('insufficient-funding')
    expect(low.host.issuer.createSignature).not.toHaveBeenCalled()
    const { report } = await (await fixture()).issue()
    const exact = await fixture(500 + report.body.feeLimitSatoshis)
    const { evidence } = await exact.issue()
    expect(Transaction.fromHex(evidence.signed).outputs).toHaveLength(1)
    expect(exact.host.confirm.mock.calls[0][0]).toMatchObject({ changeSatoshis: 0, changeScript: null })
  })

  it('refuses an unsigned funding input even if the transaction matches the approved outputs', async () => {
    const { issue, host } = await fixture()
    host.signReserved.mockImplementationOnce(async (_id, unsigned) => unsigned)
    await expect(issue()).rejects.toThrow('bad-spend')
    expect(host.issuer.createSignature).toHaveBeenCalledOnce()
  })

  it.each(['issuer', 'publisher', 'holder'] as const)('refuses a Testnet %s before signing', async role => {
    const { issue, host } = await fixture()
    host[role].getNetwork.mockResolvedValue({ network: 'testnet' })
    await expect(issue()).rejects.toThrow('wrong-network')
    expect(host.issuer.createSignature).not.toHaveBeenCalled()
    expect(host.signReserved).not.toHaveBeenCalled()
  })

  it.each(['decline', 'session', 'network', 'expiry', 'funding', 'rate', 'cap'])('fails closed on %s after review', async change => {
    const { issue, host, session, quote } = await fixture()
    host.confirm.mockImplementation(async () => {
      if (change === 'decline') return 'decline'
      if (change === 'session') session.currentAdmin = async () => 'another-admin'
      if (change === 'network') host.holder.getNetwork.mockResolvedValue({ network: 'testnet' })
      if (change === 'expiry') host.now = () => time(0, '10')
      if (change === 'funding') quote.funding.satoshis++
      if (change === 'rate') quote.miningFee.bytes++
      if (change === 'cap') host.maxSpendSatoshis = 500
      return 'approve-mainnet-issue'
    })
    await expect(issue()).rejects.toThrow()
    expect(host.confirm).toHaveBeenCalledOnce()
    expect(host.holder.createSignature).not.toHaveBeenCalled()
    expect(host.signReserved).not.toHaveBeenCalled()
  })

  it('checks the funding network, price and spend limits before any signatures', async () => {
    const { issue, host, quote } = await fixture()
    quote.network = 'test' as 'main'
    await expect(issue()).rejects.toThrow('wrong-network')
    quote.network = 'main'
    host.maxFeeSatoshis = 1
    await expect(issue()).rejects.toThrow('spending-limit')
    host.maxFeeSatoshis = 10000
    quote.miningFee.satoshis = 70
    await expect(issue()).rejects.toThrow('fee-limit')
    expect(host.issuer.createSignature).not.toHaveBeenCalled()
  })

  it('rechecks the admin after reservation and refuses a second spend on the same coin', async () => {
    const { issue, request, host, session } = await fixture()
    host.reserve.mockImplementationOnce(async () => { session.enabled = false; return true })
    await expect(issue()).rejects.toThrow('pilot-disabled')
    expect(host.signReserved).not.toHaveBeenCalled()
    session.enabled = true
    await issue()
    request.requestId = '728444e6-89c0-400e-9ebc-7f6229a8fe51'
    Object.assign(request, mainnetSample(request.requestId))
    await expect(issue()).rejects.toThrow('reservation-refused')
    expect(host.signReserved).toHaveBeenCalledOnce()
  })

  it('rejects a valid funding signature over a different change output', async () => {
    const { issue, host, sign } = await fixture()
    host.signReserved.mockImplementationOnce(async (_id, unsigned) => {
      const tx = Transaction.fromHex(unsigned)
      tx.outputs[1].lockingScript = new P2PKH().lock(receiver.toPublicKey().toHash())
      return sign(new Transaction(tx.version, tx.inputs, tx.outputs, tx.lockTime).toHex())
    })
    await expect(issue()).rejects.toThrow('review-changed')
  })
})

describe('private v4 transfers', () => {
  it('accepts the existing direct Testnet origin only with the private acceptance and confirmation', async () => {
    const d = JSON.parse(readFileSync(new URL('./direct.json', import.meta.url), 'utf8'))
    const origin = { network: 'test' as const, expected: d.trust, evidence: {
      signed: d.transactions[0], acceptance: d.acceptances['wallet-0'], confirmation: d.confirmation,
    } }
    const pilot = await openAdminTransfers({ ...access(), network: 'test' })
    expect((await pilot.read(origin, [])).assetId).toBe(d.trust.assetId)
    origin.evidence.acceptance = d.acceptances['wallet-3']
    await expect(pilot.read(origin, [])).rejects.toThrow()
  })

  it('checks the complete handover and rejects changed evidence, fees, network and session', async () => {
    const { issue, session } = await fixture()
    const packet = await issue()
    const origin = { network: 'main' as const, expected: packet.expected, evidence: packet.evidence }
    const pilot = await openAdminTransfers(session)
    const request = { requestId: 'hand-over', nonce: '45'.repeat(32), timestamp: time(1), expiresAt: time(1, '10'),
      controller: identity(receiverSpend), destinationScript: new P2PKH().lock(receiverSpend.toPublicKey().toHash()).toHex(),
      miningFee: { satoshis: 1, bytes: 100 } }
    let clock = time(1, '01')
    const prepare = (change = {}) => pilot.prepare(origin, [], { ...request, ...change }, () => clock)
    await expect(prepare({ controller: identity(receiver) })).rejects.toThrow('wrong-controller')
    await expect(prepare({ miningFee: { satoshis: 1, bytes: 1 } })).rejects.toThrow('insufficient-carrier')
    await expect(prepare({ change: 'correction', controller: packet.report.body.controller,
      careNote: 'Unreviewed details' })).rejects.toThrow('mainnet-pilot-item-required')
    const step = await prepare()
    const hex = (bytes: Uint8Array) => Utils.toHex(Array.from(bytes))
    const actorSignature = hex(await sign(receiver, actorProof(step.body)))
    await expect(step.verifyActor('00')).rejects.toThrow('bad-actor-signature')
    const publisherSignature = hex(await sign(publisher, await step.verifyActor(actorSignature)))
    const proof = { actorSignature, publisherSignature }
    const unsigned = Transaction.fromHex(await step.offer(proof))
    const decision = { slot: 'recipient' as const, decision: 'accept' as const, decisionAt: clock,
      evidenceDigest: evidenceDigest(step.body) }
    const accepted = { decision, signature: hex(await sign(receiverSpend, recipientProof(unsigned, [500], step.body, decision))) }
    await expect(step.offer(proof, { ...accepted, signature: '00' })).rejects.toThrow('bad-acceptance')
    const { assetId, derivationPrefix, derivationSuffix, senderIdentityKey } = packet.report.custody
    const key = new CachedKeyDeriver(receiver).derivePrivateKey(
      colorProtocolID(assetId, derivationPrefix, derivationSuffix), COLOR_KEY_ID, senderIdentityKey)
    const point = { tx: Transaction.fromHex(packet.evidence.signed), index: 0 }
    const spend = proposedSpend(point, key, unsigned.outputs.map(o => ({ satoshis: o.satoshis!, lockingScript: o.lockingScript })))
    await spend.sign()
    const unlock = spend.inputs[0].unlockingScript!.toHex()
    await expect(step.complete(proof, accepted, '00')).rejects.toThrow('bad-spend')
    const { evidence, report } = await step.complete(proof, accepted, unlock)
    expect(report.recordId).toBe(spend.id('hex') + ':0')
    expect(report.body.controller).toBe(request.controller)
    expect(report.body.previousDigest).toBe(packet.report.recordDigest)
    expect(report.body.carrierSatoshis + report.body.feeLimitSatoshis).toBe(500)
    await expect(pilot.read(origin, [{ ...evidence, signed: packet.evidence.signed }])).rejects.toThrow('review-changed')
    await expect(pilot.read(origin, [{ ...evidence, publisherSignature: '00' }])).rejects.toThrow('bad-publisher-signature')
    const test = await openAdminTransfers({ ...session, network: 'test' })
    await expect(test.read(origin, [])).rejects.toThrow('wrong-network')
    clock = request.expiresAt
    await expect(step.complete(proof, accepted, unlock)).rejects.toThrow('outside-window')
    session.currentAdmin = async () => 'changed'
    await expect(pilot.read(origin, [])).rejects.toThrow('admin-required')
  })
})

it('keeps a repair separate, corrects under hold, releases only that hold and verifies a terminal receipt', async () => {
  await prepareGs1()
  const { issue, session } = await fixture()
  const packet = await issue()
  const origin = { network: 'main' as const, expected: packet.expected, evidence: packet.evidence }
  const pilot = await openAdminTransfers(session)
  const { issuer: signer, publisher: countersigner, passportId, funding } = origin.expected
  const pins = { network: origin.network, genesis: packet.report.recordId.split(':')[0], issuer: signer,
    publisher: countersigner, passportId }
  const history: TransferEvidence[] = []
  const evidence = { funding, transactions: [origin.evidence.signed] }
  const publicRead = () => readDirectEvidence(pins, evidence)
  expect(publicRead()).toMatchObject({ spendability: 'unknown', publicHistory: 'verified', continuity: 'incomplete' })
  const receipts = { [packet.report.body.requestId]: packet.evidence.acceptance }
  expect(readDirectEvidence(pins, evidence, receipts).continuity).toBe('verified')
  expect(() => readDirectEvidence(pins, evidence, { extra: packet.evidence.acceptance })).toThrow('unexpected-acceptance')
  const repair = await pilot.observeRepair(origin, [], 'urn:uuid:148fe222-e42b-4567-b082-26cb5119d0e6',
    time(0, '08'), new ProtoWallet(issuer))
  const { id, recordId, at, source } = await readRepair(publicRead().history, repair)
  expect(recordId).toBe(packet.report.recordId)
  const observation = { id, recordId, at, source: Utils.toUTF8(source), claim: Utils.toUTF8(repair) }
  const bundle = { evidence, repairs: [observation], unavailable: 0 }
  expect((await reviewDirectBundle(pins, bundle, receipts)).repairs).toEqual([{ recordId, at }])
  await expect(reviewDirectBundle(pins, { ...bundle, repairs: [observation, observation] })).rejects.toThrow('wrong-repair')
  await expect(reviewDirectBundle(pins, { ...bundle, repairs: [{ ...observation, source: '{}' }] })).rejects.toThrow()
  await expect(readRepair([], repair)).rejects.toThrow()
  const { assetId, derivationPrefix, derivationSuffix, senderIdentityKey } = packet.report.custody
  let key = new CachedKeyDeriver(receiver).derivePrivateKey(
    colorProtocolID(assetId, derivationPrefix, derivationSuffix), COLOR_KEY_ID, senderIdentityKey)
  const destination = new P2PKH().lock(receiverSpend.toPublicKey().toHash()).toHex()
  const attempt = async (change: 'hold' | 'correction' | 'release' | 'retire') => {
    const i = history.length + 1
    const request = { change, requestId: 'review-' + i, timestamp: time(i), expiresAt: time(i, '10'),
      nonce: ('a' + i).repeat(32), controller: identity(receiver), destinationScript: change === 'retire' ? '' : destination,
      ...(change === 'correction' && { careNote: 'Dry with a cloth.' }), miningFee: { satoshis: 1, bytes: 100 } }
    const step = await pilot.prepare(origin, history, request, () => time(i, '01'))
    const previous = await pilot.read(origin, history)
    const review = { identity: identity(receiver), network: 'main' as const,
      previous, body: step.body, now: Date.parse(time(i, '01')) }
    expect(() => reviewDirectPermission({ ...review, previous: undefined, permission: 'spend' })).toThrow('missing-history')
    if (change === 'retire') {
      expect(() => reviewDirectPermission({ ...review, permission: 'spend' })).toThrow('wrong-wallet-role')
      expect(reviewDirectPermission({ ...review, permission: 'retire' }).irreversibleBurn).toBe(true)
    } else {
      expect(() => reviewDirectPermission({ ...review, permission: 'retire' })).toThrow()
      expect(reviewDirectPermission({ ...review, permission: 'spend' }).irreversibleBurn).toBe(false)
    }
    const hex = (bytes: Uint8Array) => Utils.toHex(Array.from(bytes))
    const actorSignature = hex(await sign(change === 'retire' || change === 'correction' ? issuer : receiver, step.actor))
    const proof = { actorSignature, publisherSignature: hex(await sign(publisher, await step.verifyActor(actorSignature))) }
    const tx = Transaction.fromHex(await step.offer(proof))
    const point = { tx: Transaction.fromHex(evidence.transactions.at(-1)!), index: 0 }
    const spend = proposedSpend(point, key, tx.outputs.map(o => ({ satoshis: o.satoshis!, lockingScript: o.lockingScript })))
    await spend.sign()
    const result = await step.complete(proof, undefined, spend.inputs[0].unlockingScript!.toHex())
    history.push(result.evidence)
    key = receiverSpend
    evidence.transactions.push(result.evidence.signed)
    expect(publicRead().history.at(-1)?.recordDigest).toBe(result.report.recordDigest)
    return result.report
  }
  await expect(attempt('release')).rejects.toThrow('wrong-hold')
  const hold = await attempt('hold')
  await expect(attempt('retire')).rejects.toThrow('outstanding-hold')
  expect((await attempt('correction')).hold).toBe(hold.recordId)
  expect((await attempt('release')).body.status).toBe('active')
  expect((await attempt('retire')).body.status).toBe('archived')
  expect(publicRead().receivingKey).toBeUndefined()
  expect(readDirectEvidence(pins, evidence, receipts).continuity).toBe('verified')
  await expect(attempt('hold')).rejects.toThrow('closed-or-unsupported')
  expect(() => readDirectEvidence({ ...pins, network: 'test' }, evidence)).toThrow('wrong-network')
  expect(() => readDirectEvidence({ ...pins, genesis: '00'.repeat(32) }, evidence)).toThrow()
  evidence.transactions.splice(1, 1)
  expect(publicRead).toThrow()
}, 30000)

async function treasuryFixture() {
  const { request, host, pilot, quote } = await fixture()
  const source = new P2PKH().lock(senderSpend.toPublicKey().toHash())
  const parent = new Transaction(1, [], [{ satoshis: 400, lockingScript: source }, { satoshis: 600, lockingScript: source }])
  parent.addInput({ sourceTXID: 'aa'.repeat(32), sourceOutputIndex: 0, sequence: 0xffffffff, unlockingScript: UnlockingScript.fromHex('00') })
  const beef = (tx: Transaction) => {
    const packet = new Beef()
    packet.mergeRawTx(parent.toBinary())
    packet.mergeRawTx(tx.toBinary())
    return packet.toBinaryAtomic(tx.id('hex'))
  }
  let proposal: Transaction
  const walletApi = {
    ...wallet(senderSpend),
    async abortAction() { return { aborted: true } },
    createAction: vi.fn(async (args: CreateActionArgs) => {
      const token = args.outputs![0]
      proposal = new Transaction()
      for (const sourceOutputIndex of [0, 1]) proposal.addInput({
        sourceTXID: parent.id('hex'), sourceOutputIndex, sequence: 0xffffffff, unlockingScript: new UnlockingScript(),
      })
      proposal.addOutput({ satoshis: token.satoshis, lockingScript: LockingScript.fromHex(token.lockingScript) })
      for (const satoshis of [200, 250]) proposal.addOutput({
        satoshis, lockingScript: new P2PKH().lock(receiverSpend.toPublicKey().toHash()),
      })
      return { signableTransaction: { tx: beef(proposal), reference: 'private-reference' },
        noSendChange: [1, 2].map(i => proposal.id('hex') + '.' + i) }
    }),
    signAction: vi.fn(async () => {
      expect(host.reserve).toHaveBeenCalledOnce()
      const tx = Transaction.fromHex(proposal.toHex())
      for (const input of tx.inputs) {
        input.sourceTransaction = parent
        input.unlockingScriptTemplate = new P2PKH().unlock(senderSpend, 'all', false)
      }
      await tx.sign()
      return { tx: beef(tx), txid: tx.id('hex') }
    }),
  }
  const treasury = { wallet: walletApi, identity: identity(senderSpend), miningFee: quote.miningFee,
    retain: vi.fn(), checkFunding: vi.fn(async () => {}), beforeSign: vi.fn(async () => {}) }
  const issue = () => pilot.issue(request, { ...host, treasury })
  return { issue, host, walletApi, treasury, pilot }
}

describe('Mainnet BRC-100 treasury', () => {
  it('binds all payments and wallet change to the approved action and verifies the public branch', async () => {
    const { issue, host, walletApi, pilot } = await treasuryFixture()
    const { expected, evidence, report } = await issue()
    expect(walletApi.createAction).toHaveBeenCalledWith(expect.objectContaining({
      options: { noSend: true, acceptDelayedBroadcast: false, signAndProcess: false, randomizeOutputs: false },
    }))
    expect(walletApi.signAction).toHaveBeenCalledWith({ reference: 'private-reference', spends: {},
      options: { noSend: true, acceptDelayedBroadcast: false } })
    expect(host.signReserved).not.toHaveBeenCalled()
    expect(host.confirm.mock.calls[0][0]).toMatchObject({ feeSatoshis: 50, totalSatoshis: 550, changeSatoshis: 450 })
    expect(JSON.stringify({ expected, evidence, report })).not.toContain('private-reference')
    const pins = { ...expected, fundingMode: 'brc100' as const, genesis: report.recordId.split(':')[0] }
    const branch = { funding: expected.funding, transactions: [evidence.signed],
      additionalInputs: expected.treasury!.additionalInputs }
    expect(readDirectEvidence(pins, branch, { [expected.requestId]: evidence.acceptance }).continuity).toBe('verified')
    expect(() => readDirectEvidence(pins, { ...branch, additionalInputs: [] })).toThrow()
    expect(() => readDirectEvidence({ ...pins, fundingMode: undefined }, branch)).toThrow('wrong-funding-mode')
    await expect(pilot.read(expected, { ...evidence, confirmation: '00' })).rejects.toThrow('bad-origin-confirmation')
    expected.treasury!.change.reverse()
    await expect(pilot.read(expected, evidence)).rejects.toThrow('review-changed')
  })

  it('rejects unrecognised change and never asks the wallet to sign', async () => {
    const { issue, walletApi, host } = await treasuryFixture()
    const create = walletApi.createAction.getMockImplementation()!
    walletApi.createAction.mockImplementationOnce(async args => ({ ...await create(args), noSendChange: [] }))
    await expect(issue()).rejects.toThrow('unexpected-change')
    expect(host.reserve).not.toHaveBeenCalled()
    expect(walletApi.signAction).not.toHaveBeenCalled()
  })

  it.each([[50, true], [51, false]])('prices each wallet input as the wallet does at %i sats', async (satoshis, covered) => {
    const { issue, walletApi, treasury } = await treasuryFixture()
    const create = walletApi.createAction.getMockImplementation()!
    walletApi.createAction.mockImplementationOnce(async args => {
      const result = await create(args)
      const unsigned = Transaction.fromAtomicBEEF(result.signableTransaction.tx)
      // The fixture leaves a 50 sat fee. Set a rate that charges exactly
      // "satoshis" for the size the wallet budgets.
      treasury.miningFee = { satoshis, bytes: unsigned.toBinary().length + 2 * 107 }
      return result
    })
    if (covered) expect((await issue()).report.body.op).toBe('ISSUE')
    else await expect(issue()).rejects.toThrow('fee-limit')
  })

  it('refuses a network change while the admin reviews the action', async () => {
    const { issue, walletApi, host } = await treasuryFixture()
    host.confirm.mockImplementationOnce(async () => {
      walletApi.getNetwork.mockResolvedValue({ network: 'testnet' })
      return 'approve-mainnet-issue'
    })
    await expect(issue()).rejects.toThrow('wrong-network')
    expect(walletApi.signAction).not.toHaveBeenCalled()
  })
})
