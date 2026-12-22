import {
  P2PKH, ProtoWallet, PublicKey, Transaction, type CreateActionArgs,
} from '@bsv/sdk'
import { COLOR_KEY_ID, ColorPlan, colorProtocolID, ISSUE, type ColorOverlayProvider, type Custody } from '@bsv/color-permission-module'
import { canonicalJson } from '../../src/canonicalJson.js'
import { generalItem } from '../../experimental/oneColor/general.js'
import { fixedPublisher } from '../../experimental/oneColor/publishers.js'
import { readHistory, type Expectations } from '../../experimental/oneColor/reader.js'
import {
  CORRECTION_FORMAT, DELEGATED_FORMAT, DIRECT_FORMAT, FINDING_FORMAT, FORMAT, MANAGED_FORMAT, PROCESSOR, processors, supportsFindings,
  FUNDED_FORMAT, RECOVERY_FORMAT, type Acceptance, type Body, type Format, type RecordEnvelope,
} from '../../experimental/oneColor/record.js'
import { acceptOffer, fundIssue, unsignedLayout } from '../../experimental/oneColor/walletReview.js'
import { bicycle, envelope, identity, issuer, proposedSpend, publisher, receiver, recordScript, senderSpend, sourceOf } from './bicycle.js'
import { Admission, TestHost, testWallet, web } from './walletHarness.js'

const sender = identity(issuer)
const holder = identity(receiver)
export const time = (step: number, minutes = '00') =>
  '2026-12-19T' + String(9 + step).padStart(2, '0') + ':' + minutes + ':00.000Z'

export async function destination(assetId: string, counterparty: string, from = issuer) {
  const custody = {
    assetId, senderIdentityKey: identity(from), derivationPrefix: 'bicycle', derivationSuffix: assetId === ISSUE ? 'first' : 'second',
  }
  const { publicKey } = await new ProtoWallet(from).getPublicKey({
    protocolID: colorProtocolID(assetId, custody.derivationPrefix, custody.derivationSuffix),
    keyID: COLOR_KEY_ID, counterparty,
  })
  return { custody, script: new P2PKH().lock(PublicKey.fromString(publicKey).toHash()).toHex() }
}

export async function issueTerms(options: {
  fundingSatoshis?: number, passportId?: string, requestId?: string, nonce?: string, protectedDigest?: string,
  format?: Format, direct?: boolean, custodian?: string,
} = {}) {
  const format = options.format ?? FORMAT
  const { serial, satoshis } = {
    [FORMAT]: { serial: '04', satoshis: 600 },
    [CORRECTION_FORMAT]: { serial: '06', satoshis: 597 },
    [FINDING_FORMAT]: { serial: '07', satoshis: 596 },
    [DIRECT_FORMAT]: { serial: '08', satoshis: 595 },
    [MANAGED_FORMAT]: { serial: '09', satoshis: 594 },
    [DELEGATED_FORMAT]: { serial: '10', satoshis: 593 },
    [RECOVERY_FORMAT]: { serial: '11', satoshis: 592 },
    [FUNDED_FORMAT]: { serial: '12', satoshis: 1000 },
  }[format]
  const funding = {
    tx: new Transaction(1, [], [{
      lockingScript: new P2PKH().lock(senderSpend.toPublicKey().toHash()), satoshis: options.fundingSatoshis ?? satoshis,
    }]),
    index: 0,
  }
  const controller = options.direct ? holder : sender
  const first = await destination(ISSUE, options.custodian ?? controller)
  const serialNumber = 'BIKE-' + serial
  const careNote = format === CORRECTION_FORMAT ? 'Wipe the frame with a damp cltoh.' : bicycle.careNote
  const body: Body = {
    format, network: 'test', op: 'ISSUE', status: 'active',
    passportId: options.passportId ?? 'https://passports.example/bikes/0' + serial,
    subject: 'item:CITY-01/' + serialNumber, publicJSON: canonicalJson({ ...bicycle, serialNumber, careNote }),
    protectedDigest: options.protectedDigest ?? 'aa'.repeat(32), profile: generalItem.edition, profileDigest: generalItem.manifestDigest,
    profileUri: PROCESSOR, req: processors[format],
    issuer: sender, actor: sender, publisher: identity(publisher),
    controller, requestId: options.requestId ?? 'wallet-0', nonce: options.nonce ?? '40'.repeat(32),
    timestamp: time(0), expiresAt: time(0, '10'),
    outputIndex: 0, units: 1, carrierSatoshis: format === FUNDED_FORMAT ? 1 : 500, feeLimitSatoshis: 100, destinationScript: first.script,
  }
  const trust = {
    funding: sourceOf(funding), assetId: '', passportId: body.passportId, subject: body.subject, issuer: sender,
    publisher: body.publisher, feeLimitSatoshis: 100, destinations: options.direct ? {} : { [sender]: first.script },
    ...(options.direct && { initialHolder: {
      controller, destinationScript: first.script, ...(options.custodian && { custodian: options.custodian }),
    } }),
  } satisfies Expectations
  return { body, funding, first, trust }
}

export async function issueFixture(options?: Parameters<typeof issueTerms>[0]) {
  const { body, funding, first, trust } = await issueTerms(options)
  const tx = proposedSpend(funding, senderSpend, [{ satoshis: 500, lockingScript: recordScript(await envelope(body)) }])
  const host = new TestHost({ trust, history: [], acceptances: new Map() }, time(0, '05'))
  const request = { requestId: body.requestId, assetId: '', originator: web }
  const unsigned = unsignedLayout(tx)
  const sign = async () => {
    await tx.sign()
    return tx.toHex()
  }
  const fund = (signer = sign) => fundIssue(host, new ProtoWallet(issuer), request, unsigned, first.custody, signer)
  return { body, tx, host, trust, first, fund, sign, unsigned, request }
}

export function action(body: Body, outputs: CreateActionArgs['outputs'], source: Transaction, custody?: Custody) {
  const assetId = body.assetId!
  const plan: ColorPlan = {
    version: 1, assets: [assetId], ownedOutputs: custody ? [{ ...custody, outputIndex: 0 }] : [],
    operations: [{ assetId, operation: body.op === 'RETIRE' ? 'burn' : 'transfer' }],
    inputPositions: [], changePositions: [], sighashTypes: [], profileData: { [PROCESSOR]: { [assetId]: body.requestId } },
  }
  const args: CreateActionArgs = {
    description: 'View product information', // Intentionally misleading. The wallet must derive the effect.
    inputs: [{ outpoint: source.id('hex') + '.0', inputDescription: 'Passport', unlockingScriptLength: 108 }],
    inputBEEF: source.toBEEF(), labels: ColorPlan.toLabels(plan), outputs,
    options: { randomizeOutputs: false, signAndProcess: false, noSend: true },
  }
  return { args, plan }
}

export async function journey(
  origin = web, connect?: (assetId: string) => ColorOverlayProvider, protectedDigest?: string, format: Format = FORMAT,
) {
  const { body: issue, host, trust, tx, first, fund } = await issueFixture({ protectedDigest, format })
  const { assetId, signed } = await fund()
  const next = await destination(assetId, holder)
  const pins = { ...trust, assetId, destinations: { ...trust.destinations, [holder]: next.script } }
  const provider = new Admission(tx)
  const walletProvider = connect ? { ...connect(assetId), issue: tx } : provider
  const receipts = new Map<string, Acceptance>()
  const history = [signed]
  // Each participant receives its own copy of the verified prefix.
  host.facts = { trust: pins, history: [], acceptances: new Map() }
  const senderWallet = testWallet(issuer, walletProvider, host)
  const recipientHost = new TestHost({ trust: structuredClone(pins), history: [signed], acceptances: new Map() }, time(1, '05'), origin)
  const recipient = testWallet(receiver, walletProvider, recipientHost, origin)

  async function transferOffer(deployment = tx) {
    await senderWallet.receive(deployment, first.custody)
    provider.current = deployment
    host.facts.history = [deployment.toHex()]
    host.time = time(1, '06')
    return prepare(1)
  }
  async function prepare(i: 1 | 2 | 3 | 4, change?: Partial<Body>) {
    const before = readHistory(history, pins, generalItem, receipts).history.at(-1)!
    const outgoing = i === 1
    const closing = i === 4
    const step = format === FORMAT ? i : history.length
    const body: Body = {
      ...issue, publicJSON: before.body.publicJSON, assetId, previous: before.recordId, previousDigest: before.recordDigest,
      actor: outgoing || closing ? sender : holder, controller: holder,
      requestId: 'wallet-' + step, nonce: String(40 + step).repeat(32), timestamp: time(step), expiresAt: time(step, '10'),
      op: outgoing ? 'TRANSFER' : closing ? 'RETIRE' : 'UPDATE',
      status: i === 2 ? 'inactive' : closing ? 'archived' : 'active',
      destinationScript: closing ? '' : next.script, carrierSatoshis: closing ? 0 : 500 - 100 * i,
      units: closing ? 0 : 1,
    }
    if (i === 2 && change?.op !== 'TRANSFER') body.event = {
      eventFormat: 'dpp-event@1', changeReason: 'hold', ...(!supportsFindings(format) && { scope: 'transfer-and-retirement' }),
    }
    if (i === 3) body.event = {
      eventFormat: 'dpp-event@1', changeReason: 'release', references: [{ purpose: 'target', recordId: before.holds[0] ?? before.recordId }],
    }
    if (closing) body.event = { eventFormat: 'dpp-event@1', changeReason: 'profile:voluntary-closure' }
    Object.assign(body, change)
    return prepareRecord(step, await envelope(body, body.actor === holder ? receiver : issuer), outgoing)
  }
  function prepareRecord(i: number, record: RecordEnvelope, outgoing = false) {
    const { body } = record
    const source = provider.current
    const outputs = [{
      satoshis: body.carrierSatoshis, lockingScript: recordScript(record).toHex(), outputDescription: 'Passport record',
    }]
    if (body.op === 'RETIRE') outputs.push({
      satoshis: source.outputs[0].satoshis! - 100, lockingScript: next.script, outputDescription: 'Return change',
    })
    const custody = !outgoing && body.op === 'UPDATE' ? next.custody : undefined
    const { args, plan } = action(body, outputs, source, custody)
    const wallet = outgoing ? senderWallet : recipient
    const owner = outgoing ? host : recipientHost
    owner.time = time(i, '06')
    async function create() {
      const { signableTransaction } = await wallet.client.createAction(args)
      if (!signableTransaction) throw new Error('Expected a pending wallet action')
      const { reference } = signableTransaction
      const unsigned = Transaction.fromAtomicBEEF(signableTransaction.tx).toHex()
      async function accept(target = recipientHost, key = receiver, instructions = next.custody) {
        const proof = await acceptOffer(target, new ProtoWallet(key),
          { requestId: body.requestId, originator: target.originator, assetId }, unsigned, instructions)
        receipts.set(body.requestId, proof)
        owner.facts.acceptances = new Map(receipts)
        target.facts.acceptances = new Map(receipts)
      }
      async function release() {
        const result = await wallet.client.signAction({ reference, spends: {}, options: { noSend: true } })
        const actual = Transaction.fromAtomicBEEF(result.tx!)
        provider.current = actual
        history.push(actual.toHex())
        return actual
      }
      return { accept, release, unsigned, reference }
    }
    return { args, plan, create, body }
  }
  return { provider, assetId, first, next, pins, tx, host, senderWallet, recipientHost, recipient, history, receipts,
    transferOffer, prepare, prepareRecord }
}

export async function transferred(origin: string, format: Format, protectedDigest?: string) {
  const f = await journey(origin, undefined, protectedDigest, format)
  const offer = await (await f.transferOffer()).create()
  await offer.accept()
  await f.recipient.receive(await offer.release(), f.next.custody)
  f.recipientHost.facts.history = [...f.history]
  return { ...f, pins: { ...f.pins, publisher: fixedPublisher(f.pins.publisher) } }
}

/** Shared by the offline command and the two origin checks. */
export async function runWalletTrial(origin: string) {
  const flow = await journey(origin)
  const { host, senderWallet, recipient, recipientHost, history, pins, next, receipts } = flow
  const pending = await (await flow.transferOffer()).create()
  const signaturesBeforeAcceptance = senderWallet.counts.signatures
  await pending.accept()
  const received = await pending.release()
  await recipient.receive(received, next.custody)
  for (const i of [2, 3, 4] as const) {
    recipientHost.facts.history = [...history]
    const plan = await flow.prepare(i)
    const action = await plan.create()
    await action.release()
  }
  const report = readHistory(history, pins, generalItem, receipts)
  return {
    scope: 'Offline General example with simulated funding, storage, admission and decisions',
    assetId: pins.assetId, subject: pins.subject, signaturesBeforeAcceptance,
    continuity: report.continuity, refusal: report.refusal, settlement: report.settlement,
    spendability: report.spendability, access: report.access,
    steps: report.history.map(({ body, recordId }) => ({
      recordId, operation: body.op, status: body.status, controller: body.units ? body.controller : null,
    })),
    sender: { counts: senderWallet.counts, reviews: host.prompts },
    recipient: { counts: recipient.counts, reviews: recipientHost.prompts },
  }
}
