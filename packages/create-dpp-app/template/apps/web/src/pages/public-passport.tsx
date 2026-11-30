// The public pages, where the resolver sends a browser that asked for an
// identifier: /passport/01/<gtin>/21/<serial> for an item's passport, and
// /passport/01/<gtin> for the product. The identifier is the platform's
// passport host plus the path after /passport, which is what the brand
// minted; in development the API's host may differ from the Vite origin, so
// the host comes from /api/health before the origin is assumed.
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
  const path = location.pathname.slice(PAGE_PREFIX.length)
  return { identifier: host == null || host === '' ? `${window.location.origin}${path}` : `https://${host}${path}`, loading, error }
}

export function PublicPassport() {
  const { identifier, loading, error } = useIdentifier()

  return (
    <Page width="form" documentTitle={loading ? 'Passport' : false}>
      {loading ? (
        <Loading what="Reading the passport" />
      ) : (
        <>
          {error == null ? null : <ErrorNotice error={error} title="The API is not answering" />}
          <ReadPassport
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

  return (
    <Page width="reading" eyebrow="Product identifier" title={`GTIN ${gtin ?? ''}`} identifier={loading ? undefined : <Copyable text={identifier} label="Copy the identifier" sunk />}>
      {error == null ? null : <ErrorNotice error={error} title="The API is not answering" />}
      <Notice title="This identifier names a product, not one item of it">
        <p>
          A passport belongs to one item and is found under the item's own identifier, which ends with its serial: <Mono>{loading ? '' : identifier}/21/&lt;serial&gt;</Mono>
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
