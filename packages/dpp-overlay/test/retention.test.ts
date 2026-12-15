import { createHash } from 'node:crypto'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { describe, expect, it, vi } from 'vitest'
import {
  acknowledgeRetention, assessRecovery, checkRetention, checkRetentionContinuity, retentionReceiptDigest,
  type ReadRetained, type RecoveryInventory, type RetentionCheckpoint, type RetentionPolicy, type RetentionReceipt,
} from '../src/retention.js'

const wallet = new ProtoWallet(PrivateKey.fromHex('14'.repeat(32)))
const replica = (await wallet.getPublicKey({ identityKey: true })).publicKey
const start = Date.UTC(2026, 11, 10)
const day = 86_400_000
const record = Buffer.from('retained bytes')
const digest = createHash('sha256').update(record).digest('hex')
const entry = { sha256: digest, bytes: record.length }
const inventory: RecoveryInventory = {
  passportId: 'example', source: PrivateKey.fromHex('15'.repeat(32)).toPublicKey().toString(), snapshot: 'index/4+registry/7', purpose: 'reader',
  required: { states: entry, transactions: entry, proofs: entry, authority: entry, policies: entry,
    profiles: entry, claims: entry, anchors: entry, status: entry, attachments: entry },
  exclusions: { receipts: 'not-applicable', protected: 'outside-disclosure' },
}
const policy: RetentionPolicy = {
  replica, source: inventory.source, independentlyAdministered: true,
  service: 'restorer-A', minimumUntil: start + 10 * day, maximumRestoreMs: day, earliestReceipt: start,
}
const terms = { service: policy.service, acknowledgedAt: start, renewBy: start + day, retainUntil: start + 30 * day,
  maximumRestoreMs: day, maximumLoss: 0 }
const read = () => ({ bytes: record, status: 'verified' as const })
const receipt = await acknowledgeRetention(wallet, inventory, terms, read)
const check = (overrides = {}, now = start) => checkRetention(receipt, inventory, { ...policy, ...overrides }, now, read)

describe('independent retention', () => {
  it('requires a fresh signed acknowledgement for the exact purpose, readback and service mandate', async () => {
    expect(check()).toMatchObject({ acknowledged: true, findings: [] })
    expect(checkRetention(undefined, inventory, policy, start, read).acknowledged).toBe(false)
    for (const change of [{ source: replica }, { replica: policy.source }, { independentlyAdministered: false },
      { service: 'restorer-B' }, { minimumUntil: start + 31 * day }, { maximumRestoreMs: day - 1 },
      { earliestReceipt: start + 1 }]) expect(check(change).acknowledged).toBe(false)
    for (const now of [start - 1, terms.renewBy, terms.retainUntil, NaN]) expect(check({}, now).acknowledged).toBe(false)
    for (const change of [{ passportId: 'different' }, { purpose: 'successor' as const }, { snapshot: 'index/3' }]) {
      expect(checkRetention(receipt, { ...inventory, ...change }, policy, start, read).acknowledged).toBe(false)
    }
    for (const change of [{ retainUntil: terms.retainUntil + day }, { signature: 'ab' }, { maximumLoss: 1 }]) {
      expect(checkRetention({ ...receipt, ...change }, inventory, policy, start, read).acknowledged).toBe(false)
    }
    const renewal = await acknowledgeRetention(wallet, inventory, {
      ...terms, acknowledgedAt: start + day, renewBy: start + 2 * day,
    }, read)
    expect(checkRetention(renewal, inventory, { ...policy, earliestReceipt: start + day }, start + day, read).acknowledged).toBe(true)
  })

  it('refuses to sign an incomplete, ambiguous or mis-scoped inventory or invalid terms', async () => {
    for (const change of [{ required: {} }, { exclusions: {} }, { purpose: 'holder' as const },
      { required: { ...inventory.required, protected: entry }, exclusions: { receipts: 'not-applicable' as const } },
      { required: { ...inventory.required, walletSeed: entry } }, { exclusions: { ...inventory.exclusions, states: 'not-applicable' as const } }]) {
      await expect(acknowledgeRetention(wallet, { ...inventory, ...change }, terms, read)).rejects.toThrow()
    }
    for (const change of [{ renewBy: terms.retainUntil + 1 }, { maximumLoss: 1 }, { maximumRestoreMs: 0 }]) {
      await expect(acknowledgeRetention(wallet, inventory, { ...terms, ...change }, read)).rejects.toThrow()
    }
    await expect(acknowledgeRetention(wallet, inventory, terms, () => undefined)).rejects.toThrow()
  })

  it('rejects arbitrary exclusions and keeps private configuration outside the signed statement', async () => {
    const extra = { ...terms, walletSecret: 'private-configuration' }
    const signed = await acknowledgeRetention(wallet, inventory, extra, read)
    expect(signed).not.toHaveProperty('walletSecret')
    expect(checkRetention({ ...signed, unexpected: undefined } as typeof signed, inventory, policy, start, read).acknowledged).toBe(false)
    const exclusions = { ...inventory.exclusions, claims: 'missing', attachments: 'expired', anchors: 'unproved' }
    const { claims, attachments, anchors, ...required } = inventory.required
    await expect(acknowledgeRetention(wallet, { ...inventory, required, exclusions } as RecoveryInventory, terms, read)).rejects.toThrow()
    const noTier = { ...inventory, purpose: 'holder' as const,
      exclusions: { receipts: 'not-applicable' as const, protected: 'not-applicable' as const } }
    const holder = await acknowledgeRetention(wallet, noTier, terms, read)
    expect(checkRetention(holder, noTier, policy, start, read).acknowledged).toBe(true)
    expect(check({ source: PrivateKey.fromHex('16'.repeat(32)).toPublicKey().toString() }).acknowledged).toBe(false)
  })

  it('surfaces individual coverage gaps even when a previously valid receipt survives', () => {
    const result = checkRetention(receipt, inventory, policy, start, kind => {
      if (kind === 'claims') return undefined
      if (kind === 'profiles') return { status: 'withheld' }
      if (kind === 'status') return { status: 'expired' }
      if (kind === 'proofs') return { status: 'unproved' }
      if (kind === 'anchors') return { ...read(), bytes: Buffer.alloc(record.length) }
      return read()
    })
    expect(result.acknowledged).toBe(false)
    expect(result.findings.sort()).toEqual(['anchors:digest', 'claims:missing', 'profiles:withheld', 'proofs:unproved', 'status:expired'])
  })

  it('keeps protected fields out of inventory metadata at both levels', async () => {
    for (const change of [
      { recoveryCode: 'example' },
      { required: { ...inventory.required, states: { ...entry, accessToken: 'example' } } },
    ]) await expect(acknowledgeRetention(wallet, { ...inventory, ...change }, terms, read)).rejects.toThrow(/inventory/)
  })

  it('does not let a read replace its own trusted digest, or suppress other coverage findings by throwing', async () => {
    const pins = structuredClone(inventory)
    const replacement = Buffer.from('other bytes')
    const swap = (kind: string) => {
      if (kind !== 'states') return read()
      Object.assign(pins.required.states!, { bytes: replacement.length, sha256: createHash('sha256').update(replacement).digest('hex') })
      return { status: 'verified' as const, bytes: replacement }
    }
    await expect(acknowledgeRetention(wallet, pins, terms, swap)).rejects.toThrow(/states:digest/)
    Object.assign(pins, structuredClone(inventory))
    expect(checkRetention(receipt, pins, policy, start, swap).findings).toContain('states:digest')
    const result = checkRetention(receipt, inventory, policy, start, kind => {
      if (kind === 'states') throw new Error('Read failed')
      return kind === 'anchors' ? undefined : read()
    })
    expect(result).toEqual({ acknowledged: false, findings: ['states:unreadable', 'anchors:missing'] })
  })
})

describe('renewal and service succession for one immutable inventory', () => {
  const checkpoint = (item: RetentionReceipt, inspectedAt: number, expiresAt: number, mandate = policy): RetentionCheckpoint =>
    ({ receiptSha256: retentionReceiptDigest(item), inspectedAt, expiresAt, policy: mandate })

  it('requires overlapping inspected copies, independent policy pins and current retrieval', async () => {
    const other = new ProtoWallet(PrivateKey.fromHex('18'.repeat(32)))
    const successor = { ...policy, service: 'restorer-B', replica: (await other.getPublicKey({ identityKey: true })).publicKey }
    const renew = await acknowledgeRetention(wallet, inventory,
      { ...terms, acknowledgedAt: start + 100, renewBy: start + day * 2 }, read)
    const move = await acknowledgeRetention(other, inventory,
      { ...terms, service: successor.service, acknowledgedAt: start + 200, renewBy: start + day * 3 }, read)
    const receipts = [receipt, renew, move]
    const pins = [checkpoint(receipt, start, start + 110), checkpoint(renew, start + 101, start + 210),
      checkpoint(move, start + 201, start + 400, successor)]
    const inspect = (history = receipts, expected = pins, now = start + 300) =>
      checkRetentionContinuity(history, inventory, expected, now, read)
    expect(inspect()).toEqual({ continuous: true, findings: [], nextCheckBy: start + 400 })
    expect(inspect([], []).continuous).toBe(false)
    expect(inspect(receipts.slice(0, 2)).continuous).toBe(false)
    expect(inspect([receipt, move, renew]).continuous).toBe(false)
    expect(inspect([receipt, renew, renew]).continuous).toBe(false)
    expect(inspect(receipts, pins, start + 400).continuous).toBe(false)
    expect(inspect(receipts, pins, start + 200).continuous).toBe(false)
    expect(inspect(receipts, pins, NaN).continuous).toBe(false)
    const changed = (i: number, patch: Partial<RetentionCheckpoint>) => pins.map((p, j) => j === i ? { ...p, ...patch } : p)
    for (const update of [changed(0, { expiresAt: start + 101 }), changed(1, { inspectedAt: start + 99 }),
      changed(1, { expiresAt: start + 201 }), changed(1, { policy: successor }), changed(2, { policy }),
      changed(0, { policy: { ...policy, independentlyAdministered: false } }), changed(0, { receiptSha256: 'a'.repeat(64) })]) {
      expect(inspect(receipts, update).continuous).toBe(false)
    }
    const changedReceipt = { ...renew, signature: receipt.signature }
    const replaced = changed(1, { receiptSha256: retentionReceiptDigest(changedReceipt) })
    expect(inspect([receipt, changedReceipt, move], replaced).continuous).toBe(false)
    const failed = checkRetentionContinuity(receipts, inventory, pins, start + 300,
      kind => kind === 'claims' ? { status: 'expired' } : read())
    expect(failed.findings).toContain('claims:expired')
    expect(failed).not.toHaveProperty('nextCheckBy')
  })

  it('refuses a renewal first inspected at or after expiry even with a valid new receipt', async () => {
    const deadline = terms.renewBy
    const second = await acknowledgeRetention(wallet, inventory, { ...terms, acknowledgedAt: deadline - 5, renewBy: deadline + day }, read)
    const first = checkpoint(receipt, start, terms.retainUntil)
    const fresh = (at: number) => checkpoint(second, at, terms.retainUntil)
    expect(checkRetention(second, inventory, policy, deadline, read).acknowledged).toBe(true)
    const series = (at: number) => checkRetentionContinuity([receipt, second], inventory, [first, fresh(at)], deadline + 5, read)
    expect(series(deadline - 1).nextCheckBy).toBe(deadline + day)
    expect(series(deadline).continuous).toBe(false)
    expect(series(deadline + 1).continuous).toBe(false)
    const again = checkpoint(receipt, start + 1, terms.retainUntil)
    expect(checkRetentionContinuity([receipt, receipt], inventory, [first, again], start + 2, read).continuous).toBe(false)
  })
})

describe('detached registry anchor proofs', () => {
  const bytes = Buffer.from('detached proofs')
  const bundle = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
  const included: RecoveryInventory = { ...inventory, required: { ...inventory.required, anchorProofs: bundle } }
  const stored: ReadRetained = kind => kind === 'anchorProofs' ? { status: 'verified', bytes } : read()

  it('pins the detached class at acknowledgement, inspection and renewal', async () => {
    const storage = vi.fn(stored)
    const first = await acknowledgeRetention(wallet, included, terms, storage)
    const renewal = await acknowledgeRetention(wallet, included,
      { ...terms, acknowledgedAt: start + 100, renewBy: start + 2 * day }, storage)
    expect(checkRetention(first, included, policy, start, storage).acknowledged).toBe(true)
    const series = [first, renewal]
    const pins = series.map(item => ({ policy, receiptSha256: retentionReceiptDigest(item),
      inspectedAt: item.acknowledgedAt + 1, expiresAt: terms.retainUntil }))
    expect(checkRetentionContinuity(series, included, pins, start + day, storage)).toEqual({
      continuous: true, findings: [], nextCheckBy: renewal.renewBy,
    })
    expect(storage.mock.calls.filter(([kind]) => kind === 'anchorProofs')).toHaveLength(4)
    const missing: ReadRetained = kind => kind === 'anchorProofs' ? undefined : stored(kind)
    expect(checkRetentionContinuity(series, included, pins, start + day, missing))
      .toEqual({ continuous: false, findings: ['anchorProofs:missing'] })
  })

  it('distinguishes omission in old receipts from either signed exclusion', async () => {
    const storage = vi.fn(stored)
    expect(receipt.inventorySha256).toBe('91b1957a5485984e7b38d1333e0a38452300f020d79975737b6860849b7727c6')
    expect(checkRetention(receipt, inventory, policy, start, storage).acknowledged).toBe(true)
    for (const anchorProofs of ['not-applicable', 'outside-disclosure'] as const) {
      const excluded = { ...inventory, exclusions: { ...inventory.exclusions, anchorProofs } }
      const signed = await acknowledgeRetention(wallet, excluded, terms, storage)
      expect(checkRetention(signed, excluded, policy, start, storage).acknowledged).toBe(true)
      expect(checkRetention(receipt, excluded, policy, start, storage).findings).toContain('scope')
      expect(checkRetention(signed, inventory, policy, start, storage).findings).toContain('scope')
    }
    expect(storage).not.toHaveBeenCalledWith('anchorProofs')
    expect(checkRetention(receipt, included, policy, start, stored).findings).toContain('scope')
  })

  it('refuses a missing, unverified, short or substituted proof class without issuing a receipt', async () => {
    const signed = await acknowledgeRetention(wallet, included, terms, stored)
    const signer = { createSignature: vi.fn(wallet.createSignature.bind(wallet)) }
    for (const [value, reason] of [
      [undefined, 'missing'], [{ status: 'unproved' }, 'unproved'],
      [{ status: 'verified', bytes: bytes.subarray(1) }, 'digest'],
      [{ status: 'verified', bytes: Buffer.alloc(bytes.length) }, 'digest'],
    ] as const) {
      const broken: ReadRetained = kind => kind === 'anchorProofs' ? value : stored(kind)
      await expect(acknowledgeRetention(signer, included, terms, broken)).rejects.toThrow('anchorProofs:' + reason)
      expect(checkRetention(signed, included, policy, start, broken))
        .toEqual({ acknowledged: false, findings: ['anchorProofs:' + reason] })
    }
    expect(signer.createSignature).not.toHaveBeenCalled()
  })

  it('checks large existing bundles against the declared size at readback', async () => {
    const required = { ...inventory.required, transactions: { ...entry, bytes: 129 * 1024 * 1024 } }
    await expect(acknowledgeRetention(wallet, { ...inventory, required }, terms, read)).rejects.toThrow('transactions:digest')
  })

  it('requires public claims and anchors even for an explicit exclusion, before any access', async () => {
    const storage = vi.fn(stored)
    const signer = { createSignature: vi.fn(wallet.createSignature.bind(wallet)) }
    const excluded: RecoveryInventory = { ...inventory, exclusions: { ...inventory.exclusions, anchorProofs: 'not-applicable' } }
    const invalid: RecoveryInventory[] = [
      { ...included, exclusions: excluded.exclusions },
      { ...included, required: { ...included.required, anchorProofs: { ...bundle, bytes: 0 } } },
      { ...included, required: { ...included.required, claims: undefined } },
      { ...included, exclusions: { receipts: 'not-applicable' } },
    ]
    for (const declaration of [included, excluded]) {
      for (const purpose of ['holder', 'successor'] as const) {
        invalid.push({ ...declaration, purpose, exclusions: { ...declaration.exclusions, protected: 'not-applicable' } })
      }
      for (const kind of ['claims', 'anchors'] as const) {
        const incomplete = structuredClone(declaration)
        delete incomplete.required[kind]
        incomplete.exclusions[kind] = 'not-applicable'
        invalid.push(incomplete)
      }
    }
    for (const item of invalid) {
      await expect(acknowledgeRetention(signer, item, terms, storage)).rejects.toThrow()
      expect(checkRetention(receipt, item, policy, start, storage).acknowledged).toBe(false)
    }
    expect(storage).not.toHaveBeenCalled()
    expect(signer.createSignature).not.toHaveBeenCalled()
  })
})

describe('recovery after a declared outage', () => {
  const checkpoint = { policy, receiptSha256: retentionReceiptDigest(receipt), inspectedAt: start + 1, expiresAt: start + day }
  const exercise = { inventory, receipts: [receipt], checkpoints: [checkpoint], declaredAt: start + 2, accessUntil: start + day }

  it('checks the acknowledgement and authority before requesting any class', async () => {
    const storage = vi.fn(read)
    for (const candidate of [undefined, { ...receipt, maximumLoss: 1 }, { ...receipt, service: 'another' }]) {
      expect(checkRetention(candidate, inventory, policy, start, storage).acknowledged).toBe(false)
    }
    expect(checkRetention(receipt, inventory, policy, terms.renewBy, storage).acknowledged).toBe(false)
    expect(storage).not.toHaveBeenCalled()
    const recover = vi.fn(async () => storage)
    for (const changed of [
      { declaredAt: start }, { accessUntil: start + 3 }, { receipts: [] },
      { checkpoints: [{ ...checkpoint, policy: { ...policy, independentlyAdministered: false } }] },
      { receipts: [{ ...receipt, maximumRestoreMs: day + 1 }] },
      { inventory: { ...inventory, purpose: 'successor' as const } },
    ]) {
      const report = await assessRecovery({ ...exercise, ...changed }, recover, () => start + 3)
      expect(report).toMatchObject({ recovered: false, zeroLoss: 'unproved', recoveryTime: 'unproved' })
    }
    expect(recover).not.toHaveBeenCalled()
  })

  it('includes delay before opening the copy and verification time under the stricter signed deadline', async () => {
    const tight = await acknowledgeRetention(wallet, inventory, { ...terms, maximumRestoreMs: 10 }, read)
    const job = { ...exercise, receipts: [tight], checkpoints: [{ ...checkpoint, receiptSha256: retentionReceiptDigest(tight) }] }
    const run = (delay: number) => {
      let now = job.declaredAt + 7
      return assessRecovery(job, async guard => {
        guard()
        now += delay
        return read
      }, () => now)
    }
    expect(await run(3)).toMatchObject({ recovered: true, elapsedMs: 10, maximumRestoreMs: 10, recoveryTime: 'met', zeroLoss: 'observed' })
    expect(await run(4)).toMatchObject({ recovered: false, elapsedMs: 11, recoveryTime: 'missed', zeroLoss: 'observed',
      findings: ['recovery-time'] })
  })

  it('refuses rollback or a mandate expiring during retrieval, even if a caller suppresses the error', async () => {
    for (const result of ['clock', 'expired']) {
      let now = start + 4
      const storage = vi.fn(read)
      const report = await assessRecovery(exercise, async guard => {
        now = result === 'clock' ? now - 1 : checkpoint.expiresAt
        expect(guard).toThrow()
        now = start + 5
        return storage
      }, () => now)
      expect(report).toMatchObject({ recovered: false, findings: [result] })
      expect(storage).not.toHaveBeenCalled()
    }
    let now = start + 4
    const storage = vi.fn(() => {
      now = exercise.accessUntil
      return read()
    })
    expect(await assessRecovery(exercise, async () => storage, () => now)).toMatchObject({ recovered: false, findings: ['expired'] })
    expect(storage).toHaveBeenCalledTimes(1)
  })

  it('keeps missing or unproved evidence distinct from a successful timed restore and redacts diagnostics', async () => {
    const report = await assessRecovery(exercise, async () => kind => {
      if (kind === 'states') return undefined
      if (kind === 'claims') return { status: 'unproved' }
      if (kind === 'attachments') throw new Error('private locator')
      if (kind === 'anchors') return { status: 'private locator' } as unknown as ReturnType<ReadRetained>
      return read()
    }, () => start + 10)
    expect(report).toMatchObject({ recovered: false, zeroLoss: 'unproved', recoveryTime: 'unproved',
      findings: ['states:missing', 'claims:unproved', 'anchors:invalid', 'attachments:unreadable'] })
    const failed = await assessRecovery(exercise, async () => { throw new Error('private locator') }, () => start + 10)
    expect(failed).toMatchObject({ recovered: false, findings: ['recovery-failed'] })
  })
})
