// Both network configurations use the offline wallet, local index and synthetic proofs.
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GS1_EXAMPLE_GTIN_14 } from '@bsv/dpp-profiles'
import { createMemoryEpcisStorage } from '@bsv/dpp-credentials/epcis-exchange'
import { exportApplication } from '../src/portability/export.js'
import { restoreApplication, verifyApplicationPackage } from '../src/portability/restore.js'
import { catalogueBinding } from '../src/store.js'
import { loadConfig } from '../src/config.js'
import { openPlatform } from '../src/platform.js'
import { samplePayload } from '../src/profiles.js'
import { sectorExamples } from '../src/sector-examples.js'
import { createServer } from '../src/server.js'
import { observedTransaction } from '../src/wallet.js'
import { runDuties } from '../src/worker.js'

it('requires a single matching, unconflicted wallet observation and a consistent depth', () => {
  const txid = 'ab'.repeat(32)
  const known = { txid, status: 'known' as const, depth: 0 }
  const mined = { txid, status: 'mined' as const, depth: 1 }
  const response = { name: 'test', status: 'success' as const, results: [known] }
  expect(observedTransaction(txid, response)).toBe(true)
  expect(observedTransaction(txid, { ...response, results: [mined] })).toBe(true)
  expect(observedTransaction(txid, { ...response, status: 'error' })).toBe(false)
  for (const results of [
    [], [known, known], [{ ...known, txid: '00'.repeat(32) }], [{ ...known, inputConflict: true }],
    [{ ...known, terminal: true }], [{ ...known, competingTxs: ['cd'.repeat(32)] }],
    [{ ...mined, depth: 0 }], [{ ...known, status: 'unknown' as const, depth: undefined }],
  ]) expect(observedTransaction(txid, { ...response, results })).toBe(false)
})

const brandId = 'brand'
const body = {
  itemReference: '100000001', serial: 'TEST-1', profile: 'general@2',
  payload: samplePayload('general@2', true), ownerFields: { serviceNotes: 'private notes' },
}

async function deployment(network: 'main' | 'test') {
  const config = loadConfig({ NETWORK: network, PASSPORT_HOST: 'passports.example.com', GS1_PREFIX: '952', GS1_BRAND_ALLOCATIONS: JSON.stringify({ brand: { gtins: ['0761234000012'] }, second: { companyPrefix: '4012345' } }), LIVE_PUBLISHING: 'false' })
  const platform = await openPlatform({ config, mode: 'test', log: () => {} })
  const brand = platform.parties.brand(brandId)
  await platform.store.saveBrand({ id: brandId, name: 'Brand', identityKey: brand.identityKey, did: brand.did, createdAt: new Date().toISOString() })
  const session = { userId: 'author', name: 'Author', email: 'author@example.org', brandIds: [brandId, 'second'] }
  const server = createServer({ platform, devSession: session }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api'
  return {
    platform, session, base, brand,
    post: (data: unknown, key = 'test-key', selected = network) => fetch(base + '/brands/brand/passports?network=' + selected, {
      method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(data),
    }),
    check: (key = 'test-key', workspace = brandId, selected = network) =>
      fetch(base + '/brands/' + workspace + '/registrations/' + key + '?network=' + selected),
    async close() { server.close(); await platform.close() },
  }
}

describe.each(['main', 'test'] as const)('registration on %s', network => {
  let api: Awaited<ReturnType<typeof deployment>>
  beforeEach(async () => { api = await deployment(network) })
  afterEach(async () => { vi.restoreAllMocks(); await api.close() })

  it('reserves licensed GTINs for their own brand and keeps fresh templates on demonstration numbers', async () => {
    const { base, platform, post } = api
    const gtin = '00761234000012'
    const other = platform.parties.brand('second')
    await platform.store.saveBrand({ id: 'second', name: 'Second', identityKey: other.identityKey, did: other.did, createdAt: new Date().toISOString() })
    const save = (brand: string, number: string) => fetch(base + '/brands/' + brand + '/products', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gtin: number, name: 'Licensed', publish: true }),
    })
    expect(await (await fetch(base + '/brands/brand/product-numbers')).json()).toMatchObject({ gtins: [gtin] })
    expect((await save('second', gtin)).status).toBe(400)
    expect((await save('brand', '0761234000029')).status).toBe(400)
    expect((await save('brand', '0761234000011')).status).toBe(400)
    expect((await save('brand', GS1_EXAMPLE_GTIN_14)).status).toBe(400)
    expect((await save('second', '4012345678901')).status).toBe(200)
    const model = await save('brand', '0761234000012')
    expect(model.status).toBe(200)
    expect(await model.json()).toMatchObject({ gtin, itemReference: gtin })
    expect((await save('brand', gtin)).status).toBe(409)
    const registration = { ...body, itemReference: gtin, modelRevision: 1, payload: { ...samplePayload('general@2', false), name: 'Licensed' } }
    const batchUrl = base + '/brands/brand/products/' + gtin + '/lots'
    const batch = (number: string) => fetch(batchUrl, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ revision: 1, number, details: 'Made in June' }),
    })
    expect((await batch('L1')).status).toBe(200)
    expect((await fetch(base + '/products/' + gtin + '/lots/L1')).status).toBe(200)
    expect((await post({ ...registration, itemReference: ' 0761234000012' }, 'noncanonical')).status).toBe(400)
    const real = await post(registration, 'licensed')
    const item = await real.json()
    expect(real.status, JSON.stringify(item)).toBe(200)
    expect(item.passportId).toBe('https://passports.example.com/01/' + gtin + '/21/TEST-1')
    expect(item.demonstration).toBe(false)
    expect(item.payload).not.toHaveProperty('notice')
    const demo = await post({ ...body, serial: 'COPY' }, 'demo')
    expect((await demo.json()).demonstration).toBe(true)
    const grants = platform.config.gs1Allocations
    expect((await fetch(base + '/products/' + gtin)).status).toBe(200)
    if (grants instanceof Map) grants.delete('brand')
    expect((await fetch(base + '/products/' + gtin)).status).toBe(404)
    expect((await fetch(new URL('/01/' + gtin, base), { redirect: 'manual' })).status).toBe(404)
    expect((await save('brand', gtin)).status).toBe(400)
    expect((await batch('L2')).status).toBe(400)
    expect((await fetch(base + '/products/' + gtin + '/lots/L1')).status).toBe(404)
    const recovered = await (await post(registration, 'licensed')).json()
    expect(recovered.states).toEqual(item.states)
    await expect(platform.writer.update({ record: (await platform.store.getPassport(item.passportId))!, actor: api.brand, payload: item.payload })).rejects.toMatchObject({ code: 'identifier-refused' })
    expect((await post({ ...body, serial: 'REVOKED', itemReference: gtin, modelRevision: 1 }, 'revoked')).status).toBe(400)
    expect((await fetch(new URL('/01/' + gtin + '/21/TEST-1', base), { redirect: 'manual' })).status).toBe(307)
  })

  it('publishes before the first serial, keeps drafts private and pins each issued version', async () => {
    const { base, platform, post } = api
    const save = (name: string, expectedRevision: unknown, publish: boolean) =>
      fetch(base + '/brands/brand/products', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ itemReference: body.itemReference, name, description: 'Frame', expectedRevision, publish }),
      })
    const draft = await save('Private draft', null, false)
    expect(draft.status).toBe(200)
    const { gtin } = await draft.json()
    const publicUrl = base + '/products/' + gtin
    const link = new URL('/01/' + gtin, base)
    const resolve = () => fetch(link, { redirect: 'manual' })
    expect((await resolve()).status).toBe(404)
    expect((await fetch(publicUrl)).status).toBe(404)
    expect(gtin).toMatch(/^0952[0-9]{10}$/)
    expect((await post({ ...body, modelRevision: 1 }, 'unpublished')).status).toBe(409)
    expect((await post({ ...body, modelRevision: 2, itemReference: '123456789' }, 'unknown')).status).toBe(409)
    expect((await save('Corsa', 1, true)).status).toBe(200)
    expect((await save('Stale', 1, true)).status).toBe(409)
    expect((await save('Invalid', { $eq: 2 }, true)).status).toBe(409)
    expect((await resolve()).headers.get('location')).toBe('/passport/01/' + gtin)
    expect(await platform.store.listPassports()).toHaveLength(0)
    const unknown = link.href + '/21/NO-SUCH-ITEM'
    expect((await fetch(unknown, { redirect: 'manual' })).headers.get('location')).toBe('/passport/01/' + gtin)
    expect((await fetch(unknown + '?linkType=gs1:dpp')).status).toBe(404)
    const links = await (await fetch(unknown + '?linkType=linkset')).json()
    expect(links.linkset.map((entry: { anchor: string }) => entry.anchor)).toEqual(['https://passports.example.com/01/' + gtin])
    expect(JSON.stringify(links)).not.toMatch(/NO-SUCH-ITEM|gs1:dpp|Private draft/)
    const master = await fetch(link.href + '?linkType=gs1:masterData', { redirect: 'manual' })
    expect(master.headers.get('location')).toBe('/api/products/' + gtin + '?linkType=gs1:masterData')
    const publishLot = (revision: unknown, number = 'LOT-1') => fetch(base + '/brands/brand/products/' + gtin + '/lots', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ number, details: 'Made in May', revision }),
    })
    expect((await publishLot(1)).status).toBe(409)
    expect((await publishLot({ $eq: 2 })).status).toBe(409)
    expect((await publishLot(2, '..')).status).toBe(400)
    expect((await post({ ...body, modelRevision: 2, serial: '..' }, 'bad-serial')).status).toBe(400)
    expect((await publishLot(2)).status).toBe(200)
    expect((await publishLot(2)).status).toBe(409)
    const lotRedirect = await fetch(link.href + '/10/LOT-1', { redirect: 'manual' })
    expect(lotRedirect.headers.get('location')).toBe('/passport/01/' + gtin + '/10/LOT-1')
    expect((await fetch(publicUrl + '/lots/unknown')).status).toBe(404)
    const issue = (serial: string, modelRevision: number, key = serial, lot = serial === 'SER-A' ? 'LOT-1' : undefined) => post({ ...body, lot, payload: { ...body.payload, name: modelRevision === 2 ? 'Corsa' : 'Corsa II' }, serial, modelRevision }, key)
    expect((await issue('SER-C', 2, 'unknown-lot', 'missing')).status).toBe(409)
    expect((await post({ ...body, modelRevision: 2 }, 'wrong-name')).status).toBe(409)
    expect(await platform.store.listPassports()).toEqual([])
    const first = await issue('SER-A', 2)
    expect(first.status).toBe(200)
    const a = await first.json()
    expect(a.passportId).toBe('https://passports.example.com/01/' + gtin + '/21/SER-A')
    expect((await save('Unpublished', 2, false)).status).toBe(200)
    expect((await (await fetch(publicUrl)).json())['gs1:productName']).toBe('Corsa')
    expect((await save('Corsa II', 3, true)).status).toBe(200)
    expect((await issue('SER-B', 2, 'stale')).status).toBe(409)
    expect(await (await issue('SER-A', 2)).json()).toEqual(a)
    expect((await issue('SER-C', 4, 'previous-lot', 'LOT-1')).status).toBe(409)
    const second = await issue('SER-B', 4)
    expect(second.status).toBe(200)
    const b = await second.json()
    expect((await platform.store.getPassport(a.passportId))?.registration?.model).toMatchObject({ gtin, revision: 2, name: 'Corsa' })
    expect((await platform.store.getPassport(b.passportId))?.registration?.model).toMatchObject({ gtin, revision: 4, name: 'Corsa II' })
    expect((await platform.store.getPassport(a.passportId))?.registration?.lot).toBe('LOT-1')
    expect((await platform.store.getPassport(b.passportId))?.registration?.lot).toBeUndefined()
    expect(await (await fetch(publicUrl + '/lots/LOT-1')).json()).toEqual({ gtin, number: 'LOT-1', details: 'Made in May', revision: 2 })
    expect(await (await fetch(base + '/brands/brand/passports')).json()).toContainEqual(expect.objectContaining({ passportId: a.passportId, model: { gtin, revision: 2, name: 'Corsa', description: 'Frame' }, lot: 'LOT-1' }))
    const original = await (await fetch(base + '/passports/' + encodeURIComponent(a.passportId))).json()
    expect(original.payload).toMatchObject({ name: 'Corsa', serialNumber: 'SER-A' })
    expect(JSON.stringify(original)).not.toMatch(/LOT-1|Corsa II|private notes|requestDigest|operationId/)
    const latest = await (await fetch(publicUrl)).text()
    expect(latest).toContain('Corsa II')
    expect(latest).not.toMatch(/SER-A|SER-B|brandId|Unpublished|private notes/)
    expect((await issue('SER-A', 4, 'duplicate')).ok).toBe(false)
    expect(await platform.store.listPassports()).toHaveLength(2)
  })

  it('checks membership and scopes lot membership to one product without exposing serials', async () => {
    const { base, session, post } = api
    const write = (path: string, value: unknown) => fetch(base + '/brands/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value),
    })
    const product = { name: 'Frame', itemReference: body.itemReference, publish: true }
    const { gtin } = await (await write('brand/products', product)).json()
    const otherBrand = api.platform.parties.brand('second')
    await api.platform.store.saveBrand({ id: 'second', name: 'Other', identityKey: otherBrand.identityKey, did: otherBrand.did, createdAt: new Date().toISOString() })
    expect((await write('second/products', { ...product, expectedRevision: 1 })).status).toBe(409)
    expect((await write('second/passports', { ...body, modelRevision: 1 })).status).toBe(409)
    const other = { ...product, itemReference: '100000002' }
    const otherGtin = (await (await write('brand/products', other)).json()).gtin
    const lot = { revision: 1, number: 'LOT/A+B', details: 'First run' }
    const lots = '/products/' + gtin + '/lots'
    expect((await write('second' + lots, lot)).status).toBe(409)
    expect((await write('brand' + lots, lot)).status).toBe(200)
    const item = { ...body, serial: 'SN/1%2', payload: { ...body.payload, name: 'Frame' }, modelRevision: 1, lot: lot.number }
    expect((await post({ ...item, itemReference: other.itemReference }, 'wrong-lot')).status).toBe(409)
    expect((await fetch(base + '/products/' + otherGtin + '/lots/' + encodeURIComponent(lot.number))).status).toBe(404)
    const result = await post(item)
    expect(result.status).toBe(200)
    const { passportId } = await result.json()
    expect(passportId).toBe('https://passports.example.com/01/' + gtin + '/21/SN%2F1%252')
    expect((await fetch(base + '/passports/' + encodeURIComponent(passportId))).status).toBe(200)
    session.brandIds = ['second']
    for (const path of ['/products', '/product-numbers', '/passports']) {
      expect((await fetch(base + '/brands/brand' + path)).status).toBe(403)
    }
    expect((await write('brand/products', product)).status).toBe(403)
    expect((await write('brand' + lots, lot)).status).toBe(403)
    expect((await post(item)).status).toBe(403)
    expect((await api.check()).status).toBe(403)
    for (const suffix of ['/10/LOT%2FA%2BB', '/21/SN%2F1%252']) {
      const path = '/01/' + gtin + suffix
      const result = await fetch(new URL(path, base), { redirect: 'manual' })
      expect(result.headers.get('location')).toBe('/passport' + path)
    }
    expect(await (await fetch(base + lots + '/' + encodeURIComponent(lot.number))).json()).toEqual({ gtin, ...lot })
  })

  it('restores drafts, published lots and immutable snapshots separately from local registration receipts', async () => {
    const { base, platform, post } = api
    const epcis = () => ({ storage: createMemoryEpcisStorage(), sources: [] })
    const save = async (itemReference: string, name: string, publish: boolean, expectedRevision?: number) =>
      (await fetch(base + '/brands/brand/products', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ itemReference, name, expectedRevision, publish }),
      })).json()
    const { gtin } = await save(body.itemReference, 'First', true)
    const draft = await save('100000002', 'Secret draft', false)
    const lot = { number: 'BATCH', revision: 1, details: 'May run' }
    await fetch(base + '/brands/brand/products/' + gtin + '/lots', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(lot),
    })
    const backup = (source = platform, passportIds?: string[]) => exportApplication({ platform: source, access: 'authorised-recovery', epcis: epcis(), passportIds })
    const verify = (pkg: Awaited<ReturnType<typeof backup>>) => verifyApplicationPackage({ manifestText: JSON.stringify(pkg.manifest), files: pkg.files }, { exporterKey: platform.wallet.identityKey, trustedBindingDigests: [] })
    const before = await verify(await backup())
    expect(before.journals).toEqual([])
    expect(before.products).toHaveLength(2)
    const empty = await openPlatform({ config: platform.config, mode: 'test', log: () => {} })
    try {
      const restore = (target = empty) => restoreApplication({ platform: target, epcis: epcis(), verified: before, rebuildIndex: false })
      const wrongNetwork = { ...platform.config, network: network === 'main' ? 'test' as const : 'main' as const }
      await expect(restore({ ...empty, config: wrongNetwork })).rejects.toMatchObject({ code: 'catalogue-scope' })
      expect(await empty.store.listProducts()).toEqual([])
      expect((await restore()).records.products.written).toBe(2)
      expect(await empty.store.listPassports()).toEqual([])
      expect((await empty.store.getProduct(gtin))?.lots).toEqual([lot])
    } finally { await empty.close() }
    const request = { ...body, payload: { ...body.payload, name: 'First' }, lot: lot.number, modelRevision: 1 }
    const { passportId } = await (await post(request, 'local-receipt')).json()
    await save(body.itemReference, 'Second', true, 1)
    await save(body.itemReference, 'Unpublished changes', false, 2)
    const selected = await verify(await backup(platform, [passportId]))
    expect(selected.products.map(p => p.gtin)).toEqual([gtin])
    const pack = await backup()
    const verified = await verify(pack)
    const files = (data: typeof pack) => [...data.files.values()].map(bytes => new TextDecoder().decode(bytes)).join('')
    expect(files(pack)).not.toMatch(/local-receipt|requestDigest|private notes/)
    const publicEvidence = await exportApplication({ platform, access: 'public-evidence', epcis: epcis() })
    expect(files(publicEvidence)).not.toMatch(/BATCH|Secret draft|Unpublished changes|local-receipt|May run|private notes/)
    expect([...publicEvidence.files.keys()].some(path => path.startsWith('application/products/'))).toBe(false)
    const damaged = new Map(pack.files)
    damaged.delete('application/products/' + draft.gtin + '.json')
    await expect(verify({ ...pack, files: damaged })).rejects.toThrow()
    const replacement = await openPlatform({ config: platform.config, mode: 'test', log: () => {} })
    try {
      const restore = (data = verified, target = replacement) => restoreApplication({ platform: target, epcis: epcis(), verified: data, rebuildIndex: false })
      expect((await restore()).records.products).toEqual({ written: 2, unchanged: 0 })
      expect((await restore()).outcome).toBe('unchanged')
      expect((await restore(verified, platform)).outcome).toBe('unchanged')
      expect((await api.check('local-receipt')).status).toBe(200)
      const restored = (await replacement.store.getPassport(passportId))!
      expect(restored.registration).toBeUndefined()
      expect(catalogueBinding(restored)).toEqual({ model: { gtin, name: 'First', description: '', revision: 1 }, lot: lot.number })
      expect(await replacement.store.getProduct(gtin)).toMatchObject({ name: 'Unpublished changes', published: { name: 'Second', revision: 2 }, lots: [lot] })
      expect(await replacement.store.getProduct(draft.gtin)).toEqual(draft)
      expect((await verify(await backup(replacement))).journals[0]?.catalogue).toEqual(restored.catalogue)
      await expect(restore(before)).rejects.toMatchObject({ code: 'reconciliation-required' })
      expect((await replacement.store.getProduct(gtin))?.revision).toBe(3)
    } finally { await replacement.close() }
  })

  it('recovers the original serial and private lot after a new publication overtakes a pending registration', async () => {
    const { base, platform, post, check } = api
    const products = base + '/brands/brand/products'
    const write = (url: string, data: unknown) => fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
    })
    const product = { itemReference: body.itemReference, name: 'First', publish: true }
    const { gtin } = await (await write(products, product)).json()
    const lot = { number: 'APR', details: 'April run', revision: 1 }
    expect((await write(products + '/' + gtin + '/lots', lot)).status).toBe(200)
    const send = vi.spyOn(platform.wallet.adapter, 'send').mockResolvedValueOnce('unanswered')
    const request = { ...body, payload: { ...body.payload, name: product.name }, lot: lot.number, modelRevision: 1 }
    const pending = await post(request)
    expect(pending.status).toBe(202)
    const receipt = await pending.json()
    const path = new URL(receipt.passportId).pathname
    expect((await fetch(new URL(path + '?linkType=gs1:dpp', base))).status).toBe(404)
    expect((await write(products, { ...product, expectedRevision: 1, name: 'Next' })).status).toBe(200)
    expect(await (await post(request)).json()).toEqual(receipt)
    expect((await post({ ...request, lot: undefined })).status).toBe(409)
    vi.spyOn(platform.wallet.adapter, 'observed').mockResolvedValue(true)
    expect(await (await check()).json()).toMatchObject({ txid: receipt.txid, status: 'dry-run' })
    expect(await (await post(request)).json()).toMatchObject({ payload: { name: 'First' }, states: [{ txid: receipt.txid }] })
    expect((await fetch(new URL(path, base), { redirect: 'manual' })).headers.get('location')).toBe('/passport' + path)
    expect(catalogueBinding((await platform.store.getPassport(receipt.passportId))!)).toMatchObject({ lot: lot.number, model: { revision: 1, gtin } })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('shares a single preparation when two submissions arrive together', async () => {
    const { platform, post } = api
    const build = vi.spyOn(platform.wallet.adapter, 'build')
    const send = vi.spyOn(platform.wallet.adapter, 'send')
    const replies = await Promise.all([post(body), post(body)])
    const [one, two] = await Promise.all(replies.map(reply => reply.json()))
    expect(one.passportId).toBe(two.passportId)
    expect(build).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
    expect(await platform.store.listPassports()).toHaveLength(1)
  })

  it('recovers a lost answer once, then updates, transfers and verifies the original passport', async () => {
    const { platform, post, check, session, brand } = api
    const { wallet, store, index, writer } = platform
    const build = vi.spyOn(wallet.adapter, 'build')
    const send = vi.spyOn(wallet.adapter, 'send').mockResolvedValueOnce('unanswered')
    const observed = vi.spyOn(wallet.adapter, 'observed')
    const initial = await post(body)
    expect(initial.status).toBe(202)
    const receipt = await initial.json()
    expect(receipt).toMatchObject({ operationId: 'test-key', itemReference: body.itemReference, network, status: 'pending', proven: false })
    expect(JSON.stringify(receipt)).not.toContain('private notes')
    const { passportId, txid } = receipt
    const path = new URL(passportId).pathname
    for (const candidate of [path, path.split('/21/')[0]]) {
      expect((await fetch(new URL(candidate, api.base), { redirect: 'manual' })).status).toBe(404)
    }
    const announced = vi.spyOn(index, 'announce')
    const sign = vi.spyOn(wallet.publisher, 'createSignature')
    expect((await check('test-key', 'second')).status).toBe(404)
    expect((await check('test-key', 'outside')).status).toBe(403)
    expect((await check('test-key', brandId, network === 'main' ? 'test' : 'main')).status).toBe(409)
    session.userId = 'another-member'
    expect((await check()).status).toBe(404)
    session.userId = 'author'
    expect(observed).not.toHaveBeenCalled()
    observed.mockRejectedValueOnce(new Error('timeout'))
    expect((await check()).status).toBe(202)
    expect((await check()).status).toBe(202)
    expect(await (await post(body)).json()).toEqual(receipt)
    expect((await post({ ...body, serial: 'OTHER' })).status).toBe(409)
    expect(await store.spentSince('')).toBe(0)
    observed.mockResolvedValue(true)
    const replies = await Promise.all([check(), check()])
    for (const reply of replies) {
      expect(reply.status).toBe(200)
      expect(reply.headers.get('cache-control')).toContain('no-store')
      expect(await reply.json()).toEqual({ ...receipt, status: 'dry-run' })
    }
    const record = (await store.getPassport(passportId))!
    expect(record.states).toHaveLength(1)
    expect(await store.listPassports()).toHaveLength(1)
    expect(await store.spentSince('')).toBe(Math.ceil(record.states[0]!.rawTx.length / 20) + 1)
    const replay = await post(Object.fromEntries(Object.entries(body).reverse()))
    expect(replay.status).toBe(200)
    const original = await replay.json()
    expect(original.states).toMatchObject([{ txid, op: 'ISSUE' }])
    expect(JSON.stringify(original)).not.toMatch(/registration|requestDigest|private notes/)
    const changed = await post({ ...body, ownerFields: { serviceNotes: 'changed' } })
    expect(changed.status).toBe(409)
    expect(await changed.json()).toMatchObject({ error: 'idempotency-conflict' })
    expect(build).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
    expect(announced).not.toHaveBeenCalled()
    expect(sign).not.toHaveBeenCalled()
    await runDuties({ store, index, writer })
    const next = await writer.update({ record, actor: brand, payload: { ...body.payload, careNote: 'updated' } })
    const { offer, claimCode } = await platform.custody.offer({ record: next.record, holder: brand, terms: { word: 'Passed on' } })
    await platform.custody.accept({ requestId: offer.requestId, claimCode })
    const reading = await platform.read(passportId)
    expect(reading.lineage.map(state => state.op)).toEqual(['ISSUE', 'UPDATE', 'TRANSFER'])
    for (const name of ['actorSignatures', 'publisherSignatures', 'linkage']) {
      expect(reading.checks.find(check => check.name === name)?.status).toBe('pass')
    }
    expect(await (await post(body)).json()).toMatchObject({ holder: original.holder, states: [{ op: 'ISSUE', txid }] })
  })

  it('recovers from the durable journal after the client drops its response, keeping proof separate', async () => {
    const { platform, post, check } = api
    const { wallet } = platform
    const realSend = wallet.adapter.send.bind(wallet.adapter)
    const send = vi.spyOn(wallet.adapter, 'send').mockImplementationOnce(async built => {
      await realSend(built)
      throw new Error('lost answer')
    })
    await (await post(body)).body?.cancel()
    await runDuties(platform)
    expect(await (await check()).json()).toMatchObject({ status: 'dry-run', proven: false })
    await runDuties(platform)
    expect(await (await check()).json()).toMatchObject({ status: 'dry-run', proven: true })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('leaves older ambiguous registrations for explicit checks or operator review', async () => {
    const { platform, post, check } = api
    const send = vi.spyOn(platform.wallet.adapter, 'send').mockResolvedValueOnce('unanswered')
    expect((await post(body)).status).toBe(202)
    const observed = vi.spyOn(platform.wallet.adapter, 'observed').mockResolvedValue(true)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000)
    await runDuties(platform)
    clock.mockRestore()
    expect(observed).not.toHaveBeenCalled()
    expect(await (await check()).json()).toMatchObject({ status: 'dry-run' })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('distinguishes invalid preparation and an explicit refusal from an ambiguous send', async () => {
    const { platform, post, check } = api
    const send = vi.spyOn(platform.wallet.adapter, 'send').mockResolvedValueOnce('refused')
    expect(await (await post({ ...body, payload: {} })).json()).toMatchObject({ error: 'payload-invalid' })
    expect(send).not.toHaveBeenCalled()
    expect(await (await post(body)).json()).toMatchObject({ error: 'network-refused' })
    expect((await check()).status).toBe(404)
    expect(await platform.store.listPassports()).toHaveLength(0)
  })

  it.each(['eu-battery@2', 'eu-textile@2'])('validates %s and keeps restricted fields out of the public result', async profile => {
    const { platform, post } = api
    const { config, profiles } = platform
    const [example] = sectorExamples(profiles.get(profile)!, { host: config.passportHost, prefix: config.gs1Prefix })
    const { product, itemReference, serial, passportId } = example!
    const saved = await fetch(api.base + '/brands/brand/products', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ itemReference, name: 'Sector product', publish: true }),
    })
    expect(saved.status).toBe(200)
    const request = { profile, product, itemReference, serial, modelRevision: 1 }
    expect((await post({ ...request, product: undefined })).status).toBe(400)
    expect((await post({ ...request, product: {} })).status).toBe(409)
    const issued = await post(request)
    expect(issued.status).toBe(200)
    const restricted = profile === 'eu-battery@2' ? 'eubat:hasBatteryState' : 'eutex:hasWaterUsage'
    expect(product).toHaveProperty(restricted)
    expect(await issued.text()).not.toContain(restricted)
    expect((await platform.store.getPassport(passportId))?.registration?.model).toMatchObject({ revision: 1, name: 'Sector product' })
    const reading = await platform.read(passportId)
    expect(reading.payloadChecks[0]?.publicView?.status).toBe('pass')
    expect(reading.product?.publicProduct).not.toHaveProperty(restricted)
    const authorised = await fetch(api.base + '/passports/' + encodeURIComponent(passportId) + '/authorised-view', { method: 'POST' })
    expect(await authorised.json()).toMatchObject({ restrictedProduct: { [restricted]: product[restricted] } })
    expect((await post({ ...request, product: { ...product, [restricted]: null } })).status).toBe(409)
  })
})

it.each(['main', 'test'] as const)('isolates simultaneous deployments starting with %s, even for identical serials and keys', async first => {
  const other = first === 'test' ? 'main' : 'test'
  const a = await deployment(first)
  const b = await deployment(other)
  try {
    const sendA = vi.spyOn(a.platform.wallet.adapter, 'send').mockResolvedValueOnce('unanswered')
    const sendB = vi.spyOn(b.platform.wallet.adapter, 'send')
    expect((await a.post(body, 'test-key', other)).status).toBe(409)
    expect(sendA).not.toHaveBeenCalled()
    const [pending, completed] = await Promise.all([a.post(body), b.post(body)])
    expect(pending.status).toBe(202)
    expect(completed.status).toBe(200)
    expect(await (await b.check()).json()).toMatchObject({ network: other, status: 'dry-run' })
    expect(await (await a.check()).json()).toMatchObject({ network: first, status: 'pending' })
    expect(sendA).toHaveBeenCalledTimes(1)
    expect(sendB).toHaveBeenCalledTimes(1)
  } finally {
    await Promise.all([a.close(), b.close()])
  }
})

it('rejects overlapping, malformed and example allocations in the operator configuration', () => {
  for (const values of [
    { a: { companyPrefix: '0761234' }, b: { gtins: ['0761234000012'] } },
    { a: { gtins: ['0761234000012'] }, b: { companyPrefix: '0761234' } },
    { a: { gtins: ['0761234000012'] }, b: { gtins: ['00761234000012'] } },
    { a: { gtins: ['00000000'] } }, { a: { gtins: ['09520000000005'] } },
    { a: { gtins: [GS1_EXAMPLE_GTIN_14] } }, { a: { companyPrefix: '9521234' } },
  ]) expect(() => loadConfig({ GS1_BRAND_ALLOCATIONS: JSON.stringify(values) })).toThrow()
})
