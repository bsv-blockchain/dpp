// The breadcrumb trail the pages about one product share: Brands, the brand
// by its name, its products, then the product.
import { Skeleton } from '@/components/ui/skeleton'
import type { Crumb } from '@/components/page'
import type { ProductRecord } from '@/lib/api'
import { useBrandName } from '@/lib/brands'
import { brandPathOf, productPathOf } from '@/lib/products'

/** The trail to a product's page, or through it to a page beneath it when `last` names one. With no product it leads from the list. */
export function useProductCrumbs(brandId: string, product: ProductRecord | undefined, last?: string): Crumb[] {
  const brand = useBrandName(brandId)
  return [
    { label: 'Brands', to: '/brands' },
    { label: brand.name ?? <Skeleton className="inline-block h-[1em] w-28 align-middle" />, to: brandPathOf(brandId) },
    { label: 'Products', to: brandPathOf(brandId, 'products') },
    ...(product == null ? [] : [{ label: product.name, to: productPathOf(brandId, product.gtin) }]),
    ...(last == null ? [] : [{ label: last }]),
  ]
}
