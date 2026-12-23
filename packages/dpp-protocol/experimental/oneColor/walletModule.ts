import {
  ColorPermissionModule, ProfileDataError, ProfileParamsError, parseBalanceSelector, readProfiledTokenOutput,
  type ColorModuleStore, type ColorOverlayProvider, type RequiredProfileHandler,
} from '@bsv/color-permission-module'
import { Transaction, type InternalizeActionArgs, type ListOutputsArgs, type SignActionResult, type WalletInterface } from '@bsv/sdk'
import type { PermissionsModule } from '@bsv/wallet-toolbox-client'
import { check, PROCESSOR, readEnvelope } from './record.js'
import { attachedSources, verifySpend } from './transaction.js'
import { confirmOnce, reviewWalletAction, unsignedLayout, type WalletHost } from './walletReview.js'

// A custom BRC-207 receipt hook replaces the module's normal spendability
// test. Require the provider to return precisely this transaction and index.
async function requireCurrent(provider: ColorOverlayProvider, asset: string, tx: Transaction, index: number) {
  const txid = tx.id('hex')
  const answer = await provider.spendability(asset, [txid + '.' + index])
  check(answer.type === 'output-list' && answer.outputs.length === 1 &&
    answer.outputs[0].outputIndex === index &&
    Transaction.fromBEEF(answer.outputs[0].beef, txid).toHex() === tx.toHex(), 'unconfirmed-output')
}

type Session = {
  method: string
  checked: boolean
  approve?: (app: string, message: string) => Promise<boolean>
}

/** Dedicated offline p color registration for the General trial. Scope the
 * final permission callback to one in-flight module request. Never use the
 * app's description, a previous grant or a cache hit as passport approval. */
export function passportModule(
  wallet: WalletInterface, provider: ColorOverlayProvider, store: ColorModuleStore, host: WalletHost,
): PermissionsModule {
  let session: Session | undefined
  const handler: RequiredProfileHandler = {
    id: PROCESSOR,
    versions: [1, 2, 3, 4, 5, 6, 7, 8],
    operations: ['transfer', 'burn'],
    sendPolicy: 'plain-nosend',
    checkDescriptor(descriptor, req) {
      if (req.size !== 1 || !req.has(PROCESSOR) || descriptor.params !== null) {
        throw new ProfileParamsError('unsupported-processor')
      }
    },
    checkExt(value) {
      try { readEnvelope(value) } catch { throw new ProfileParamsError('invalid-passport-record') }
    },
    async checkPlanData(ctx, leaf, view) {
      const current = session
      const { originator, assetId, identityKey } = ctx
      const [input] = view.inputs
      if (!current || current.checked || typeof leaf !== 'string' || !/^[a-z0-9-]{1,64}$/.test(leaf) ||
        view.inputs.length !== 1 || !input.custody || input.inputIndex !== 0 ||
        input.role !== 'value' || input.amount !== 1n || view.outputs.length > 1 ||
        view.outputs.some(o => o.amount !== 1n || o.role !== 'value')) {
        throw new ProfileDataError('invalid-passport-plan')
      }
      current.checked = true
      const tx = view.tx
      // No final transaction or private decision exists at creation time.
      if (!tx) return
      check(current.method === 'signAction', 'unexpected-signing')
      const request = { originator, assetId, requestId: leaf }
      const source = tx.inputs[0].sourceTransaction
      check(source, 'missing-source')
      const inspect = async () => {
        await requireCurrent(provider, assetId, source, tx.inputs[0].sourceOutputIndex)
        const result = await reviewWalletAction(host, request, identityKey, 'spend', tx.toHex())
        check(result.evidence.history[0] === ctx.declarationTx.toHex() &&
          result.evidence.history.at(-1) === source.toHex(), 'wrong-history')
        // Require the host to supply the actual parents before releasing a
        // token signature, including coins wallet storage added after planning.
        const parents = attachedSources(tx)
        check(parents.every((p, i) => p.outpoint === result.sources[i].outpoint &&
          p.satoshis === result.sources[i].satoshis && p.lockingScript === result.sources[i].lockingScript),
        'wrong-source')
        const kept = view.outputs[0]?.custody !== undefined
        check(kept === (result.body.op === 'UPDATE'), 'wrong-custody')
        return result
      }
      // Only the module's final callback includes the actual signature scope.
      // It follows the module's own spendability check and precedes key use.
      current.approve = async (app, message) => {
        const consent = JSON.parse(message)
        const signature = consent.signatures?.[0]
        check(app === originator && consent.type === 'color_send' &&
          consent.assets?.length === 1 && consent.assets[0].assetId === assetId &&
          consent.signatures?.length === 1 && signature.inputIndex === 0 &&
          signature.outpoint === input.outpoint && signature.sighashType === 0x41, 'unsafe-signature')
        await confirmOnce(host, inspect)
        return true
      }
    },
    async admitReceipt(ctx, { assetId, tx, txid, outputIndex }) {
      check(session?.method === 'internalizeAction' && !session.checked, 'unexpected-receipt')
      const token = readProfiledTokenOutput(tx.outputs[outputIndex].lockingScript, { txid, vout: outputIndex })
      const attrs = token?.attributes
      check(attrs?.payload === 'map' && attrs.ext.status === 'valid', 'missing-record')
      const { requestId } = readEnvelope(attrs.ext.value.get(PROCESSOR)).body
      await confirmOnce(host, async () => {
        await requireCurrent(provider, assetId, tx, outputIndex)
        const request = { originator: ctx.originator, assetId, requestId }
        const result = await reviewWalletAction(host, request, ctx.identityKey, 'receive', tx.toHex())
        check(result.body.outputIndex === outputIndex &&
          (result.evidence.history[0] ?? tx.toHex()) === ctx.declarationTx.toHex(), 'wrong-history')
        return result
      })
      session.checked = true
      return { credit: 'settled' }
    },
  }

  const color = new ColorPermissionModule({
    wallet, provider, store, profiles: { [PROCESSOR]: handler },
    async requestTokenAccess(app, message) {
      const consent = JSON.parse(message)
      if (consent.type === 'color_access') {
        const balance = parseBalanceSelector(consent.basket)
        return balance?.role === 'value' && (await host.discloseBalance?.(app, balance.assetId)) === true
      }
      if (!session?.approve) return false
      const approve = session.approve
      delete session.approve
      return approve(app, message)
    },
  })
  return {
    capabilities: color.capabilities,
    // A balance grant reveals only the quantity for one named asset.
    // Never send raw wallet inventory, custody instructions or arbitrary tags.
    async handleRequest(req, next) {
      const args = req.args as ListOutputsArgs
      check(req.method === 'listOutputs' && parseBalanceSelector(args.basket)?.role === 'value' &&
        !args.tags?.length, 'unsupported-wallet-request')
      return color.handleRequest(req, next)
    },
    async onRequest(req) {
      check(!session, 'wallet-busy')
      check(['createAction', 'signAction', 'internalizeAction'].includes(req.method), 'unsupported-wallet-request')
      if (req.method === 'internalizeAction') {
        check((req.args as InternalizeActionArgs).outputs.length === 1, 'unexpected-receipt')
      }
      const current: Session = { method: req.method, checked: false }
      session = current
      try {
        const result = await color.onRequest(req)
        // An advisory ext or a different asset may never invoke this handler.
        check(current.checked && !current.approve, 'required-profile-missing')
        return result
      } finally {
        session = undefined
      }
    },
    async onResponse(res, ctx) {
      if (ctx.method === 'signAction') {
        const { tx, txid } = res as SignActionResult
        const layout = ctx.action?.transaction
        check(tx && layout, 'missing-result')
        const signed = Transaction.fromAtomicBEEF(tx)
        check(signed.id('hex') === txid && unsignedLayout(signed) === unsignedLayout(layout), 'review-changed')
        verifySpend(signed, attachedSources(signed))
      }
      return color.onResponse(res, ctx)
    },
  }
}
