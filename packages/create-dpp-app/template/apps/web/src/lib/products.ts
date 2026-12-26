// A brand's products: where their pages are, what state one is in, and the
// product number (GTIN) a form is about to save. The API checks every number
// again and has the last word on it.
import { api, type ProductRecord } from './api'
import { gs1CheckDigit } from './bound/identity'
import { sectionOf } from './site'
import { useLoad } from './use-load'

/** A brand's passports, or its products. */
export const brandPathOf = (brandId: string, section?: 'passports' | 'products'): string => `/brands/${encodeURIComponent(brandId)}${section === 'products' ? '/products' : ''}`

/** Where choosing a brand leads: the same list of the other brand. From anywhere else, its passports. */
export const switchPathOf = (brandId: string, pathname: string): string => brandPathOf(brandId, sectionOf(pathname) === 'products' ? 'products' : 'passports')

/** A product's own page, or a page beneath it. */
export const productPathOf = (brandId: string, gtin: string, page?: 'edit' | 'lots/new'): string => `/brands/${encodeURIComponent(brandId)}/products/${encodeURIComponent(gtin)}${page == null ? '' : `/${page}`}`

/** The form that issues a passport for one item of a published product. */
export const issuePathOf = (brandId: string, gtin?: string): string => `/brands/${encodeURIComponent(brandId)}/new${gtin == null ? '' : `?product=${encodeURIComponent(gtin)}`}`

/** The public page of a product, or of one of its lots. */
export const publicProductPathOf = (gtin: string, lot?: string): string => `/passport/01/${encodeURIComponent(gtin)}${lot == null ? '' : `/10/${encodeURIComponent(lot)}`}`

export const isDemonstrationGtin = (gtin: string): boolean => gtin.slice(1, 4) === '952'

/** `draft` has never been public. `changed` is public, with a later edit that is not. */
export type ProductState = 'draft' | 'published' | 'changed'

export const productStateOf = (product: Pick<ProductRecord, 'revision' | 'published'>): ProductState => (product.published == null ? 'draft' : product.published.revision === product.revision ? 'published' : 'changed')

export type ProductNumber = { gtin: string } | { problem: string }

/** The product number made of the prefix, the reference and its check digit. */
export function numberFromReference(prefix: string, reference: string): ProductNumber {
  const digits = 12 - prefix.length
  if (!/^\d+$/.test(reference) || reference.length !== digits) return { problem: `Enter ${digits} digits. Keep any leading zeroes.` }
  const body = `0${prefix}${reference}`
  return { gtin: body + gs1CheckDigit(body) }
}

/** A product number the brand already has, written out in full. The check digit catches a mistyped one before it is saved. */
export function numberFromGtin(entered: string): ProductNumber {
  if (!/^(\d{8}|\d{12,14})$/.test(entered)) return { problem: 'Enter the 8, 12, 13 or 14 digits of the GTIN.' }
  const gtin = entered.padStart(14, '0')
  if (gs1CheckDigit(gtin.slice(0, 13)) !== gtin[13]) return { problem: 'The last digit does not match the others. Check the number for a typing mistake.' }
  return { gtin }
}

/** One product of a brand. `missing` says the brand has none under that number. */
export function useProduct(brandId: string, gtin: string) {
  const products = useLoad(() => api.products(brandId), [brandId])
  const product = products.data?.find((entry) => entry.gtin === gtin)
  return { product, missing: products.data != null && product == null, loading: products.loading, error: products.error, reload: products.reload }
}
