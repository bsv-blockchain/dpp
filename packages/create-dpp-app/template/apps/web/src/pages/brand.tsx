import { Products } from '@/components/products'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { FilePlus2, Plus } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { DemoTag, EmptyState, ErrorNotice, Loading, StatusBadge, Time } from '@/components/bits'
import { RowList, RowLink } from '@/components/row-list'
import { Page } from '@/components/page'
import { passportPathOf, passportTitleOf } from '@/components/passport-crumbs'
import { Skeleton } from '@/components/ui/skeleton'
import { RequireAccount } from '@/components/layout'
import { api } from '@/lib/api'
import { useBrandName } from '@/lib/brands'
import { parseIdentifier } from '@/lib/format'
import { useLoad } from '@/lib/use-load'

export function Brand() {
  const { brandId } = useParams()
  return (
    <RequireAccount>
      <BrandPage key={brandId} />
    </RequireAccount>
  )
}

function BrandPage() {
  const { brandId = '' } = useParams()
  const passports = useLoad(() => api.brandPassports(brandId), [brandId])
  const brand = useBrandName(brandId)
  const name = brand.name ?? <Skeleton className="inline-block h-[1em] w-40 align-middle" />
  const [query, setQuery] = useState('')
  const issuePath = `/brands/${encodeURIComponent(brandId)}/new`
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
      description="One passport per item. Open one to update it, transfer it or retire it."
      actions={
        <Button asChild>
          <Link to={issuePath}>
            <Plus aria-hidden />
            Issue a passport
          </Link>
        </Button>
      }
    >
      <Products brandId={brandId} />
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
            <Button asChild size="sm">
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
    </Page>
  )
}
