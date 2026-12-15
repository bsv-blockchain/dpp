// Portability of a mixed-edition journal, including a pending cutover.
// Only fixed test keys and the disposable in-process index are used.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Transaction, Utils } from '@bsv/sdk'
import {
  buildLockingScript,
  completeState,
  EVIDENCE_PACKAGE_PROTOCOL,
  ownerBlobHash,
  signEvidenceManifest,
} from '@bsv/dpp-protocol'
import { createMemoryEpcisStorage } from '@bsv/dpp-credentials/epcis-exchange'
import { expect, it, vi } from 'vitest'
import { loadConfig } from '../src/config.js'
import { openPlatform, type Platform } from '../src/platform.js'
import { declaredEdition, exportApplication, type ExportedApplication } from '../src/portability/export.js'
import {
  APPLICATION_EXPORT_DESCRIPTOR,
  passportFolder,
  readPackageFolder,
  recordBytes,
  sha256Hex,
  writePackageFolder,
} from '../src/portability/package.js'
import { restoreApplication, verifyApplicationPackage } from '../src/portability/restore.js'
import type { PassportRecord } from '../src/store.js'
import { OWNER_DATA_PROTOCOL } from '../src/writer.js'

const config = loadConfig({
  NETWORK: 'test',
  PASSPORT_HOST: 'issuer.example',
  GS1_PREFIX: '952',
  LIVE_PUBLISHING: 'false',
})
const passportId = 'https://issuer.example/01/09521234543213/21/BAT-0001'
const brandId = 'maker'
const first = {
  notice: 'Demonstration passport. No such product exists.',
  profile: 'general',
  profile_version: 1,
  dataCarrier: 'BAT-0001',
}
const target = {
  ...first,
  profile_version: 2,
  name: 'Cell pack',
  category: 'Battery',
  manufacturer: 'Workshop',
  manufacturerContact: 'test@example.test',
  materials: [{ part: 'Case', material: 'Steel' }],
  careNote: 'Keep dry',
}
const expected = ['general@1', 'general@2']
const epcis = () => ({ storage: createMemoryEpcisStorage(), sources: [] })
const permission = { protocolID: OWNER_DATA_PROTOCOL, keyID: passportId, counterparty: 'self' as const }
const trust = (platform: Platform) => ({ exporterKey: platform.wallet.identityKey, trustedBindingDigests: [] })

// A pre-existing signed general@1 record. The current writer must never issue it.
async function seed(platform: Platform) {
  const { wallet, store, index } = platform
  const actor = platform.parties.brand(brandId)
  const timestamp = '2026-10-01T00:00:00Z'
  const controllerKey = await actor.controllerKey(passportId)
  const { ciphertext } = await actor.wallet.encrypt({ ...permission, plaintext: Utils.toArray('{}', 'utf8') })
  const payloadPublic = JSON.stringify(first)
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
      payloadPublic,
      payloadOwnerHash: ownerBlobHash(ciphertext),
      previousTxid: '',
      previousOutputIndex: null,
      lineageGenesis: null,
      controlLinkage: '',
      authorisationCommitment: '',
    },
    actor.wallet,
    wallet.publisher
  )
  const built = await wallet.adapter.build({ passportId, lockingScript: buildLockingScript(state, controllerKey) })
  const record: PassportRecord = {
    passportId,
    brandId,
    profile: 'general@1',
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
        payloadPublic,
        ownerTier: { hash: state.payloadOwnerHash, ciphertext: Utils.toBase64(ciphertext) },
        index: 'admitted',
        network: 'dry-run',
      },
    ],
  }
  await store.saveBrand({
    id: brandId,
    name: 'Example',
    identityKey: actor.identityKey,
    did: actor.did,
    createdAt: timestamp,
  })
  await store.savePassport(record)
  expect(await index.announce(built.beef)).toBe('admitted')
  return { actor, record, source: built.txid + ':0', payload: target }
}

async function expectRefusals(platform: Platform, full: ExportedApplication) {
  // Each edited descriptor and manifest is signed afresh by the test exporter.
  for (const fault of ['descriptor', 'manifest', 'both', 'repeated', 'unrelated', 'wrong-list', 'wrong-current']) {
    const { manifest, descriptor } = structuredClone({ manifest: full.manifest, descriptor: full.descriptor })
    const files = new Map(full.files)
    if (fault === 'manifest' || fault === 'both')
      manifest.profiles = manifest.profiles!.filter((x) => x !== 'general@1')
    if (fault === 'descriptor' || fault === 'both') descriptor.profiles.named = ['general@2']
    if (fault === 'repeated') descriptor.profiles.named.push('general@1')
    if (fault === 'unrelated') {
      descriptor.profiles.named.push('textile@1')
      manifest.profiles!.push('textile@1')
    }
    if (fault === 'wrong-list') {
      descriptor.profiles.named = ['general@2']
      descriptor.profiles.carried = ['general@1']
    }
    if (fault === 'wrong-current') {
      const journalPath = passportFolder(passportId) + '/journal.json'
      const journal = JSON.parse(new TextDecoder().decode(files.get(journalPath)!))
      journal.profile = 'general@1'
      descriptor.passports[0]!.profile = 'general@1'
      files.set(journalPath, recordBytes(journal))
    }
    files.set(APPLICATION_EXPORT_DESCRIPTOR, recordBytes(descriptor))
    manifest.inventory = manifest.inventory.map((item) => {
      const bytes = files.get(item.path)!
      return { ...item, byteLength: bytes.length, sha256: sha256Hex(bytes) }
    })
    const signed = await signEvidenceManifest(manifest, {
      sign: async (data) =>
        (
          await platform.wallet.custodian.createSignature({
            data,
            protocolID: EVIDENCE_PACKAGE_PROTOCOL,
            keyID: manifest.passportId,
            counterparty: 'anyone',
          })
        ).signature,
    })
    await expect(
      verifyApplicationPackage({ manifestText: JSON.stringify(signed), files }, trust(platform)),
      fault
    ).rejects.toMatchObject({ code: expect.stringMatching(/^(records-inconsistent|package-incomplete)$/) })
  }
}

async function produce(folder: string) {
  let source = ''
  let decisions = 0
  const platform = await openPlatform({
    config,
    mode: 'test',
    log: () => {},
    approveGeneralMigration: async (request) => {
      decisions++
      return (
        request.network === 'test' &&
        request.passportId === passportId &&
        request.source === source &&
        request.genesis === source &&
        request.sourceSha256 === sha256Hex(JSON.stringify(first)) &&
        request.targetSha256 === sha256Hex(JSON.stringify(target)) &&
        !!request.update === (decisions === 2)
      )
    },
  })
  try {
    const request = await seed(platform)
    source = request.source
    vi.spyOn(platform.wallet.adapter, 'send').mockResolvedValueOnce('unanswered')
    await expect(platform.writer.migrateGeneral(request)).rejects.toMatchObject({ code: 'network-unanswered' })
    expect(decisions).toBe(2)
    const pending = (await platform.store.getPassport(passportId))!
    expect(pending.profile).toBe('general@1')
    const backup = () =>
      exportApplication({ platform, epcis: epcis(), access: 'authorised-recovery', indexRoute: 'complete' })
    const interrupted = await backup()
    expect(interrupted.descriptor.profiles.named).toEqual(expected)
    expect(interrupted.manifest.profiles).toEqual(expected)
    writePackageFolder(join(folder, 'pending'), interrupted.manifest, interrupted.files)
    const record = await platform.writer.resolveInterrupted(pending, pending.states.at(-1)!.txid, 'sent')
    expect(record.profile).toBe('general@2')
    const full = await backup()
    const open = await exportApplication({
      platform,
      epcis: epcis(),
      access: 'public-evidence',
      indexRoute: 'complete',
    })
    for (const copy of [full, open]) {
      expect(copy.descriptor.profiles).toEqual({ named: expected, carried: [] })
      expect(copy.manifest.profiles).toEqual(expected)
      expect(copy.descriptor.passports[0]?.profile).toBe('general@2')
    }
    expect(open.files.has(passportFolder(passportId) + '/journal.json')).toBe(false)
    expect(open.manifest.disclosure.recoveryBackup).toBe(false)
    expect(full.manifest.completeness.withheld).toEqual(
      expect.arrayContaining(expected.map((edition) => 'profile ' + edition + ' defined-by-the-profiles-package'))
    )
    for (const bytes of open.files.values()) expect(new TextDecoder().decode(bytes)).not.toContain('generalMigration')
    writePackageFolder(join(folder, 'settled'), full.manifest, full.files)
    await expectRefusals(platform, full)
    return {
      pid: process.pid,
      source,
      decisions,
      editions: full.manifest.profiles,
      publicEditions: open.manifest.profiles,
      original: record.states.map((s) => s.txid),
      controls: 7,
      protectedHash: record.states[0]!.ownerTier!.hash,
    }
  } finally {
    await platform.close()
  }
}

async function consume(folder: string) {
  const rows = []
  for (const kind of ['pending', 'settled']) {
    const platform = await openPlatform({ config, mode: 'test', log: () => {} })
    try {
      const verified = await verifyApplicationPackage(readPackageFolder(join(folder, kind)), trust(platform))
      expect(verified.descriptor.profiles.named).toEqual(expected)
      const [before] = verified.journals
      expect(before!.profile).toBe(kind === 'pending' ? 'general@1' : 'general@2')
      expect(await platform.store.getPassport(passportId)).toBeUndefined()
      const restored = await restoreApplication({ verified, platform, epcis: epcis(), rebuildIndex: true })
      let record = (await platform.store.getPassport(passportId))!
      expect(record.states.map((e) => e.payloadPublic)).toEqual([JSON.stringify(first), JSON.stringify(target)])
      expect(record.states.map((e) => e.rawTx)).toEqual(before!.states.map((e) => e.rawTx))
      expect(record.states.map((e) => e.ownerTier)).toEqual(before!.states.map((e) => e.ownerTier))
      const draft = record.states.at(-1)!
      expect(draft.generalMigration?.update).toBe(draft.txid + ':' + draft.outputIndex)
      const actor = platform.parties.brand(brandId)
      const { plaintext } = await actor.wallet.decrypt({
        ...permission,
        ciphertext: Utils.toArray(draft.ownerTier!.ciphertext, 'base64'),
      })
      expect(Utils.toUTF8(plaintext)).toBe('{}')
      const original = record.states.map((e) => e.txid)
      if (kind === 'pending') {
        await expect(platform.writer.update({ record, actor, payload: target })).rejects.toMatchObject({
          code: 'operation-interrupted',
        })
        record = await platform.writer.resolveInterrupted(record, draft.txid, 'sent')
        expect(record.profile).toBe('general@2')
      } else {
        expect(restored.index.announced).toBe(2)
        const update = await platform.writer.update({
          record,
          actor,
          payload: { ...target, careNote: 'Revised instructions' },
        })
        const tx = Transaction.fromAtomicBEEF(Utils.toArray(update.entry.beef, 'base64'))
        expect(await tx.verify('scripts only')).toBe(true)
        expect(update.state.previousTxid).toBe(draft.txid)
        expect(update.state.lineageGenesis?.txid).toBe(original[0])
        expect(update.record.states).toHaveLength(3)
        expect(update.entry.ownerTier).toEqual(draft.ownerTier)
        const exported = await exportApplication({ platform, epcis: epcis(), access: 'authorised-recovery' })
        expect(exported.descriptor.profiles.named).toEqual(expected)
      }
      rows.push({
        kind,
        original,
        profile: record.profile,
        announced: restored.index.announced,
        protectedHash: draft.ownerTier!.hash,
        continued: kind === 'settled',
      })
    } finally {
      await platform.close()
    }
  }
  return { pid: process.pid, rows }
}

it('inventories each signed edition and reopens pending and settled migrations', async () => {
  const route = process.env.DPP_PORTABILITY_FIXTURE
  if (route) {
    const folder = process.env.DPP_PORTABILITY_PATH!
    if (!['produce', 'consume'].includes(route)) throw new Error('Unknown exercise')
    const result = route === 'produce' ? await produce(folder) : await consume(folder)
    writeFileSync(join(folder, route + '.json'), JSON.stringify(result, null, 2), { flag: 'wx' })
    return
  }
  const folder = mkdtempSync(join(tmpdir(), 'dpp-editions-'))
  try {
    await produce(folder)
    await consume(folder)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}, 90_000)

it('does not infer an edition or digest from ambiguous public evidence', () => {
  expect(declaredEdition(JSON.stringify(first))).toEqual({ profile: 'general@1' })
  const binding = '12'.repeat(32)
  expect(
    declaredEdition(JSON.stringify({ profile: 'eu-battery', profile_version: 2, profile_binding_sha256: binding }))
  ).toEqual({
    profile: 'eu-battery@2',
    bindingDigest: binding,
  })
  for (const raw of [
    '{}',
    '{"profile":"general","profile_version":1,"profile_version":2}',
    '{"profile":"general","profile_version":"2"}',
    '{"profile":"general","profile_version":1.5}',
    '{"profile":"general","profile_version":1,"profile_binding_sha256":"missing"}',
  ]) {
    expect(declaredEdition(raw)).toBeUndefined()
  }
})
