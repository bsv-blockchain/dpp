import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { Beef, BEEF_V2, ProtoWallet, Transaction, Utils } from '@bsv/sdk'
import { identity, issuer, receiver } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import type { exerciseFunding } from '../../../dpp-protocol/test/oneColor/funded.js'
import { local } from '../../../dpp-protocol/test/oneColor/walletHarness.js'
import { destination, time } from '../../../dpp-protocol/test/oneColor/walletJourney.js'
import { reply, sandbox } from '../../../dpp-protocol/test/oneColor/recovery.js'
import { unsignedLayout } from '../../../dpp-protocol/experimental/oneColor/walletReview.js'
import { readGeneralPassport } from '../../../dpp-protocol/oneColor/index.js'
import { prepareWalletHold } from './holderFunding.js'
import { sealCopy, type RecoverySource } from '../../experimental/oneColor/recovery.js'
import { Headers, operator } from './operators.js'
import { units } from './units.js'
import { install } from './toolbox.js'

it('restores the funded transfer, then lets Wallet Toolbox fund and sign an ordered update without sending', async () => {
  const f: Awaited<ReturnType<typeof exerciseFunding>>['fixture'] = JSON.parse(
    readFileSync(new URL('../../../dpp-protocol/test/oneColor/funded.json', import.meta.url), 'utf8'))
  const trust = { ...f.trust, fundingTransactions: f.fundingTransactions }
  const { assetId } = trust
  const headers = new Headers()
  const overlay = await operator(trust, headers)
  const provider = units(assetId, headers)
  const now = time(4, '05')
  const trial = sandbox()
  const owner = await install(issuer, trust, provider, headers, now, local, 1)
  try {
    const history = f.transactions.slice(0, 4).map(hex => Transaction.fromHex(hex))
    for (const [i, tx] of history.entries()) {
      headers.include(tx, 900_000 + i)
      expect(await overlay.submit(tx)).toBe('tm_dpp=admitted')
    }
    await provider.replay(await overlay.lookup())
    const balance = Transaction.fromHex(Object.values(f.fundingTransactions)[0])
    headers.include(balance, 899_999)
    const source: RecoverySource = {
      trust, headers, provider, lookup: () => overlay.lookup(), now: () => now, policy: { required: 1, maxAgeMs: 60_000 },
      funding: async id => {
        expect(id).toBe(balance.id('hex'))
        return balance.toAtomicBEEF()
      },
    }
    const { custody } = await destination(assetId, identity(issuer), receiver)
    const packet = await sealCopy(new ProtoWallet(issuer), assetId, {
      recordId: history[3].id('hex') + ':0', custody, acceptances: new Map(Object.entries(f.acceptances)),
    })
    await expect(owner.restore(packet, { ...source, funding: undefined })).rejects.toThrow('missing-source')
    const restored = await owner.restore(packet, source)
    const { last, tx, copy } = restored
    expect(tx.inputs.map(i => i.sourceTransaction!.id('hex'))).toEqual([history[2], history[1], balance].map(t => t.id('hex')))
    const { active, pins, parents, unsigned, reference } = await prepareWalletHold(owner, headers, trust, restored)
    trial.clock.time = now
    const writer = trial.open()
    const { key } = writer.reserve({ trust: active, unsigned, custody, history: f.transactions.slice(0, 4),
      acceptances: [...copy.acceptances] })
    writer.observe(key, last.recordId, { a: 'offline', b: reply(last.recordId, now) })
    let packetHex = ''
    await writer.sign(key, async () => {
      const result = await owner.client.signAction({ reference, spends: {}, options: { noSend: true } })
      packetHex = Utils.toHex(result.tx!)
      return packetHex
    })
    trial.stop(writer)
    const recovered = trial.open()
    expect(recovered.restore(key).signed!.atomicBeef).toBe(packetHex)
    const bytes = Utils.toArray(packetHex, 'hex')
    const signed = Transaction.fromAtomicBEEF(bytes)
    expect(Beef.fromBinaryStrict(bytes).version).toBe(BEEF_V2)
    expect(() => recovered.recover(key, Utils.toHex(signed.toAtomicBEEF()))).toThrow('different-wallet-result')
    expect(unsignedLayout(signed)).toBe(unsigned)
    const report = readGeneralPassport([...f.transactions.slice(0, 4), signed.toHex()], pins, f.acceptances, undefined, parents)
    expect(report.continuity).toBe('verified')
    expect(report.checks.at(-1)?.funding).toMatchObject({ inputSatoshis: 10_001, feeSatoshis: 3, changeSatoshis: 9997 })
    expect(owner.submissions()).toBe(0)
  } finally {
    trial.dispose()
    await owner.close()
    await overlay.close()
  }
})
