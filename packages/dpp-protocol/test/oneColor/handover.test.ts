import { readFileSync } from 'node:fs'
import { ProtoWallet, Transaction } from '@bsv/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { jcsBytes } from '@bsv/dpp-credentials/epcis-lifecycle'
import { readGeneralPassport } from '../../oneColor/index.js'
import { inventory, optionalPhoto, photoPath, recoverHandover, type Recipient } from '../../oneColor/handover.js'
import { publicManifest } from '../../experimental/oneColor/handover.js'
import { identity, issuer, publisher, receiver } from './bicycle.js'
import { funded, inspector, states } from './inspection.js'
import { handover, note } from './handover.js'
import { photo } from './photos.js'

const sample = (path: string) => readFileSync(new URL('./delivery/' + path, import.meta.url))
const original = handover()
const signed = (value: unknown) => Uint8Array.from(jcsBytes(value))
afterEach(() => vi.restoreAllMocks())

describe('an inspected release and transfer after loss of the writer', () => {
  it('recovers the last acknowledged copy in a separate wallet without a network or previous account', async () => {
    const { files, policy, options } = await original
    const archive = new Map<string, Uint8Array>()
    for (const path of ['manifest.json', ...Object.keys(inventory(1))]) {
      const bytes = sample('public/' + path)
      expect(bytes.equals(files.get(path)!)).toBe(true)
      archive.set(path, bytes)
    }
    const expected = JSON.parse(sample('expectations.json').toString())
    expect(expected.policy).toEqual(policy)
    const grant = JSON.parse(sample('grant.json').toString())
    const offline = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Host gone'))
    const recipient = { ...options.recipient, wallet: new ProtoWallet(issuer), grant }
    const result = await recoverHandover(archive, expected.policy, { ...options, recipient })
    expect(result.report).toMatchObject({
      delivery: 'complete', manifest: 'verified', transfer: 'verified', inspection: { outcome: 'verified' },
      profile: 'verified', inclusion: 'verified', photo: 'verified', optionalPhoto: 'verified', access: 'granted',
      acceptedRecords: 4, current: 'unknown', spendability: 'unknown',
    })
    expect(result.document?.note).toBe(note)
    expect(photo('wheelset').equals(result.document!.photo)).toBe(true)
    expect(photo('bicycle').equals(result.photo!.bytes)).toBe(true)
    expect(offline).not.toHaveBeenCalled()
    // A later retirement is deliberately outside this transfer snapshot.
    const latest = readGeneralPassport(funded.transactions, funded.trust, funded.acceptances, undefined, funded.fundingTransactions)
    expect(latest.history.at(-1)?.body.status).toBe('archived')
    expect(result.report.snapshot).toEqual({ recordId: policy.transfer, status: 'active' })
  })

  it('keeps recipient decisions, private document and keys out of the public copy and report', async () => {
    const { files, policy, options } = await original
    const publicOnly = await recoverHandover(files, policy, { verifiedAt: options.verifiedAt, headers: options.headers })
    expect(publicOnly.report).toMatchObject({
      history: 'verified', inspection: { outcome: 'verified' }, transfer: 'unknown', delivery: 'incomplete', access: 'unavailable',
    })
    expect(publicOnly.document).toBeUndefined()
    const bytes = Buffer.concat([...files.values()])
    for (const value of [note, 'wrappedKey', 'acceptances', 'ciphertext', 'validUntil', 'privatePrice']) {
      expect(bytes.includes(value)).toBe(false)
    }
    expect(bytes.includes(photo('wheelset'))).toBe(false)
    const opened = await recoverHandover(files, policy, options)
    expect(JSON.stringify(opened.report)).not.toContain(note)
    const extra = new Map(files).set('private/inspection.json', sample('grant.json'))
    extra.delete('manifest.json')
    await expect(publicManifest(extra, policy, new ProtoWallet(publisher), options)).rejects.toThrow('invalid-inventory')
    expect((await recoverHandover(extra, policy, options)).report.manifest).toBe('failed')
  })

  it('refuses to sign private material hidden inside a listed file', async () => {
    const { files, policy, options } = await original
    const wallet = new ProtoWallet(publisher)
    const sign = vi.spyOn(wallet, 'createSignature')
    for (const path of ['history.json', 'inspection/source.json']) {
      const unsafe = new Map(files)
      unsafe.delete('manifest.json')
      const data = JSON.parse(Buffer.from(files.get(path)!).toString())
      unsafe.set(path, signed({ ...data, acceptances: options.acceptances }))
      await expect(publicManifest(unsafe, policy, wallet, options)).rejects.toThrow(/bad-history|invalid-inspection/)
    }
    expect(sign).not.toHaveBeenCalled()
  })

  it('reports a different valid proof file even if the header source recognises both roots', async () => {
    const { files, policy, options } = await handover()
    const proofs = JSON.parse(Buffer.from(files.get('proofs.json')!).toString())
    const history = JSON.parse(Buffer.from(files.get('history.json')!).toString())
    proofs[0] = options.headers.include(Transaction.fromHex(history.transactions[0]), 900002)
    files.set('proofs.json', signed(proofs))
    const r = await recoverHandover(files, policy, options)
    expect(r.report).toMatchObject({
      manifest: 'verified', requiredFiles: 'failed', inclusion: 'verified', transfer: 'verified', delivery: 'incomplete',
    })
    expect(r.document).toBeUndefined()
  })

  it.each([
    ['inspection/claim.json', 'inspection'], ['inspection/source.json', 'inspection'],
    ['inspection/anchor.hex', 'inspection'], ['inspection/anchor.proof', 'inspection'],
    ['profiles/public.schema.json', 'profile'], ['profiles/general.json', 'profile'],
    ['proofs.json', 'inclusion'], ['history.json', 'history'], ['manifest.json', 'manifest'], [photoPath(1), 'photo'],
  ] as const)('separates unavailable and altered %s', async (path, field) => {
    const { files: originalFiles, policy, options } = await original
    const files = new Map(originalFiles)
    const changed = Uint8Array.from(files.get(path)!)
    files.delete(path)
    const absent = await recoverHandover(files, policy, options)
    expect(absent.report.delivery).toBe('incomplete')
    expect(absent.report.requiredFiles).toBe('unknown')
    expect(field === 'inspection' ? absent.report.inspection?.outcome : absent.report[field]).toBe('unknown')
    changed[0] ^= 1
    files.set(path, changed)
    const invalid = await recoverHandover(files, policy, options)
    expect(invalid.report.delivery).toBe('incomplete')
    if (path !== 'manifest.json') expect(invalid.report.requiredFiles).toBe('failed')
    expect(field === 'inspection' ? invalid.report.inspection?.outcome : invalid.report[field]).toBe('failed')
    if (path !== 'history.json' && path !== 'manifest.json') {
      expect(absent.report.transfer).toBe('verified')
      expect(invalid.report.transfer).toBe('verified')
    }
    if (field === 'photo') expect(invalid.photo).toBeUndefined()
  })

  it('reports a lost or corrupt optional promotion without withholding required evidence', async () => {
    const { files: source, policy, options } = await original
    const files = new Map(source)
    files.delete(optionalPhoto)
    const copy = await recoverHandover(files, policy, options)
    expect(copy.report).toMatchObject({ optionalPhoto: 'unknown', delivery: 'complete' })
    files.set(optionalPhoto, photo('bicycle'))
    const changed = await recoverHandover(files, policy, options)
    expect(changed.report).toEqual({ ...copy.report, optionalPhoto: 'failed' })
  })

  it('requires a fresh signed selection for a replacement and preserves the earlier photo', async () => {
    const old = await original
    const next = await handover(2)
    const a = await recoverHandover(old.files, old.policy, old.options)
    const b = await recoverHandover(next.files, next.policy, next.options)
    expect(b.report.delivery).toBe('complete')
    expect(b.photo?.version).toBe(2)
    expect(b.photo?.uhrp).not.toBe(a.photo?.uhrp)
    const stale = await recoverHandover(old.files, next.policy, next.options)
    expect(stale.photo).toBeUndefined()
    expect(stale.report.delivery).toBe('incomplete')
    const wrong = { ...old.policy, exporter: identity(inspector) }
    expect((await recoverHandover(old.files, wrong, old.options)).report.manifest).toBe('failed')
  })

  it('keeps control and access independent when decisions, headers or grant are missing', async () => {
    const { files, policy, options } = await original
    const noGrant = await recoverHandover(files, policy, { ...options, recipient: undefined })
    expect(noGrant.report).toMatchObject({ delivery: 'incomplete', access: 'unavailable', transfer: 'verified' })
    const noProofs = await recoverHandover(files, policy, { ...options, headers: undefined })
    expect(noProofs.report).toMatchObject({ delivery: 'incomplete', inclusion: 'unknown', access: 'unavailable' })
    const partial = await recoverHandover(files, policy, { ...options, acceptances: {} })
    expect(partial.report.transfer).toBe('unknown')
    expect(partial.document).toBeUndefined()
    const wrong = await recoverHandover(files, { ...policy, transfer: states[1].recordId }, options)
    expect(wrong.report.transfer).toBe('failed')
    expect(wrong.document).toBeUndefined()
  })

  it('checks current entitlement, identity, scope and signed bytes before asking to decrypt', async () => {
    const { files, policy, options } = await original
    const recipient = options.recipient
    const decrypt = vi.spyOn(recipient.wallet, 'decrypt')
    async function check(changes: Partial<Recipient>, access: string, verifiedAt = options.verifiedAt) {
      const r = await recoverHandover(files, policy, { ...options, verifiedAt, recipient: { ...recipient, ...changes } })
      expect(r.report).toMatchObject({ transfer: 'verified', delivery: 'incomplete', access })
      expect(r.document).toBeUndefined()
    }
    await check({ entitled: async () => 'deny' }, 'denied')
    await check({ entitled: async () => 'unknown' }, 'unavailable')
    await check({}, 'denied', recipient.grant.permit.validUntil)
    await check({ wallet: new ProtoWallet(receiver) }, 'denied')
    const { grant } = recipient
    await check({ grant: { ...grant, ciphertext: grant.ciphertext.slice(2) } }, 'failed')
    await check({ grant: { ...grant, permit: { ...grant.permit, validUntil: '2028-01-01T00:00:00.000Z' } } }, 'failed')
    const wrong = await recoverHandover(files, { ...policy, grantor: identity(inspector) }, options)
    expect(wrong.report.access).toBe('failed')
    expect(decrypt).not.toHaveBeenCalled()
    const recovered = await recoverHandover(files, policy, options)
    expect(decrypt).toHaveBeenCalledTimes(1)
    expect(recovered.report).toMatchObject({ delivery: 'complete', snapshot: { recordId: policy.transfer } })
  })
})
