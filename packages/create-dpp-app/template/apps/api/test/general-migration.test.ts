import { createHash } from 'node:crypto'
import { Transaction, Utils } from '@bsv/sdk'
import { buildLockingScript, completeState, findDppOutputs, ownerBlobHash, ownerKeyFor } from '@bsv/dpp-protocol'
import { describe, expect, it, vi } from 'vitest'
import { Custody } from '../src/custody.js'
import { managedParties } from '../src/parties.js'
import { MemoryStore, type PassportRecord } from '../src/store.js'
import { openTestWallet } from '../src/wallet.js'
import type { GeneralMigration } from '../src/general-migration.js'
import { OWNER_DATA_PROTOCOL, Writer, type WriterOptions } from '../src/writer.js'

const passportId = 'https://issuer.example/01/09521234543213/21/BAT-0001'
const old = {
  notice: 'Demonstration passport. No such product exists.',
  profile: 'general',
  profile_version: 1,
  dataCarrier: 'BAT-0001',
}
const target = {
  ...old,
  profile_version: 2,
  name: 'Cell pack',
  category: 'Battery',
  manufacturer: 'Workshop',
  manufacturerContact: 'test@example.test',
  materials: [{ part: 'Case', material: 'Steel' }],
  careNote: 'Keep dry',
}
const digest = (text: string) => createHash('sha256').update(text).digest('hex')

async function setup(
  legacyLock = false,
  platform?: import('../src/platform.js').Platform,
  historical?: { profile: string; payloadPublic: string; bound?: WriterOptions['bound']; wrongPublisher?: boolean }
) {
  const wallet = platform?.wallet ?? openTestWallet('11'.repeat(32), 'test')
  const parties =
    platform?.parties ?? managedParties({ brandRootSecret: '22'.repeat(32), managedIdentitySecret: '33'.repeat(32) })
  const store = new MemoryStore()
  const actor = parties.brand('maker')
  const controllerKey = await actor.controllerKey(passportId)
  const timestamp = '2026-10-01T00:00:00Z'
  const permission = { protocolID: OWNER_DATA_PROTOCOL, keyID: passportId, counterparty: 'self' as const }
  const { ciphertext } = await actor.wallet.encrypt({ ...permission, plaintext: Utils.toArray('{}', 'utf8') })
  const state = await completeState(
    {
      version: '2',
      op: 'ISSUE',
      passportId,
      timestamp,
      ownerIdentityKey: controllerKey,
      actorIdentityKey: actor.identityKey,
      actorKeyId: actor.name,
      eventData: '',
      payloadPublic: historical?.payloadPublic ?? JSON.stringify(old),
      payloadOwnerHash: ownerBlobHash(ciphertext),
      previousTxid: '',
      previousOutputIndex: null,
      lineageGenesis: null,
      controlLinkage: '',
      authorisationCommitment: '',
    },
    actor.wallet,
    historical?.wrongPublisher ? openTestWallet('7c'.repeat(32), 'test').publisher : wallet.publisher
  )
  const lockingScript = buildLockingScript(
    state,
    legacyLock ? await ownerKeyFor(passportId, wallet.publisher) : controllerKey
  )
  const built = await wallet.adapter.build({ passportId, lockingScript })
  const record: PassportRecord = {
    passportId,
    brandId: 'maker',
    profile: historical?.profile ?? 'general@1',
    createdAt: timestamp,
    status: 'active',
    holder: { party: actor.name, controllerKey },
    acceptanceRecords: [],
    states: [
      {
        op: 'ISSUE',
        txid: built.txid,
        outputIndex: 0,
        rawTx: built.tx.toHex(),
        beef: Utils.toBase64(built.beef),
        timestamp,
        actor: actor.name,
        controllerKey,
        payloadPublic: state.payloadPublic,
        ownerTier: { hash: state.payloadOwnerHash, ciphertext: Utils.toBase64(ciphertext) },
        index: 'admitted',
        network: 'dry-run',
      },
    ],
  }
  await store.savePassport(record)
  const index = {
    lineage: vi.fn(
      async (id: string) => (await store.getPassport(id))?.states.map((entry) => Transaction.fromHex(entry.rawTx)) ?? []
    ),
    announce: vi.fn(async () => 'unreachable' as const),
  }
  const source = built.txid + ':0'
  const approve = vi.fn(
    async (request: GeneralMigration) =>
      request.passportId === passportId &&
      request.genesis === source &&
      request.source === source &&
      request.controllerKey === controllerKey &&
      request.actorIdentityKey === actor.identityKey &&
      request.network === 'test' &&
      request.publisherIdentityKey === wallet.identityKey &&
      request.ownerHash === state.payloadOwnerHash &&
      request.sourceSha256 === digest(JSON.stringify(old)) &&
      request.targetSha256 === digest(JSON.stringify(target))
  )
  const options: WriterOptions = {
    store,
    wallet,
    index: index as unknown as WriterOptions['index'],
    identifiers: { host: 'issuer.example', prefix: '952' },
    bound: historical?.bound ?? ({ get: () => undefined } as unknown as WriterOptions['bound']),
    livePublishing: false,
    spendCapSatoshis: 20_000,
    approveGeneralMigration: approve,
  }
  const writer = new Writer(options)
  const custody = new Custody({ store, wallet, parties, writer })
  const request = { record, actor, payload: target, source }
  return { store, index, actor, writer, wallet, request, approve, options, record, parties, custody, permission }
}

describe('general edition cutover', () => {
  it('refuses new issuance and same-edition maintenance before signing or opening an offer', async () => {
    const { actor, record, writer, wallet, parties, custody } = await setup()
    const sign = vi.spyOn(wallet.publisher, 'createSignature')
    await expect(
      writer.issue({ brandId: 'maker', brand: actor, passportId: passportId + 'A', profile: 'general@1', payload: old })
    ).rejects.toMatchObject({ code: 'profile-superseded' })
    for (const payload of [old, target])
      await expect(writer.update({ record, actor, payload })).rejects.toMatchObject({
        code: 'profile-migration-required',
      })
    await expect(writer.retire({ record, actor, reason: 'end' })).rejects.toMatchObject({
      code: 'profile-migration-required',
    })
    await expect(
      writer.transfer({ record, holder: actor, recipient: parties.member('next'), acceptance: undefined! })
    ).rejects.toMatchObject({ code: 'profile-migration-required' })
    await expect(custody.offer({ record, holder: actor, terms: {} })).rejects.toMatchObject({
      code: 'profile-migration-required',
    })
    expect(sign).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'retains the historical bytes, owner and protected tier, including older publisher lock %s',
    async (legacy) => {
      const { writer, request, approve, record, actor, permission } = await setup(legacy)
      const outcome = await writer.migrateGeneral(request)
      expect(outcome.record.profile).toBe('general@2')
      expect(outcome.record.states[0]).toEqual(record.states[0])
      expect(outcome.record.holder).toEqual(record.holder)
      expect(outcome.entry.ownerTier).toEqual(record.states[0].ownerTier)
      const { plaintext } = await actor.wallet.decrypt({
        ...permission,
        ciphertext: Utils.toArray(outcome.entry.ownerTier!.ciphertext, 'base64'),
      })
      expect(Utils.toUTF8(plaintext)).toBe('{}')
      expect(outcome.state.op).toBe('UPDATE')
      expect(outcome.state.payloadPublic).toBe(JSON.stringify(target))
      const previous = { txid: record.states[0].txid, outputIndex: 0 }
      expect(outcome.state.lineageGenesis).toEqual(previous)
      expect(JSON.parse(outcome.state.eventData)).toEqual({ source: previous })
      const tx = Transaction.fromAtomicBEEF(Utils.toArray(outcome.entry.beef, 'base64'))
      expect(await tx.verify('scripts only')).toBe(true)
      expect(findDppOutputs(tx)[0].lockingPublicKey.toString()).toBe(record.holder.controllerKey)
      expect(approve.mock.calls.map(([r]) => r.update)).toEqual([undefined, outcome.entry.txid + ':0'])
      await expect(writer.migrateGeneral({ ...request, record: outcome.record })).rejects.toMatchObject({
        code: 'migration-source-invalid',
      })
      const later = await writer.retire({ record: outcome.record, actor, reason: 'end' })
      expect(later.record.status).toBe('retired')
    }
  )

  it('requires current control, the original signed source and a separate trusted approval', async () => {
    const { writer, request, parties, options, wallet, approve, index } = await setup()
    const sign = vi.spyOn(wallet.publisher, 'createSignature')
    await expect(
      new Writer({ ...options, approveGeneralMigration: undefined }).migrateGeneral(request)
    ).rejects.toMatchObject({ code: 'migration-unapproved' })
    await expect(writer.migrateGeneral({ ...request, source: '00'.repeat(32) + ':0' })).rejects.toMatchObject({
      code: 'migration-source-invalid',
    })
    await expect(writer.migrateGeneral({ ...request, actor: parties.member('other') })).rejects.toMatchObject({
      code: 'not-the-controller',
    })
    await expect(writer.migrateGeneral({ ...request, payload: old })).rejects.toMatchObject({ code: 'payload-invalid' })
    await expect(
      writer.migrateGeneral({ ...request, payload: { ...target, dataCarrier: 'OTHER' } })
    ).rejects.toMatchObject({ code: 'migration-identity-changed' })
    await expect(
      writer.migrateGeneral({ ...request, payload: { ...target, name: 'Different' } })
    ).rejects.toMatchObject({ code: 'migration-unapproved' })
    index.lineage.mockResolvedValueOnce([])
    await expect(writer.migrateGeneral(request)).rejects.toMatchObject({ code: 'tip-moved' })
    expect(sign).not.toHaveBeenCalled()
    approve.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    await expect(writer.migrateGeneral(request)).rejects.toMatchObject({ code: 'migration-unapproved' })
    expect(index.announce).not.toHaveBeenCalled()
    expect(await options.store.getPassport(passportId)).toEqual(request.record)
  })

  it('refuses a missing protected tier and a journal relabelled without changing the signed predecessor', async () => {
    const { writer, request, record, store, actor } = await setup()
    const missing = structuredClone(record)
    delete missing.states[0].ownerTier
    await store.savePassport(missing)
    await expect(writer.migrateGeneral(request)).rejects.toMatchObject({ code: 'owner-tier-unsound' })
    const relabelled = { ...record, profile: 'general@2' }
    await store.savePassport(relabelled)
    await expect(writer.update({ record: relabelled, actor, payload: target })).rejects.toMatchObject({
      code: 'migration-source-invalid',
    })
  })

  it.each(['sent', 'abandoned'] as const)(
    'changes edition only on confirmed disposition after restart, %s',
    async (answer) => {
      const { writer, request, store, wallet, options, record, actor } = await setup()
      vi.spyOn(wallet.adapter, 'send').mockResolvedValueOnce('unanswered')
      await expect(writer.migrateGeneral(request)).rejects.toMatchObject({ code: 'network-unanswered' })
      const pending = (await store.getPassport(passportId))!
      expect(pending.profile).toBe('general@1')
      const restart = new Writer(options)
      await expect(restart.retire({ record: pending, actor, reason: 'end' })).rejects.toMatchObject({
        code: 'operation-interrupted',
      })
      const resolved = await restart.resolveInterrupted(pending, pending.states.at(-1)!.txid, answer)
      expect(resolved.profile).toBe(answer === 'sent' ? 'general@2' : 'general@1')
      expect(resolved.states.length).toBe(answer === 'sent' ? 2 : 1)
      expect(resolved.states[0]).toEqual(record.states[0])
    }
  )
})

it('requires the actual member and a separate operator decision on HTTP, then permits a later managed transfer', async () => {
  const { startApp } = await import('./epcis-fixtures.js')
  const { loadConfig } = await import('../src/config.js')
  const session = { userId: 'fixture-member', email: 'member@example.test', name: 'Member', brandIds: [] as string[] }
  let decide: WriterOptions['approveGeneralMigration']
  const app = await startApp({
    session,
    config: loadConfig({
      NETWORK: 'test',
      PASSPORT_HOST: 'issuer.example',
      GS1_PREFIX: '952',
      LIVE_PUBLISHING: 'false',
    }),
    approveGeneralMigration: async (request) => (await decide?.(request)) === true,
  })
  try {
    const { record, request, approve } = await setup(false, app.platform)
    const { store, index, custody, parties } = app.platform
    await store.savePassport(record)
    expect(await index.announce(Utils.toArray(record.states[0].beef, 'base64'))).toBe('admitted')
    const path = '/api/passports/' + encodeURIComponent(passportId) + '/update'
    const body = { migrateTo: 'general@2', source: request.source, payload: target }
    expect((await app.post(path, body)).status).toBe(403)
    session.brandIds.push('maker')
    for (const extra of [{ ownerFields: {} }, { approved: true }, { migrateTo: 'eu-battery@2' }, { eventData: {} }]) {
      expect((await app.post(path, { ...body, ...extra })).body.error).toBe('migration-request-invalid')
    }
    expect((await app.post(path, { payload: target })).body.error).toBe('profile-migration-required')
    expect((await app.post(path, body)).body.error).toBe('migration-unapproved')
    decide = approve
    const response = await app.post(path, body)
    expect(response.status, response.text).toBe(200)
    expect(response.body.profile).toBe('general@2')
    expect(response.text).not.toContain(record.states[0].ownerTier!.ciphertext)
    const migrated = (await store.getPassport(passportId))!
    const { offer, claimCode } = await custody.offer({
      record: migrated,
      holder: custody.holderOf(migrated),
      terms: { word: 'Handed on' },
    })
    await custody.accept({ requestId: offer.requestId, claimCode })
    const transferred = (await store.getPassport(passportId))!
    const recipient = parties.recipient(offer.requestId)
    const tier = transferred.states.at(-1)!.ownerTier!
    expect(transferred.states.map((s) => s.op)).toEqual(['ISSUE', 'UPDATE', 'TRANSFER'])
    expect(transferred.holder.controllerKey).toBe(await recipient.controllerKey(passportId))
    expect(tier.hash).not.toBe(record.states[0].ownerTier!.hash)
    const { plaintext } = await recipient.wallet.decrypt({
      protocolID: OWNER_DATA_PROTOCOL,
      keyID: passportId,
      counterparty: tier.senderIdentityKey!,
      ciphertext: Utils.toArray(tier.ciphertext, 'base64'),
    })
    expect(Utils.toUTF8(plaintext)).toBe('{}')
  } finally {
    await app.close()
  }
})

it('binds the most recent signed historical edit, keeps the original genesis and rejects stale approval', async () => {
  const { actor, wallet, record, store, request, approve, writer } = await setup()
  const first = record.states[0]
  const genesis = { txid: first.txid, outputIndex: first.outputIndex }
  const payloadPublic = JSON.stringify({ ...old, dataCarrier: 'replacement label' })
  const timestamp = '2026-11-01T00:00:00Z'
  const state = await completeState(
    {
      version: '2',
      op: 'UPDATE',
      passportId,
      timestamp,
      ownerIdentityKey: first.controllerKey,
      actorIdentityKey: actor.identityKey,
      actorKeyId: actor.name,
      eventData: '',
      payloadPublic,
      payloadOwnerHash: first.ownerTier!.hash,
      previousTxid: genesis.txid,
      previousOutputIndex: genesis.outputIndex,
      lineageGenesis: genesis,
      controlLinkage: await actor.controlLinkage(passportId),
      authorisationCommitment: '',
    },
    actor.wallet,
    wallet.publisher
  )
  const beef = Utils.toArray(first.beef, 'base64')
  const built = await wallet.adapter.build({
    passportId,
    lockingScript: buildLockingScript(state, first.controllerKey),
    tip: { ...genesis, tx: Transaction.fromAtomicBEEF(beef), beef, signer: actor.wallet },
  })
  record.states.push({
    ...first,
    op: 'UPDATE',
    timestamp,
    payloadPublic,
    txid: built.txid,
    rawTx: built.tx.toHex(),
    beef: Utils.toBase64(built.beef),
  })
  await store.savePassport(record)
  await expect(writer.migrateGeneral(request)).rejects.toMatchObject({ code: 'migration-source-invalid' })
  const current = { ...request, source: built.txid + ':0', payload: { ...target, dataCarrier: 'replacement label' } }
  await expect(writer.migrateGeneral(current)).rejects.toMatchObject({ code: 'migration-unapproved' })
  approve.mockImplementation(
    async (candidate) =>
      candidate.genesis === request.source &&
      candidate.source === current.source &&
      candidate.sourceSha256 === digest(payloadPublic) &&
      candidate.targetSha256 === digest(JSON.stringify(current.payload))
  )
  const damaged = structuredClone(record)
  delete damaged.states[0].ownerTier
  await store.savePassport(damaged)
  approve.mockClear()
  await expect(writer.migrateGeneral(current)).rejects.toMatchObject({ code: 'migration-source-invalid' })
  expect(approve).not.toHaveBeenCalled()
  expect(await store.getPassport(passportId)).toEqual(damaged)
  await store.savePassport(record)
  const completed = await writer.migrateGeneral(current)
  expect(completed.state.lineageGenesis).toEqual(genesis)
  expect(JSON.parse(completed.state.eventData)).toEqual({ source: { txid: built.txid, outputIndex: 0 } })
  expect(completed.record.states.slice(0, 2)).toEqual(record.states)
})

it('retains an interrupted draft when its signed target or approval context differs on recovery', async () => {
  const { store, wallet, writer, request, options } = await setup()
  vi.spyOn(wallet.adapter, 'send').mockResolvedValueOnce('unanswered')
  await expect(writer.migrateGeneral(request)).rejects.toMatchObject({ code: 'network-unanswered' })
  const draft = (await store.getPassport(passportId))!
  const txid = draft.states.at(-1)!.txid
  const account = vi.spyOn(store, 'recordSpend')
  for (const change of ['target', 'publisher', 'network', 'owner', 'approval']) {
    const damaged = structuredClone(draft)
    const entry = damaged.states.at(-1)!
    if (change === 'target') entry.payloadPublic = JSON.stringify(old)
    if (change === 'publisher') entry.generalMigration!.publisherIdentityKey = request.actor.identityKey
    if (change === 'network') entry.generalMigration!.network = 'main'
    if (change === 'owner') entry.ownerTier!.ciphertext = 'AA=='
    if (change === 'approval') delete entry.generalMigration
    await store.savePassport(damaged)
    await expect(new Writer(options).resolveInterrupted(damaged, txid, 'sent')).rejects.toMatchObject({
      code: 'migration-source-invalid',
    })
    expect(await store.getPassport(passportId)).toEqual(damaged)
  }
  expect(account).not.toHaveBeenCalled()
})

it('does not submit if the original evidence cannot be opened or the predecessor disappears after approval', async () => {
  const { actor, wallet, index, request, writer, approve, store } = await setup()
  vi.spyOn(actor.wallet, 'decrypt').mockRejectedValueOnce(new Error('unavailable'))
  await expect(writer.migrateGeneral(request)).rejects.toMatchObject({ code: 'owner-tier-unavailable' })
  expect(approve).not.toHaveBeenCalled()
  const discard = vi.spyOn(wallet.adapter, 'discard')
  approve.mockImplementation(async (candidate) => {
    if (candidate.update) index.lineage.mockRejectedValueOnce(new Error('unknown tip'))
    return true
  })
  await expect(writer.migrateGeneral(request)).rejects.toMatchObject({ code: 'tip-moved' })
  expect(discard).toHaveBeenCalledOnce()
  expect(index.announce).not.toHaveBeenCalled()
  expect(await store.getPassport(passportId)).toEqual(request.record)
})

describe('retained general migration evidence', () => {
  it.each(['wrong actor', 'wrong controller', 'wrong operation', 'wrong timestamp', 'missing BEEF', 'trailing BEEF bytes'])(
    'refuses %s in the source before approval or signing',
    async (damage) => {
      const { writer, request, wallet, store, approve } = await setup()
      const source = request.record.states[0]
      if (damage === 'wrong actor') source.actor = 'member:different'
      if (damage === 'wrong controller') source.controllerKey = request.actor.identityKey
      if (damage === 'wrong operation') source.op = 'UPDATE'
      if (damage === 'wrong timestamp') source.timestamp = '2026-11-01T00:00:00Z'
      if (damage === 'missing BEEF') source.beef = ''
      if (damage === 'trailing BEEF bytes') source.beef = Utils.toBase64([...Utils.toArray(source.beef, 'base64'), 0])
      await store.savePassport(request.record)
      const sign = vi.spyOn(wallet.publisher, 'createSignature')
      await expect(writer.migrateGeneral(request)).rejects.toMatchObject({ code: 'migration-source-invalid' })
      expect(approve).not.toHaveBeenCalled()
      expect(sign).not.toHaveBeenCalled()
      expect(await store.getPassport(passportId)).toEqual(request.record)
    }
  )
})

describe('retained UPDATE consistency', () => {
  it.each(['party', 'actor', 'both', 'missing holder', 'broken BEEF', 'different BEEF', 'trailing bytes', 'swapped source BEEF', 'missing source BEEF'])(
    'refuses %s before accounting or changing the pending journal',
    async (damage) => {
      const { writer, request, wallet, store, options } = await setup()
      vi.spyOn(wallet.adapter, 'send').mockResolvedValueOnce('unanswered')
      await expect(writer.migrateGeneral(request)).rejects.toMatchObject({ code: 'network-unanswered' })
      const pending = (await store.getPassport(passportId))!
      const draft = pending.states.at(-1)!
      if (damage === 'party' || damage === 'both') draft.nextHolder!.party = 'member:different'
      if (damage === 'actor' || damage === 'both') draft.actor = 'member:different'
      if (damage === 'missing holder') delete draft.nextHolder
      if (damage === 'swapped source BEEF') pending.states[0].beef = draft.beef
      if (damage === 'missing source BEEF') pending.states[0].beef = ''
      if (damage === 'broken BEEF') draft.beef = 'AA=='
      if (damage === 'different BEEF') draft.beef = pending.states[0].beef
      if (damage === 'trailing bytes') draft.beef = Utils.toBase64([...Utils.toArray(draft.beef, 'base64'), 0])
      await store.savePassport(pending)
      const account = vi.spyOn(store, 'recordSpend')
      const change = vi.spyOn(store, 'changePassport')
      await expect(new Writer(options).resolveInterrupted(pending, draft.txid, 'sent')).rejects.toMatchObject({
        code: 'migration-source-invalid',
      })
      expect(account).not.toHaveBeenCalled()
      expect(change).not.toHaveBeenCalled()
      expect(await store.getPassport(passportId)).toEqual(pending)
    }
  )
})

describe('signed predecessor declarations', () => {
  const cases = [
    ['unpublished', 'battery@1', '{"profile":"battery","profile_version":1}'],
    ['missing', 'general@2', '{}'],
    ['ambiguous', 'general@2', '{"profile":"battery","profile":"general","profile_version":2}'],
    ['ambiguous version', 'general@2', '{"profile":"general","profile_version":1,"profile_version":2}'],
    ['wrong type', 'general@2', '{"profile":"general","profile_version":"2"}'],
    ['wrong journal label', 'general@2', '{"profile":"eu-battery","profile_version":2}'],
    ['manifest with a binding', 'general@2', JSON.stringify({ ...target, profile_binding_sha256: '00'.repeat(32) })],
    ['missing digest', 'eu-battery@2', '{"profile":"eu-battery","profile_version":2}'],
    [
      'wrong digest',
      'eu-battery@2',
      JSON.stringify({ profile: 'eu-battery', profile_version: 2, profile_binding_sha256: '00'.repeat(32) }),
    ],
  ]
  it.each(cases)('blocks %s before an offer, edit, transfer or retirement', async (_case, profile, payloadPublic) => {
    const bound = profile.startsWith('eu-')
      ? await (await import('../src/bound-profiles.js')).openBoundProfiles()
      : undefined
    if (bound) expect(bound.get(profile)?.bindingDigest).toMatch(/^[0-9a-f]{64}$/)
    const { wallet, store, writer, custody, record, actor, parties } = await setup(false, undefined, {
      profile,
      payloadPublic,
      bound,
    })
    const sign = vi.spyOn(wallet.publisher, 'createSignature')
    const expected = { code: 'profile-declaration-invalid' }
    await expect(custody.offer({ record, holder: actor, terms: {} })).rejects.toMatchObject(expected)
    await expect(writer.update({ record, actor, payload: target })).rejects.toMatchObject(expected)
    await expect(
      writer.transfer({ record, holder: actor, recipient: parties.member('next'), acceptance: undefined! })
    ).rejects.toMatchObject(expected)
    await expect(writer.retire({ record, actor, reason: 'end' })).rejects.toMatchObject(expected)
    expect(sign).not.toHaveBeenCalled()
    expect(await store.listOffers({ passportId })).toEqual([])
    expect(await store.getPassport(passportId)).toEqual(record)
    expect(findDppOutputs(Transaction.fromHex(record.states[0].rawTx))[0].state.payloadPublic).toBe(payloadPublic)
  })

  it('rejects a current label whose journal payload differs from the signed source before accepting an offer', async () => {
    const { store, actor, record, custody, wallet, writer } = await setup(false, undefined, {
      profile: 'general@2',
      payloadPublic: JSON.stringify(target),
    })
    const { offer, claimCode } = await custody.offer({ record, holder: actor, terms: { word: 'Handed on' } })
    record.states[0].payloadPublic = JSON.stringify({ ...target, name: 'Changed' })
    await store.savePassport(record)
    const sign = vi.spyOn(wallet.custodian, 'createSignature')
    await expect(custody.accept({ requestId: offer.requestId, claimCode })).rejects.toMatchObject({
      code: 'profile-declaration-invalid',
    })
    await expect(writer.retire({ record, actor, reason: 'end' })).rejects.toMatchObject({
      code: 'profile-declaration-invalid',
    })
    expect(sign).not.toHaveBeenCalled()
    expect((await store.getOffer(offer.requestId))!.status).toBe('open')
    expect(await store.getPassport(passportId)).toEqual(record)
  })
})

it('refuses a valid current declaration countersigned by another publisher before opening an offer', async () => {
  const { custody, writer, store, record, actor } = await setup(false, undefined, {
    profile: 'general@2',
    payloadPublic: JSON.stringify(target),
    wrongPublisher: true,
  })
  await expect(custody.offer({ record, holder: actor, terms: {} })).rejects.toMatchObject({
    code: 'profile-declaration-invalid',
  })
  await expect(writer.retire({ record, actor, reason: 'end' })).rejects.toMatchObject({
    code: 'profile-declaration-invalid',
  })
  expect(await store.listOffers({ passportId })).toEqual([])
  expect(await store.getPassport(passportId)).toEqual(record)
})

it('applies the same holder and BEEF checks to an interrupted ordinary UPDATE', async () => {
  const { writer, wallet, actor, record, store, options } = await setup(false, undefined, {
    profile: 'general@2',
    payloadPublic: JSON.stringify(target),
  })
  vi.spyOn(wallet.adapter, 'send').mockResolvedValueOnce('unanswered')
  await expect(writer.update({ record, actor, payload: target })).rejects.toMatchObject({ code: 'network-unanswered' })
  const pending = (await store.getPassport(passportId))!
  const txid = pending.states.at(-1)!.txid
  const account = vi.spyOn(store, 'recordSpend')
  for (const alter of ['holder', 'beef']) {
    const damaged = structuredClone(pending)
    if (alter === 'holder') damaged.states.at(-1)!.nextHolder!.party = 'member:different'
    else damaged.states.at(-1)!.beef = record.states[0].beef
    await store.savePassport(damaged)
    await expect(new Writer(options).resolveInterrupted(damaged, txid, 'sent')).rejects.toMatchObject({
      code: 'update-draft-invalid',
    })
    expect(await store.getPassport(passportId)).toEqual(damaged)
    expect(account).not.toHaveBeenCalled()
  }
  await store.savePassport(pending)
  expect((await new Writer(options).resolveInterrupted(pending, txid, 'sent')).holder).toEqual(record.holder)
  expect(account).toHaveBeenCalledOnce()
})

describe('handover offers at a general edition change', () => {
  it.each(['open', 'accepted'] as const)('keeps the old %s decision on its predecessor and needs a new acceptance', async status => {
    const { actor, parties, request, store, wallet, writer, options, custody, record } = await setup()
    const { canonicalJson, signManagedAcceptance } = await import('@bsv/dpp-protocol')
    const requestId = 'before-cutover'
    const terms = { word: 'Take delivery' }
    const termsDigest = digest(canonicalJson(terms))
    const expectedPredecessor = { txid: record.states[0].txid, outputIndex: 0 }
    const recipient = parties.recipient(requestId)
    const destinationKey = await recipient.controllerKey(passportId)
    const createdAt = '2026-11-01T00:00:00Z'
    const expiresAt = '2099-01-01T00:00:00Z'
    const claimCode = 'old-offer-code'
    const claimCodeHash = digest(claimCode)
    const offer = {
      status, requestId, passportId, brandId: record.brandId, terms, termsDigest, expectedPredecessor,
      holderIdentityKey: actor.identityKey, mechanism: 'claim-code' as const, claimCodeHash, createdAt, expiresAt,
    }
    const signed = await signManagedAcceptance({
      acceptanceFormat: 'dpp-managed-acceptance@2', requestId, passportId, lineageGenesis: expectedPredecessor,
      expectedPredecessor, termsDigest, custodian: wallet.identityKey,
      offer: { holderIdentityKey: actor.identityKey, createdAt, expiresAt, mechanism: 'claim-code', recipientRef: claimCodeHash },
      acceptance: { recipientIdentityKey: recipient.identityKey, destinationKey,
        acceptedAt: '2026-11-02T00:00:00Z', evidenceKind: 'custodian-attested' },
    }, wallet.custodian)
    const original = status === 'accepted' ? { ...offer, record: signed } : offer
    await store.saveOffer(original)
    await expect(custody.accept({ requestId, claimCode })).rejects.toMatchObject({ code: 'profile-migration-required' })
    const send = vi.spyOn(wallet.adapter, 'send').mockResolvedValueOnce('unanswered')
    await expect(writer.migrateGeneral(request)).rejects.toMatchObject({ code: 'network-unanswered' })
    const pending = (await store.getPassport(passportId))!
    const restarted = new Writer(options)
    const resume = new Custody({ store, wallet, writer: restarted, parties })
    expect((await resume.preview(requestId)).status).toBe(status)
    await restarted.resolveInterrupted(pending, pending.states.at(-1)!.txid, 'abandoned')
    expect((await resume.preview(requestId)).status).toBe(status)
    expect(await store.getOffer(requestId)).toEqual(original)
    send.mockResolvedValueOnce('unanswered')
    await expect(restarted.migrateGeneral(request)).rejects.toMatchObject({ code: 'network-unanswered' })
    const retry = (await store.getPassport(passportId))!
    const sent = await restarted.resolveInterrupted(retry, retry.states.at(-1)!.txid, 'sent')
    expect((await resume.preview(requestId)).status).toBe('superseded')
    const custodian = vi.spyOn(wallet.custodian, 'createSignature')
    await expect(resume.accept({ requestId, claimCode })).rejects.toMatchObject({ code: 'offer-superseded' })
    expect(custodian).not.toHaveBeenCalled()
    expect(await store.getOffer(requestId)).toEqual(original)
    expect((await store.getPassport(passportId))!.states).toHaveLength(2)
    const next = await resume.offer({ record: sent, holder: actor, requestId: 'after-cutover', terms })
    expect(next.offer.expectedPredecessor.txid).toBe(sent.states[1].txid)
    expect(next.claimCode).not.toBe(claimCode)
    await expect(resume.accept({ requestId: next.offer.requestId, claimCode })).rejects.toThrow()
    const received = await resume.accept({ requestId: next.offer.requestId, claimCode: next.claimCode })
    expect(received.offer.status).toBe('transferred')
    expect(received.record.requestId).toBe('after-cutover')
    expect(received.record.expectedPredecessor).toEqual(next.offer.expectedPredecessor)
    if (status === 'accepted') expect(await store.getOffer(requestId)).toEqual(original)
    expect((await store.getPassport(passportId))!.states).toHaveLength(3)
  })
})
