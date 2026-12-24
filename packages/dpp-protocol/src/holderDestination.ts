/**
 * Experimental, private handover check. This is separate from chain verification
 * and from the managed acceptance record. See spec/holder-handover.md.
 */
import { PublicKey, Signature, Transaction, UnlockingScript, Utils, type WalletInterface } from '@bsv/sdk'
import { bindAcceptanceToState, inspectManagedAcceptance, MANAGED_ACCEPTANCE_FORMAT, type ManagedAcceptanceRecord } from './acceptance.js'
import { canonicalJson } from './canonicalJson.js'
import { OWNER_PROTOCOL_ID } from './constants.js'
import { CONTROL_REFUSALS, ownerKeyFor, verifyOwnerLinkage, type OwnerKeyWallet, type OwnerLinkageProver } from './owner.js'
import { verifyServerSignature, verifyUserSignature, type DataSigner } from './signatures.js'
import { checkGenesisState, checkTransition } from './transition.js'
import type { DppStateV2, Outpoint } from './types.js'
import { findDppOutputs } from './verifyChain.js'

/** Supply independently authenticated expectations, never keys selected by the candidate. */
export type HolderDestinationRequest = {
  network: 'main' | 'test'
  passportId: string
  requestId: string
  /** Fresh 32-byte random challenge, lowercase hex. Enforce single use in the writer's journal. */
  nonce: string
  termsDigest: string
  createdAt: string
  expiresAt: string
  recipientIdentityKey: string
  actorIdentityKey: string
  publisherIdentityKey: string
} & ({ op: 'ISSUE' } | {
  op: 'TRANSFER'
  lineageGenesis: Outpoint
  /** Raw transaction hex of the independently verified current tip. */
  predecessor: string
  custodianIdentityKey: string
  receipt: unknown
})

/** Private evidence. Open revealOwnerLinkage with decryptOwnerLinkage for the intended verifier. */
export interface HolderDestinationProof {
  signature: string
  linkage: string
}

export type HolderDestinationResult = 'matched' | 'request' | 'window' | 'output' | 'lock' | 'actor' |
  'publisher' | 'predecessor' | 'receipt' | 'recipient' | 'proof'

type Transfer = Extract<HolderDestinationRequest, { op: 'TRANSFER' }>
type Prepared = { destination: string; data: number[] }
const digest = (value: string) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const key = (value: string) => typeof value === 'string' && /^0[23][0-9a-f]{64}$/.test(value)

function utc(value: string): boolean {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return false
  const normal = new Date(value).toISOString()
  return value === normal || value === normal.replace('.000Z', 'Z')
}

function rawTransaction(hex: string): Transaction {
  const tx = Transaction.fromHex(hex)
  // Reject a truncated or extended encoding even if a decoder consumes only a prefix.
  if (new Transaction(tx.version, tx.inputs, tx.outputs, tx.lockTime).toHex() !== hex.toLowerCase()) {
    throw new Error('invalid transaction encoding')
  }
  return tx
}

function spendsOnce(tx: Transaction, txid: string, outputIndex: number): boolean {
  return tx.inputs.filter(i => i.sourceTXID === txid && i.sourceOutputIndex === outputIndex).length === 1
}

function checkExit(tx: Transaction, state: DppStateV2, request: Transfer): HolderDestinationResult | undefined {
  try {
    const previous = rawTransaction(request.predecessor)
    const outputs = findDppOutputs(previous)
    const txid = previous.id('hex')
    if (outputs.length !== 1 || request.lineageGenesis == null) return 'predecessor'
    const { state: prior, outputIndex } = outputs[0]
    // Check the supplied tip locally. Its historical publisher, lock holder
    // and earlier ancestry still require the caller's independent verification.
    if (prior.version !== '2' || !verifyUserSignature(prior) || !spendsOnce(tx, txid, outputIndex)) return 'predecessor'
    if (prior.op === 'ISSUE') {
      if (checkGenesisState(prior) != null) return 'predecessor'
    } else if (!prior.lineageGenesis || prior.previousOutputIndex == null ||
        !spendsOnce(previous, prior.previousTxid, prior.previousOutputIndex)) return 'predecessor'
    const genesis = prior.lineageGenesis ?? { txid, outputIndex }
    if (genesis.txid !== request.lineageGenesis.txid || genesis.outputIndex !== request.lineageGenesis.outputIndex) return 'predecessor'
    const failure = checkTransition(prior, state, txid, { prevOutputIndex: outputIndex, lineageGenesis: genesis })
    if (failure) return Object.values(CONTROL_REFUSALS).some(reason => reason === failure) ? 'actor' : 'predecessor'
  } catch {
    return 'predecessor'
  }
  const inspection = inspectManagedAcceptance(request.receipt, { custodians: [request.custodianIdentityKey] })
  if (inspection.failures.length || inspection.signatureValid !== true) return 'receipt'
  const record = request.receipt as ManagedAcceptanceRecord
  // Inspection checks the optional named recipient reference when present.
  // Always bind the signed acceptance to the independently paired recipient.
  if (record.acceptance.recipientIdentityKey !== request.recipientIdentityKey) return 'recipient'
  if (record.acceptanceFormat !== MANAGED_ACCEPTANCE_FORMAT || record.custodian !== request.publisherIdentityKey ||
      !utc(record.acceptance.acceptedAt) ||
      record.requestId !== request.requestId || record.termsDigest !== request.termsDigest ||
      record.offer.createdAt !== request.createdAt || record.offer.expiresAt !== request.expiresAt ||
      bindAcceptanceToState(record, state).length) return 'receipt'
}

function prepare(candidate: string, request: HolderDestinationRequest, at: Date): Prepared | HolderDestinationResult {
  try {
    if (!['main', 'test'].includes(request.network) || !['ISSUE', 'TRANSFER'].includes(request.op) ||
        !digest(request.nonce) || !digest(request.termsDigest) || !utc(request.createdAt) || !utc(request.expiresAt) ||
        !key(request.publisherIdentityKey) || !key(request.recipientIdentityKey) ||
        typeof request.requestId !== 'string' || !request.requestId.trim() || /[\u0000-\u001f\u007f-\u009f]/u.test(request.requestId) ||
        Utils.toArray(request.requestId, 'utf8').length > 128) return 'request'
    const tx = rawTransaction(candidate)
    const outputs = findDppOutputs(tx)
    if (outputs.length !== 1) return 'output'
    const { state, lockingPublicKey } = outputs[0]
    if (state.version !== '2' || state.op !== request.op || state.passportId !== request.passportId) return 'output'
    if (lockingPublicKey.toString() !== state.ownerIdentityKey) return 'lock'
    if (state.actorIdentityKey !== request.actorIdentityKey || !verifyUserSignature(state)) return 'actor'
    if (!verifyServerSignature(state, request.publisherIdentityKey)) return 'publisher'
    // Only the new private proposal uses UTC seconds or milliseconds. A finer
    // timestamp could otherwise be rounded down to the decision instant.
    if (!utc(state.timestamp)) return 'window'
    const timestamp = Date.parse(state.timestamp)
    if (!(Date.parse(request.createdAt) <= timestamp && timestamp <= at.getTime() &&
          at.getTime() < Date.parse(request.expiresAt))) return 'window'
    if (request.op === 'TRANSFER') {
      const failure = checkExit(tx, state, request)
      if (failure) return failure
    } else if (checkGenesisState(state) != null || state.authorisationCommitment !== '') return 'output'

    // The action may still need its input signatures. Bind all outpoints,
    // sequences, payments, scripts (including field 15), version and lockTime.
    const inputs = tx.inputs.map(input => ({ ...input, unlockingScript: new UnlockingScript([]) }))
    const template = new Transaction(tx.version, inputs, tx.outputs, tx.lockTime)
    const { network, requestId, nonce, createdAt, expiresAt, recipientIdentityKey, publisherIdentityKey, termsDigest } = request
    const data = Utils.toArray(canonicalJson({
      purpose: 'dpp-holder-destination-proposal@1', network, requestId, nonce, createdAt, expiresAt,
      recipientIdentityKey, publisherIdentityKey, termsDigest, templateId: template.id('hex'),
    }), 'utf8')
    return { data, destination: state.ownerIdentityKey }
  } catch {
    return 'output'
  }
}

function signed(prepared: Prepared, signature: string): boolean {
  try {
    if (!/^(?:[0-9a-f]{2}){8,72}$/.test(signature)) return false
    const der = Signature.fromDER(signature, 'hex')
    return Utils.toHex(der.toDER() as number[]) === signature &&
      PublicKey.fromString(prepared.destination).verify(prepared.data, der)
  } catch {
    return false
  }
}

/** A trusted 80-byte block header, configured independently of the wallet and proposal. */
export interface WalletCheckpoint {
  readonly height: number
  readonly header: string
}

type NetworkReader = Partial<Pick<WalletInterface, 'getNetwork' | 'getHeaderForHeight'>>

/** Check the BRC-100 network and optionally distinguish chains reporting the same network name. */
export async function assertWalletNetwork(
  wallet: NetworkReader, expected: HolderDestinationRequest['network'], checkpoint?: WalletCheckpoint
): Promise<void> {
  if (!wallet?.getNetwork) throw new Error('wallet network unavailable')
  const { network } = await wallet.getNetwork({})
  if (!((expected === 'main' && network === 'mainnet') || (expected === 'test' && network === 'testnet'))) {
    throw new Error('wallet network mismatch')
  }
  if (checkpoint === undefined) return
  if (!wallet.getHeaderForHeight || !Number.isSafeInteger(checkpoint.height) || checkpoint.height < 1 ||
      typeof checkpoint.header !== 'string' || !/^[0-9a-f]{160}$/i.test(checkpoint.header) || /^0+$/.test(checkpoint.header)) {
    throw new Error('wallet checkpoint unavailable or invalid')
  }
  const { height, header } = checkpoint
  const found = await wallet.getHeaderForHeight({ height })
  if (typeof found?.header !== 'string' || found.header.toLowerCase() !== header.toLowerCase()) {
    throw new Error('wallet checkpoint mismatch')
  }
}

/** Check the proposed transaction before prompting a wallet. This does not establish recipient control. */
export function validDestinationProposal(candidate: string, request: HolderDestinationRequest, at: Date): boolean {
  return typeof prepare(candidate, request, at) !== 'string'
}

/** Sign the reviewed action with the actual spending child, without exporting a key or signing a spend. */
export async function proveHolderDestination(
  candidate: string, request: HolderDestinationRequest, at: Date,
  wallet: OwnerKeyWallet & Pick<OwnerLinkageProver, 'getPublicKey'> & DataSigner & NetworkReader,
  networkPolicy?: { checkpoint?: WalletCheckpoint }
): Promise<string> {
  const prepared = prepare(candidate, request, at)
  if (typeof prepared === 'string') throw new Error(`holder destination refused: ${prepared}`)
  const { passportId, recipientIdentityKey, network } = request
  const checkpoint = networkPolicy?.checkpoint === undefined ? undefined : { ...networkPolicy.checkpoint }
  if (networkPolicy !== undefined) await assertWalletNetwork(wallet, network, checkpoint)
  if ((await wallet.getPublicKey({ identityKey: true })).publicKey !== recipientIdentityKey ||
      await ownerKeyFor(passportId, wallet) !== prepared.destination) throw new Error('holder destination refused: recipient')
  // Wallet permission prompts can change the connected chain.
  if (networkPolicy !== undefined) await assertWalletNetwork(wallet, network, checkpoint)
  const { signature } = await wallet.createSignature({
    data: [...prepared.data], protocolID: OWNER_PROTOCOL_ID, keyID: passportId, counterparty: 'self',
  })
  if (networkPolicy !== undefined) await assertWalletNetwork(wallet, network, checkpoint)
  const hex = Utils.toHex(signature)
  if (!signed(prepared, hex)) throw new Error('holder destination refused: proof')
  return hex
}

/**
 * Check before release and again on the delivered transaction. A match covers
 * this template at the supplied decision time. It proves neither inclusion,
 * input validity, freshness, exclusive key control nor journal uniqueness.
 */
export function inspectHolderDestination(
  candidate: string, request: HolderDestinationRequest, at: Date, proof?: HolderDestinationProof
): HolderDestinationResult {
  const prepared = prepare(candidate, request, at)
  if (typeof prepared === 'string') return prepared
  if (!proof || !signed(prepared, proof.signature)) return 'proof'
  return verifyOwnerLinkage(request.recipientIdentityKey, prepared.destination, proof.linkage) ? 'matched' : 'recipient'
}

/** Replay a receipt after the recipient independently derives and checks the destination key.
 * Initial acceptance still requires inspectHolderDestination and its linkage check. */
export function verifyDeliverySignature(
  candidate: string, request: HolderDestinationRequest, at: Date, signature: string
): boolean {
  const prepared = prepare(candidate, request, at)
  return typeof prepared !== 'string' && signed(prepared, signature)
}
