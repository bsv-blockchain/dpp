import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrivateKey } from '@bsv/sdk'
import { expect, it, vi } from 'vitest'
import { canonicalJson } from '../../../dpp-protocol/src/canonicalJson.js'
import { at } from '../../../dpp-protocol/test/oneColor/appointments.js'
import { destination } from '../../../dpp-protocol/test/oneColor/walletJourney.js'
import { PublisherRecovery, type AuthoritySources } from '../../experimental/oneColor/authority.js'
import { BackupContinuity } from '../../experimental/oneColor/backupContinuity.js'
import { expectedHistory } from '../../experimental/oneColor/backupJournal.js'
import { fingerprint, type Dispute, type Referee } from '../../experimental/oneColor/freshness.js'
import { HolderRecovery, type HolderSettings, type RecoverySlot } from '../../experimental/oneColor/holderRecovery.js'
import { sealCopy, type RecoverySource } from '../../experimental/oneColor/recovery.js'
import { readRoute } from '../../experimental/oneColor/verify.js'
import { scenario } from './authorityScenario.js'
import { DiskReplica } from './backupReplica.js'
import { discard, edit, permit } from './continuityScenario.js'
import { HolderDevice, TestFactor } from './holderDevice.js'
import { DiskArchive, DiskWitness } from './journalStore.js'
import { cleanup, propose } from './recoveryScenario.js'
import { referee } from './referee.js'

// Each case enrols a holder and opens independent on-disk recovery services.
vi.setConfig({ testTimeout: 15_000 })

type Services = {
  archive: DiskArchive, witness: DiskWitness, replicas: DiskReplica[], referee: Referee
  policyUrls: Map<string, string>
  observers: Map<string, Omit<AuthoritySources, 'policyUrl'>>
  now(): string
  headers: Parameters<typeof TestFactor.enrol>[2]
  provider: Parameters<typeof TestFactor.enrol>[1]
  lookup(passportId: string): ReturnType<RecoverySource['lookup']>
}

// This boundary deliberately has no old wallet, app database, settings,
// checkpoint, passport identifier, service pins or encrypted holder copy.
async function replacement(
  identity: string, factors: TestFactor[], slot: RecoverySlot, file: string, services: Services,
) {
  const { now, headers, provider } = services
  let record!: HolderRecovery
  let authority!: PublisherRecovery
  const wallet = await TestFactor.recover(identity, factors, async empty => {
    record = await HolderRecovery.recover(empty, slot)
    authority = record.authority(services, now)
    return authority.initial()
  }, provider, headers, now())
  cleanup.push(wallet.close)
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  const trust = authority.initial()
  expect(trust.publisher).toMatchObject({ chain: [], observed: {} })
  const { policy, maxAgeMs } = record.settings()
  const open = async (repair = false) => {
    const journal = await record.journal(file, services, repair)
    cleanup.push(async () => journal.close())
    const recovery = new BackupContinuity(journal, services.replicas, services.referee, now, maxAgeMs)
    const source: RecoverySource = {
      trust, headers, provider, now, policy, authority, requirePublisherCheckpoint: true,
      lookup: () => services.lookup(trust.passportId),
    }
    const restore = () => wallet.restore(new Uint8Array(), { ...source, backups: recovery.reader() })
    const resume = () => recovery.resume(wallet.wallet, trust)
    return { journal, recovery, restore, resume }
  }
  return { wallet, record, open }
}

async function experiment() {
  const { f, live, empty, verifier, pins, sources, archive: evidence, sign, mandate } = await scenario()
  const now = () => live.time
  const { wallet: sender, restore } = await empty()
  const before = await restore()
  const { original, factors, identity } = await TestFactor.enrol(verifier().initial(), f.provider, f.headers, now())
  cleanup.push(original.close)
  const custody = {
    senderIdentityKey: before.last.body.controller, assetId: f.asset,
    derivationPrefix: 'bicycle', derivationSuffix: 'third',
  }
  live.online = true
  live.time = at(11)
  const { recordId } = await propose(f, sender, 11, custody, original, verifier)
  expect((await sender.inventory()).totalOutputs).toBe(0)
  await discard(sender)
  live.online = false
  const verified = verifier()
  const { publisher: _publisher, ...passport } = await verified.recover(await f.b.lookup(), f.headers)
  const copy = { recordId, custody, acceptances: original.host.facts.acceptances }
  const holder = original.wallet
  const first = await sealCopy(holder, f.asset, { ...copy, checkpoint: verified.checkpoint() })

  const dir = mkdtempSync(join(tmpdir(), 'independent-holder-'))
  const file = (name: string) => join(dir, name + '.sqlite')
  cleanup.push(async () => rmSync(dir, { recursive: true, force: true }))
  const judge = referee(now)
  const keys = Array.from({ length: 5 }, () => PrivateKey.fromRandom())
  function start(create = false) {
    const device = new HolderDevice(file('holder'), create)
    const replicas = ['a', 'b', 'c'].map((name, i) => new DiskReplica(file(name), keys[i], now))
    const archive = new DiskArchive(file('archive'), keys[3], now)
    const witness = new DiskWitness(file('witness'), keys[4], now)
    const services: Services = {
      replicas, archive, witness, now, referee: judge.service,
      policyUrls: new Map([[mandate.identityKey, sources.policyUrl]]),
      observers: new Map([[pins.observer, { archiveUrl: sources.archiveUrl, checkpointUrl: sources.checkpointUrl }]]),
      headers: f.headers, provider: f.provider, lookup: id => f.b.lookup({ passportId: id }),
    }
    let closed = false
    const close = async () => {
      if (closed) return
      for (const service of [device, ...replicas, archive, witness]) service.close()
      closed = true
    }
    cleanup.push(close)
    return { services, device, close }
  }
  const initial = start(true)
  const { archive, witness, replicas } = initial.services
  const [a, b, c] = replicas
  const trust: HolderSettings = {
    passport, authority: pins, policy: f.source.policy, maxAgeMs: 60_000,
    pins: {
      holder: identity, archive: archive.identity, witness: witness.identity,
      providers: [a.identity, b.identity], referee: judge.service.identity,
    },
  }
  const device = initial.device
  const record = await HolderRecovery.enrol(holder, device, trust)
  const book = await record.journal(file('local'), initial.services)
  let closed = false
  cleanup.push(async () => { if (!closed) book.close() })
  const writer = new BackupContinuity(book, replicas, judge.service, now, trust.maxAgeMs)
  const firstAck = await writer.save(holder, passport, first)
  expect(record.checkpoint()).toEqual(book.checkpoint())
  expect(record.checkpoint()?.sequence).toBe(3)

  async function dispute() {
    live.time = at(11, '09')
    const saved = evidence.get(recordId)!
    const changed = await sign(f.trust, { recordId }, { ...mandate.observed[recordId], at: at(11, '07') })
    evidence.set(recordId, JSON.stringify(changed))
    await expect(verified.recover(await f.b.lookup(), f.headers)).rejects.toThrow('conflicting-publisher-observation')
    evidence.set(recordId, saved)
    const checkpoint = verified.checkpoint()
    expect(checkpoint.disputed).toBe(true)
    const second = await sealCopy(holder, f.asset, { ...copy, checkpoint })
    const save = () => writer.save(holder, passport, second)
    const resolve = (entry: string) => {
      const disputed: Dispute = {
        entry, previous: firstAck.entry, recordId, assetId: f.asset, passportId: passport.passportId,
        checkpoint, packet: fingerprint(second),
      }
      judge.state.approved.add(canonicalJson(disputed))
    }
    return { second, save, resolve }
  }

  async function lose(afterLoss?: () => void) {
    book.close()
    closed = true
    await discard(original)
    rmSync(file('local'))
    await initial.close()
    expect(existsSync(file('local'))).toBe(false)
    afterLoss?.()
    const restarted = start()
    const recover = (available = [factors[0], factors[2]], expected = identity, slot: RecoverySlot = restarted.device) =>
      replacement(expected, available, slot, file('fresh'), restarted.services)
    return { ...restarted, recover }
  }
  return { f, live, file, trust, recordId, original, identity, factors, record, book, writer, device,
    a, b, c, archive, witness, first, dispute, lose }
}

it('rebuilds the same identity, service settings and output, then signs an authorised hold without the original app', async () => {
  const t = await experiment()
  const checkpoint = t.record.checkpoint()
  const fresh = await t.lose()
  const { wallet, record, open } = await fresh.recover()
  expect(wallet.dbName).not.toBe(t.original.dbName)
  expect((await wallet.wallet.getPublicKey({ identityKey: true })).publicKey).toBe(t.identity)
  expect(record.settings()).toEqual(t.trust)
  expect(record.checkpoint()).toEqual(checkpoint)
  const { restore } = await open()
  const result = await restore()
  expect(result.copy.recordId).toBe(t.recordId)
  expect(result.backup).toEqual({ revision: 1, supplied: 'missing', disputes: 0 })
  expect((await wallet.inventory()).outputs[0].outpoint).toBe(t.recordId.replace(':', '.'))
  t.live.online = true
  t.live.time = t.live.at = at(12, '00')
  const held = await propose(t.f, wallet, 12, result.copy.custody)
  expect(held.tx.inputs[0].sourceTXID).toBe(result.tx.id('hex'))
  const route = await readRoute(await t.f.b.lookup(), t.f.trust, t.f.headers, t.f.provider, result.copy.acceptances)
  expect(route.report.continuity).toBe('verified')
  expect(route.report.history.at(-1)?.holds).toEqual([held.recordId])
  expect(wallet.host.prompts.map(p => p.approval)).toEqual(['restore', 'hold'])
  expect(wallet.submissions()).toBe(0)
})

it('restores a pending dispute before either provider has the new copy and records the repair independently', async () => {
  const t = await experiment()
  const { save, resolve } = await t.dispute()
  vi.spyOn(t.a, 'install').mockRejectedValueOnce(new Error('lost'))
  await expect(save()).rejects.toThrow('lost')
  const entry = expectedHistory(t.book.read())[1]
  const fresh = await t.lose()
  const { wallet, record, open } = await fresh.recover([t.factors[1], t.factors[2]])
  expect(record.checkpoint()?.sequence).toBe(4)
  const { restore, resume, journal } = await open()
  await expect(restore()).rejects.toThrow('backup-pending')
  expect(await resume()).toEqual({ revision: 2, entry })
  expect(record.checkpoint()?.sequence).toBe(5)
  expect(record.checkpoint()).toEqual(journal.checkpoint())
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  expect(wallet.host.prompts).toEqual([])
  resolve(entry)
  expect((await restore()).backup?.disputes).toBe(1)
  expect(wallet.submissions()).toBe(0)
})

it('requires two distinct wallet factors and the independently expected public identity before reading settings', async () => {
  const t = await experiment()
  const fresh = await t.lose()
  const read = vi.spyOn(fresh.device, 'read')
  const [a, b] = t.factors
  await expect(fresh.recover([a])).rejects.toThrow('missing-wallet-factors')
  await expect(fresh.recover([a, a])).rejects.toThrow('missing-wallet-factors')
  await expect(fresh.recover([a, b], t.trust.passport.issuer)).rejects.toThrow('wrong-recovery-identity')
  expect(read).not.toHaveBeenCalled()
  const { open } = await fresh.recover([a, b])
  const { restore } = await open()
  expect((await restore()).copy.recordId).toBe(t.recordId)
})

it('refuses unrelated factors and a different valid wallet without asking any journal service for settings', async () => {
  const t = await experiment()
  const fresh = await t.lose()
  const { services } = fresh
  const other = await TestFactor.enrol(t.original.host.facts.trust, services.provider, services.headers, services.now())
  cleanup.push(other.original.close)
  const read = vi.spyOn(services.archive, 'read')
  await expect(fresh.recover([t.factors[0], other.factors[1]])).rejects.toThrow(/invalid-wallet-factors|wrong-recovery-identity/)
  await expect(fresh.recover(other.factors.slice(1), other.identity)).rejects.toThrow('invalid-holder-record')
  expect(read).not.toHaveBeenCalled()
  expect(existsSync(t.file('fresh'))).toBe(false)
})

it('rejects a missing, damaged or transplanted holder record before contacting the journal services', async () => {
  const t = await experiment()
  const fresh = await t.lose()
  const remote = vi.spyOn(fresh.services.archive, 'read')
  const bytes = (await fresh.device.read())!
  const wrong = new HolderDevice(t.file('unrelated'), true)
  cleanup.push(async () => wrong.close())
  await wrong.replace(undefined, bytes)
  await expect(fresh.recover(undefined, undefined, wrong)).rejects.toThrow('invalid-holder-record')
  edit(t.file('holder'), 'UPDATE holder SET record=zeroblob(72)')
  await expect(fresh.recover()).rejects.toThrow('invalid-holder-record')
  edit(t.file('holder'), 'UPDATE holder SET record=NULL')
  await expect(fresh.recover()).rejects.toThrow('missing-holder-record')
  expect(remote).not.toHaveBeenCalled()
  expect(existsSync(t.file('fresh'))).toBe(false)
})

it('keeps the portable record separate from credentials, approvals and publisher history', async () => {
  const t = await experiment()
  const settings = t.record.settings()
  const { issuer, passportId, assetId, subject } = settings.passport
  const bytes = readFileSync(t.file('holder'))
  for (const value of [issuer, passportId, assetId, subject, t.identity, t.record.checkpoint()!.digest,
    settings.pins.archive, settings.pins.witness, t.a.identity, t.b.identity, 'providers']) {
    expect(bytes.includes(value)).toBe(false)
  }
  expect(bytes.includes(t.first)).toBe(false)
  expect(Object.keys(settings).sort()).toEqual(['authority', 'maxAgeMs', 'passport', 'pins', 'policy'])
  expect(settings.passport).not.toHaveProperty('publisher')
  settings.pins.providers.reverse()
  expect(t.record.settings().pins.providers).toEqual([t.a.identity, t.b.identity])
  const vacant = new HolderDevice(t.file('vacant'), true)
  cleanup.push(async () => vacant.close())
  const enrol = (value: HolderSettings) => HolderRecovery.enrol(t.original.wallet, vacant, value)
  const unexpected = { ...settings, approval: true }
  await expect(enrol(unexpected)).rejects.toThrow('invalid-holder-settings')
  // At direct issuance the later asset-specific destinations can still be unknown.
  const initialHolder = { controller: t.identity, destinationScript: settings.passport.destinations[t.identity] }
  const passport = { ...settings.passport, destinations: {}, initialHolder }
  expect((await enrol({ ...settings, passport })).settings().passport).toEqual(passport)
  const other = PrivateKey.fromRandom().toPublicKey().toString()
  const inCare = { ...passport, initialHolder: { ...initialHolder, controller: other, custodian: t.identity } }
  expect((await enrol({ ...settings, passport: inCare })).settings().passport).toEqual(inCare)
  const afterExit = {
    ...settings.passport,
    initialHolder: { controller: t.identity, custodian: other, destinationScript: (await destination('ISSUE', other)).script },
  }
  expect((await enrol({ ...settings, passport: afterExit })).settings().passport).toEqual(afterExit)
  const delegation = { observer: other, maxAgeMs: 120_000, statusDigests: { ['ab'.repeat(32)]: 'cd'.repeat(32) } }
  const withPins = { ...passport, delegation }
  expect((await enrol({ ...settings, passport: withPins })).settings().passport).toEqual(withPins)
  const recovery = { ...passport, recoveryAuthority: other }
  expect((await enrol({ ...settings, passport: recovery })).settings().passport).toEqual(recovery)
  const fee = { changeScript: passport.funding.lockingScript, miningFee: { satoshis: 1, bytes: 1000 } }
  const funded = { ...passport, feeTerms: { issue: fee } }
  expect((await enrol({ ...settings, passport: funded })).settings().passport).toEqual(funded)
  for (const changed of [
    { feeTerms: { issue: { ...fee, approved: true } } }, { fundingTransactions: {} },
    { feeTerms: { issue: { ...fee, changeScript: '00' } } },
    { feeTerms: { issue: { ...fee, miningFee: { satoshis: 1, bytes: -1 } } } },
  ]) {
    await expect(enrol({ ...settings, passport: { ...funded, ...changed } })).rejects.toThrow('invalid-holder-settings')
  }
  for (const recoveryAuthority of [issuer, t.identity, 'unknown']) {
    await expect(enrol({ ...settings, passport: { ...passport, recoveryAuthority } })).rejects.toThrow('invalid-holder-settings')
  }
  for (const changed of [
    { delegation: { ...delegation, observer: t.identity } }, { delegation: { ...delegation, maxAgeMs: 300_001 } },
    { delegation: { ...delegation, statusDigests: { old: 'unknown' } } }, { delegationEvidence: {} },
    { delegation: { ...delegation, approved: true } },
  ]) {
    await expect(enrol({ ...settings, passport: { ...withPins, ...changed } })).rejects.toThrow('invalid-holder-settings')
  }
  for (const changed of [
    { ...initialHolder, custodian: issuer }, { ...initialHolder, custodian: t.identity },
    { ...initialHolder, custodian: 'unknown' }, { ...initialHolder, custodian: other },
    { ...initialHolder, controller: issuer }, { ...initialHolder, destinationScript: '00' },
    { ...initialHolder, approved: true },
  ]) {
    await expect(enrol({ ...settings, passport: { ...passport, initialHolder: changed } }))
      .rejects.toThrow('invalid-holder-settings')
  }
  await expect(enrol({ ...settings, maxAgeMs: 3_600_000 })).rejects.toThrow('invalid-holder-settings')
  await expect(enrol({ ...settings, pins: { ...settings.pins, witness: settings.authority.observer } }))
    .rejects.toThrow('recovery-role-conflict')
  await expect(HolderRecovery.enrol(t.original.wallet, t.device, settings)).rejects.toThrow('recovery-slot-occupied')
  vi.spyOn(t.original.wallet, 'getNetwork').mockResolvedValueOnce({ network: 'mainnet' })
  await expect(HolderRecovery.recover(t.original.wallet, t.device)).rejects.toThrow('wrong-network')
  expect(await vacant.read()).toBeUndefined()
})

it('requires the recovered signer identities even if available services suggest different keys', async () => {
  const t = await experiment()
  const fresh = await t.lose()
  const { wallet, open } = await fresh.recover()
  const { services } = fresh
  const archive = services.archive
  const read = vi.spyOn(archive, 'read').mockImplementationOnce((...args) => services.witness.read(...args))
  await expect(open()).rejects.toThrow('invalid-journal-receipt')
  read.mockRestore()
  services.referee = referee(services.now).service
  await expect(open()).rejects.toThrow('wrong-backup-referee')
  expect(wallet.host.prompts).toEqual([])
  expect((await wallet.inventory()).totalOutputs).toBe(0)
})

it('uses an approved provider change from the journal without trusting a provider-supplied list', async () => {
  const t = await experiment()
  const change = t.writer.proposal(t.a.identity, t.c.identity, 'planned', at(11, '15'))
  await t.writer.replace(t.original.wallet, t.trust.passport, await permit(t.original, change))
  const fresh = await t.lose()
  fresh.services.replicas.shift()
  const { record, open } = await fresh.recover()
  expect(record.settings().pins.providers).toEqual([t.a.identity, t.b.identity])
  expect(record.checkpoint()?.sequence).toBe(5)
  const { journal, restore } = await open()
  expect(journal.read().providers).toEqual([t.c.identity, t.b.identity])
  expect((await restore()).copy.recordId).toBe(t.recordId)
})

it('detects a joint rollback even when neither provider ever received the pending dispute', async () => {
  const t = await experiment()
  const { save } = await t.dispute()
  vi.spyOn(t.a, 'install').mockRejectedValueOnce(new Error('lost'))
  await expect(save()).rejects.toThrow('lost')
  const fresh = await t.lose(() => {
    for (const name of ['archive', 'witness']) edit(t.file(name), 'DELETE FROM log WHERE seq=4')
    edit(t.file('archive'), 'DELETE FROM staging')
  })
  const read = vi.spyOn(fresh.services.replicas[0], 'read')
  const { record, wallet, open } = await fresh.recover()
  expect(record.checkpoint()?.sequence).toBe(4)
  await expect(open()).rejects.toThrow('journal-behind-checkpoint')
  await expect(open(true)).rejects.toThrow('journal-behind-checkpoint')
  expect(read).not.toHaveBeenCalled()
  expect(existsSync(t.file('fresh'))).toBe(false)
  expect(wallet.host.prompts).toEqual([])
  expect((await wallet.inventory()).totalOutputs).toBe(0)
})

it('rejects two fresh matching histories with the wrong digest at the saved sequence', async () => {
  const t = await experiment()
  const fresh = await t.lose(() => {
    for (const name of ['archive', 'witness']) edit(t.file(name),
      'UPDATE log SET digest=lower(hex(zeroblob(32))) WHERE seq=3')
  })
  const { open } = await fresh.recover()
  await expect(open()).rejects.toThrow('journal-behind-checkpoint')
  expect(existsSync(t.file('fresh'))).toBe(false)
})

it('advances an older holder checkpoint only after validating the missing journal records', async () => {
  const t = await experiment()
  copyFileSync(t.file('holder'), t.file('old'))
  const { save } = await t.dispute()
  await save()
  const checkpoint = t.record.checkpoint()
  const fresh = await t.lose(() => copyFileSync(t.file('old'), t.file('holder')))
  const { record, open } = await fresh.recover()
  expect(record.checkpoint()?.sequence).toBe(3)
  const retain = vi.spyOn(fresh.device, 'replace')
  vi.spyOn(fresh.services.archive, 'get').mockResolvedValueOnce(undefined)
  await expect(open()).rejects.toThrow('missing-journal-record')
  expect(retain).not.toHaveBeenCalled()
  const { restore } = await open()
  expect(record.checkpoint()).toEqual(checkpoint)
  expect(retain).toHaveBeenCalledTimes(1)
  const next = await fresh.recover()
  expect(next.record.checkpoint()).toEqual(checkpoint)
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
})

it('exhibits the remaining limit if the holder also restores an old checkpoint during a common rollback', async () => {
  const t = await experiment()
  copyFileSync(t.file('holder'), t.file('old'))
  const { save } = await t.dispute()
  vi.spyOn(t.a, 'install').mockRejectedValueOnce(new Error('lost'))
  await expect(save()).rejects.toThrow('lost')
  expect(t.record.checkpoint()?.sequence).toBe(4)
  const fresh = await t.lose(() => {
    copyFileSync(t.file('old'), t.file('holder'))
    for (const name of ['archive', 'witness']) edit(t.file(name), 'DELETE FROM log WHERE seq=4')
    edit(t.file('archive'), 'DELETE FROM staging')
  })
  // Stop at the visibility boundary. There is no independent evidence of
  // sequence four in the supplied inputs. Do not approve an import here.
  const { wallet, record, open } = await fresh.recover()
  const { journal } = await open()
  expect(record.checkpoint()?.sequence).toBe(3)
  expect(journal.read().pending).toBeUndefined()
  expect(wallet.host.prompts).toEqual([])
  expect((await wallet.inventory()).totalOutputs).toBe(0)
})

it('refuses a write if the holder device is unavailable before publication and permits a clean retry', async () => {
  const t = await experiment()
  const { save } = await t.dispute()
  const publish = vi.spyOn(t.archive, 'append')
  const send = vi.spyOn(t.a, 'install')
  vi.spyOn(t.device, 'read').mockRejectedValueOnce(new Error('holder-offline'))
  await expect(save()).rejects.toThrow('holder-offline')
  expect(publish).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  expect(t.record.checkpoint()?.sequence).toBe(3)
  await save()
  expect(t.record.checkpoint()?.sequence).toBe(5)
})

it('repairs the gap between independent journal agreement and the holder device committing the pending checkpoint', async () => {
  const t = await experiment()
  const { save, second } = await t.dispute()
  const send = vi.spyOn(t.a, 'install')
  vi.spyOn(t.device, 'replace').mockRejectedValueOnce(new Error('interrupted'))
  await expect(save()).rejects.toThrow('interrupted')
  expect(t.record.checkpoint()?.sequence).toBe(3)
  expect(send).not.toHaveBeenCalled()
  const fresh = await t.lose()
  const { open, record } = await fresh.recover()
  expect(record.checkpoint()?.sequence).toBe(3)
  const { journal, resume, restore } = await open()
  expect(record.checkpoint()?.sequence).toBe(4)
  expect(journal.staged()).toEqual(second)
  await expect(restore()).rejects.toThrow('backup-pending')
  await resume()
  expect(record.checkpoint()?.sequence).toBe(5)
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
})

it('refuses to acknowledge a checkpoint the holder device failed to retain', async () => {
  const t = await experiment()
  const { save } = await t.dispute()
  vi.spyOn(t.device, 'replace').mockResolvedValueOnce(undefined)
  const send = vi.spyOn(t.a, 'install')
  await expect(save()).rejects.toThrow('holder-record-changed')
  expect(send).not.toHaveBeenCalled()
  expect(t.book.read().sequence).toBe(3)
  expect(t.record.checkpoint()?.sequence).toBe(3)
  const fresh = await t.lose()
  const { record, open } = await fresh.recover()
  expect(record.checkpoint()?.sequence).toBe(3)
  const { restore } = await open()
  expect(record.checkpoint()?.sequence).toBe(4)
  await expect(restore()).rejects.toThrow('backup-pending')
})

it('finds the last confirmation after a lost device reply without rewriting either provider', async () => {
  const t = await experiment()
  const { save } = await t.dispute()
  const commit = t.device.replace.bind(t.device)
  vi.spyOn(t.device, 'replace').mockImplementationOnce(commit).mockImplementationOnce(async (...args) => {
    await commit(...args)
    throw new Error('reply-lost')
  })
  await expect(save()).rejects.toThrow('reply-lost')
  expect(t.book.read().pending).toBeDefined()
  const fresh = await t.lose()
  const stores = fresh.services.replicas.map(replica => vi.spyOn(replica, 'install'))
  const { record, open } = await fresh.recover()
  expect(record.checkpoint()?.sequence).toBe(5)
  const { journal, restore } = await open()
  expect(journal.read().confirmed?.history).toHaveLength(2)
  expect(journal.read().pending).toBeUndefined()
  await expect(restore()).rejects.toThrow('publisher-reconciliation-required')
  for (const store of stores) expect(store).not.toHaveBeenCalled()
})

it('keeps a partially witnessed dispute unavailable until a verified repair writes the checkpoint', async () => {
  const t = await experiment()
  const { save } = await t.dispute()
  vi.spyOn(t.witness, 'append').mockRejectedValueOnce(new Error('interrupted'))
  await expect(save()).rejects.toThrow('interrupted')
  const fresh = await t.lose()
  const { record, open } = await fresh.recover()
  await expect(open()).rejects.toThrow('independent-journal-disagreement')
  expect(record.checkpoint()?.sequence).toBe(3)
  const { restore, resume } = await open(true)
  expect(record.checkpoint()?.sequence).toBe(4)
  await expect(restore()).rejects.toThrow('backup-pending')
  await resume()
  expect(record.checkpoint()?.sequence).toBe(5)
})

it('blocks a stale recovery slot during the approval prompt, even if the original record returns', async () => {
  const t = await experiment()
  const earlier = (await t.device.read())!
  await t.writer.resume(t.original.wallet, t.trust.passport)
  const current = (await t.device.read())!
  const fresh = await t.lose()
  const { wallet, open } = await fresh.recover()
  const { restore } = await open()
  const prompt = vi.spyOn(wallet.host, 'confirm').mockImplementationOnce(async review => {
    await fresh.device.replace(fingerprint(current), earlier)
    return review.approval
  })
  await expect(restore()).rejects.toThrow('holder-record-changed')
  await fresh.device.replace(fingerprint(earlier), current)
  await expect(restore()).rejects.toThrow('holder-record-changed')
  expect(prompt).toHaveBeenCalledTimes(1)
  expect((await wallet.inventory()).totalOutputs).toBe(0)
  expect(wallet.submissions()).toBe(0)
})

it('keeps an old installation from overwriting a newer checkpoint during catch-up', async () => {
  const t = await experiment()
  const earlier = (await t.device.read())!
  await t.writer.resume(t.original.wallet, t.trust.passport)
  const latest = (await t.device.read())!
  await t.device.replace(fingerprint(latest), earlier)
  const fresh = await t.lose()
  const { open } = await fresh.recover()
  const commit = fresh.device.replace.bind(fresh.device)
  vi.spyOn(fresh.device, 'replace').mockImplementationOnce(async (...args) => {
    await commit(fingerprint(earlier), latest)
    return commit(...args)
  })
  await expect(open()).rejects.toThrow('holder-record-changed')
  expect(await fresh.device.read()).toEqual(latest)
  expect(existsSync(t.file('fresh'))).toBe(false)
})

it('requires approved routes for the recovered public keys and can retry after a missing route returns', async () => {
  const t = await experiment()
  const fresh = await t.lose()
  const { observers, policyUrls, archive } = fresh.services
  const { observer, identityKey } = t.trust.authority
  const observerRoutes = observers.get(observer)!
  const policy = policyUrls.get(identityKey)!
  const read = vi.spyOn(archive, 'read')
  observers.clear()
  observers.set(t.identity, observerRoutes)
  await expect(fresh.recover()).rejects.toThrow('missing-evidence-route')
  observers.set(observer, observerRoutes)
  policyUrls.clear()
  await expect(fresh.recover()).rejects.toThrow('missing-evidence-route')
  expect(read).not.toHaveBeenCalled()
  policyUrls.set(identityKey, policy)
  const { open } = await fresh.recover()
  expect((await (await open()).restore()).copy.recordId).toBe(t.recordId)
})
