// Intentionally sign otherwise valid alternatives with the disposable test
// keys. This separates a subject refusal from a damaged spend or signature.
import { CachedKeyDeriver, P2PKH } from '@bsv/sdk'
import { COLOR_KEY_ID, colorProtocolID } from '@bsv/color-permission-module'
import { OneColor } from '@bsv/templates'
import { fundLayout } from '../../experimental/oneColor/funding.js'
import type { Body } from '../../oneColor/record.js'
import { receiver, envelope, recordScript } from './bicycle.js'
import { fundedJourney, type TrialProduct } from './funded.js'
import { local } from './walletHarness.js'

export async function alternateHold(product: TrialProduct) {
  const flow = await fundedJourney(local, product)
  const { body, draft, coins } = await flow.prepare(1)
  const { assetId, derivationPrefix, derivationSuffix, senderIdentityKey } = flow.issue.custody
  const key = new CachedKeyDeriver(receiver).derivePrivateKey(
    colorProtocolID(assetId, derivationPrefix, derivationSuffix), COLOR_KEY_ID, senderIdentityKey)
  async function signed(fields: Partial<Body>) {
    const record = await envelope({ ...body, ...fields }, receiver)
    const { tx } = fundLayout({ satoshis: 1, lockingScript: recordScript(record) },
      { tx: flow.issue.tx, index: 0, assetId: flow.trust.assetId }, coins,
      flow.trust.feeTerms[body.requestId], flow.trust.feeLimitSatoshis)
    tx.inputs[0].unlockingScriptTemplate = new OneColor().unlock(key, 'all', false)
    tx.inputs[1].unlockingScriptTemplate = new P2PKH().unlock(coins[0].key, 'all', false)
    await tx.sign()
    return [...draft.history, tx.toHex()]
  }
  return { signed, trust: flow.trust, acceptances: Object.fromEntries(flow.receipts), parents: flow.parents }
}
