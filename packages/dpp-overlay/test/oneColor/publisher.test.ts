import { expect, it, vi } from 'vitest'
import { PrivateKey, Transaction } from '@bsv/sdk'
import { appointments, at, refresh } from '../../../dpp-protocol/test/oneColor/appointments.js'
import { identity, publisher } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import { readPassport, readRoute } from '../../experimental/oneColor/verify.js'
import { operator } from './operators.js'
import { clean, cleanup, propose, service, shutdown } from './recoveryScenario.js'

it('restores the holder and keeps the same unspent output when the only publisher disappears', async () => {
  const { mandate } = appointments()
  const f = await shutdown('transfer', mandate)
  const wallet = await clean(f)
  const { last, history, copy } = await wallet.restore(f.packet, f.source)
  const actor = vi.spyOn(wallet.wallet, 'createSignature')
  await expect(propose(f, wallet, 11, copy.custody)).rejects.toThrow('publisher-policy-unavailable')
  refresh(mandate, at(11, '00'))
  await expect(propose(f, wallet, 11, copy.custody)).rejects.toThrow('publisher-unavailable')
  // An available but unappointed service cannot fill the gap.
  const stranger = service(PrivateKey.fromRandom())
  const external = vi.spyOn(stranger, 'countersign')
  f.online.push(stranger)
  await expect(propose(f, wallet, 11, copy.custody)).rejects.toThrow('publisher-unavailable')
  expect(actor).not.toHaveBeenCalled()
  expect(external).not.toHaveBeenCalled()
  expect(wallet.host.prompts.map(r => r.approval)).toEqual(['restore'])
  expect((await wallet.inventory()).outputs.map(o => o.outpoint)).toEqual([last.recordId.replace(':', '.')])
  const route = await readRoute(await f.b.lookup(), f.trust, f.headers, f.provider, copy.acceptances)
  expect(route.history).toEqual(history)
  expect(route.report.continuity).toBe('verified')
  expect(route.spendable).toBe(last.recordId)
  expect(route.currentUnit).toBe(true)
  expect(wallet.submissions()).toBe(0)
})

it.each(['pre-appointed', 'appointed after shutdown'])('continues the original passport with a publisher %s', async mode => {
  const backup = service(PrivateKey.fromRandom())
  const before = mode === 'pre-appointed'
  const { mandate, rotate } = appointments(before ? backup.identity : undefined)
  const f = await shutdown('transfer', mandate)
  f.online.push(backup)
  const old = identity(publisher)
  if (!before) {
    // The original application and publisher are gone. A separately
    // available policy authority can retire the old key and name another.
    rotate({ retire: old, add: { key: backup.identity, role: 'state-publisher' } }, at(10, '30'))
  }
  const owner = await clean(f)
  const { last, history } = await owner.restore(f.packet, f.source)
  const next = await clean(f, PrivateKey.fromRandom())
  const custody = {
    senderIdentityKey: last.body.controller, assetId: f.asset, derivationPrefix: 'bicycle', derivationSuffix: 'third',
  }
  refresh(mandate, at(11, '00'))
  const sent = await propose(f, owner, 11, custody, next)
  expect(sent.tx.inputs[0].sourceTXID + ':' + sent.tx.inputs[0].sourceOutputIndex).toBe(last.recordId)
  expect((await owner.inventory()).totalOutputs).toBe(0)
  expect((await next.inventory()).outputs[0].outpoint).toBe(sent.recordId.replace(':', '.'))
  refresh(mandate, at(12, '00'))
  const held = await propose(f, next, 12, custody)
  expect(owner.host.prompts.map(r => [r.approval, r.publisher])).toEqual([
    ['restore', old], ['transfer', backup.identity],
  ])
  expect(next.host.prompts.map(r => [r.approval, r.publisher])).toEqual([
    ['accept-offer', backup.identity], ['receive', backup.identity], ['hold', backup.identity],
  ])
  expect(owner.submissions() + next.submissions()).toBe(0)

  // A new operator replays through GASP with its own saved authority inputs.
  // Neither a publisher endpoint nor a live policy check is needed for replay.
  f.online.length = 0
  delete mandate.current
  const local = structuredClone(f.trust)
  const third = await operator(local, f.headers)
  cleanup.push(third.close)
  await third.pull(f.b)
  const route = await readRoute(await third.lookup(), local, f.headers, f.provider, next.host.facts.acceptances)
  expect(route.history).toEqual([...history, sent.tx.toHex(), held.tx.toHex()])
  expect(route.report.continuity).toBe('verified')
  expect(route.report.history.map(s => s.body.publisher)).toEqual([old, old, backup.identity, backup.identity])
  expect(route.report.checks.map(s => s.publisherEvidence?.version)).toEqual(before ? [1, 1, 1, 1] : [1, 1, 2, 2])
  expect(route.report.history.slice(1).every(s => s.body.assetId === f.asset)).toBe(true)
  expect(route.report.history.at(-1)?.holds).toEqual([held.recordId])
  expect(route.currentUnit).toBe(true)
  expect(route.spendable).toBe(held.recordId)
})

it('withholds credit when independently retained publisher evidence is missing and recovers after it returns', async () => {
  const { mandate } = appointments()
  const f = await shutdown('transfer', mandate)
  const owner = await clean(f)
  const answer = await f.b.lookup()
  const first = f.asset.slice(0, 64) + ':0'
  const saved = mandate.observed[first]
  delete mandate.observed[first]
  await expect(readPassport(answer, f.trust, f.headers)).rejects.toThrow('missing-publisher-evidence')
  await expect(owner.restore(f.packet, f.source)).rejects.toThrow('missing-publisher-evidence')
  expect(owner.host.prompts).toEqual([])
  expect((await owner.inventory()).totalOutputs).toBe(0)
  mandate.observed[first] = saved
  await owner.restore(f.packet, f.source)
  expect((await owner.inventory()).totalOutputs).toBe(1)
  expect(owner.submissions()).toBe(0)
})

it('requires publisher evidence at a new peer and can admit the same bytes once it arrives', async () => {
  const { mandate } = appointments()
  const f = await shutdown('transfer', mandate)
  const answer = await f.b.lookup()
  if (answer.type !== 'output-list') throw new Error('Expected public records')
  const [issue, transfer] = answer.outputs.map(o => Transaction.fromBEEF(o.beef, o.txid))
  const policy = structuredClone(mandate)
  const id = transfer.id('hex') + ':0'
  delete policy.observed[id]
  const peer = await operator({ ...f.trust, publisher: policy }, f.headers)
  cleanup.push(peer.close)
  await peer.pull(f.b)
  expect(await peer.storage.findOutput(transfer.id('hex'), 0, 'tm_dpp')).toBeFalsy()
  if (!await peer.storage.findOutput(issue.id('hex'), 0, 'tm_dpp')) {
    expect(await peer.submit(issue)).toBe('tm_dpp=admitted')
  }
  expect(await peer.submit(transfer)).toBe('tm_dpp=none')
  expect(peer.manager.refusalFor(transfer.id('hex'))).toBe('missing-publisher-evidence')
  expect((await peer.storage.findOutput(issue.id('hex'), 0, 'tm_dpp'))?.spent).toBe(false)
  policy.observed[id] = mandate.observed[id]
  expect(await peer.submit(transfer)).toBe('tm_dpp=admitted')
  expect((await peer.storage.findOutput(issue.id('hex'), 0, 'tm_dpp'))?.spent).toBe(true)
  expect((await peer.storage.findOutput(transfer.id('hex'), 0, 'tm_dpp'))?.spent).toBe(false)
})
