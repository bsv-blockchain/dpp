import { Transaction, UnlockingScript } from '@bsv/sdk'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  acceptanceCommitment, bindAcceptanceToState, decryptOwnerLinkage, findDppOutputs, inspectHolderDestination,
  inspectManagedAcceptance, proveHolderDestination, revealOwnerLinkage, signManagedAcceptance,
  assertWalletNetwork, validDestinationProposal, verifyDeliverySignature, type HolderDestinationRequest,
} from '../src/index.js'
import {
  buildChainV2Fixture, controllerKeyOf, controlLinkageOf, custodianPriv, custodianWallet, fixtureAcceptanceClaim,
  idKey, issuerPriv, issuerWallet, makeDataV2, outpointOf, PASSPORT_ID_V2, recipientPriv, recipientWallet,
  signedStateV2, stateTxV2, strangerPriv, strangerWallet,
} from './helpers-v2.js'

const request = {
  network: 'test', requestId: 'delivery-01', nonce: 'ab'.repeat(32), termsDigest: '12'.repeat(32),
  passportId: PASSPORT_ID_V2, actorIdentityKey: idKey(issuerPriv), publisherIdentityKey: idKey(custodianPriv),
  recipientIdentityKey: idKey(recipientPriv), createdAt: '2026-09-06T08:00:00Z', expiresAt: '2026-09-06T10:00:00Z',
  op: 'ISSUE',
} as const
const decision = new Date('2026-09-06T09:01:00Z')
const destination = controllerKeyOf(recipientPriv)
const exitAt = new Date('2026-09-08T10:35:00Z')

// Re-sign the entire offer and proposed TRANSFER for each historical tip.
async function exitFrom(tip: Transaction, named?: 'with-ref' | 'without-ref') {
  const [{ state, outputIndex }] = findDppOutputs(tip)
  if (state.version !== '2') throw new Error('expected a version 2 tip')
  const previous = outpointOf(tip, outputIndex)
  const lineageGenesis = state.lineageGenesis ?? previous
  const claim = await fixtureAcceptanceClaim(lineageGenesis, previous)
  if (named) {
    claim.offer.mechanism = 'named-recipient'
    if (named === 'without-ref') delete claim.offer.recipientRef
    else claim.offer.recipientRef = request.recipientIdentityKey
  }
  const receipt = await signManagedAcceptance(claim, custodianWallet)
  const transfer = await signedStateV2(makeDataV2({
    op: 'TRANSFER', timestamp: '2026-09-08T10:30:00Z', ownerIdentityKey: destination, lineageGenesis,
    previousTxid: previous.txid, previousOutputIndex: outputIndex, controlLinkage: controlLinkageOf(issuerPriv),
    authorisationCommitment: acceptanceCommitment(receipt),
  }))
  const exit: HolderDestinationRequest = {
    ...request, op: 'TRANSFER', predecessor: tip.toHex(), lineageGenesis, receipt, custodianIdentityKey: receipt.custodian,
    requestId: receipt.requestId, termsDigest: receipt.termsDigest, createdAt: receipt.offer.createdAt, expiresAt: receipt.offer.expiresAt,
  }
  const raw = (lock: string) => stateTxV2(transfer, lock, { tx: tip, outputIndex }).toHex()
  return { exit, receipt, proposed: raw(destination), diverted: raw(idKey(custodianPriv)) }
}

describe('proposed holder destination check', () => {
  let candidate: string
  let proof: { signature: string; linkage: string }
  beforeAll(async () => {
    const issue = stateTxV2(await signedStateV2(makeDataV2({ ownerIdentityKey: destination })), destination)
    issue.addInput({ sourceTXID: '11'.repeat(32), sourceOutputIndex: 2, unlockingScript: new UnlockingScript([]) })
    candidate = issue.toHex()
    const signature = await proveHolderDestination(candidate, request, decision, recipientWallet)
    const revelation = await revealOwnerLinkage(PASSPORT_ID_V2, recipientWallet, idKey(custodianPriv))
    proof = { signature, linkage: await decryptOwnerLinkage(revelation, custodianWallet) }
  })

  it('checks the proposal before approval and binds delivery replay to the original terms', () => {
    expect(validDestinationProposal(candidate, request, decision)).toBe(true)
    expect(verifyDeliverySignature(candidate, request, decision, proof.signature)).toBe(true)
    expect(verifyDeliverySignature(candidate, request, decision, '00')).toBe(false)
    for (const change of [
      { network: 'main' as const }, { recipientIdentityKey: idKey(strangerPriv) }, { nonce: '12'.repeat(32) },
      { termsDigest: '30'.repeat(32) }, { expiresAt: '2026-09-06T11:00:00Z' },
    ]) expect(verifyDeliverySignature(candidate, { ...request, ...change }, decision, proof.signature)).toBe(false)
    expect(validDestinationProposal(candidate, request, new Date(request.expiresAt))).toBe(false)
    expect(validDestinationProposal('deadbeef', request, decision)).toBe(false)
  })

  it('checks the selected network and a trusted header around wallet approval', async () => {
    const checkpoint = { height: 123, header: 'ab'.repeat(80) }
    const wallet = {
      getPublicKey: recipientWallet.getPublicKey.bind(recipientWallet),
      createSignature: vi.fn(recipientWallet.createSignature.bind(recipientWallet)),
      getNetwork: vi.fn(async (): Promise<{ network: 'testnet' | 'mainnet' }> => ({ network: 'testnet' })),
      getHeaderForHeight: vi.fn(async () => ({ header: checkpoint.header.toUpperCase() })),
    }
    const prove = () => proveHolderDestination(candidate, request, decision, wallet, { checkpoint })
    await expect(assertWalletNetwork({}, 'test')).rejects.toThrow('unavailable')
    await expect(assertWalletNetwork(wallet, 'main')).rejects.toThrow('network mismatch')
    await expect(assertWalletNetwork({ getNetwork: wallet.getNetwork }, 'test', checkpoint)).rejects.toThrow('checkpoint')
    await expect(assertWalletNetwork(wallet, 'test', { ...checkpoint, header: 'ab' })).rejects.toThrow('checkpoint')
    wallet.getHeaderForHeight.mockResolvedValueOnce({ header: 'cd'.repeat(80) })
    await expect(prove()).rejects.toThrow('checkpoint mismatch')
    wallet.getHeaderForHeight.mockRejectedValueOnce(new Error('no header'))
    await expect(prove()).rejects.toThrow('no header')
    wallet.getNetwork.mockResolvedValueOnce({ network: 'testnet' }).mockResolvedValueOnce({ network: 'mainnet' })
    await expect(prove()).rejects.toThrow('network mismatch')
    expect(wallet.createSignature).not.toHaveBeenCalled()
    wallet.getNetwork.mockResolvedValueOnce({ network: 'testnet' }).mockResolvedValueOnce({ network: 'testnet' }).mockResolvedValueOnce({ network: 'mainnet' })
    await expect(prove()).rejects.toThrow('network mismatch')
    expect(wallet.createSignature).toHaveBeenCalledTimes(1)
    expect(verifyDeliverySignature(candidate, request, decision, await prove())).toBe(true)
    expect(wallet.getHeaderForHeight).toHaveBeenCalledWith({ height: checkpoint.height })
  })

  it('binds a wallet signature and private linkage to the actual ISSUE for a different actor', () => {
    expect(inspectHolderDestination(candidate, request, decision, proof)).toBe('matched')
    expect(inspectHolderDestination(candidate, request, decision, { ...proof, linkage: '00'.repeat(32) })).toBe('recipient')
    expect(inspectHolderDestination(candidate, request, decision, { ...proof, signature: '' })).toBe('proof')
    expect(inspectHolderDestination(candidate, request, decision, undefined)).toBe('proof')
  })

  it('refuses a different wallet and never asks a recipient to endorse a treasury lock', async () => {
    await expect(proveHolderDestination(candidate, request, decision, strangerWallet)).rejects.toThrow('recipient')
    const treasury = stateTxV2(await signedStateV2(makeDataV2({ ownerIdentityKey: destination })), idKey(custodianPriv))
    await expect(proveHolderDestination(treasury.toHex(), request, decision, recipientWallet)).rejects.toThrow('lock')
    const other = stateTxV2(await signedStateV2(makeDataV2()), controllerKeyOf(issuerPriv))
    await expect(proveHolderDestination(other.toHex(), request, decision, recipientWallet)).rejects.toThrow('recipient')
  })

  it('signs the exact action template, allowing only unlocking scripts to change', () => {
    const modify = (edit: (tx: Transaction) => void) => {
      const tx = Transaction.fromHex(candidate)
      edit(tx)
      const updated = new Transaction(tx.version, tx.inputs, tx.outputs, tx.lockTime)
      return inspectHolderDestination(updated.toHex(), request, decision, proof)
    }
    expect(modify(tx => { tx.inputs[0].unlockingScript = UnlockingScript.fromHex('51') })).toBe('matched')
    expect(modify(tx => { tx.inputs[0].sourceOutputIndex++ })).toBe('proof')
    expect(modify(tx => { tx.outputs[0].satoshis = 2 })).toBe('proof')
    expect(modify(tx => { tx.lockTime++ })).toBe('proof')
    expect(modify(tx => { tx.outputs.push(tx.outputs[0]) })).toBe('output')
    expect(inspectHolderDestination('deadbeef', request, decision, proof)).toBe('output')
  })

  it('refuses replay across offers, networks and decision windows', async () => {
    for (const change of [
      { network: 'main' as const }, { nonce: '12'.repeat(32) }, { requestId: 'other' },
      { termsDigest: '30'.repeat(32) }, { expiresAt: '2026-09-06T11:00:00Z' },
    ]) expect(inspectHolderDestination(candidate, { ...request, ...change }, decision, proof)).toBe('proof')
    for (const at of [new Date(request.createdAt), new Date(request.expiresAt), new Date(NaN)]) {
      expect(inspectHolderDestination(candidate, request, at, proof)).toBe('window')
    }
    expect(inspectHolderDestination(candidate, { ...request, passportId: 'another' }, decision, proof)).toBe('output')
    expect(inspectHolderDestination(candidate, { ...request, nonce: '' }, decision, proof)).toBe('request')
    for (const change of [{ createdAt: '1' }, { createdAt: '2026-02-31T00:00:00Z' },
      { expiresAt: '2026-09-06T12:00:00' }, { requestId: 'a\nb' }]) {
      await expect(proveHolderDestination(candidate, { ...request, ...change }, decision, recipientWallet)).rejects.toThrow('request')
    }
  })

  it('refuses a private proposal with a finer clock than the decision or an offset timestamp', async () => {
    const at = new Date('2026-09-06T09:00:00.000Z')
    for (const timestamp of ['2026-09-06T09:00:00.0001Z', '2026-09-06T11:00:00+02:00']) {
      const state = await signedStateV2(makeDataV2({ ownerIdentityKey: destination, timestamp }))
      const raw = stateTxV2(state, destination).toHex()
      expect(inspectHolderDestination(raw, request, at, proof)).toBe('window')
      await expect(proveHolderDestination(raw, request, at, recipientWallet)).rejects.toThrow('window')
    }
  })

  it('checks the exact challenge even if a wallet changes its copy before signing', async () => {
    await expect(proveHolderDestination(candidate, request, decision, {
      getPublicKey: recipientWallet.getPublicKey.bind(recipientWallet),
      createSignature: args => {
        args.data[0] ^= 1
        return recipientWallet.createSignature(args)
      },
    })).rejects.toThrow('proof')
  })

  it('checks a managed transfer at output one, including the receipt, controller and exact predecessor', async () => {
    const { txs, states, acceptance } = await buildChainV2Fixture()
    const at = new Date('2026-09-08T10:35:00Z')
    const exit: HolderDestinationRequest = {
      ...request, op: 'TRANSFER', requestId: acceptance.requestId, termsDigest: acceptance.termsDigest,
      createdAt: acceptance.offer.createdAt, expiresAt: acceptance.offer.expiresAt, custodianIdentityKey: acceptance.custodian,
      receipt: acceptance, lineageGenesis: outpointOf(txs[0], 0), predecessor: txs[1].toHex(),
    }
    const proposed = stateTxV2(states[2], destination, { tx: txs[1], outputIndex: 0 }, true).toHex()
    const signature = await proveHolderDestination(proposed, exit, at, recipientWallet)
    const check = (change: Partial<typeof exit>, raw = proposed) =>
      inspectHolderDestination(raw, { ...exit, ...change }, at, { ...proof, signature })
    expect(validDestinationProposal(proposed, exit, at)).toBe(true)
    expect(verifyDeliverySignature(proposed, exit, at, signature)).toBe(true)
    const wrong = { ...exit, predecessor: txs[3].toHex() }
    expect(validDestinationProposal(proposed, wrong, at)).toBe(false)
    expect(verifyDeliverySignature(proposed, wrong, at, signature)).toBe(false)
    expect(check({})).toBe('matched')
    expect(check({}, txs[2].toHex())).toBe('lock')
    expect(check({ receipt: undefined })).toBe('receipt')
    expect(check({ receipt: { ...acceptance, signature: '00' } })).toBe('receipt')
    expect(check({ lineageGenesis: outpointOf(txs[0], 1) })).toBe('predecessor')
    expect(check({ predecessor: txs[3].toHex() })).toBe('predecessor')

    // Both expected signers can sign a new state. The same receipt still
    // binds, but the actor supplies no proof of control over the old output.
    const state = states[2]
    if (state.version !== '2') throw new Error('expected a version 2 transfer')
    const uncontrolled = await signedStateV2({ ...state, controlLinkage: '' })
    const unauthorised = stateTxV2(uncontrolled, destination, { tx: txs[1], outputIndex: 0 }, true).toHex()
    expect(check({}, unauthorised)).toBe('actor')
    await expect(proveHolderDestination(unauthorised, exit, at, recipientWallet)).rejects.toThrow('actor')

    const altered = await signedStateV2({ ...state, payloadPublic: '{"different":true}' })
    const changed = stateTxV2(altered, destination, { tx: txs[1], outputIndex: 0 }, true).toHex()
    expect(check({}, changed)).toBe('proof')
  })

  it.each(['with-ref', 'without-ref'] as const)('checks a named recipient %s on exit from an earlier treasury and publisher', async named => {
    const issue = await signedStateV2(makeDataV2(), issuerWallet, strangerWallet)
    const treasury = stateTxV2(issue, idKey(strangerPriv), undefined, true)
    const { exit, proposed, diverted, receipt } = await exitFrom(treasury, named)
    const signature = await proveHolderDestination(proposed, exit, exitAt, recipientWallet)
    const check = (change: Partial<typeof exit> = {}, raw = proposed) =>
      inspectHolderDestination(raw, { ...exit, ...change }, exitAt, { ...proof, signature })
    expect(check()).toBe('matched')
    expect(check({ recipientIdentityKey: idKey(strangerPriv) })).toBe('recipient')
    expect(check({ receipt: { ...receipt, offer: { ...receipt.offer, recipientRef: idKey(strangerPriv) } } })).toBe('receipt')
    const [{ state }] = findDppOutputs(Transaction.fromHex(diverted))
    if (state.version !== '2') throw new Error('expected a version 2 transfer')
    expect(inspectManagedAcceptance(receipt).failures).toEqual([])
    expect(bindAcceptanceToState(receipt, state)).toEqual([])
    expect(check({}, diverted)).toBe('lock')
    await expect(proveHolderDestination(diverted, exit, exitAt, recipientWallet)).rejects.toThrow('lock')
  })

  it('refuses malformed or unsigned tips before any recipient wallet call, even with a fresh signed offer', async () => {
    const issue = await signedStateV2(makeDataV2())
    const genesis = stateTxV2(issue, idKey(custodianPriv))
    const origin = outpointOf(genesis, 0)
    const update = makeDataV2({
      op: 'UPDATE', previousTxid: origin.txid, previousOutputIndex: 0, lineageGenesis: origin,
      controlLinkage: controlLinkageOf(issuerPriv),
    })
    const wallet = { getPublicKey: vi.fn(), createSignature: vi.fn() }
    for (const tip of [
      stateTxV2({ ...issue, userSignature: [1] }, destination),
      stateTxV2(await signedStateV2(makeDataV2({ lineageGenesis: origin })), destination),
      stateTxV2(await signedStateV2({ ...update, lineageGenesis: null }), destination, { tx: genesis, outputIndex: 0 }),
      stateTxV2(await signedStateV2(update), destination, { tx: genesis, outputIndex: 1 }),
      stateTxV2(await signedStateV2({ ...update, previousTxid: '', previousOutputIndex: null }), destination),
    ]) {
      const { exit, proposed } = await exitFrom(tip)
      expect(inspectHolderDestination(proposed, exit, exitAt)).toBe('predecessor')
      await expect(proveHolderDestination(proposed, exit, exitAt, wallet)).rejects.toThrow('predecessor')
    }
    expect(wallet.getPublicKey).not.toHaveBeenCalled()
    expect(wallet.createSignature).not.toHaveBeenCalled()
  })
})
