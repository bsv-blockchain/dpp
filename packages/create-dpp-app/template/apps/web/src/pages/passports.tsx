import { useState } from 'react'
import { FilePlus2, Plus } from 'lucide-react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DemoTag, EmptyState, ErrorNotice, Field, Loading, StatusBadge, Time } from '@/components/bits'
import { BrandName } from '@/components/brand-switcher'
import { DevNote } from '@/components/developer'
import { RequireAccount } from '@/components/layout'
import { Page } from '@/components/page'
import { passportPathOf, passportTitleOf } from '@/components/passport-crumbs'
import { RowList, RowLink } from '@/components/row-list'
import { api } from '@/lib/api'
import { parseIdentifier } from '@/lib/format'
import { brandPathOf, issuePathOf } from '@/lib/products'
import { useLoad } from '@/lib/use-load'

/** The passports a brand has issued. */
export function Passports() {
  const { brandId = '' } = useParams()
  const [params] = useSearchParams()
  // Products were a tab of this page once, and a link to that tab still leads to them.
  if (params.get('tab') === 'products') return <Navigate replace to={brandPathOf(brandId, 'products')} />
  return (
    <RequireAccount>
      <PassportsPage key={brandId} brandId={brandId} />
      <DevNote
        page="apps/web/src/pages/passports.tsx"
        title="One brand at a time"
        summary="The menu leads to the brand opened last. With several, the switcher beside the logo changes it."
        files={[
          ['apps/web/src/pages/passport.tsx', 'One passport’s own page'],
          ['apps/web/src/components/brand-switcher.tsx', 'The brand switcher'],
        ]}
        routes={['GET /api/brands/:brandId/passports']}
        refs={['identifiers', 'api']}
      />
    </RequireAccount>
  )
}

function PassportsPage({ brandId }: { brandId: string }) {
  const passports = useLoad(() => api.brandPassports(brandId), [brandId])
  const [query, setQuery] = useState('')
  const issuePath = issuePathOf(brandId)
  // Newest first: the passport just issued is the one a member comes back for.
  const list = passports.data == null ? [] : [...passports.data].sort((a, b) => b.createdAt.localeCompare(a.createdAt))

  const matches = list.filter(passport => {
    const item = parseIdentifier(passport.passportId)
    return [passportTitleOf(passport.passportId, passport), item?.serial, item?.gtin].some(value => value?.toLowerCase().includes(query.trim().toLowerCase()))
  })
  return (
    <Page
      title="Passports"
      description={<>Issued by <BrandName brandId={brandId} />, one for each item. Open one to update it, transfer it or retire it.</>}
      // While the list is empty the action is in the empty list instead, so it is never on the page twice.
      actions={
        list.length === 0 ? undefined : (
          <Button asChild>
            <Link to={issuePath}>
              <Plus aria-hidden />
              Issue a passport
            </Link>
          </Button>
        )
      }
    >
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
                <Link to="/brands">See your brands</Link>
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
          <Field label="Search by product name, serial or GTIN" htmlFor="search-passports" className="max-w-xl">
            <div className="flex gap-2">
              <Input type="search" id="search-passports" value={query} onChange={event => setQuery(event.target.value)} />
              {query && <Button variant="outline" onClick={() => { setQuery(''); document.getElementById('search-passports')?.focus() }}>Clear</Button>}
            </div>
          </Field>
          <p className="text-sm text-muted-foreground" role="status">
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
