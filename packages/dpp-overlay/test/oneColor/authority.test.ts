import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { PrivateKey } from '@bsv/sdk'
import { expect, it, vi } from 'vitest'
import { policyDigest } from '../../../dpp-protocol/src/publisherPolicy.js'
import { at } from '../../../dpp-protocol/test/oneColor/appointments.js'
import { identity, publisher } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import { readRoute } from '../../experimental/oneColor/verify.js'
import { sealCopy } from '../../experimental/oneColor/recovery.js'
import { operator } from './operators.js'
import { cleanup, propose } from './recoveryScenario.js'
import { install } from './toolbox.js'
import { scenario } from './authorityScenario.js'

const ajv = new Ajv2020({ strict: true, allowUnionTypes: true })
createRequire(import.meta.url)('ajv-formats')(ajv)
const manifestSchema = new URL('../../../../contracts/evidence-package.schema.json', import.meta.url)
const validManifest = ajv.compile(JSON.parse(readFileSync(manifestSchema, 'utf8')))

it('recovers an empty wallet and a new peer from independently served evidence after shutdown', async () => {
  const { f, live, empty, verifier, archive, backup } = await scenario()
  const { wallet, restore, authority } = await empty()
  const prior = await restore()
  expect(prior.history).toHaveLength(2)
  expect((await wallet.inventory()).totalOutputs).toBe(1)
  expect(live.responses).toEqual([])
  const next = vi.spyOn(wallet.wallet, 'createSignature')
  await expect(propose(f, wallet, 11, prior.copy.custody)).rejects.toThrow('publisher-evidence-unavailable')
  expect(next).not.toHaveBeenCalled()
  live.online = true
  const countersign = vi.spyOn(backup, 'countersign')
  const held = await propose(f, wallet, 11, prior.copy.custody)
  const updated = await sealCopy(wallet.wallet, f.asset, {
    ...prior.copy, recordId: held.recordId, checkpoint: authority.checkpoint(),
  })
  const signatures = next.mock.calls.length
  expect(live.responses).toHaveLength(3)
  expect(new Set(live.responses).size).toBe(3)
  for (const raw of [...archive.values(), ...live.responses]) {
    const { manifest, files } = JSON.parse(raw)
    expect(validManifest(manifest)).toBe(true)
    expect(manifest.disclosure).toEqual({ scope: 'public', recoveryBackup: false })
    expect(Object.keys(files)).toEqual(['authority/publisher-observation.json'])
  }
  expect(wallet.host.prompts.map(p => [p.approval, p.publisher])).toEqual([
    ['restore', identity(publisher)], ['hold', backup.identity],
  ])
  expect(wallet.submissions()).toBe(0)
  expect(archive.size).toBe(3)
  live.online = false
  live.time = at(11, '08')
  f.online.length = 0
  const clean = verifier()
  const retained = archive.get(held.recordId)!
  archive.delete(held.recordId)
  await expect(clean.recover(await f.b.lookup(), f.headers)).rejects.toThrow('publisher-evidence-unavailable')
  archive.set(held.recordId, retained)
  const trust = await clean.recover(await f.b.lookup(), f.headers)
  const peer = await operator(trust, f.headers)
  cleanup.push(peer.close)
  await peer.pull(f.b)
  const route = await readRoute(await peer.lookup(), trust, f.headers, f.provider, prior.copy.acceptances)
  expect(route.history).toEqual([...prior.history, held.tx.toHex()])
  expect(route.report.checks.map(c => c.publisherEvidence?.version)).toEqual([1, 1, 2])
  expect(route.report.continuity).toBe('verified')
  expect(route.report.history.at(-1)?.holds).toEqual([held.recordId])
  expect(route.spendable).toBe(held.recordId)
  // Remove B as well. The next empty wallet can recover from the new
  // peer and the retained archive without a live publisher or observer.
  const closing = cleanup.indexOf(f.b.close)
  expect(closing).toBeGreaterThanOrEqual(0)
  cleanup.splice(closing, 1)
  await f.b.close()
  await expect(f.b.lookup()).rejects.toThrow()
  const again = await empty(peer, updated, true)
  const restored = await again.restore()
  expect(restored.history).toEqual(route.history)
  expect(restored.last.holds).toEqual([held.recordId])
  expect(again.wallet.submissions()).toBe(0)
  expect(next).toHaveBeenCalledTimes(signatures)
  expect(countersign).toHaveBeenCalledTimes(1)
})
it('pins both identities and rejects a package for another passport, deployment or record', async () => {
  const { empty, f, archive, issue, transfer, verifier, pins, mandate, sign } = await scenario()
  const answer = await f.b.lookup()
  const other = PrivateKey.fromRandom()
  await expect(verifier({ ...pins, observer: identity(other) }).recover(answer, f.headers))
    .rejects.toThrow('invalid-publisher-package')
  await expect(verifier({ ...pins, identityKey: identity(other) }).recover(answer, f.headers))
    .rejects.toThrow('wrong-publisher-scope')
  const { restore, wallet } = await empty()
  const expected = archive.get(transfer)!
  const obs = mandate.observed[transfer]
  archive.set(transfer, archive.get(issue)!)
  await expect(restore()).rejects.toThrow('wrong-publisher-observation')
  archive.set(transfer, JSON.stringify(await sign(f.trust, { recordId: transfer }, obs, other)))
  await expect(restore()).rejects.toThrow('invalid-publisher-package')
  for (const override of [{ passportId: 'https://passports.example/other' }, { assetId: 'ab'.repeat(32) + '_0' }]) {
    archive.set(transfer, JSON.stringify(await sign({ ...f.trust, ...override }, { recordId: transfer }, obs)))
    await expect(restore()).rejects.toThrow(/invalid-publisher-package|wrong-publisher-observation/)
  }
  expect(wallet.host.prompts).toEqual([])
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  archive.set(transfer, expected)
  await restore()
  expect((await wallet.inventory()).totalOutputs).toBe(1)
})

it('checks the inventory, signature, size and meaning of each observation before import', async () => {
  const { empty, f, archive, transfer, mandate, sign } = await scenario()
  const { restore, wallet } = await empty()
  const original = archive.get(transfer)!
  const changed = JSON.parse(original)
  changed.files['authority/publisher-observation.json'] = 'e30='
  archive.set(transfer, JSON.stringify(changed))
  await expect(restore()).rejects.toThrow('invalid-publisher-package')
  const altered = JSON.parse(original)
  altered.manifest.signature.value = '00'
  archive.set(transfer, JSON.stringify(altered))
  await expect(restore()).rejects.toThrow('invalid-publisher-package')
  archive.set(transfer, 'x'.repeat(16_385))
  await expect(restore()).rejects.toThrow('publisher-evidence-too-large')
  const obs = mandate.observed[transfer]
  for (const [observation, reason] of [
    [{ ...obs, at: at(12) }, 'future-publisher-observation'],
    [{ ...obs, at: at(10, '10') }, 'wrong-publisher-time'],
    [{ ...obs, digest: policyDigest(mandate.chain[1]) }, 'publisher-policy-mismatch'],
  ] as const) {
    archive.set(transfer, JSON.stringify(await sign(f.trust, { recordId: transfer }, observation)))
    await expect(restore()).rejects.toThrow(reason)
  }
  expect(wallet.host.prompts).toEqual([])
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  expect(wallet.submissions()).toBe(0)
})

it('fetches again after the restore prompt, refuses missing evidence and retries only the import', async () => {
  const { empty, archive, issue } = await scenario()
  const { restore, wallet } = await empty()
  const saved = archive.get(issue)!
  wallet.host.duringPrompt = () => { archive.delete(issue) }
  await expect(restore()).rejects.toThrow('publisher-evidence-unavailable')
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  wallet.host.duringPrompt = undefined
  archive.set(issue, saved)
  await restore()
  expect(wallet.host.prompts.map(r => r.approval)).toEqual(['restore', 'restore'])
  expect((await wallet.inventory()).totalOutputs).toBe(1)
  expect(wallet.submissions()).toBe(0)
})

it('blocks conflicting signed observations even when each would pass separately', async () => {
  const { empty, archive, transfer, f, sign, mandate, live } = await scenario()
  const { restore, authority, wallet } = await empty()
  const saved = archive.get(transfer)!
  const alternative = await sign(f.trust, { recordId: transfer }, {
    ...mandate.observed[transfer], at: at(10, '08'),
  })
  wallet.host.duringPrompt = () => { archive.set(transfer, JSON.stringify(alternative)) }
  await expect(restore()).rejects.toThrow('conflicting-publisher-observation')
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  archive.set(transfer, saved)
  live.online = true
  wallet.host.duringPrompt = undefined
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  await expect(authority.forApproval()).rejects.toThrow('publisher-reconciliation-required')
})

it('rejects a truncated policy after a rotation and an old response to a new challenge', async () => {
  const { empty, mandate, live } = await scenario()
  const { restore, authority } = await empty()
  await restore()
  live.online = true
  const latest = mandate.chain.pop()!
  await expect(authority.forApproval()).rejects.toThrow('publisher-policy-mismatch')
  live.digest = policyDigest(mandate.chain[0])
  await expect(authority.forApproval()).rejects.toThrow('publisher-policy-rollback')
  mandate.chain.push(latest)
  live.digest = policyDigest(latest)
  const active = await authority.forApproval()
  expect(active.current?.digest).toBe(live.digest)
  live.replay = live.responses.at(-1)!
  await expect(authority.forApproval()).rejects.toThrow('wrong-publisher-observation')
  live.replay = ''
  live.at = at(10, '58')
  await expect(authority.forApproval()).rejects.toThrow('publisher-checkpoint-rollback')
})

it('requires a recent checkpoint from the observer before requesting any new signature', async () => {
  const { f, empty, live } = await scenario()
  const { restore, wallet } = await empty()
  const { copy } = await restore()
  const actor = vi.spyOn(wallet.wallet, 'createSignature')
  live.online = true
  live.at = at(10, '50')
  await expect(propose(f, wallet, 11, copy.custody)).rejects.toThrow('publisher-policy-unavailable')
  live.at = at(11, '01')
  await expect(propose(f, wallet, 11, copy.custody)).rejects.toThrow('future-publisher-observation')
  expect(actor).not.toHaveBeenCalled()
  expect(wallet.host.prompts.map(p => p.approval)).toEqual(['restore'])
})

it('fetches the latest policy after approval and withholds a spend when the standby retires', async () => {
  const { f, empty, live, rotate, mandate, backup } = await scenario()
  const { restore, wallet } = await empty()
  const { copy, history } = await restore()
  live.online = true
  wallet.host.duringPrompt = () => {
    rotate({ retire: backup.identity }, at(11, '05'))
    live.at = live.time = at(11)
    live.digest = policyDigest(mandate.chain.at(-1)!)
  }
  await expect(propose(f, wallet, 11, copy.custody)).rejects.toThrow('unauthorised-publisher')
  expect(wallet.host.prompts.map(p => p.approval)).toEqual(['restore', 'hold'])
  expect(live.responses).toHaveLength(3)
  expect(wallet.submissions()).toBe(0)
  const route = await readRoute(await f.b.lookup(), f.trust, f.headers, f.provider, copy.acceptances)
  expect(route.history).toEqual(history)
  expect(route.spendable).toBe(copy.recordId)
})
it('resolves authority separately for both sides of a handover and the new holder’s next action', async () => {
  const { f, empty, verifier, live, backup, archive } = await scenario()
  const { wallet: sender, restore } = await empty()
  const before = await restore()
  const recipient = await install(PrivateKey.fromRandom(), verifier().initial(), f.provider, f.headers, at(11))
  cleanup.push(recipient.close)
  const custody = {
    senderIdentityKey: before.last.body.controller, assetId: f.asset,
    derivationPrefix: 'bicycle', derivationSuffix: 'third',
  }
  live.online = true
  live.time = at(11)
  const transferred = await propose(f, sender, 11, custody, recipient, verifier)
  expect((await sender.inventory()).totalOutputs).toBe(0)
  expect((await recipient.inventory()).outputs[0].outpoint).toBe(transferred.recordId.replace(':', '.'))
  expect(recipient.host.facts.trust.publisher).not.toBe(sender.host.facts.trust.publisher)
  expect(recipient.host.facts.trust.publisher).not.toBe(f.trust.publisher)
  expect(live.responses).toHaveLength(5)
  live.at = at(12, '00')
  live.time = at(12)
  const held = await propose(f, recipient, 12, custody)
  expect(archive.size).toBe(4)
  expect(live.responses).toHaveLength(8)
  expect(recipient.host.prompts.map(p => p.approval)).toEqual(['accept-offer', 'receive', 'hold'])
  expect(recipient.host.prompts.every(p => p.publisher === backup.identity)).toBe(true)
  expect(sender.submissions() + recipient.submissions()).toBe(0)
  live.online = false
  const answer = await f.b.lookup()
  const recovered = await verifier().recover(answer, f.headers)
  const publicView = await readRoute(answer, recovered, f.headers, f.provider)
  expect(publicView.report.continuity).toBe('incomplete')
  expect(publicView.report.checks.filter(s => s.acceptance === 'undisclosed')).toHaveLength(2)
  const privateView = await readRoute(answer, recovered, f.headers, f.provider, recipient.host.facts.acceptances)
  expect(privateView.report.continuity).toBe('verified')
  expect(privateView.report.history.map(s => s.body.op)).toEqual(['ISSUE', 'TRANSFER', 'TRANSFER', 'UPDATE'])
  expect(privateView.spendable).toBe(held.recordId)
})

it('rejects an independently valid fork after seeing the original policy and remembers the dispute', async () => {
  const { f, empty, mandate, live, rotate, verifier } = await scenario()
  const { authority, restore } = await empty()
  await restore()
  const original = mandate.chain.pop()!
  rotate({ retire: identity(publisher) }, at(10, '30'))
  live.online = true
  live.digest = policyDigest(mandate.chain[1])
  // This branch has a valid signature and the same earlier records.
  await verifier().recover(await f.b.lookup(), f.headers)
  await expect(authority.forApproval()).rejects.toThrow('conflicting-publisher-policy')
  mandate.chain[1] = original
  live.digest = policyDigest(original)
  await expect(authority.forApproval()).rejects.toThrow('publisher-reconciliation-required')
})
it('carries the last verified policy and an unresolved dispute to independently restored wallets', async () => {
  const { f, empty, rotate, mandate, live } = await scenario()
  const original = await empty()
  const { copy } = await original.restore()
  const checkpoint = original.authority.checkpoint()
  const saved = await sealCopy(original.wallet.wallet, f.asset, { ...copy, checkpoint })
  const old = mandate.chain.pop()!
  const fresh = await empty(f.b, saved, true)
  await expect(fresh.restore()).rejects.toThrow('publisher-policy-rollback')
  rotate({ retire: identity(publisher) }, at(10, '30'))
  // Both policies validate in isolation. The new wallet detects the fork
  // using the retained digest and independently downloaded policy.
  await expect(fresh.restore()).rejects.toThrow('conflicting-publisher-policy')
  expect(fresh.wallet.host.prompts).toEqual([])
  expect((await fresh.wallet.inventory()).totalOutputs).toBe(0)
  live.online = true
  live.digest = policyDigest(mandate.chain[1])
  await expect(original.authority.forApproval()).rejects.toThrow('conflicting-publisher-policy')
  const disputed = await sealCopy(original.wallet.wallet, f.asset, {
    ...copy, checkpoint: original.authority.checkpoint(),
  })
  mandate.chain[1] = old
  const other = await empty(f.b, disputed, true)
  await expect(other.restore()).rejects.toThrow('publisher-reconciliation-required')
  await expect(other.wallet.restore(saved, other.source)).rejects.toThrow('publisher-reconciliation-required')
  expect(other.wallet.host.prompts).toEqual([])
})

it('checks a saved observation prefix on a new installation and accepts a genuine policy extension', async () => {
  const { f, empty, archive, transfer, sign, mandate, rotate, backup } = await scenario()
  const initial = await empty()
  const { copy } = await initial.restore()
  const checkpoint = initial.authority.checkpoint()
  const packet = await sealCopy(initial.wallet.wallet, f.asset, { ...copy, checkpoint })
  const saved = archive.get(transfer)!
  archive.set(transfer, JSON.stringify(await sign(f.trust, { recordId: transfer }, {
    ...mandate.observed[transfer], at: at(10, '08'),
  })))
  const conflict = await empty(f.b, packet, true)
  await expect(conflict.restore()).rejects.toThrow('conflicting-publisher-observation')
  archive.set(transfer, saved)
  rotate({ retire: backup.identity }, at(10, '45'))
  const good = await empty(f.b, packet, true)
  await good.restore()
  expect(good.authority.checkpoint()).toMatchObject({
    versions: 3, records: 2, disputed: false, observations: checkpoint.observations,
  })
  expect((await good.wallet.inventory()).totalOutputs).toBe(1)
})

it('cannot silently discard a required checkpoint or use it in place of missing evidence', async () => {
  const { f, empty, archive, transfer } = await scenario()
  const original = await empty()
  const { copy } = await original.restore()
  const checkpoint = original.authority.checkpoint()
  await expect(sealCopy(original.wallet.wallet, f.asset, {
    ...copy, checkpoint: { ...checkpoint, records: 0 },
  })).rejects.toThrow('invalid-checkpoint')
  const saved = await sealCopy(original.wallet.wallet, f.asset, { ...copy, checkpoint })
  const fresh = await empty(f.b, saved, true)
  await expect(fresh.wallet.restore(f.packet, fresh.source)).rejects.toThrow('missing-publisher-checkpoint')
  await expect(fresh.wallet.restore(saved, { ...fresh.source, authority: undefined }))
    .rejects.toThrow('missing-publisher-verifier')
  archive.delete(transfer)
  await expect(fresh.restore()).rejects.toThrow('publisher-evidence-unavailable')
  expect(fresh.wallet.host.prompts).toEqual([])
  expect((await fresh.wallet.inventory()).totalOutputs).toBe(0)
})
