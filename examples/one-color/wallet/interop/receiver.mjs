// The second owner uses the original application stack and a real Wallet
// Toolbox installation with new, empty IndexedDB storage on every recovery.
import assert from 'node:assert/strict'
import { ProtoWallet, Transaction, Utils } from '@bsv/sdk'
import { sealCopy } from '../../../../packages/dpp-overlay/experimental/oneColor/recovery.ts'
import { install } from '../../../../packages/dpp-overlay/test/oneColor/toolbox.ts'
import { actorProof, publisherProof } from '../../../../packages/dpp-protocol/oneColor/record.ts'
import { generalItem } from '../../../../packages/dpp-protocol/oneColor/general.ts'
import { ownerFiles, ownerView } from '../../../../packages/dpp-protocol/experimental/oneColor/owner.ts'
import { unsignedLayout } from '../../../../packages/dpp-protocol/experimental/oneColor/walletReview.ts'
import { publisher, recordScript, sign } from '../../../../packages/dpp-protocol/test/oneColor/bicycle.ts'
import { workshop } from './workshop.mjs'
import { photo } from '../../../../packages/dpp-protocol/test/oneColor/photos.ts'
import { action, time } from '../../../../packages/dpp-protocol/test/oneColor/walletJourney.ts'
import { local } from '../../../../packages/dpp-protocol/test/oneColor/walletHarness.ts'
import { publish } from './publish.mjs'

export function receiver(buyer, trust, custody, receipts, sites, decisions) {
  const { assetId, passportId } = trust
  async function open(name, point, now, perform) {
    const { passport, colour: provider } = sites.api(name)
    const headers = sites.headers
    const source = { trust, headers, provider, lookup: () => passport.lookup({ passportId }),
      now: () => now, policy: { required: 1, maxAgeMs: 60000 } }
    const sealed = await sealCopy(new ProtoWallet(buyer), assetId, { recordId: point, custody, acceptances: receipts })
    const host = await install(buyer, trust, provider, headers, now, local, 1)
    try {
      assert.equal((await host.inventory()).totalOutputs, 0)
      const restored = await host.restore(sealed, source)
      assert.equal(restored.last.recordId, point)
      await assert.rejects(host.restore(sealed, source), /wallet-not-empty/)
      assert.equal((await host.inventory()).totalOutputs, 1)
      const result = await perform(host, restored)
      decisions.push(host.host.prompts.map(p => p.approval))
      assert.equal(host.submissions(), 0)
      return result
    } finally { await host.close() }
  }

  async function inspect(host, restored, delivery, pastGrant, now, route) {
    const key = (await host.wallet.getPublicKey({ identityKey: true })).publicKey
    const view = ownerView({ trust, profile: generalItem, history: restored.history,
      acceptances: restored.copy.acceptances }, key, [route])
    assert.equal(view.standing, 'current')
    assert(view.roles.controller && view.roles.spender && !view.roles.issuer)
    const { files, policy, grant } = delivery
    const read = (permit, entitled) => ownerFiles(view, { policy, files: structuredClone(files),
      options: { headers: sites.headers, verifiedAt: now, acceptances: Object.fromEntries(receipts),
        recipient: { wallet: host.wallet, grant: permit, entitled: async () => entitled } } }, true)
    assert.equal((await read(pastGrant, 'allow')).document, undefined)
    assert.equal((await read(grant, 'deny')).document, undefined)
    const result = await read(grant, 'allow')
    assert.equal(result.report.delivery, 'complete')
    assert.equal(result.report.inspection.outcome, 'verified')
    const { note, closeUp } = await workshop()
    assert.equal(result.document.note, note)
    assert(Buffer.from(result.document.photo).equals(closeUp))
    assert(Buffer.from(result.photo).equals(photo('bicycle')))
    assert(Buffer.from(result.optional).equals(photo('randonneur')))
  }

  // This edition has no external fee inputs. Measure the upper bound for
  // the script before asking the new controller or publisher to sign.
  async function update(name, previous, i, delivery, oldGrant) {
    const now = time(i, '05')
    return open(name, previous, now, async (host, restored) => {
      if (delivery) await inspect(host, restored, delivery, oldGrant, now, await sites.check([name]))
      const { last, history, tx } = restored
      const releasing = last.holds.length === 1
      const body = { ...last.body, op: 'UPDATE', actor: last.body.controller,
        status: releasing ? 'active' : 'inactive', requestId: 'new-holder-' + i,
        nonce: String(70 + i).repeat(32), timestamp: time(i), expiresAt: time(i, '10'),
        previous, previousDigest: last.recordDigest, event: { eventFormat: 'dpp-event@1',
          changeReason: releasing ? 'release' : 'hold',
          ...(releasing && { references: [{ purpose: 'target', recordId: last.holds[0] }] }) } }
      const upper = new Transaction()
      upper.addInput({ sourceTransaction: tx, sourceOutputIndex: 0 })
      upper.addOutput({ satoshis: body.carrierSatoshis, lockingScript: recordScript({
        body, actorSignature: new Uint8Array(72), publisherSignature: new Uint8Array(72),
      }) })
      body.feeLimitSatoshis = Math.ceil((unsignedLayout(upper).length / 2 + 108) / 1000)
      body.carrierSatoshis -= body.feeLimitSatoshis
      const actorSignature = await sign(buyer, actorProof(body))
      const publisherSignature = await sign(publisher, publisherProof(body, actorSignature))
      const script = recordScript({ body, actorSignature, publisherSignature })
      const { args } = action(body, [{ satoshis: body.carrierSatoshis,
        lockingScript: script.toHex(), outputDescription: 'Update passport' }], tx, custody)
      const result = await host.client.createAction(args)
      const { reference, tx: atomic } = result.signableTransaction
      const layout = Transaction.fromAtomicBEEF(atomic)
      assert.equal(layout.inputs.length, 1)
      assert.equal(layout.outputs.length, 1)
      const unsigned = unsignedLayout(layout)
      const draft = { trust, unsigned, custody, history, acceptances: [...receipts] }
      return publish(sites, name, draft, now, 900000 + 10 * i, async hex => {
        assert.equal(hex, unsigned)
        const answer = await host.client.signAction({ reference, spends: {}, options: { noSend: true } })
        assert.equal(host.host.prompts.at(-1).approval, releasing ? 'release' : 'hold')
        return Utils.toHex(answer.tx)
      })
    })
  }
  return { update }
}
