import { readFileSync } from 'node:fs'
import { describeArtefact, profileBindingDigest } from '@bsv/dpp-profiles'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { describe, expect, it } from 'vitest'
import { canonicalJson } from '../../src/canonicalJson.js'
import { readGeneralPassport } from '../../oneColor/index.js'
import { openLotProfile, type LotApproval } from '../../oneColor/lot.js'
import { replacementEvent } from '../../oneColor/links.js'
import { FUNDED_FORMAT, type Body } from '../../oneColor/record.js'
import { lotReport } from '../../oneColor/lotSchemas.js'
import { exerciseFunding, fundedIssue } from './funded.js'
import { approval, exampleLot, folder, lotFiles } from './lot.js'
import { alternateHold } from './subject.js'
import { local, web } from './walletHarness.js'

type Fixture = Awaited<ReturnType<typeof exerciseFunding>>['fixture']
const sample: Fixture = JSON.parse(readFileSync(new URL('./lot.json', import.meta.url), 'utf8'))
const valid = new Ajv2020({ strict: true }).compile(lotReport)
const read = (reader: Awaited<ReturnType<typeof openLotProfile>>) =>
  reader.read(sample.transactions, sample.trust, sample.acceptances, sample.fundingTransactions)

const descriptor = 'profiles/profile-bundle.json'
const binding = folder + 'binding.json'
const mass = folder + 'mass.schema.json'
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value))
const json = (files: Map<string, Uint8Array>, path: string) => JSON.parse(Buffer.from(files.get(path)!).toString())

// A different hypothetical approval isolates the rules check from a simple
// transport error. It cannot authorise an old signed history under new rules.
function rebind(files: Map<string, Uint8Array>, changes: object = {}) {
  const rules = { ...json(files, binding), ...changes }
  for (const entry of rules.artefacts) Object.assign(entry, describeArtefact(files.get(folder + entry.path)!))
  files.set(binding, bytes(rules))
  const bindingDigest = profileBindingDigest(files.get(binding)!)
  const list = json(files, descriptor)
  list.profiles[0].bindingDigest = bindingDigest
  files.set(descriptor, bytes(list))
  return { ...approval, bindingDigest }
}

describe('an independently approved fictional rice lot', () => {
  it.each([local, web])('carries one unit and the same GS1 lot through both parties from %s', async origin => {
    const { product, reader } = await exampleLot()
    const { fixture: f, flow } = await exerciseFunding(origin, product)
    expect(f).toEqual(sample)
    const r = read(reader)
    expect(valid(r), JSON.stringify(valid.errors)).toBe(true)
    expect(r).toMatchObject({
      edition: { profile: approval.profile, bindingDigest: approval.bindingDigest, status: 'verified' },
      continuity: 'verified', spendability: 'unknown', settlement: 'unknown', access: 'public-only',
    })
    const { assetId, ...pins } = f.trust
    expect(reader.verifyOrigin(f.transactions[0], pins, f.confirmation)).toBe(assetId)
    expect(() => reader.verifyOrigin(f.transactions[0], pins, '00')).toThrow('bad-origin-confirmation')
    expect(r.history.map(s => s.body.op)).toEqual(['ISSUE', 'UPDATE', 'UPDATE', 'TRANSFER', 'RETIRE'])
    expect(r.history.map(s => s.body.units)).toEqual([1, 1, 1, 1, 0])
    expect(r.history.map(s => s.holds)).toEqual([[], [r.history[1].recordId], [], [], []])
    expect(r.history.at(-1)?.body.status).toBe('archived')
    expect(r.checks.map(s => s.acceptance)).toEqual(['verified', 'not-required', 'not-required', 'verified', 'not-required'])
    for (const { body } of r.history) {
      expect(body).toMatchObject({
        profile: approval.profile, profileDigest: approval.bindingDigest, subject: product.subject,
        passportId: product.passportId, publicJSON: canonicalJson(product.publicProduct),
        protectedDigest: r.history[0].body.protectedDigest, format: 'dpp-1color@8',
      })
    }
    const prompts = [...flow.issue.host.prompts, ...flow.issue.recipient.prompts]
    expect(prompts.length).toBeGreaterThanOrEqual(5)
    for (const prompt of prompts) expect(prompt).toMatchObject({
      subject: product.subject, profileDigest: approval.bindingDigest, profile: approval.profile, dataAccess: 'public-only',
    })
  })

  it('keeps public evidence separate from private receipts and refuses General selection', async () => {
    const { reader } = await exampleLot()
    const { transactions, trust, fundingTransactions } = sample
    const r = reader.read(transactions, trust, {}, fundingTransactions)
    expect(r.continuity).toBe('incomplete')
    expect(r.history).toEqual(read(reader).history)
    expect(r.checks.filter(c => c.acceptance === 'undisclosed')).toHaveLength(2)
    expect(() => readGeneralPassport(transactions, trust)).toThrow('invalid-expectations')
    expect(() => reader.read(transactions, { ...trust, subject: 'model:CITY-01' })).toThrow('invalid-expectations')
    expect(reader.read(transactions, { ...trust, subject: trust.subject.replace('26A', '26B') }).refusal).toBe('wrong-subject')
  })

  it('keeps a signed prefix but refuses a changed lot, profile, mass or unintended disclosure', async () => {
    const { product, reader } = await exampleLot()
    const f = await alternateHold(product)
    const data = (fields: object) => ({ publicJSON: canonicalJson({ ...product.publicProduct, ...fields }) })
    for (const [fields, refusal] of [
      [data({ lotNumber: 'LOT-26B' }), 'wrong-subject'],
      [data({ gtin: '09529876000102' }), 'wrong-subject'],
      [data({ id: 'https://id.example/01/09529876000102/10/LOT-26A' }), 'invalid-lot-id'],
      [data({ id: 'https://id.example/01/09529876000101/10/LOT-26A/21/ONE' }), 'invalid-lot-id'],
      [data({ netMassGrams: 0 }), 'bad-product'],
      [data({ netMassGrams: 500000 }), 'product-changed'],
      [data({ serialNumber: 'ONE' }), 'bad-product'],
      [data({ privatePrice: 'private-value' }), 'bad-product'],
      [{ subject: 'lot:01:09529876000101|10:LOT-26B' }, 'wrong-subject'],
      [{ profile: 'general@2' }, 'untrusted-edition'],
      [{ profile: 'example-rice-lot@2' }, 'untrusted-edition'],
      [{ profileDigest: '00'.repeat(32) }, 'untrusted-edition'],
      [{ event: replacementEvent({ role: 'reservation', digest: 'ab'.repeat(32) }, FUNDED_FORMAT) }, 'unsupported-lot-action'],
    ] satisfies [Partial<Body>, string][]) {
      const result = reader.read(await f.signed(fields), f.trust, f.acceptances, f.parents)
      expect(result).toMatchObject({ continuity: 'broken', refusal })
      expect(valid(result), JSON.stringify(valid.errors)).toBe(true)
      expect(result.history).toHaveLength(1)
      expect(result.checks[1]).toMatchObject({ authority: 'verified', spent: result.history[0].recordId })
      expect(JSON.stringify(result)).not.toContain('private-value')
    }
  })

  it('checks the stable passport and product independently before signing', async () => {
    const { product } = await exampleLot()
    await expect(fundedIssue(local, undefined, { ...product, passportId: product.passportId.replace('26A', '26B') }))
      .rejects.toThrow('wrong-subject')
    await expect(fundedIssue(local, undefined, { ...product, publicProduct: { ...product.publicProduct, netMassGrams: 1000000001 } }))
      .rejects.toThrow('bad-product')
  })
})

describe('offline lot rules and exact dependencies', () => {
  async function refused(files: Map<string, Uint8Array>, pin: LotApproval, reason: string, status: 'unknown' | 'failed') {
    const reader = await openLotProfile(pin, files)
    const r = read(reader)
    expect(r.edition).toMatchObject({ status, reason })
    expect(r).toMatchObject({ continuity: status === 'unknown' ? 'incomplete' : 'broken', refusal: reason, history: [] })
    expect(r.checks[0]).toMatchObject({ authority: 'verified', spent: sample.trust.funding.outpoint })
    expect(valid(r), JSON.stringify(valid.errors)).toBe(true)
    expect(() => reader.verifyOrigin(sample.transactions[0], sample.trust, sample.confirmation)).toThrow(reason)
    const { product } = await exampleLot()
    await expect(fundedIssue(local, undefined, { ...product, profile: reader.profile })).rejects.toThrow(reason)
  }

  it.each([
    [descriptor, 'missing-edition'], [binding, 'missing-binding'], [mass, 'artefact-unavailable'],
    [folder + 'product.schema.json', 'artefact-unavailable'], [folder + 'vectors.json', 'artefact-unavailable'],
  ])('withholds decisions when %s is absent', async (path, reason) => {
    const files = lotFiles()
    files.delete(path)
    await refused(files, approval, reason, 'unknown')
  })

  it('withholds retired rules without treating the passport as archived', async () => {
    await refused(lotFiles(), { ...approval, state: 'retired' }, 'profile-retired', 'unknown')
    for (const [profile, reason] of [['battery@2', 'profile-retired'], ['general@2', 'binding-conflict']]) {
      const reader = await openLotProfile({ ...approval, profile }, lotFiles())
      expect(reader.edition.reason).toBe(reason)
    }
  })

  it('checks exact bytes, including whitespace, and distinguishes truncation from substitution', async () => {
    for (const [path, reason] of [[binding, 'binding-digest-mismatch'], [mass, 'artefact-digest-mismatch']]) {
      const files = lotFiles()
      const content = files.get(path)!
      content[content.length - 1] = 32
      await refused(files, approval, reason, 'failed')
    }
    const files = lotFiles()
    files.set(mass, files.get(mass)!.slice(1))
    await refused(files, approval, 'artefact-length-mismatch', 'failed')
  })

  it('requires independent approval and prevents even a newly pinned definition from rewriting a signed edition', async () => {
    const files = lotFiles()
    const pin = rebind(files, { title: 'New title' })
    await refused(files, approval, 'binding-untrusted', 'failed')
    const replacement = await openLotProfile(pin, files)
    expect(replacement.edition.status).toBe('verified')
    expect(read(replacement)).toMatchObject({ continuity: 'broken', refusal: 'untrusted-edition', history: [] })
    await refused(lotFiles(), { ...approval, publisher: 'https://another.example' }, 'wrong-profile-source', 'failed')
    await expect(openLotProfile({ ...approval, bindingDigest: '' }, lotFiles())).rejects.toThrow('invalid-profile-approval')
  })

  it.each([
    { bindingVersion: 'dpp-1color-lot@2' }, { recordFormat: 'dpp-1color@9' }, { lifecycle: 'another@1' },
    { identity: { scheme: 'serial' } }, { capabilities: ['run-code'] },
  ])('declines unsupported capabilities in an approved file %j', async changes => {
    const files = lotFiles()
    const reader = await openLotProfile(rebind(files, changes), files)
    expect(reader.edition).toMatchObject({ status: 'unknown', reason: 'unsupported-profile' })
    const { product } = await exampleLot()
    await expect(fundedIssue(local, undefined, { ...product, profile: reader.profile })).rejects.toThrow('unsupported-profile')
  })

  it('never fetches a reference or accepts untested rules', async () => {
    const files = lotFiles()
    const path = folder + 'product.schema.json'
    const schema = json(files, path)
    schema.properties.netMassGrams.$ref = 'https://editions.example/remote.json'
    files.set(path, bytes(schema))
    expect((await openLotProfile(rebind(files), files)).edition)
      .toMatchObject({ status: 'unknown', reason: 'unsupported-dependency' })
    const changed = lotFiles()
    changed.set(mass, bytes({ ...json(changed, mass), minimum: 0 }))
    expect((await openLotProfile(rebind(changed), changed)).edition)
      .toMatchObject({ status: 'failed', reason: 'invalid-vectors' })
  })

  it('keeps a second edition separate even when it arrives through the same bundle format', async () => {
    const files = lotFiles()
    const profile = 'example-rice-lot@2'
    const pin = { ...rebind(files, { profile }), profile }
    const list = json(files, descriptor)
    list.profiles[0].profile = profile
    files.set(descriptor, bytes(list))
    for (const [path, content] of [...files]) {
      if (path.startsWith(folder)) {
        files.delete(path)
        files.set(path.replace(approval.profile, profile), content)
      }
    }
    const second = await openLotProfile(pin, files)
    expect(second.edition.status).toBe('verified')
    expect(read(second).refusal).toBe('untrusted-edition')
    await refused(files, approval, 'missing-edition', 'unknown')
  })

  it('checks directory conflicts and local limits before trusting a definition', async () => {
    const held = await openLotProfile(approval, lotFiles(), {
      status: () => ({ state: 'retired', profile: approval.profile, replacedBy: 'example-rice-lot@2' }),
    })
    expect(held.edition.reason).toBe('profile-retired')
    const files = lotFiles()
    const list = json(files, descriptor)
    list.profiles.push(list.profiles[0])
    files.set(descriptor, bytes(list))
    await refused(files, approval, 'bundle-descriptor-invalid', 'failed')
    files.set(descriptor, new Uint8Array(32769))
    await refused(files, approval, 'bundle-limit', 'failed')
  })

  it('rejects ambiguous JSON and a disclosure list that diverges from the schema', async () => {
    const files = lotFiles()
    files.set(mass, Buffer.from('{"type":"string","type":"integer"}'))
    expect((await openLotProfile(rebind(files), files)).edition.reason).toBe('invalid-profile-json')
    const changed = lotFiles()
    const { access } = json(changed, binding)
    access.public.push('privatePrice')
    expect((await openLotProfile(rebind(changed, { access }), changed)).edition.reason).toBe('invalid-access')
  })

  it('isolates a resolved definition from changes to caller-owned buffers', async () => {
    const pin = { ...approval }
    const files = lotFiles()
    const pending = openLotProfile(pin, files)
    files.get(mass)!.fill(0)
    pin.bindingDigest = '00'.repeat(32)
    const reader = await pending
    expect(read(reader).continuity).toBe('verified')
    expect((await openLotProfile(approval, files)).edition.status).toBe('failed')
  })
})
