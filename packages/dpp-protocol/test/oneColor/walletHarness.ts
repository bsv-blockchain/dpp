// Offline only. The real permissions manager and colour module sit above
// this in-memory store. Optional funding simulates wallet storage. No broadcast.
import {
  LockingScript, ProtoWallet, Transaction, UnlockingScript, Utils, WalletClient,
  type CreateActionArgs, type PrivateKey, type WalletInterface,
} from '@bsv/sdk'
import { WalletPermissionsManager, sdk } from '@bsv/wallet-toolbox-client'
import { assetBasket, ColorPlan, type ColorOverlayProvider, type Custody } from '@bsv/color-permission-module'
import { passportModule } from '../../experimental/oneColor/walletModule.js'
import { generalFor } from '../../experimental/oneColor/general.js'
import type { Approval, WalletEvidence, WalletHost, WalletReview } from '../../experimental/oneColor/walletReview.js'

export const web = 'passports.example'
export const local = 'wallet.example'

export class Admission implements ColorOverlayProvider {
  live = true
  constructor(readonly issue: Transaction, public current = issue) {}
  private answer(assetId: string, points: string[], tx: Transaction) {
    const outputs = assetId === this.issue.id('hex') + '_0' && points.includes(tx.id('hex') + '.0')
      ? [{ beef: tx.toBEEF(), outputIndex: 0 }] : []
    return { type: 'output-list' as const, outputs }
  }

  admission = async (asset: string, points: string[]) => this.answer(asset, points, this.issue)
  spendability = async (asset: string, points: string[]) => this.answer(asset, this.live ? points : [], this.current)
  async submit(): Promise<never> { throw new Error('Unexpected submission in offline trial') }
}

type Entry = { tx: Transaction, basket: string, customInstructions?: string, tags?: string[] }

type WalletFunding = {
  prepare(tx: Transaction): Transaction
  sign(tx: Transaction): Promise<void>
}

export function testWallet(
  key: PrivateKey, provider: ColorOverlayProvider & { issue: Transaction }, host: WalletHost, originator = web,
  funding?: WalletFunding,
) {
  const proto = new ProtoWallet(key)
  const stored = new Map<string, string>()
  let held: Entry | undefined
  let pending: { tx: Transaction, args: CreateActionArgs, reference: string } | undefined
  let serial = 0
  const faults: { changeResult?: (tx: Transaction) => Transaction } = {}
  const counts = { signatures: 0, releases: 0, credits: 0 }
  const backend: Partial<WalletInterface> = {
    getPublicKey: args => proto.getPublicKey(args),
    encrypt: args => proto.encrypt(args),
    decrypt: args => proto.decrypt(args),
    async createSignature(args) {
      counts.signatures++
      return proto.createSignature(args)
    },
    async internalizeAction(args) {
      const instructions = args.outputs[0].insertionRemittance!
      const tx = Transaction.fromAtomicBEEF(args.tx)
      if (held) throw new Error('Duplicate credit')
      held = { tx, ...instructions }
      counts.credits++
      return { accepted: true }
    },
    async listOutputs(args) {
      const inventory = args.basket === sdk.specOpBasketPrefixOutputs
      if (!held || (!inventory && args.basket !== held.basket)) return { totalOutputs: 0, outputs: [] }
      const { tx, customInstructions, tags } = held
      return {
        totalOutputs: 1, BEEF: tx.toBEEF(),
        outputs: [{
          outpoint: tx.id('hex') + '.0', satoshis: tx.outputs[0].satoshis!, spendable: !pending,
          lockingScript: tx.outputs[0].lockingScript.toHex(), customInstructions, tags,
        }],
      }
    },
    async createAction(args) {
      // This store holds only protected outputs. Exclude them from ordinary
      // funding even for a request that never entered the colour module.
      if (!ColorPlan.fromLabels(args.labels)) throw new Error('protected-funding')
      if (!held || pending || args.inputs?.length !== 1 || args.inputs[0].outpoint !== held.tx.id('hex') + '.0') {
        throw new Error('Input unavailable')
      }
      const reference = Utils.toBase64(Array(16).fill(++serial))
      const tx = new Transaction()
      tx.addInput({ sourceTransaction: held.tx, sourceOutputIndex: 0, unlockingScript: new UnlockingScript() })
      for (const o of args.outputs ?? []) {
        tx.addOutput({ lockingScript: LockingScript.fromHex(o.lockingScript), satoshis: o.satoshis })
      }
      pending = { args, tx: funding?.prepare(tx) ?? tx, reference }
      return { signableTransaction: { tx: pending.tx.toAtomicBEEF(), reference } }
    },
    async signAction(args) {
      if (!pending || pending.reference !== args.reference || !args.spends[0]) throw new Error('No reserved spend')
      const output = pending.args.outputs?.[0]
      const tx = new Transaction(1, [{
        ...pending.tx.inputs[0], unlockingScript: UnlockingScript.fromHex(args.spends[0].unlockingScript),
      }, ...pending.tx.inputs.slice(1)], pending.tx.outputs)
      if (funding) {
        if (!args.options?.noSend || args.options.sendWith?.length) throw new Error('Unexpected broadcast')
        await funding.sign(tx)
      }
      pending = undefined
      held = output?.basket ? {
        tx, basket: output.basket, customInstructions: output.customInstructions, tags: output.tags,
      } : undefined
      counts.releases++
      const result = faults.changeResult?.(tx) ?? tx
      return { txid: result.id('hex'), tx: result.toAtomicBEEF() }
    },
    async abortAction(args) {
      if (pending?.reference === args.reference) pending = undefined
      return { aborted: true }
    },
  }
  // Only the methods above exist. Any unexpected call fails the trial.
  const wallet = backend as WalletInterface
  const color = passportModule(wallet, provider, {
    get: async key => stored.get(key),
    set: async (key, value) => { stored.set(key, value) },
    delete: async key => { stored.delete(key) },
    keys: async prefix => [...stored.keys()].filter(key => key.startsWith(prefix)),
  }, host)
  const manager = new WalletPermissionsManager(wallet, 'admin.example', {
    permissionModules: { color }, seekSpendingPermissions: false, encryptWalletMetadata: true,
  })
  const connect = (app: string) => new WalletClient(manager, app)
  const client = connect(originator)
  return {
    client, connect, counts, faults, other: connect('other.example'),
    receive: (tx: Transaction, custody: Custody, app = originator) => connect(app).internalizeAction({
      tx: tx.toAtomicBEEF(), description: 'Receive a passport',
      outputs: [{
        outputIndex: 0, protocol: 'basket insertion', insertionRemittance: {
          basket: assetBasket(provider.issue.id('hex') + '_0', 'value'),
          customInstructions: JSON.stringify({ version: 1, ...custody }),
        },
      }],
    }),
  }
}

export class TestHost implements WalletHost {
  prompts: Readonly<WalletReview>[] = []
  answer?: Approval | 'decline'
  discloseBalance?: WalletHost['discloseBalance']
  duringPrompt?: () => void
  available = true
  constructor(public facts: WalletEvidence, public time: string, readonly originator = web,
    public profile = generalFor(facts.trust.subject)) {}
  now() { return this.time }
  network: 'testnet' | 'mainnet' = 'testnet'
  async getNetwork() { return { network: this.network } }
  // Optional second application explicitly paired by the test wallet.
  pairedOrigin?: string
  async evidence(request: { originator: string }) {
    const paired = this.pairedOrigin !== undefined && request.originator === this.pairedOrigin
    return this.available && (request.originator === this.originator || paired) ? this.facts : undefined
  }
  async confirm(review: Readonly<WalletReview>) {
    this.prompts.push(review)
    this.duringPrompt?.()
    return this.answer ?? review.approval
  }
}
