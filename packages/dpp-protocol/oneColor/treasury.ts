// Modified for the DPP app General Mainnet pilot.
import { LockingScript, Transaction, UnlockingScript, type WalletInterface } from '@bsv/sdk'
import { minimumFee, type FeeTerms } from './funding.js'
import { check } from './record.js'
import { attachedSources, plainLock, verifyLayout, type Source } from './transaction.js'

type Payment = Omit<Source, 'outpoint'>
export type TreasuryPlan = { additionalInputs: Source[], change: Payment[] }
export type TreasuryDraft = { reference: string, unsigned: string, funding: Source, treasury: TreasuryPlan }
export type Treasury = {
  wallet: Pick<WalletInterface, 'getNetwork' | 'getPublicKey' | 'createAction' | 'signAction' | 'abortAction'>
  identity: string
  miningFee: FeeTerms['miningFee']
  // Only the trusted host may resume a previously retained, unsigned action.
  draft?: TreasuryDraft
  retain(draft: TreasuryDraft): void
  checkFunding(sources: Source[]): Promise<void>
  beforeSign(draft: TreasuryDraft): Promise<void>
}

// The wallet sets the fee, so size its inputs as it does. A low-S signature
// with its scope and a compressed key never need more than 107 bytes. The SDK
// estimate of 108 can round the minimum one satoshi above the wallet's fee.
const walletUnlockBytes = 107
const noSend = { noSend: true, acceptDelayedBroadcast: false } as const

export function treasuryLayout(funding: Source, plan: TreasuryPlan, output: Payment) {
  const tx = new Transaction()
  const sources = [funding, ...plan.additionalInputs]
  check(new Set(sources.map(s => s.outpoint)).size === sources.length, 'reused-input')
  for (const { outpoint, lockingScript } of sources) {
    const [sourceTXID, index] = outpoint.split(':')
    check(/^[a-f0-9]{64}:(0|[1-9][0-9]{0,9})$/.test(outpoint) && Number(index) <= 0xffffffff &&
      plainLock(lockingScript), 'bad-funding')
    tx.addInput({ sourceTXID, sourceOutputIndex: Number(index), sequence: 0xffffffff, unlockingScript: new UnlockingScript() })
  }
  for (const change of plan.change) check(plainLock(change.lockingScript) && change.satoshis > 0, 'unexpected-change')
  for (const { satoshis, lockingScript } of [output, ...plan.change]) {
    tx.addOutput({ satoshis, lockingScript: LockingScript.fromHex(lockingScript) })
  }
  const feeSatoshis = verifyLayout(tx, sources)
  const changeSatoshis = plan.change.reduce((sum, c) => sum + c.satoshis, 0)
  return { tx, sources, feeSatoshis, changeSatoshis }
}

export function priceTreasury(layout: ReturnType<typeof treasuryLayout>, rate: FeeTerms['miningFee'], ceiling: number) {
  const { tx, sources, feeSatoshis } = layout
  const draftBytes = tx.toBinary().length + sources.length * walletUnlockBytes
  check(feeSatoshis >= minimumFee(draftBytes, rate) && feeSatoshis <= ceiling, 'fee-limit')
  return { ...layout, draftBytes }
}

export async function prepareTreasury(host: Treasury, output: Payment) {
  if (host.draft) return structuredClone(host.draft)
  const result = await host.wallet.createAction({
    version: 1, lockTime: 0, description: 'Experimental 1Color Mainnet issue',
    outputs: [{ ...output, outputDescription: 'Experimental General passport' }],
    options: { ...noSend, randomizeOutputs: false, signAndProcess: false },
  })
  const proposed = result.signableTransaction
  check(proposed?.reference, 'missing-wallet-action')
  try {
    check(!result.tx && !result.txid, 'unexpected-signed-action')
    const tx = Transaction.fromAtomicBEEF(proposed.tx)
    const [funding, ...additionalInputs] = attachedSources(tx)
    check(funding, 'bad-funding')
    const id = tx.id('hex')
    // A plain payment is not sufficient. Every extra output must be
    // identified by the wallet as change of this exact unsigned action.
    const points = result.noSendChange ?? []
    check(points.length === tx.outputs.length - 1, 'unexpected-change')
    const change = tx.outputs.slice(1).map((o, i) => {
      check(points.includes(id + '.' + (i + 1)), 'unexpected-change')
      return { satoshis: o.satoshis!, lockingScript: o.lockingScript.toHex() }
    })
    const treasury = { additionalInputs, change }
    const unsigned = tx.toHex()
    check(treasuryLayout(funding, treasury, output).tx.toHex() === unsigned, 'review-changed')
    const draft = { reference: proposed.reference, unsigned, funding, treasury }
    host.retain(structuredClone(draft))
    return draft
  } catch (error) {
    await host.wallet.abortAction({ reference: proposed.reference })
    throw error
  }
}

export async function signTreasury(host: Treasury, draft: TreasuryDraft) {
  const result = await host.wallet.signAction({ reference: draft.reference, spends: {}, options: { ...noSend } })
  check(result.tx && result.txid, 'missing-wallet-signature')
  const tx = Transaction.fromAtomicBEEF(result.tx)
  check(tx.id('hex') === result.txid, 'wrong-wallet-transaction')
  const unsigned = new Transaction(tx.version, tx.inputs.map(i => ({ ...i, unlockingScript: new UnlockingScript() })),
    tx.outputs, tx.lockTime)
  check(unsigned.toHex() === draft.unsigned, 'review-changed')
  return tx.toHex()
}
