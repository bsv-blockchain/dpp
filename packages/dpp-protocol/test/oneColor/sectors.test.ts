import { openSectorProfile } from '../../oneColor/sector.js'
import { CURRENT_SECTOR_BINDINGS } from '@bsv/dpp-profiles'
import { describe, expect, it } from 'vitest'
import { canonicalJson } from '../../src/canonicalJson.js'
import { readHistory } from '../../oneColor/reader.js'
import { readGeneralPassport } from '../../oneColor/index.js'
import { exerciseFunding } from './funded.js'
import { alternateHold } from './subject.js'
import { local, web } from './walletHarness.js'
import { sectorItem, sectorDocument } from './sectors.js'

const cases = [
  ['eu-battery@2', '09521234002000', 'STAX10-2026-000001'],
  ['eu-textile@2', '09521234003007', 'AUR-2026-000001'],
] as const

describe.each(cases)('%s signed item', (edition, gtin, serial) => {
  it('checks the current binding, both request origins and the whole funded history', async () => {
    const product = await sectorItem(edition)
    const digest = CURRENT_SECTOR_BINDINGS.find(b => b.profile === edition)!.bindingDigest
    const { fixture: f } = await exerciseFunding(web, product)
    expect((await exerciseFunding(local, product)).fixture).toEqual(f)
    const trust = { ...f.trust, fundingTransactions: f.fundingTransactions }
    const full = readHistory(f.transactions, trust, product.profile, new Map(Object.entries(f.acceptances)))
    const approval = { edition, bindingDigest: digest, passportId: product.passportId, publicJSON: canonicalJson(product.publicProduct) }
    const reader = openSectorProfile(approval)
    expect(reader.read(f.transactions, f.trust, f.acceptances, f.fundingTransactions)).toEqual(full)
    expect(reader.verifyOrigin(f.transactions[0], f.trust, f.confirmation)).toBe(f.trust.assetId)
    expect(() => openSectorProfile({ ...approval, bindingDigest: '00'.repeat(32) })).toThrow('untrusted-edition')
    expect(full).toMatchObject({ continuity: 'verified', settlement: 'unknown', spendability: 'unknown' })
    expect(full.history.map(s => s.body.op)).toEqual(['ISSUE', 'UPDATE', 'UPDATE', 'TRANSFER', 'RETIRE'])
    expect(full.history.map(s => s.body.units)).toEqual([1, 1, 1, 1, 0])
    expect(full.history.map(s => s.body.status)).toEqual(['active', 'inactive', 'active', 'active', 'archived'])
    expect(full.checks.map(s => s.acceptance)).toEqual(['verified', 'not-required', 'not-required', 'verified', 'not-required'])
    expect(product.verifyOrigin!(f.transactions[0], f.trust, f.confirmation)).toBe(f.trust.assetId)
    expect(() => product.verifyOrigin!(f.transactions[0], f.trust, '00')).toThrow('bad-origin-confirmation')
    for (const { body } of full.history) {
      expect(body).toMatchObject({ subject: 'item:' + gtin + '/' + serial, profile: edition, profileDigest: digest,
        passportId: 'https://passports.example/01/' + gtin + '/21/' + serial })
      const publicData = JSON.parse(body.publicJSON)
      expect(publicData.profile_binding_sha256).toBe(digest)
      expect(publicData.product.id).toBe('https://id.gs1.org/01/' + gtin + '/21/' + serial)
      expect(body.publicJSON).not.toMatch(/_comment|eubat:hasBatteryState|eubat:puttingIntoService|schema:status/)
    }
    const publicRead = readHistory(f.transactions, trust, product.profile, new Map())
    expect(publicRead.continuity).toBe('incomplete')
    expect(publicRead.history).toEqual(full.history)
    expect(readGeneralPassport(f.transactions, f.trust, f.acceptances, undefined, f.fundingTransactions).refusal).toBe('untrusted-edition')
  }, 15000)

  it('rejects a mismatched serial, the wrong subject class and a different profile', async () => {
    const doc = sectorDocument(edition)
    await expect(sectorItem(edition, { ...doc, 'schema:serialNumber': 'WRONG' })).rejects.toThrow('wrong-subject')
    await expect(sectorItem(edition, { ...doc, type: ['gs1:Product'] })).rejects.toThrow('bad-sector-document')
    const other = edition === 'eu-battery@2' ? 'eu-textile@2' : 'eu-battery@2'
    await expect(sectorItem(edition, sectorDocument(other))).rejects.toThrow('bad-sector-document')
  })

  it('refuses re-signed changes to the edition or the reviewed public projection', async () => {
    const product = await sectorItem(edition)
    const alt = await alternateHold(product)
    const trust = { ...alt.trust, fundingTransactions: alt.parents }
    for (const [patch, reason] of [
      [{ profile: edition.replace('@2', '@1') }, 'untrusted-edition'],
      [{ profileDigest: '00'.repeat(32) }, 'untrusted-edition'],
      [{ publicJSON: canonicalJson({ ...product.publicProduct, extra: 'undeclared' }) }, 'bad-product'],
    ] as const) {
      const report = readHistory(await alt.signed(patch), trust, product.profile, new Map(Object.entries(alt.acceptances)))
      expect(report.refusal).toBe(reason)
      expect(report.history).toHaveLength(1)
    }
  })
})
