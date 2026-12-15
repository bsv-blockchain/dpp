import { readFileSync } from 'node:fs'
import {
  MerklePath, PrivateKey, ProtoWallet, PublicKey, PushDrop, Transaction, UnlockingScript, Utils,
  type ChainTracker, type WalletInterface, type WalletProtocol,
} from '@bsv/sdk'
import {
  acceptanceCommitment, appendPublisherVersion, buildLockingScript, completeState, findDppOutputs, OWNER_PROTOCOL_ID, ownerBlobHash,
  ownerKeyFor, revealOwnerLinkage, decryptOwnerLinkage, signManagedAcceptance, verifyOwnerBlob, type DppStateDataV2,
} from '@bsv/dpp-protocol'
import { buildEpcisLifecycleAnchors, parseEpcisLifecycleClaim } from '@bsv/dpp-credentials/epcis-lifecycle'
import { ANYONE, makerPriv, ownerPriv } from '../helpers.js'
import { A1 as defaultAnchor, K2 as defaultPublisher, OPERATOR, OPERATORS, operatorPriv, policyChain, pub } from '../policy-fixture.js'

// The baseline uses published fixture keys. The edition collector replaces every signing role.
let A1 = defaultAnchor
let K2 = defaultPublisher
let issuer = makerPriv
let managed = ownerPriv
const holder = PrivateKey.fromHex('44'.repeat(32))
export let holderWallet = new ProtoWallet(holder)

// Only the collector and the recipients of a disposable fixture wallet share its key.
export function useFixtureHolder(key: PrivateKey) {
  holderWallet = new ProtoWallet(key)
}
export let managedWallet = new ProtoWallet(managed)
export let successor = PrivateKey.fromHex('55'.repeat(32))
export let exporter = PrivateKey.fromHex('77'.repeat(32))
export const passportId = 'https://id.gs1.org/01/09521234543213/21/BAT-0001'
export const checkedAt = '2026-11-10T10:00:00Z'
// The replacement publisher was authorised before closure. A new wallet cannot grant that authority.
const chain = policyChain()
const extension = appendPublisherVersion(chain, OPERATORS, { add: { key: pub(successor), role: 'state-publisher' } },
  operatorPriv, new Date('2026-11-09T12:00:00Z'))
export const trust = {
  publisherPolicy: { chain, operatorIdentityKeys: OPERATORS }, extension,
  passportId, checkedAt, policyId: 'shutdown-fixture@1', managedAcceptance: { required: true },
  publisherKeys: [pub(K2)], exporter: pub(exporter), successor: pub(successor),
  authority: {
    required: true as const, genesisIssuers: [pub(issuer)], acceptanceCustodians: [pub(K2)],
    anchoringServices: [pub(A1)],
  },
}
// Called only by the producer. No original issuer, custodian, exporter, anchor or operator
// key for this history is compiled into a reader or written to a delivery.
export function freshEditionAuthorities(replacement: PrivateKey) {
  const operator = PrivateKey.fromRandom()
  const operatorIdentityKeys = { [OPERATOR]: pub(operator) }
  K2 = PrivateKey.fromRandom()
  A1 = PrivateKey.fromRandom()
  issuer = PrivateKey.fromRandom()
  managed = PrivateKey.fromRandom()
  managedWallet = new ProtoWallet(managed)
  exporter = PrivateKey.fromRandom()
  successor = replacement
  const chain = policyChain({}, { operatorPriv: operator, K1: PrivateKey.fromRandom(), K2, A1 })
  const extension = appendPublisherVersion(chain, operatorIdentityKeys,
    { add: { key: pub(replacement), role: 'state-publisher' } }, operator, new Date('2026-11-09T12:00:00Z'))
  Object.assign(trust, {
    publisherPolicy: { chain, operatorIdentityKeys }, extension, publisherKeys: [pub(K2)],
    exporter: pub(exporter), successor: pub(replacement),
    authority: { required: true, genesisIssuers: [pub(issuer)], acceptanceCustodians: [pub(K2)], anchoringServices: [pub(A1)] },
  })
}

export function installEditionTrust(pins: typeof trust, replacement?: PrivateKey) {
  Object.assign(trust, pins)
  if (replacement) successor = replacement
}

const dataKey = { protocolID: [2, 'dpp owner data v1'] as WalletProtocol, keyID: passportId }
const secret = 'Synthetic service notes'
const notes = Utils.toArray('Assembly instructions', 'utf8')
const outpoint = (tx: Transaction) => ({ txid: tx.id('hex'), outputIndex: 0 })
const time = (day: number) => '2026-11-0' + day + 'T12:00:00Z'
const signedState = (tx: Transaction) => findDppOutputs(tx)[0].state

export function headers(roots: Record<number, string>): ChainTracker {
  return {
    currentHeight: async () => 900_000,
    isValidRootForHeight: async (root, height) => roots[height] === root,
  }
}

function input(tx: Transaction, sourceTransaction: Transaction, sourceOutputIndex: number) {
  tx.addInput({ sourceTransaction, sourceOutputIndex, unlockingScript: new UnlockingScript([]) })
}

/** Spend output zero and its synthetic change, exactly as the starter's local wallet does. */
async function write(data: DppStateDataV2, wallet: ProtoWallet, publisher: PrivateKey, source: Transaction) {
  const state = await completeState(data, wallet, new ProtoWallet(publisher))
  const tx = new Transaction()
  input(tx, source, 0)
  if (data.op !== 'ISSUE') input(tx, source, 1)
  tx.addOutput({ satoshis: 1, lockingScript: buildLockingScript(state, PublicKey.fromString(data.ownerIdentityKey)) })
  tx.addOutput({ satoshis: source.outputs.at(-1)!.satoshis! - 1_000, lockingScript: ANYONE })
  if (data.op !== 'ISSUE') {
    tx.inputs[0].unlockingScript = await new PushDrop(wallet as WalletInterface)
      .unlock(OWNER_PROTOCOL_ID, data.passportId, 'self').sign(tx, 0)
  }
  return tx
}

async function linkage(wallet: ProtoWallet, verifier: PrivateKey) {
  return decryptOwnerLinkage(await revealOwnerLinkage(passportId, wallet, pub(verifier)), new ProtoWallet(verifier))
}

async function destination(wallet: ProtoWallet) {
  const { publicKey } = await wallet.getPublicKey({ identityKey: true })
  return { identityKey: publicKey, destinationKey: await ownerKeyFor(passportId, wallet) }
}

export async function makeHistory(payloadPublic?: string) {
  // Freeze the synthetic header source before recovery. No proof under test gets to supply its own root.
  const roots: Record<number, string> = {}
  const prove = (tx: Transaction, height: number) => {
    const hash = tx.id('hex')
    // Edition readers receive only the relevant roots. A single-leaf root would reveal the transaction ID.
    tx.merklePath = payloadPublic === undefined ? MerklePath.fromCoinbaseTxidAndHeight(hash, height) :
      new MerklePath(height, [[{ offset: 0, hash: 'ab'.repeat(32) }, { offset: 1, hash, txid: true }]])
    roots[height] = tx.merklePath.computeRoot(hash)
    return tx
  }
  const funding = (height: number) => {
    const tx = new Transaction()
    tx.lockTime = height
    tx.addOutput({ satoshis: 10_000, lockingScript: ANYONE })
    return prove(tx, height)
  }
  const genesis: DppStateDataV2 = {
    version: '2', op: 'ISSUE', passportId, timestamp: time(1), eventData: '',
    ownerIdentityKey: await ownerKeyFor(passportId, new ProtoWallet(issuer)),
    actorIdentityKey: pub(issuer), actorKeyId: 'manufacturer',
    payloadPublic: payloadPublic ?? JSON.stringify({ name: 'Cell pack', instructionsSha256: ownerBlobHash(notes) }),
    payloadOwnerHash: '', previousTxid: '', previousOutputIndex: null,
    lineageGenesis: null, controlLinkage: '', authorisationCommitment: '',
  }
  const first = prove(await write(genesis, new ProtoWallet(issuer), K2, funding(800_000)), 800_001)
  const transfer = async (previous: Transaction, actor: PrivateKey, recipient: Awaited<ReturnType<typeof destination>>, day: number, plaintext: number[]) => {
    const sender = new ProtoWallet(actor)
    const { identityKey, destinationKey } = recipient
    const { ciphertext } = await sender.encrypt({ ...dataKey, counterparty: identityKey, plaintext })
    const receipt = await signManagedAcceptance({
      acceptanceFormat: 'dpp-managed-acceptance@2', requestId: 'delivery-' + day, passportId,
      lineageGenesis: outpoint(first), expectedPredecessor: outpoint(previous),
      termsDigest: ownerBlobHash(Utils.toArray('delivery', 'utf8')),
      offer: { holderIdentityKey: pub(actor), createdAt: time(day - 1), expiresAt: time(day + 1),
        mechanism: 'named-recipient', recipientRef: identityKey },
      acceptance: { recipientIdentityKey: identityKey, destinationKey, acceptedAt: time(day), evidenceKind: 'custodian-attested' },
      custodian: pub(K2),
    }, new ProtoWallet(K2))
    const tx = await write({
      ...genesis, op: 'TRANSFER', timestamp: time(day), actorIdentityKey: pub(actor), actorKeyId: 'sender',
      ownerIdentityKey: destinationKey, controlLinkage: await linkage(sender, K2),
      previousTxid: previous.id('hex'), previousOutputIndex: 0, lineageGenesis: outpoint(first),
      authorisationCommitment: acceptanceCommitment(receipt), payloadOwnerHash: ownerBlobHash(ciphertext),
    }, sender, K2, previous)
    if (!await tx.verify(headers(roots))) throw new Error('Transfer input did not unlock')
    return { tx: prove(tx, 800_000 + day), receipt, ciphertext }
  }
  const delivery = await transfer(first, issuer, await destination(managedWallet), 2, Utils.toArray(secret, 'utf8'))
  const { plaintext } = await managedWallet.decrypt({ ...dataKey, counterparty: pub(issuer), ciphertext: delivery.ciphertext })
  const exit = await transfer(delivery.tx, managed, await destination(holderWallet), 3, plaintext)
  const vectors = JSON.parse(readFileSync(new URL('../../../../fixtures/vectors/dpp/epcis-lifecycle/v1.json', import.meta.url), 'utf8'))
  const body: string = vectors.vectors.find((v: { id: string }) => v.id === 'object-event-repair').input.claim
  const [lockingScript] = await buildEpcisLifecycleAnchors(parseEpcisLifecycleClaim(body), pub(A1), new ProtoWallet(A1))
  const anchor = new Transaction()
  input(anchor, funding(800_004), 0)
  anchor.addOutput({ satoshis: 1, lockingScript })
  prove(anchor, 800_005)
  const alternate = await write({ ...genesis, passportId: passportId.replace('id.gs1.org', 'other.example') }, new ProtoWallet(issuer), K2, funding(800_006))
  prove(alternate, 800_007)
  return {
    states: [first, delivery.tx, exit.tx], anchor, body, notes, roots: Object.freeze(roots), alternate,
    custody: { receipts: [delivery.receipt, exit.receipt], ciphertext: exit.ciphertext, counterparty: pub(managed) },
    beforeExit: { ciphertext: delivery.ciphertext, counterparty: pub(issuer) },
  }
}

export async function openTier(tip: Transaction, ciphertext: number[], reader: Pick<ProtoWallet, 'decrypt'>, counterparty: string) {
  if (!verifyOwnerBlob(ciphertext, signedState(tip).payloadOwnerHash)) return false
  try {
    return Utils.toUTF8((await reader.decrypt({ ...dataKey, counterparty, ciphertext })).plaintext) === secret
  } catch (error) {
    if (error instanceof Error && /decrypt|authentic|integrity|tag/i.test(error.message)) return false
    throw error
  }
}

/** The candidate must spend this exact output. A valid state signature alone cannot pass. */
export async function attemptUpdate(history: Transaction[], actor: ProtoWallet, tracker: ChainTracker, payloadPublic?: string) {
  const tip = history.at(-1)!
  const last = signedState(tip)
  const tx = await write({
    version: '2', op: 'UPDATE', passportId, timestamp: checkedAt, eventData: '',
    actorIdentityKey: (await actor.getPublicKey({ identityKey: true })).publicKey, actorKeyId: 'holder', ownerIdentityKey: last.ownerIdentityKey,
    payloadPublic: payloadPublic ?? last.payloadPublic, payloadOwnerHash: last.payloadOwnerHash,
    previousTxid: tip.id('hex'), previousOutputIndex: 0, lineageGenesis: outpoint(history[0]),
    controlLinkage: await linkage(actor, successor), authorisationCommitment: '',
  }, actor, successor, tip)
  try {
    return await tx.verify(tracker) ? tx : undefined
  } catch (error) {
    if (error instanceof Error && /script evaluation|checksig|script verification|signature/i.test(error.message)) return undefined
    throw error
  }
}
