// The public pages, where the resolver sends a browser that asked for an
// identifier: /passport/01/<gtin>/21/<serial> for an item's passport, and
// /passport/01/<gtin> for the product. The identifier is the platform's
// passport host plus the path after /passport, which is what the brand
// minted; in development the API's host may differ from the Vite origin, so
// the host comes from /api/health before the origin is assumed.
import { IdentifierCode } from '@/components/identifier-code'
import { api, isNotFound } from '@/lib/api'
import { useLoad } from '@/lib/use-load'
import { Link, useLocation, useParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Copyable, ErrorNotice, Loading, Mono, Notice, Section } from '@/components/bits'
import { Page } from '@/components/page'
import { DevNote, ReadMore } from '@/components/guide'
import { ReadPassport } from '@/components/read-passport'
import { VerifyForm } from '@/components/verify-form'
import { PAGE_PREFIX } from '@/lib/format'
import { useHealth } from '@/lib/session'

/** The identifier a public page is about: the passport host, or this origin when the API has not said, and the page's path without its prefix. */
function useIdentifier(): { identifier: string; loading: boolean; error: unknown } {
  const { health, loading, error } = useHealth()
  const location = useLocation()
  const host = health?.identifiers.host
  const path = location.pathname.slice(PAGE_PREFIX.length).replace(/\/$/, '')
  return { identifier: host == null || host === '' ? `${window.location.origin}${path}` : `https://${host}${path}`, loading, error }
}

export function PublicLot() {
  const { gtin = '', lot = '' } = useParams()
  const { identifier, loading, error } = useIdentifier()
  const record = useLoad(() => api.publicLot(gtin, lot), [gtin, lot])
  const data = record.data?.gtin === gtin && record.data.number === lot ? record.data : undefined
  return <Page width="reading" eyebrow="Production batch" title={'Lot ' + lot}
    identifier={loading || !data ? undefined : <Copyable text={identifier} label="Copy the lot identifier" sunk />}>
    <Link className="underline" to={'/passport/01/' + gtin}>View product</Link>
    {record.loading && <Loading what="Reading the lot" />}
    {(error ?? record.error) != null && <ErrorNotice error={error ?? record.error} title="Could not load the lot" />}
    {data && <>
      <p>GTIN {gtin} · Product version {data.revision}</p>
      {gtin.slice(1, 4) === '952' && <p>Demonstration lot</p>}
      <p>{data.details}</p>
      {!loading && !error && <IdentifierCode identifier={identifier} />}
    </>}
  </Page>
}

export function PublicPassport() {
  const { gtin } = useParams()
  const { identifier, loading, error } = useIdentifier()

  return (
    <Page width="form" documentTitle={loading ? 'Passport' : false}>
      {loading ? (
        <Loading what="Reading the passport" />
      ) : (
        <>
          {error == null ? null : <ErrorNotice error={error} title="The API is not answering" />}
          <Link className="underline" to={'/passport/01/' + gtin}>View product</Link>
          <ReadPassport
            showCode={!error}
            passportId={identifier}
            heading="h1"
            wayBack={
              <Button asChild variant="outline" size="sm">
                <Link to="/verify">Verify a different identifier</Link>
              </Button>
            }
          />
          <ReadMore refs={['standard']} />
          <DevNote
            title="How a scan reaches this page"
            flow={[['QR code', 'holds the identifier'], ['Resolver', 'the API redirects'], ['This page', '/passport/...'], ['Reader', 'runs the checks'], ['Report', 'drawn here']]}
            summary="The code holds an address, not this page. The API answers that address and sends a browser here."
            routes={['GET /01/:gtin/21/:serial', 'GET /api/verify']}
            files={[
              ['src/components/reading.tsx', 'Draws the report'],
              ['apps/api/src/resolver.ts', 'Answers the scan'],
            ]}
            refs={['identifiers', 'api']}
          />
        </>
      )}
    </Page>
  )
}

/** The page a product's identifier leads to. A passport belongs to one item, so this page holds none: it says what the identifier names and where an item's passport is found. */
export function PublicProduct() {
  const { identifier, loading, error } = useIdentifier()
  const { gtin } = useParams()
  const product = useLoad(() => api.publicProduct(gtin ?? ''), [gtin])
  const details = product.data?.['gs1:gtin'] === gtin ? product.data : undefined

  return (
    <Page width="reading" eyebrow="Product identifier" title={details?.['gs1:productName'] ?? `GTIN ${gtin ?? ''}`} identifier={loading ? undefined : <Copyable text={identifier} label="Copy the identifier" sunk />}>
      {error == null ? null : <ErrorNotice error={error} title="The API is not answering" />}
      {product.loading && <Loading what="Reading the product" />}
      {details && <div>
        <p>{details['gs1:productDescription']}</p>
        {gtin?.slice(1, 4) === '952' && <p>Demonstration product</p>}
        {!loading && !error && <IdentifierCode identifier={identifier} />}
        <p>GTIN {gtin} · Product version {details['schema:version']}</p>
      </div>}
      {product.error && !isNotFound(product.error) && <ErrorNotice error={product.error} title="Could not load the product" />}
      <Notice title="This Global Trade Item Number (GTIN) identifies a product type">
        <p>
          This page cannot confirm an individual serial or lot. To find one item’s passport, look for an address ending with its serial, like <Mono>{loading ? '' : identifier}/21/&lt;serial&gt;</Mono>
        </p>
      </Notice>
      <Section title="Verify an item's passport" description="Scan the code on the item, or paste its identifier here.">
        <div className="rounded-card border bg-card p-4 shadow-elevation-2 sm:p-6">
          <VerifyForm />
        </div>
      </Section>
      <ReadMore refs={['standard', 'digitalLink']} />
    </Page>
  )
}
