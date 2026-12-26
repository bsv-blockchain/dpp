import { DevNote } from '@/components/developer'
import { ProductList } from '@/components/products'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { FilePlus2, Plus } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { DemoTag, EmptyState, ErrorNotice, Loading, StatusBadge, Time } from '@/components/bits'
import { RowList, RowLink } from '@/components/row-list'
import { Page } from '@/components/page'
import { PageTab, usePageTab } from '@/components/page-tabs'
import { passportPathOf, passportTitleOf } from '@/components/passport-crumbs'
import { Skeleton } from '@/components/ui/skeleton'
import { TabsContent } from '@/components/ui/tabs'
import { RequireAccount } from '@/components/layout'
import { api } from '@/lib/api'
import { useBrandName } from '@/lib/brands'
import { parseIdentifier } from '@/lib/format'
import { issuePathOf } from '@/lib/products'
import { useLoad } from '@/lib/use-load'

const TABS = ['passports', 'products'] as const

export function Brand() {
  const { brandId } = useParams()
  return (
    <RequireAccount>
      <BrandPage key={brandId} />
      <DevNote
        page="apps/web/src/pages/brand.tsx"
        title="Two lists, one page"
        summary="Each tab reads its own list. A passport can come from a product, or be issued on its own."
        files={[
          ['apps/web/src/components/products.tsx', 'The Products tab'],
          ['apps/web/src/pages/product.tsx', 'One product’s own page'],
        ]}
        routes={['GET /api/brands/:brandId/passports', 'GET /api/brands/:brandId/products']}
        refs={['identifiers', 'api']}
      />
    </RequireAccount>
  )
}

function BrandPage() {
  const { brandId = '' } = useParams()
  const [tab, setTab] = usePageTab(TABS)
  const passports = useLoad(() => api.brandPassports(brandId), [brandId])
  const products = useLoad(() => api.products(brandId), [brandId])
  const brand = useBrandName(brandId)
  const name = brand.name ?? <Skeleton className="inline-block h-[1em] w-40 align-middle" />
  const [query, setQuery] = useState('')
  const issuePath = issuePathOf(brandId)
  const addPath = `/brands/${encodeURIComponent(brandId)}/products/new`
  // Newest first: the passport just issued is the one a member comes back for.
  const list = passports.data == null ? [] : [...passports.data].sort((a, b) => b.createdAt.localeCompare(a.createdAt))

  const matches = list.filter(passport => {
    const item = parseIdentifier(passport.passportId)
    return [passportTitleOf(passport.passportId, passport), item?.serial, item?.gtin].some(value => value?.toLowerCase().includes(query.trim().toLowerCase()))
  })
  return (
    <Page
      title={name}
      documentTitle={brand.name}
      crumbs={[{ label: 'Brands', to: '/brands' }, { label: name }]}
      description={tab === 'passports' ? 'One passport per item. Open one to update it, transfer it or retire it.' : 'A product holds what every item of it shares. Publish one, then issue a passport for each item.'}
      tabs={{
        value: tab,
        onValueChange: setTab,
        list: (
          <>
            <PageTab value="passports" count={list.length === 0 ? undefined : list.length}>
              Passports
            </PageTab>
            <PageTab value="products" count={products.data?.length ? products.data.length : undefined}>
              Products
            </PageTab>
          </>
        ),
      }}
      // Each tab has one main action. While its list is empty the action is in the empty list instead, so it is never on the page twice.
      actions={
        (tab === 'passports' ? list : products.data ?? []).length === 0 ? undefined : (
          <Button asChild>
            <Link to={tab === 'passports' ? issuePath : addPath}>
              <Plus aria-hidden />
              {tab === 'passports' ? 'Issue a passport' : 'Add product'}
            </Link>
          </Button>
        )
      }
    >
      <TabsContent value="products">
        <ProductList brandId={brandId} products={products} addPath={addPath} />
      </TabsContent>
      <TabsContent value="passports">
        {passports.loading ? (
          <Loading what="Loading the passports" shape="table" />
        ) : passports.error != null || passports.data == null ? (
          <ErrorNotice
            error={passports.error ?? new Error('no answer')}
            title="The passports could not be loaded"
            action={
              <>
                <Button variant="outline" size="sm" onClick={passports.reload}>
                  Try again
                </Button>
                <Button asChild variant="outline" size="sm">
                  <Link to="/brands">Back to your brands</Link>
                </Button>
              </>
            }
          />
        ) : list.length === 0 ? (
          <EmptyState
            icon={FilePlus2}
            title="No passports yet"
            action={
              <Button asChild>
                <Link to={issuePath}>Issue a passport</Link>
              </Button>
            }
          >
            One passport per item: two bags of the same model get one each.
          </EmptyState>
        ) : (
          <div className="space-y-3">
            <label htmlFor="search-passports" className="type-label">Search by product name, serial or GTIN</label>
            <div className="flex max-w-xl gap-2">
              <Input type="search" id="search-passports" value={query} onChange={event => setQuery(event.target.value)} />
              {query && <Button variant="outline" onClick={() => { setQuery(''); document.getElementById('search-passports')?.focus() }}>Clear</Button>}
            </div>
            <p className="type-meta text-muted-foreground" role="status">
              {matches.length ? `${matches.length} of ${list.length} shown, newest first.` : 'No matching passports. Try a shorter search or clear it to see all items.'}
            </p>
            {matches.length > 0 && <RowList>
              {matches.map((passport) => {
                const ident = parseIdentifier(passport.passportId)
                return (
                  <RowLink
                    key={passport.passportId}
                    profile={passport.profile}
                    to={passportPathOf(passport.passportId)}
                    title={passportTitleOf(passport.passportId, passport)}
                    sub={ident == null ? passport.passportId : `Serial ${ident.serial} · GTIN ${ident.gtin}`}
                    detail={
                      <>
                        <span className="font-mono text-xs">{passport.profile}</span>
                        {passport.model && <span className="text-xs">Product version {passport.model.revision}</span>}
                        {passport.lot && <span className="text-xs">Lot {passport.lot}</span>}
                        <span>
                          {passport.journal.states} {passport.journal.states === 1 ? 'entry' : 'entries'}, {passport.journal.proven} proven
                        </span>
                      </>
                    }
                    tags={
                      <>
                        <StatusBadge status={passport.status} />
                        {passport.demonstration ? <DemoTag /> : null}
                      </>
                    }
                    aside={<Time iso={passport.createdAt} date />}
                  />
                )
              })}
            </RowList>}
          </div>
        )}
      </TabsContent>
    </Page>
  )
}
