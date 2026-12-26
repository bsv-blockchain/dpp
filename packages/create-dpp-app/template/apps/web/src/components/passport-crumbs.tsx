// The breadcrumb trail every page about one passport shares: the passports of
// its brand, then the passport by what it is called.
import type { Crumb } from '@/components/page'
import { passportRef, type PassportView } from '@/lib/api'
import { useBrands } from '@/lib/brands'
import { brandPathOf } from '@/lib/products'
import { productNameOf, serialTitleOf } from '@/lib/reading'

/** What a member's pages call a passport: the product's name, or its serial when it has none. */
export const passportTitleOf = (passportId: string, view: PassportView | undefined): string => productNameOf(view?.payload) ?? serialTitleOf(passportId)

/** Where a passport's own page is, at a tab when one is named. */
export const passportPathOf = (passportId: string, tab?: string): string => `/passports/${passportRef(passportId)}${tab == null ? '' : `?tab=${tab}`}`

/** The trail to a passport's page, or through it to a page beneath it when `last` names one. */
export function usePassportCrumbs(passportId: string, view: PassportView | undefined, last?: string): Crumb[] {
  const brands = useBrands()
  // The list of a brand is for its members. Anyone else is led to their own passports.
  const list = brands.data?.some((brand) => brand.id === view?.brandId) && view != null ? brandPathOf(view.brandId) : '/passports'
  const title = passportTitleOf(passportId, view)
  return [{ label: 'Passports', to: list }, ...(last == null ? [{ label: title }] : [{ label: title, to: passportPathOf(passportId) }, { label: last }])]
}
