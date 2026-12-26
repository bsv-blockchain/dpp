// Render the public routes with the responses their hooks have loaded. Effects
// do not run during static rendering, so capture the QR input and test the
// actual encoder independently of the network and the browser's canvas.
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { toDataURL } from 'qrcode'
import { TooltipProvider } from '@/components/ui/tooltip'
import { identifierImage } from '@/components/identifier-code'
import { demoReference, mintIdentity } from '@/lib/bound/identity'
import { PublicLot, PublicPassport, PublicProduct } from '@/pages/public-passport'

const host = 'labels.example.org'
const gtin = '09520000000011'
const path = '/01/' + gtin
const responses: unknown[] = []
vi.mock('@/lib/session', () => ({
  useHealth: () => ({ health: { identifiers: { host } }, loading: false }),
  useAccount: () => ({ signedIn: false }),
}))
vi.mock('@/lib/use-load', () => ({ useLoad: () => ({ data: responses.shift(), loading: false }) }))
vi.mock('@/components/identifier-code', async importOriginal => ({
  ...await importOriginal<typeof import('@/components/identifier-code')>(),
  IdentifierCode: ({ identifier }: { identifier: string }) => <code>{identifier}</code>,
}))

afterEach(() => {
  responses.length = 0
  vi.restoreAllMocks()
})

function page(suffix = '') {
  return renderToStaticMarkup(<MemoryRouter initialEntries={['/passport' + path + suffix + '?source=scan']}>
    <TooltipProvider><Routes>
      <Route path="/passport/01/:gtin" element={<PublicProduct />} />
      <Route path="/passport/01/:gtin/10/:lot" element={<PublicLot />} />
      <Route path="/passport/01/:gtin/21/:serial" element={<PublicPassport />} />
    </Routes></TooltipProvider>
  </MemoryRouter>)
}

it('prints only the published revision on the product page and labels fallback as product information', () => {
  responses.push({
    'gs1:gtin': gtin, 'gs1:productName': 'City & Country', 'gs1:productDescription': '<b>Frame</b>', 'schema:version': 3,
    serials: ['SECRET-UNIT'], brandId: 'Hidden brand', holder: 'Private party', name: 'Draft title', lots: ['Private lot'],
  })
  const html = page()
  expect(html).toContain('City &amp; Country')
  expect(html).toContain('&lt;b&gt;Frame&lt;/b&gt;')
  expect(html).toContain('Product version 3')
  expect(html).toContain('cannot confirm an individual serial or lot')
  expect(html).toContain('<code>https://' + host + path + '</code>')
  expect(html).not.toMatch(/SECRET-UNIT|Hidden brand|Private party|Draft title|Private lot/)
  expect(page()).not.toContain('<code>https://')
})

it('keeps the published lot revision and its encoded QR path separate from membership', () => {
  responses.push({ gtin, number: 'RUN/1', details: 'May run', revision: 1, members: ['SECRET-UNIT'] })
  const html = page('/10/RUN%2F1')
  expect(html).toContain('May run')
  expect(html).toContain('Product version 1')
  expect(html).toContain('<code>https://' + host + path + '/10/RUN%2F1</code>')
  expect(html).not.toContain('SECRET-UNIT')
  expect(page('/10/UNKNOWN')).not.toContain('<code>https://')
})

it('says a page is a demonstration before anything else on it, links included', () => {
  const first = (html: string) => {
    const notice = html.indexOf('demonstration')
    expect(notice).toBeGreaterThan(-1)
    for (const later of ['<h1', '<a ', '<button']) expect(html.indexOf(later)).toBeGreaterThan(notice)
  }
  responses.push({ 'gs1:gtin': gtin, 'gs1:productName': 'City bag', 'gs1:productDescription': '', 'schema:version': 1 })
  first(page())
  responses.push({ gtin, number: 'RUN-1', details: '', revision: 1 })
  first(page('/10/RUN-1'))
  responses.push(undefined, {
    passportId: 'https://' + host + path + '/21/SN-1', profile: 'general@2', status: 'active', demonstration: true,
    payload: { notice: 'This demonstration record describes no real product.', name: 'City bag' },
    states: [{ op: 'ISSUE', network: 'dry-run', timestamp: '2026-12-01T00:00:00Z', txid: '00'.repeat(32) }],
  })
  first(page('/21/SN-1'))
})

it('uses the issued values and the exact serial address even when the product is newer', () => {
  const identifier = 'https://' + host + path + '/21/SN-1'
  responses.push(undefined, {
    passportId: identifier, profile: 'general@2', status: 'active', demonstration: true,
    payload: { name: 'First edition', serialNumber: 'SN-1' },
    states: [{ op: 'ISSUE', network: 'dry-run', timestamp: '2026-12-01T00:00:00Z', txid: '00'.repeat(32) }],
  })
  const html = page('/21/SN-1')
  expect(html).toContain('First edition')
  expect(html).toContain('href="/passport' + path + '"')
  expect(html).toContain('<code>' + identifier + '</code>')
})

it('never prints a code for an unknown serial', () => {
  const html = page('/21/UNKNOWN')
  expect(html).toContain('Passport unavailable')
  expect(html).not.toContain('<code>https://')
})

it.each(['', '/10/RUN%2F1', '/21/SN-1'])('encodes the Digital Link itself for %s', async suffix => {
  const id = 'https://' + host + path + suffix
  const image = await identifierImage(id)
  expect(image).toMatch(/^data:image\/png;base64,/)
  expect(image).toBe(await toDataURL(id, { width: 384, margin: 4 }))
})

it('starts each editable example with fresh digits and refuses non-demo defaults', () => {
  vi.spyOn(crypto, 'getRandomValues').mockImplementationOnce(buffer => {
    ;(buffer as Uint32Array)[0] = 17
    return buffer
  })
  expect(demoReference('952')).toBe('000000017')
  const identity = mintIdentity({ host, prefix: '952' }, demoReference('952'), 'ITEM')
  expect(identity).toMatchObject({ ok: true, gtin: expect.stringMatching(/^0952\d{10}$/) })
  expect(() => demoReference('4012345')).toThrow()
  expect(() => demoReference('952123456789')).toThrow()
})

it.each([
  ['952', 1_000_000_000, 999_999_999, '999999999'],
  ['95212345678', 10, 0, '0'],
] as const)('redraws out-of-range samples for prefix %s', (prefix, discarded, accepted, expected) => {
  const random = vi.spyOn(crypto, 'getRandomValues')
    .mockReturnValueOnce(Uint32Array.of(discarded))
    .mockReturnValueOnce(Uint32Array.of(accepted))
  expect(demoReference(prefix)).toBe(expected)
  expect(random).toHaveBeenCalledTimes(2)
})
