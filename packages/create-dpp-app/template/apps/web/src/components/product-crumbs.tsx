// The breadcrumb trail the pages about one product share: the brand's
// products, then the product.
import type { Crumb } from '@/components/page'
import type { ProductRecord } from '@/lib/api'
import { brandPathOf, productPathOf } from '@/lib/products'

/** The trail to a product's page, or through it to a page beneath it when `last` names one. With no product it leads from the list. */
export const productCrumbsOf = (brandId: string, product: ProductRecord | undefined, last?: string): Crumb[] => [
  { label: 'Products', to: brandPathOf(brandId, 'products') },
  ...(product == null ? [] : [{ label: product.name, to: productPathOf(brandId, product.gtin) }]),
  ...(last == null ? [] : [{ label: last }]),
]
