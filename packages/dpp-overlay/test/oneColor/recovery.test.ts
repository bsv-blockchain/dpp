import { expect, it } from 'vitest'
import { PrivateKey, Transaction } from '@bsv/sdk'
import { at } from '../../../dpp-protocol/test/oneColor/appointments.js'
import { identity, issuer, receiver } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import { custodian } from '../../../dpp-protocol/test/oneColor/managed.js'
import { incoming, pin } from '../../../dpp-protocol/test/oneColor/exceptionalTransfer.js'
import { destination } from '../../../dpp-protocol/test/oneColor/walletJourney.js'
import { readProvenance } from '../../../dpp-protocol/experimental/oneColor/general.js'
import {
  inspectRecovery, openCopy, prepareReceipt, sealCopy, receiveUnit,
} from '../../experimental/oneColor/recovery.js'
import { readPassport, readRoute } from '../../experimental/oneColor/verify.js'
import { Headers, operator } from './operators.js'
import { clean, cleanup, propose, shutdown } from './recoveryScenario.js'
import { units } from './units.js'

it('restores a holder into an empty local wallet after the issuing platform and original wallet are gone', async () => {
  const f = await shutdown()
  const fresh = await clean(f)
  const publicAnswer = await f.b.lookup()
  const read = await readPassport(publicAnswer, f.trust, f.headers)
  expect(read.report.continuity).toBe('incomplete')
  expect(read.included).toHaveLength(2)
  expect(publicAnswer.type === 'output-list' &&
    Transaction.fromBEEF(publicAnswer.outputs[1].beef).inputs[0].sourceTransaction).toBeUndefined()
  const restored = await fresh.restore(f.packet, f.source)
  expect(restored.history).toEqual(read.history)
  expect(restored.tx.inputs[0].sourceTransaction!.toHex()).toBe(read.history[0])
  expect(fresh.host.prompts.map(p => p.approval)).toEqual(['restore'])
  expect(fresh.host.prompts[0].publicJSON).toBe(restored.last.body.publicJSON)
  expect(await readProvenance(restored.last, f.disclosure, fresh.wallet)).toMatchObject({
    provenance: 'Assembled at the fictional Harbour workshop.',
  })
  await expect(readProvenance(restored.last, { ...f.disclosure, ciphertext: '00' }, fresh.wallet))
    .rejects.toThrow('wrong-evidence')
  expect((await fresh.inventory()).totalOutputs).toBe(1)
  expect(fresh.submissions()).toBe(0)
  await expect(fresh.restore(f.packet, f.source)).rejects.toThrow('wallet-not-empty')
})

it.each(['transfer', 'exit'] as const)('transfers again after recovery from %s and lets the recipient place a hold', async kind => {
  const f = await shutdown(kind)
  const owner = await clean(f)
  const { last } = await owner.restore(f.packet, f.source)
  const next = await clean(f, PrivateKey.fromRandom())
  const custody = {
    senderIdentityKey: last.body.controller, assetId: f.asset, derivationPrefix: 'bicycle', derivationSuffix: 'third',
  }
  const transferred = await propose(f, owner, 11, custody, next)
  expect((await owner.inventory()).totalOutputs).toBe(0)
  const former = await clean(f)
  await expect(former.restore(f.packet, f.source)).rejects.toThrow('superseded-copy')
  expect((await former.inventory()).totalOutputs).toBe(0)
  expect((await next.inventory()).outputs[0].outpoint).toBe(transferred.recordId.replace(':', '.'))
  await expect(readProvenance(last, f.disclosure, next.wallet)).rejects.toThrow()
  const held = await propose(f, next, 12, custody)
  expect(owner.host.prompts.map(p => p.approval)).toEqual(['restore', 'transfer'])
  expect(next.host.prompts.map(p => p.approval)).toEqual(['accept-offer', 'receive', 'hold'])
  expect(owner.submissions() + next.submissions()).toBe(0)
  const fresh = await operator(f.trust, f.headers)
  cleanup.push(fresh.close)
  await fresh.pull(f.b)
  const result = await readRoute(await fresh.lookup(), f.trust, f.headers, f.provider, next.host.facts.acceptances)
  expect(result.history).toEqual(next.host.facts.history)
  expect(result.report.continuity).toBe('verified')
  expect(result.report.history.map(s => s.body.op)).toEqual(['ISSUE', 'TRANSFER', 'TRANSFER', 'UPDATE'])
  if (kind === 'exit') {
    const [issue, exit, transfer] = result.report.history
    expect(issue.body.custodian).toBe(identity(custodian))
    expect(exit.body.controller).toBe(issue.body.controller)
    expect(transfer.body.controller).not.toBe(exit.body.controller)
    expect(result.report.checks.map(c => c.acceptance)).toEqual(['verified', 'verified', 'verified', 'not-required'])
  }
  expect(result.report.history.at(-1)?.holds).toEqual([held.recordId])
  expect(result.spendable).toBe(held.recordId)
  expect(result.currentUnit).toBe(true)
})
it('needs the external funding transaction for an ISSUE and keeps its original key selector', async () => {
  const f = await shutdown('issue')
  const wallet = await clean(f, issuer)
  await expect(wallet.restore(f.packet, { ...f.source, funding: undefined })).rejects.toThrow('missing-source')
  const answer = await f.b.lookup()
  if (answer.type !== 'output-list') throw new Error('Missing deployment')
  const wrong = Transaction.fromBEEF(answer.outputs[0].beef).toAtomicBEEF()
  await expect(wallet.restore(f.packet, { ...f.source, funding: async () => wrong })).rejects.toThrow('missing-source')
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  expect(wallet.host.prompts).toEqual([])
  const restored = await wallet.restore(f.packet, f.source)
  expect(restored.copy.custody.assetId).toBe('ISSUE')
  expect(restored.copy.acceptances.size).toBe(0)
  expect(wallet.submissions()).toBe(0)
})

it('only restores a managed unit to the spending custodian even when the controller has the evidence', async () => {
  const f = await shutdown('in-care')
  const manager = await clean(f, custodian)
  const controller = await clean(f)
  const copy = await openCopy(manager.wallet, f.asset, f.packet)
  const wrong = await sealCopy(controller.wallet, f.asset, copy)
  await expect(controller.restore(wrong, f.source)).rejects.toThrow('wrong-wallet')
  expect(controller.host.prompts).toEqual([])
  expect((await controller.inventory()).totalOutputs).toBe(0)
  const restored = await manager.restore(f.packet, f.source)
  expect(restored.last.body.custodian).toBe(identity(custodian))
  expect(restored.last.body.controller).toBe(identity(receiver))
  expect(manager.host.prompts.map(p => p.approval)).toEqual(['restore'])
})

it('recovers and spends after managed exit with only the second operator and the personal wallet', async () => {
  const f = await shutdown('exit')
  const fresh = await clean(f)
  const publicView = await readPassport(await f.b.lookup(), f.trust, f.headers)
  expect(publicView.report.checks.map(c => c.acceptance)).toEqual(['undisclosed', 'undisclosed'])
  const copy = await openCopy(fresh.wallet, f.asset, f.packet)
  expect([...copy.acceptances.keys()]).toEqual(['wallet-0', 'wallet-1'])
  for (const key of copy.acceptances.keys()) {
    const acceptances = new Map(copy.acceptances)
    acceptances.delete(key)
    await expect(inspectRecovery({ ...copy, acceptances }, f.source)).rejects.toThrow('incomplete-acceptance')
  }
  const old = await clean(f, custodian)
  await expect(old.restore(await sealCopy(old.wallet, f.asset, copy), f.source)).rejects.toThrow('wrong-wallet')
  expect((await old.inventory()).totalOutputs).toBe(0)
  const restored = await fresh.restore(f.packet, f.source)
  expect(restored.history).toEqual(publicView.history)
  expect(restored.last.body.custodian).toBeUndefined()
  expect(restored.last.body.event?.changeReason).toBe('profile:managed-exit')
  const held = await propose(f, fresh, 11, copy.custody)
  const route = await readRoute(await f.b.lookup(), f.trust, f.headers, f.provider, copy.acceptances)
  expect(route.report.continuity).toBe('verified')
  expect(route.history).toEqual([...restored.history, held.tx.toHex()])
  expect(route.report.history.at(-1)?.body.status).toBe('inactive')
  expect(fresh.host.prompts.map(p => p.approval)).toEqual(['restore', 'hold'])
  expect(fresh.submissions()).toBe(0)
})

it('restores the new controller with both holds after an exceptional transfer and operator shutdown', async () => {
  const f = await shutdown('recovery')
  const fresh = await clean(f, incoming)
  const answer = await f.b.lookup()
  const publicView = await readPassport(answer, f.trust, f.headers)
  expect(publicView.included).toHaveLength(6)
  const [, , hold, , reversal, handover] = publicView.report.history
  const holds = [hold.recordId, reversal.recordId]
  expect(handover).toMatchObject({
    holds, findings: [], body: { status: 'inactive', controller: identity(incoming), recoveryAuthority: pin },
  })
  expect(publicView.report.continuity).toBe('incomplete')
  expect(publicView.report.checks[5]).toMatchObject({ authority: 'verified', acceptance: 'undisclosed' })
  const { recoveryAuthority, ...unconfigured } = f.trust
  expect(recoveryAuthority).toBe(pin)
  await expect(readPassport(answer, unconfigured, f.headers)).rejects.toThrow('missing-recovery-authority')
  const copy = await openCopy(fresh.wallet, f.asset, f.packet)
  expect([...copy.acceptances.keys()].sort()).toEqual(['recovery-5', 'wallet-1'])
  const acceptances = new Map(copy.acceptances)
  acceptances.delete('recovery-5')
  await expect(inspectRecovery({ ...copy, acceptances }, f.source)).rejects.toThrow('incomplete-acceptance')
  const former = await clean(f, receiver)
  await expect(former.restore(await sealCopy(former.wallet, f.asset, copy), f.source)).rejects.toThrow('wrong-wallet')
  expect((await former.inventory()).totalOutputs).toBe(0)
  const restored = await fresh.restore(f.packet, f.source)
  expect(restored.last).toEqual(handover)
  expect(fresh.host.prompts[0]).toMatchObject({
    approval: 'restore', recoveryAuthority: pin, holdsAfter: 2, statusAfter: 'inactive',
    carriedHolds: [{ recordId: holds[0] }, { recordId: holds[1] }],
  })
  await expect(readProvenance(restored.last, f.disclosure, fresh.wallet)).rejects.toThrow()
  const extra = await propose(f, fresh, 15, copy.custody)
  const replacement = await operator(f.trust, f.headers)
  cleanup.push(replacement.close)
  await replacement.pull(f.b)
  const route = await readRoute(await replacement.lookup(), f.trust, f.headers, f.provider, copy.acceptances)
  expect(route.report.continuity).toBe('verified')
  expect(route.report.history.at(-1)).toMatchObject({
    holds: [...holds, extra.recordId], body: { status: 'inactive', controller: identity(incoming) },
  })
  expect(route.spendable).toBe(extra.recordId)
  expect(fresh.submissions()).toBe(0)
}, 15000)

it('recovers a directly issued passport and spends it after the original operator stops', async () => {
  const f = await shutdown('direct')
  const fresh = await clean(f)
  const answer = await f.b.lookup()
  const publicView = await readPassport(answer, f.trust, f.headers)
  expect(publicView.report.continuity).toBe('incomplete')
  expect(publicView.report.checks[0].acceptance).toBe('undisclosed')
  const copy = await openCopy(fresh.wallet, f.asset, f.packet)
  expect(copy.custody.assetId).toBe('ISSUE')
  expect([...copy.acceptances.keys()]).toEqual(['wallet-0'])
  await expect(inspectRecovery({ ...copy, acceptances: new Map() }, f.source)).rejects.toThrow('incomplete-acceptance')
  await expect(fresh.restore(f.packet, { ...f.source, funding: undefined })).rejects.toThrow('missing-source')
  expect(fresh.host.prompts).toEqual([])
  const { last } = await fresh.restore(f.packet, f.source)
  expect(last.body.controller).toBe(identity(receiver))
  expect(last.body.issuer).toBe(identity(issuer))
  expect((await fresh.inventory()).totalOutputs).toBe(1)
  const next = await destination(f.asset, identity(receiver), receiver)
  const held = await propose(f, fresh, 11, next.custody)
  const route = await readRoute(await f.b.lookup(), f.trust, f.headers, f.provider, copy.acceptances)
  expect(route.report.continuity).toBe('verified')
  expect(route.report.history.map(s => s.body.op)).toEqual(['ISSUE', 'UPDATE'])
  expect(route.report.history[1].holds).toEqual([held.recordId])
  expect(route.report.history[1].body.destinationScript).toBe(next.script)
  expect(route.currentUnit).toBe(true)
  expect(fresh.host.prompts.map(p => p.approval)).toEqual(['restore', 'hold'])
  expect(fresh.submissions()).toBe(0)
})

it('recovers a held update only with explicit restore approval and keeps the hold', async () => {
  const f = await shutdown()
  const first = await clean(f)
  const { copy } = await first.restore(f.packet, f.source)
  const held = await propose(f, first, 11, copy.custody)
  const updated = await sealCopy(first.wallet, f.asset, { ...copy, recordId: held.recordId })
  const wallet = await clean(f)
  await expect(wallet.restore(f.packet, f.source)).rejects.toThrow('superseded-copy')
  const view = await inspectRecovery(await openCopy(wallet.wallet, f.asset, updated), f.source)
  wallet.host.facts = { trust: f.trust, history: view.history.slice(0, -1), acceptances: copy.acceptances }
  await expect(receiveUnit(wallet.client, f.asset, await prepareReceipt(view, f.source), 0, copy.custody))
    .rejects.toThrow('unexpected-receipt')
  wallet.host.answer = 'receive'
  await expect(wallet.restore(updated, f.source)).rejects.toThrow('declined')
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  wallet.host.answer = 'restore'
  const restored = await wallet.restore(updated, f.source)
  wallet.host.answer = undefined
  expect(restored.last.holds).toEqual([held.recordId])
  expect(wallet.host.prompts.at(-1)).toMatchObject({
    approval: 'restore', operation: 'UPDATE', statusAfter: 'inactive', reason: 'hold',
  })
  const other = await clean(f, PrivateKey.fromRandom())
  await expect(propose(f, wallet, 12, {
    senderIdentityKey: restored.last.body.controller, assetId: f.asset, derivationPrefix: 'bicycle', derivationSuffix: 'third',
  }, other)).rejects.toThrow('outstanding-hold')
  expect(wallet.submissions()).toBe(0)
  expect((await other.inventory()).totalOutputs).toBe(0)
})

it('rejects altered, truncated, wrong-key and wrong-asset copies before querying the service', async () => {
  const f = await shutdown()
  const fresh = await clean(f)
  const wrong = await clean(f, PrivateKey.fromRandom())
  let calls = 0
  const offline = { ...f.source, lookup: async () => { calls++; throw new Error('unexpected-lookup') } }
  const changed = f.packet.slice()
  changed[changed.length - 1] ^= 1
  await expect(fresh.restore(changed, offline)).rejects.toThrow()
  await expect(fresh.restore(f.packet.slice(0, 30), offline)).rejects.toThrow()
  await expect(wrong.restore(f.packet, offline)).rejects.toThrow()
  await expect(openCopy(fresh.wallet, 'aa'.repeat(32) + '_0', f.packet)).rejects.toThrow()
  expect(calls).toBe(0)
  expect(fresh.host.prompts).toEqual([])
  expect((await fresh.inventory()).totalOutputs).toBe(0)
})

it('requires private acceptances, the authorised controller and exact BRC-207 remittance', async () => {
  const f = await shutdown()
  const fresh = await clean(f)
  const copy = await openCopy(fresh.wallet, f.asset, f.packet)
  const substitute = async (changes: Partial<typeof copy>) =>
    fresh.restore(await sealCopy(fresh.wallet, f.asset, { ...copy, ...changes }), f.source)
  const [id, proof] = [...copy.acceptances][0]
  await expect(substitute({ acceptances: new Map() })).rejects.toThrow('incomplete-acceptance')
  await expect(substitute({ acceptances: new Map([[id, { ...proof, signature: '00' }]]) })).rejects.toThrow('bad-acceptance')
  await expect(substitute({ acceptances: new Map([[id, proof], ['another', proof]]) })).rejects.toThrow('extra-acceptance')
  await expect(substitute({ custody: { ...copy.custody, assetId: 'ISSUE' } })).rejects.toThrow('wrong-selector')
  await expect(substitute({ custody: { ...copy.custody, derivationSuffix: 'other' } })).rejects.toThrow()
  await expect(substitute({ custody: { ...copy.custody, senderIdentityKey: identity(receiver) } })).rejects.toThrow()
  const wrong = await clean(f, issuer)
  await expect(wrong.restore(await sealCopy(wrong.wallet, f.asset, copy), f.source)).rejects.toThrow('wrong-wallet')
  expect(fresh.host.prompts).toEqual([])
  expect((await fresh.inventory()).totalOutputs).toBe(0)
  expect(fresh.submissions() + wrong.submissions()).toBe(0)
})

it('requires fresh agreement under the configured policy even during an outage', async () => {
  const f = await shutdown()
  const fresh = await clean(f)
  const source = f.source
  await expect(fresh.restore(f.packet, {
    ...source, policy: { ...source.policy, required: 2 },
  })).rejects.toThrow('reconciliation-required')
  await expect(fresh.restore(f.packet, {
    ...source, previous: { time: at(10), routes: { a: 'offline', b: 'offline' }, disputed: true },
  })).rejects.toThrow('reconciliation-required')
  let time = at(10)
  await expect(fresh.restore(f.packet, {
    ...source, now: () => time, lookup: async () => { time = at(11); return f.b.lookup() },
  })).rejects.toThrow('reconciliation-required')
  await expect(fresh.restore(f.packet, { ...source, provider: units(f.asset, f.headers) }))
    .rejects.toThrow('unit-unavailable')
  await expect(fresh.restore(f.packet, { ...source, headers: new Headers() })).rejects.toThrow()
  await expect(fresh.restore(f.packet, { ...source, trust: { ...f.trust, issuer: identity(receiver) } }))
    .rejects.toThrow('wrong-issuer')
  expect(fresh.host.prompts).toEqual([])
  expect((await fresh.inventory()).totalOutputs).toBe(0)
  expect(fresh.submissions()).toBe(0)
})

it('rechecks the surviving route after approval and withholds credit if it disappears', async () => {
  const f = await shutdown()
  const fresh = await clean(f)
  let online = true
  fresh.host.duringPrompt = () => { online = false }
  await expect(fresh.restore(f.packet, {
    ...f.source, lookup: async () => {
      if (!online) throw new Error('offline')
      return f.b.lookup()
    },
  })).rejects.toThrow('offline')
  expect(fresh.host.prompts.map(p => p.approval)).toEqual(['restore'])
  expect((await fresh.inventory()).totalOutputs).toBe(0)
  expect(fresh.submissions()).toBe(0)
  fresh.host.duringPrompt = undefined
  await fresh.restore(f.packet, f.source)
  expect(fresh.host.prompts.map(p => p.approval)).toEqual(['restore', 'restore'])
})
it('keeps a proof of the parent distinct from proof of the record being restored', async () => {
  const f = await shutdown()
  const fresh = await clean(f)
  const copy = await openCopy(fresh.wallet, f.asset, f.packet)
  const view = await inspectRecovery(copy, f.source)
  const receipt = await prepareReceipt(view, f.source)
  const pending = structuredClone(view.answer)
  pending.outputs.at(-1)!.beef = receipt.toBEEF()
  const publicView = await readRoute(pending, f.trust, f.headers, f.provider)
  expect(publicView.currentUnit).toBe(true)
  expect(publicView.included).toEqual([f.asset.slice(0, 64) + ':0'])
  await expect(fresh.restore(f.packet, { ...f.source, lookup: async () => pending }))
    .rejects.toThrow('missing-inclusion')
  expect(fresh.submissions()).toBe(0)
  expect((await fresh.inventory()).totalOutputs).toBe(0)
})

it('blocks a toolbox resubmission attempt when an ordinary receipt lacks a cached proof', async () => {
  const f = await shutdown()
  const fresh = await clean(f)
  const copy = await openCopy(fresh.wallet, f.asset, f.packet)
  const view = await inspectRecovery(copy, f.source)
  const receipt = await prepareReceipt(view, f.source)
  // Negative control. No restore authority or wallet proof cache here.
  fresh.host.facts = { trust: f.trust, history: view.history.slice(0, -1), acceptances: copy.acceptances }
  await expect(receiveUnit(fresh.client, f.asset, receipt, 0, copy.custody))
    .rejects.toThrow('outbound-submission-blocked')
  expect(fresh.submissions()).toBe(1)
  expect((await fresh.inventory()).totalOutputs).toBe(0)
})

it('runs just one import per wallet and never treats the copy as consent to spend', async () => {
  const f = await shutdown()
  const fresh = await clean(f)
  const outcomes = await Promise.allSettled([fresh.restore(f.packet, f.source), fresh.restore(f.packet, f.source)])
  expect(outcomes.map(o => o.status)).toEqual(['fulfilled', 'rejected'])
  expect(outcomes[1]).toMatchObject({ reason: { message: 'restore-in-progress' } })
  expect(fresh.host.prompts.map(p => p.approval)).toEqual(['restore'])
  expect((await fresh.inventory()).totalOutputs).toBe(1)
  fresh.host.answer = 'restore'
  const copy = await openCopy(fresh.wallet, f.asset, f.packet)
  await expect(propose(f, fresh, 11, copy.custody)).rejects.toThrow('declined')
  expect(fresh.host.prompts.map(p => p.approval)).toEqual(['restore', 'hold'])
  expect((await fresh.inventory()).outputs[0].outpoint).toBe(copy.recordId.replace(':', '.'))
  expect(fresh.submissions()).toBe(0)
})
it('can still show the public history when shutdown precedes backup, without promising control', async () => {
  const f = await shutdown('no-export')
  const { b, trust, headers, provider, source } = f
  const fresh = await clean(f)
  const route = await readRoute(await b.lookup(), trust, headers, provider)
  expect(route.currentUnit).toBe(true)
  expect(route.report.history.at(-1)?.body.subject).toBe(trust.subject)
  expect(route.report.checks.at(-1)?.acceptance).toBe('undisclosed')
  expect(route.report.continuity).toBe('incomplete')
  await expect(fresh.restore(f.packet, source)).rejects.toThrow('invalid-copy')
  expect(fresh.host.prompts).toEqual([])
  expect((await fresh.inventory()).totalOutputs).toBe(0)
})
