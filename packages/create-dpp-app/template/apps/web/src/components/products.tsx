// A brand's products as a list, for the Products tab of its page. Each row
// leads to the product's own page, where it is edited, published and given
// its lots.
import { Boxes } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { DemoTag, EmptyState, ErrorNotice, Loading, StatusBadge } from '@/components/bits'
import { RowLink, RowList } from '@/components/row-list'
import type { ProductRecord } from '@/lib/api'
import { isDemonstrationGtin, productPathOf, productStateOf } from '@/lib/products'
import type { Loaded } from '@/lib/use-load'

export function ProductList({ brandId, products, addPath }: { brandId: string; products: Loaded<ProductRecord[]>; addPath: string }) {
  if (products.loading && products.data == null) return <Loading what="Loading the products" shape="table" />
  if (products.error != null || products.data == null) {
    return (
      <ErrorNotice
        error={products.error ?? new Error('no answer')}
        title="The products could not be loaded"
        action={
          <Button variant="outline" size="sm" onClick={products.reload}>
            Try again
          </Button>
        }
      />
    )
  }
  if (products.data.length === 0) {
    return (
      <EmptyState
        icon={Boxes}
        title="No products yet"
        action={
          <Button asChild>
            <Link to={addPath}>Add product</Link>
          </Button>
        }
      >
        Add a product to reuse its name and number for every item you make. You can also issue a passport without one.
      </EmptyState>
    )
  }
  return (
    <RowList>
      {products.data.map((product) => (
        <RowLink
          key={product.gtin}
          icon={Boxes}
          to={productPathOf(brandId, product.gtin)}
          title={product.name}
          sub={`GTIN ${product.gtin}`}
          detail={
            <>
              <span>{product.published == null ? 'Not public yet' : `Version ${product.published.revision} is public`}</span>
              {product.lots?.length ? <span>{product.lots.length === 1 ? '1 lot' : `${product.lots.length} lots`}</span> : null}
            </>
          }
          tags={
            <>
              <StatusBadge status={productStateOf(product)} family="product" />
              {isDemonstrationGtin(product.gtin) ? <DemoTag /> : null}
            </>
          }
        />
      ))}
    </RowList>
  )
}
