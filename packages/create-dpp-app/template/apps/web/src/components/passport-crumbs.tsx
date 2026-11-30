// The breadcrumb trail every page about one passport shares: Brands, the
// brand by its name, then the passport by what it is called.
import { Skeleton } from '@/components/ui/skeleton'
import type { Crumb } from '@/components/page'
import { passportRef, type PassportView } from '@/lib/api'
import { useBrandName } from '@/lib/brands'
import { productNameOf, serialTitleOf } from '@/lib/reading'

/** What a member's pages call a passport: the product's name, or its serial when it has none. */
export const passportTitleOf = (passportId: string, view: PassportView | undefined): string => productNameOf(view?.payload) ?? serialTitleOf(passportId)

/** Where a passport's own page is, at a tab when one is named. */
export const passportPathOf = (passportId: string, tab?: string): string => `/passports/${passportRef(passportId)}${tab == null ? '' : `?tab=${tab}`}`

/** The trail to a passport's page, or through it to a page beneath it when `last` names one. */
export function usePassportCrumbs(passportId: string, view: PassportView | undefined, last?: string): Crumb[] {
  const brand = useBrandName(view?.brandId)
  const title = passportTitleOf(passportId, view)
  return [
    { label: 'Brands', to: '/brands' },
    ...(view == null ? [] : [{ label: brand.name ?? <Skeleton className="inline-block h-[1em] w-28 align-middle" />, to: `/brands/${encodeURIComponent(view.brandId)}` }]),
    ...(last == null ? [{ label: title }] : [{ label: title, to: passportPathOf(passportId) }, { label: last }]),
  ]
}
