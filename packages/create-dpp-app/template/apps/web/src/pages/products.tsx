// A brand's products as a list. Each row leads to the product's own page,
// where it is edited, published and given its lots.
import { Boxes, Plus } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { DemoTag, EmptyState, ErrorNotice, Loading, StatusBadge } from '@/components/bits'
import { BrandName } from '@/components/brand-switcher'
import { DevNote } from '@/components/developer'
import { RequireAccount } from '@/components/layout'
import { Page } from '@/components/page'
import { RowLink, RowList } from '@/components/row-list'
import { api, type ProductRecord } from '@/lib/api'
import { brandPathOf, isDemonstrationGtin, productPathOf, productStateOf } from '@/lib/products'
import { useLoad, type Loaded } from '@/lib/use-load'

export function Products() {
  const { brandId = '' } = useParams()
  return (
    <RequireAccount>
      <ProductsPage key={brandId} brandId={brandId} />
      <DevNote
        page="apps/web/src/pages/products.tsx"
        title="A product is optional"
        summary="A passport can come from a product, or be issued on its own."
        files={[
          ['apps/web/src/pages/product.tsx', 'One product’s own page'],
          ['apps/web/src/lib/products.ts', 'Its addresses and its product number'],
        ]}
        routes={['GET /api/brands/:brandId/products']}
        refs={['identifiers', 'api']}
      />
    </RequireAccount>
  )
}

function ProductsPage({ brandId }: { brandId: string }) {
  const products = useLoad(() => api.products(brandId), [brandId])
  const addPath = `${brandPathOf(brandId, 'products')}/new`
  return (
    <Page
      title="Products"
      description={<>The products of <BrandName brandId={brandId} />. Each holds what every item of it shares. Publish one, then issue a passport for each item.</>}
      // While the list is empty the action is in the empty list instead, so it is never on the page twice.
      actions={
        products.data?.length ? (
          <Button asChild>
            <Link to={addPath}>
              <Plus aria-hidden />
              Add product
            </Link>
          </Button>
        ) : undefined
      }
    >
      <ProductList brandId={brandId} products={products} addPath={addPath} />
    </Page>
  )
}

function ProductList({ brandId, products, addPath }: { brandId: string; products: Loaded<ProductRecord[]>; addPath: string }) {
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
