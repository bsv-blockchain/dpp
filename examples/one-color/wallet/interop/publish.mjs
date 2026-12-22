// Submit the signed bytes through the existing recoverable writer and local
// network. The selected site is the only one that sees direct submissions.
import assert from 'node:assert/strict'
import { Transaction } from '@bsv/sdk'
import { generalItem } from '../../../../packages/dpp-protocol/oneColor/general.ts'
import { sandbox } from '../../../../packages/dpp-protocol/test/oneColor/recovery.ts'
import { advance, deliverProof, refresh } from '../../../../packages/dpp-overlay/experimental/oneColor/delivery.ts'
import { LocalNetwork } from '../../../../packages/dpp-overlay/test/oneColor/network.ts'

export async function publish(sites, name, draft, now, height, sign, retry, pending) {
  const journal = sandbox()
  const network = new LocalNetwork()
  const target = sites.api(name)
  try {
    journal.clock.time = now
    let writer = journal.open()
    const { key } = writer.reserve(draft)
    const point = Transaction.fromHex(draft.history.at(-1)).id('hex') + ':0'
    await refresh(writer, key, point, [sites.api('A'), sites.api('B')],
      { trust: draft.trust, profile: generalItem }, sites.headers, () => now)
    let packet
    if (retry) {
      await assert.rejects(writer.sign(key, async hex => {
        packet = await sign(hex)
        throw new Error('simulated-lost-response')
      }), /simulated-lost-response/)
      journal.stop(writer)
      writer = journal.open()
      await assert.rejects(writer.sign(key, sign), /signing-unavailable/)
      const saved = await retry(point)
      assert.equal(saved, packet)
      writer.recover(key, saved)
    } else await writer.sign(key, sign)
    const signed = writer.restore(key).signed
    const delivery = { ...target, headers: sites.headers, network }
    for (let i = 0; i < 3; i++) await advance(writer, key, delivery)
    assert(writer.status(key).admitted)
    await advance(writer, key, delivery)
    assert.deepEqual([...network.sent.values()], [1])
    const tx = Transaction.fromHex(signed.raw)
    assert.equal(network.sent.get(tx.id('hex')), 1)
    if (pending) await pending()
    sites.proofs.push(sites.headers.include(tx, height))
    await sites.update()
    assert.deepEqual(await deliverProof(writer, key, tx.merklePath, sites.headers, target),
      { passport: true, colour: true })
    sites.expected.push(tx.toHex())
    return sites.check([name])
  } finally { journal.dispose() }
}
