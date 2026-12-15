import { ProtoWallet, PushDrop, Transaction, Utils, type WalletInterface } from '@bsv/sdk'
import {
  bindAcceptanceToState, buildLockingScript, completeState, decryptOwnerLinkage, findDppOutputs,
  inspectHolderDestination, inspectManagedAcceptance, OWNER_PROTOCOL_ID, ownerBlobHash, ownerKeyFor,
  proveHolderDestination, revealOwnerLinkage, type HolderDestinationRequest,
} from '@bsv/dpp-protocol'
import { makerWallet, ownerPriv } from '../helpers.js'
import { K2, pub, STRANGER } from '../policy-fixture.js'
import { headers, holderWallet, makeHistory, managedWallet, passportId, trust } from './lifecycle.js'

/** Alternative branches use the same synthetic funding. No transaction leaves this process. */
export async function runCustodyCases() {
  const { states: [first, managed, released], custody, roots } = await makeHistory()
  const publisher = new ProtoWallet(K2)
  const recipient = (await holderWallet.getPublicKey({ identityKey: true })).publicKey
  const destination = await ownerKeyFor(passportId, holderWallet)
  const link = await revealOwnerLinkage(passportId, holderWallet, trust.publisherKeys[0])
  const linkage = await decryptOwnerLinkage(link, publisher)
  const termsDigest = ownerBlobHash(Utils.toArray('delivery', 'utf8'))
  const initial = findDppOutputs(first)[0].state
  if (initial.version !== '2') throw new Error('expected a version 2 genesis')
  const issued = await completeState({ ...initial, ownerIdentityKey: destination }, makerWallet, publisher)
  const issuance = new Transaction(first.version, first.inputs, [
    { ...first.outputs[0], lockingScript: buildLockingScript(issued, destination) }, first.outputs[1],
  ], first.lockTime)
  if (!await issuance.verify(headers(roots))) throw new Error('invalid funding for recipient issuance')
  const issue: HolderDestinationRequest = {
    op: 'ISSUE', passportId, network: 'test', requestId: 'issue-1', nonce: 'ab'.repeat(32), termsDigest,
    createdAt: '2026-11-01T11:00:00Z', expiresAt: '2026-11-01T13:00:00Z',
    recipientIdentityKey: recipient, actorIdentityKey: trust.authority.genesisIssuers[0],
    publisherIdentityKey: trust.publisherKeys[0],
  }
  const issueAt = new Date('2026-11-01T12:01:00Z')
  const issueSignature = await proveHolderDestination(issuance.toHex(), issue, issueAt, holderWallet)

  const receipt = custody.receipts[1]
  const exit: HolderDestinationRequest = {
    ...issue, op: 'TRANSFER', requestId: 'delivery-3', nonce: 'cd'.repeat(32),
    createdAt: '2026-11-02T12:00:00Z', expiresAt: '2026-11-04T12:00:00Z',
    lineageGenesis: { txid: first.id('hex'), outputIndex: 0 }, predecessor: managed.toHex(),
    actorIdentityKey: pub(ownerPriv), custodianIdentityKey: trust.authority.acceptanceCustodians[0], receipt,
  }
  const decision = new Date('2026-11-03T12:01:00Z')
  const signature = await proveHolderDestination(released.toHex(), exit, decision, holderWallet)
  const check = (change: Partial<typeof exit> = {}, tx = released, at = decision, proof = signature) =>
    inspectHolderDestination(tx.toHex(), { ...exit, ...change }, at, { signature: proof, linkage })

  // A co-operating former controller can spend to a different lock, keeping
  // both state signatures and the entire acceptance record byte-for-byte.
  const state = findDppOutputs(released)[0].state
  const treasury = buildLockingScript(state, await ownerKeyFor(passportId, managedWallet))
  const diverted = new Transaction(released.version, released.inputs.map(i => ({ ...i })), [
    { ...released.outputs[0], lockingScript: treasury }, released.outputs[1],
  ], released.lockTime)
  diverted.inputs[0].unlockingScript = await new PushDrop(managedWallet as WalletInterface)
    .unlock(OWNER_PROTOCOL_ID, passportId, 'self').sign(diverted, 0)
  if (!await diverted.verify(headers(roots))) throw new Error('the diverted spend must pass script verification')
  const divertedState = findDppOutputs(diverted)[0].state
  const receiptBoundOnWrongLock = divertedState.version === '2' &&
    inspectManagedAcceptance(receipt, { custodians: trust.authority.acceptanceCustodians }).failures.length === 0 &&
    bindAcceptanceToState(receipt, divertedState).length === 0
  const wrongInput = new Transaction(released.version, [released.inputs[1]], released.outputs, released.lockTime)
  return {
    issue: inspectHolderDestination(issuance.toHex(), issue, issueAt, { signature: issueSignature, linkage }),
    exit: check(), receiptBoundOnWrongLock,
    refusals: {
      wrongLock: check({}, diverted),
      wrongRecipient: check({ recipientIdentityKey: pub(STRANGER) }),
      alteredTerms: check({ termsDigest: 'ee'.repeat(32) }),
      alteredProof: check({}, released, decision, signature.slice(0, -2)),
      expired: check({}, released, new Date(exit.expiresAt)),
      staleTip: check({ predecessor: released.toHex() }),
      wrongInput: check({}, wrongInput),
      wrongActor: check({ actorIdentityKey: pub(STRANGER) }),
      wrongPublisher: check({ publisherIdentityKey: pub(STRANGER) }),
      wrongCustodian: check({ custodianIdentityKey: pub(STRANGER) }),
    },
  }
}
