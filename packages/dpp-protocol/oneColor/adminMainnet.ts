/** Private server entry point for one direct General item. No network selection,
 * publication, public resolution or changes to the Testnet reader. */
import { COLOR_KEY_ID, colorProtocolID, ISSUE } from '@bsv/color-permission-module'
import { LockingScript, P2PKH, PublicKey, Transaction, UnlockingScript, Utils, type WalletInterface } from '@bsv/sdk'
import { decodeStrictCbor, encodeStrictCbor, OneColor } from '@bsv/templates'
import { canonicalJson } from '../src/canonicalJson.js'
import { isSampleBranch } from './mainnetSample.js'
import { generalItem } from './general.js'
import { priceDirectIssue, unlockBytes, type FeeTerms } from './funding.js'
import { evidenceDigest, verifyAcceptance } from './reader.js'
import {
  actorProof, check, digest, DIRECT_FORMAT, directRequirements, isMap, originProof, PROCESSOR, PROTOCOL,
  publisherProof, recipientProof, utc, verifies, type Acceptance, type Decision, type MainnetIssue,
  type Proof, type RecordEnvelope,
} from './record.js'
import { candidate, livePayload, parseTransaction, plainLock, verifySpend, type Source } from './transaction.js'

const carrier = 500
const feeCeiling = 1000
const hex = (bytes: Uint8Array) => Utils.toHex(Array.from(bytes))
type Wallet = Pick<WalletInterface, 'getPublicKey' | 'getNetwork' | 'createSignature'>
type Quote = { network: 'main', funding: Source, miningFee: FeeTerms['miningFee'] }
type Envelope = RecordEnvelope<MainnetIssue>

const requestFields = ['network', 'passportId', 'subject', 'publicJSON', 'protectedDigest', 'issuer',
  'publisher', 'controller', 'requestId', 'nonce', 'timestamp', 'expiresAt'] as const
export type MainnetRequest = Pick<MainnetIssue, typeof requestFields[number]>
export type MainnetExpectations = MainnetRequest & Quote & { destinationScript: string }
export type MainnetEvidence = { signed: string, acceptance: Acceptance, confirmation: string }
export type MainnetReview = Readonly<MainnetExpectations & {
  format: typeof DIRECT_FORMAT, carrierSatoshis: number, feeSatoshis: number, totalSatoshis: number,
  changeSatoshis: number, changeScript: string | null, layoutDigest: string,
}>

// The application owns authentication. Only install these callbacks on the
// trusted server. An account reference is never an on-chain signing identity.
export type AdminAccess = {
  enabled: boolean
  network: 'main'
  currentAdmin(): Promise<string | undefined>
}

export type MainnetHost = {
  issuer: Wallet
  publisher: Wallet
  holder: Wallet & {
    confirmReceipt(review: MainnetReview, unsigned: string): Promise<'accept-mainnet-issue' | 'decline'>
  }
  now(): string
  maxFeeSatoshis: number
  maxSpendSatoshis: number
  // Resolve the current unspent coin and mining policy independently of the request.
  quote(requestId: string): Promise<Quote>
  confirm(review: MainnetReview): Promise<'approve-mainnet-issue' | 'decline'>
  // Atomically reserve the request and outpoint in a durable journal. A
  // duplicate or interrupted attempt must never issue another signature.
  reserve(review: MainnetReview, acceptance: Acceptance, unsigned: string): Promise<boolean>
  signReserved(requestId: string, unsigned: string): Promise<string>
}

function custody({ issuer, requestId }: MainnetRequest) {
  return { version: 1, assetId: ISSUE, senderIdentityKey: issuer,
    derivationPrefix: 'dpp4-mainnet-pilot', derivationSuffix: requestId } as const
}

function checkRequest(r: MainnetRequest) {
  check(r.network === 'main', 'wrong-network')
  check(typeof r.passportId === 'string' && r.passportId.length > 0 &&
    typeof r.requestId === 'string' && /^[a-z0-9-]{1,64}$/.test(r.requestId) &&
    typeof r.nonce === 'string' && /^[a-f0-9]{64}$/.test(r.nonce) &&
    typeof r.protectedDigest === 'string' && /^[a-f0-9]{64}$/.test(r.protectedDigest), 'bad-request')
  check(utc(r.timestamp) && utc(r.expiresAt) && r.expiresAt > r.timestamp &&
    Date.parse(r.expiresAt) - Date.parse(r.timestamp) <= 600000, 'bad-time')
  const keys = [r.issuer, r.publisher, r.controller]
  check(new Set(keys).size === 3 && keys.every(k => typeof k === 'string' && /^0[23][a-f0-9]{64}$/.test(k)), 'bad-identities')
  check(typeof r.publicJSON === 'string', 'bad-product')
  const product = JSON.parse(r.publicJSON)
  check(canonicalJson(product) === r.publicJSON && typeof r.subject === 'string' &&
    generalItem.subjectOf(product) === r.subject, 'bad-product')
}

function validateQuote(q: Quote) {
  check(q?.network === 'main', 'wrong-network')
  check(q.funding, 'bad-funding')
  check(q.miningFee, 'bad-fee-rate')
  const { outpoint, satoshis, lockingScript } = q.funding
  check(typeof outpoint === 'string' && /^[a-f0-9]{64}:(0|[1-9][0-9]{0,9})$/.test(outpoint) &&
    Number(outpoint.split(':')[1]) <= 0xffffffff && typeof lockingScript === 'string' && plainLock(lockingScript) &&
    Number.isSafeInteger(satoshis) && satoshis > carrier, 'bad-funding')
}

function layout(source: Source, record: Envelope, change: number) {
  const tx = new Transaction()
  const [sourceTXID, index] = source.outpoint.split(':')
  tx.addInput({ sourceTXID, sourceOutputIndex: Number(index), sequence: 0xffffffff, unlockingScript: new UnlockingScript() })
  tx.addOutput({ satoshis: carrier, lockingScript: OneColor.lockRemainder(null, 1n,
    LockingScript.fromHex(record.body.destinationScript), livePayload(record)) })
  if (change) tx.addOutput({ satoshis: change, lockingScript: LockingScript.fromHex(source.lockingScript) })
  return tx
}

// Reconstruct the only admissible record from independent expectations.
// Bound both DER signatures before signing, so their lengths cannot change the quote.
function terms(expected: MainnetExpectations) {
  checkRequest(expected)
  validateQuote(expected)
  const { passportId, subject, publicJSON, protectedDigest, issuer, publisher, controller, requestId,
    nonce, timestamp, expiresAt, funding, destinationScript, miningFee } = expected
  check(typeof destinationScript === 'string' && plainLock(destinationScript) &&
    destinationScript !== funding.lockingScript, 'wrong-destination')
  const body: MainnetIssue = {
    format: DIRECT_FORMAT, network: 'main', op: 'ISSUE', status: 'active',
    passportId, subject, publicJSON, protectedDigest,
    profile: generalItem.edition, profileDigest: generalItem.manifestDigest, profileUri: PROCESSOR,
    req: structuredClone(directRequirements), issuer, actor: issuer, publisher, controller,
    requestId, nonce, timestamp, expiresAt, destinationScript, units: 1, outputIndex: 0,
    carrierSatoshis: carrier, feeLimitSatoshis: feeCeiling,
  }
  const placeholder = new Uint8Array(72)
  const draft = layout(funding, { body, actorSignature: placeholder, publisherSignature: placeholder }, 0)
  const price = priceDirectIssue(draft, funding, miningFee, feeCeiling)
  body.feeLimitSatoshis = price.feeSatoshis
  return { body, ...price }
}

function inspect(expected: MainnetExpectations, signed: string, acceptance: Acceptance) {
  const { body, draftBytes, feeSatoshis, changeSatoshis } = terms(expected)
  const tx = parseTransaction(signed)
  check(tx.inputs.length === 1 && tx.inputs[0].unlockingScript!.toBinary().length <= unlockBytes, 'unsupported-layout')
  const payload = candidate(tx, undefined).token?.payload
  check(payload, 'missing-record')
  const fields = decodeStrictCbor(payload)
  check(isMap(fields) && isMap(fields.ext), 'bad-envelope')
  const envelope = fields.ext[PROCESSOR]
  check(isMap(envelope) && isMap(envelope.body), 'bad-envelope')
  check(envelope.body.network === 'main', 'wrong-network')
  const { actorSignature, publisherSignature } = envelope
  check(actorSignature instanceof Uint8Array && publisherSignature instanceof Uint8Array, 'bad-envelope')
  const record = { body, actorSignature, publisherSignature }
  const unsigned = layout(expected.funding, record, changeSatoshis)
  const actual = new Transaction(tx.version, tx.inputs.map(input => ({
    ...input, unlockingScript: new UnlockingScript(),
  })), tx.outputs, tx.lockTime)
  check(actual.toHex() === unsigned.toHex(), 'review-changed')
  check(tx.toBinary().length <= draftBytes && verifySpend(tx, [expected.funding]) === feeSatoshis, 'wrong-fee')
  check(verifies(body.issuer, actorProof(body), actorSignature), 'bad-actor-signature')
  check(verifies(body.publisher, publisherProof(body, actorSignature), publisherSignature), 'bad-publisher-signature')
  verifyAcceptance(tx, [expected.funding], body, acceptance)
  const txid = tx.id('hex')
  const recordId = txid + ':0'
  const recordDigest = digest(encodeStrictCbor(record))
  return { body, recordId, recordDigest, assetId: txid + '_0', custody: custody(body),
    settlement: 'unknown' as const, spendability: 'unknown' as const }
}

async function destination(wallet: Wallet, r: MainnetRequest, forSelf: boolean) {
  const { assetId, derivationPrefix, derivationSuffix } = custody(r)
  const { publicKey } = await wallet.getPublicKey({
    protocolID: colorProtocolID(assetId, derivationPrefix, derivationSuffix), keyID: COLOR_KEY_ID,
    counterparty: forSelf ? r.issuer : r.controller, forSelf,
  })
  return new P2PKH().lock(PublicKey.fromString(publicKey).toHash()).toHex()
}

async function walletCheck(wallet: Wallet, identity: string) {
  check((await wallet.getNetwork({})).network === 'mainnet', 'wrong-network')
  check((await wallet.getPublicKey({ identityKey: true })).publicKey === identity, 'wrong-wallet')
}

/** Open once per authenticated session. The handle becomes unusable as soon
 * as the role, session, deployment flag or selected network changes. */
export async function openAdminMainnetPilot(access: AdminAccess) {
  async function admin() {
    check(access.enabled === true && access.network === 'main', 'pilot-disabled')
    const id = await access.currentAdmin()
    check(access.enabled === true && access.network === 'main', 'pilot-disabled')
    check(typeof id === 'string' && id.trim().length > 0, 'admin-required')
    return id
  }
  const session = await admin()
  const guard = async () => check(await admin() === session, 'admin-changed')

  async function read(pins: MainnetExpectations, packet: MainnetEvidence) {
    await guard()
    const { signed, acceptance, confirmation } = packet
    const report = inspect(pins, signed, acceptance)
    const proof = originProof(report.body, report.recordId, report.recordDigest)
    check(typeof confirmation === 'string' && /^(?:[a-f0-9]{2}){1,72}$/.test(confirmation) &&
      verifies(report.body.issuer, proof, Uint8Array.from(Utils.toArray(confirmation, 'hex'))), 'bad-origin-confirmation')
    return report
  }

  async function issue(request: MainnetRequest, host: MainnetHost) {
    await guard()
    const r = structuredClone(request)
    check(r && Object.keys(r).length === requestFields.length &&
      requestFields.every(k => Object.hasOwn(r, k)), 'bad-request')
    checkRequest(r)
    check(isSampleBranch(r), 'mainnet-sample-required')
    const { issuer, publisher, holder } = host
    async function current() {
      await guard()
      const now = host.now()
      check(utc(now) && r.timestamp <= now && now < r.expiresAt, 'outside-window')
      return now
    }
    async function sign(wallet: Wallet, identity: string, proof: Proof) {
      await walletCheck(wallet, identity)
      await current()
      const { signature } = await wallet.createSignature({ ...proof, protocolID: PROTOCOL, counterparty: 'anyone' })
      await current()
      const bytes = Uint8Array.from(signature)
      check(verifies(identity, proof, bytes), 'bad-wallet-signature')
      return bytes
    }
    async function reviewTerms() {
      await current()
      await walletCheck(issuer, r.issuer)
      await walletCheck(publisher, r.publisher)
      await walletCheck(holder, r.controller)
      const destinationScript = await destination(issuer, r, false)
      check(destinationScript === await destination(holder, r, true), 'uncontrolled-destination')
      const quote = await host.quote(r.requestId)
      validateQuote(quote)
      // Never forward unrelated wallet metadata to the review or evidence.
      const { outpoint, lockingScript, satoshis } = quote.funding
      const expected = { ...r, funding: { outpoint, lockingScript, satoshis }, destinationScript,
        miningFee: { satoshis: quote.miningFee.satoshis, bytes: quote.miningFee.bytes } }
      const priced = terms(expected)
      const totalSatoshis = carrier + priced.feeSatoshis
      check(Number.isSafeInteger(host.maxFeeSatoshis) && priced.feeSatoshis <= host.maxFeeSatoshis &&
        Number.isSafeInteger(host.maxSpendSatoshis) && totalSatoshis <= host.maxSpendSatoshis, 'spending-limit')
      return { expected, ...priced, totalSatoshis }
    }

    const { expected, body, feeSatoshis, changeSatoshis, totalSatoshis } = await reviewTerms()
    const actorSignature = await sign(issuer, body.issuer, actorProof(body))
    const publisherSignature = await sign(publisher, body.publisher, publisherProof(body, actorSignature))
    const tx = layout(expected.funding, { body, actorSignature, publisherSignature }, changeSatoshis)
    const unsigned = tx.toHex()
    const review: MainnetReview = {
      ...expected, format: DIRECT_FORMAT, carrierSatoshis: carrier, feeSatoshis, totalSatoshis, changeSatoshis,
      changeScript: changeSatoshis ? expected.funding.lockingScript : null, layoutDigest: digest(tx.toBinary()),
    }
    const recheck = async () => {
      const fresh = await reviewTerms()
      check(canonicalJson(fresh.expected) === canonicalJson(expected), 'review-changed')
      await current()
    }
    await current()
    check(await host.confirm(structuredClone(review)) === 'approve-mainnet-issue', 'declined')
    await recheck()
    check(await holder.confirmReceipt(structuredClone(review), unsigned) === 'accept-mainnet-issue', 'holder-declined')
    await recheck()
    const decision: Decision = {
      slot: 'recipient', decision: 'accept', decisionAt: await current(), evidenceDigest: evidenceDigest(body),
    }
    const proof = recipientProof(tx, [expected.funding.satoshis], body, decision)
    const acceptance = { decision, signature: hex(await sign(holder, r.controller, proof)) }
    verifyAcceptance(tx, [expected.funding], body, acceptance)
    await recheck()
    check(await host.reserve(structuredClone(review), structuredClone(acceptance), unsigned) === true, 'reservation-refused')
    await recheck()
    const signed = await host.signReserved(r.requestId, unsigned)
    await current()
    const result = inspect(expected, signed, acceptance)
    const confirmation = hex(await sign(issuer, r.issuer, originProof(body, result.recordId, result.recordDigest)))
    const evidence = { signed, acceptance, confirmation }
    return { expected, evidence, report: await read(expected, evidence) }
  }
  return { issue, read }
}
