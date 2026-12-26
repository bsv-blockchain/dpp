// The public pages, where the resolver sends a browser that asked for an
// identifier: /passport/01/<gtin>/21/<serial> for an item's passport, and
// /passport/01/<gtin> for the product. The identifier is the platform's
// passport host plus the path after /passport, which is what the brand
// minted; in development the API's host may differ from the Vite origin, so
// the host comes from /api/health before the origin is assumed.
import type { ComponentType, ReactNode } from 'react'
import { Boxes, Package } from 'lucide-react'
import { IdentifierCode } from '@/components/identifier-code'
import { api, isNotFound } from '@/lib/api'
import { useLoad } from '@/lib/use-load'
import { Link, useLocation, useParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Copyable, ErrorNotice, Loading, Mono, Notice, Section } from '@/components/bits'
import { DocCover, DocSection, DocSheet, Guilloche } from '@/components/doc'
import { Facts, Page, type Fact } from '@/components/page'
import { DevNote } from '@/components/developer'
import { ReadMore } from '@/components/guide'
import { ReadPassport } from '@/components/read-passport'
import { RecordNotice } from '@/components/reading'
import { VerifyForm } from '@/components/verify-form'
import { PAGE_PREFIX } from '@/lib/format'
import { isDemonstrationGtin, publicProductPathOf } from '@/lib/products'
import { useHealth } from '@/lib/session'

/** The identifier a public page is about: the passport host, or this origin when the API has not said, and the page's path without its prefix. */
function useIdentifier(): { identifier: string; loading: boolean; error: unknown } {
  const { health, loading, error } = useHealth()
  const location = useLocation()
  const host = health?.identifiers.host
  const path = location.pathname.slice(PAGE_PREFIX.length).replace(/\/$/, '')
  return { identifier: host == null || host === '' ? `${window.location.origin}${path}` : `https://${host}${path}`, loading, error }
}

interface PublicSheetProps {
  gtin: string
  /** What the number identifies: the product, or one batch of it. */
  kind: string
  icon: ComponentType<{ 'aria-hidden'?: boolean }>
  title: ReactNode
  facts: Fact[]
  /** The address on the label. Left out until the API has said which host it is under. */
  identifier?: string
  /** Beside the code and the address. */
  links?: ReactNode
  children: ReactNode
}

/** What a brand published under a product number, drawn as the passport is: the notice first, then a cover, then what there is to read. */
function PublicSheet({ gtin, kind, icon: Mark, title, facts, identifier, links, children }: PublicSheetProps) {
  return (
    <DocSheet className="passport-document">
      <RecordNotice band payload={isDemonstrationGtin(gtin) ? { notice: 'This is a demonstration. The number is reserved for examples and identifies no real product.' } : undefined} />
      <DocCover art={<Guilloche />}>
        <div className="passport-heading">
          <p className="document-label"><Mark aria-hidden />{kind}</p>
          <h1 className="max-w-[23ch] type-display [overflow-wrap:anywhere]">{title}</h1>
        </div>
        <Facts facts={facts} className="passport-facts" />
      </DocCover>
      {identifier == null ? null : (
        <div className="passport-tools">
          <div className="flex flex-wrap items-center gap-2">
            <Copyable text={identifier} label="Copy the identifier" sunk />
            {links}
          </div>
          <IdentifierCode identifier={identifier} />
        </div>
      )}
      {children}
    </DocSheet>
  )
}

/** Where to go from a page that is about a product or a batch: to one item's passport. */
function FindItem({ children }: { children: ReactNode }) {
  return (
    <DocSection title="Verify one item" description="Scan the code on the item, or paste its identifier here.">
      <p className="max-w-prose text-sm">{children}</p>
      <VerifyForm />
    </DocSection>
  )
}

export function PublicLot() {
  const { gtin = '', lot = '' } = useParams()
  const { identifier, loading, error } = useIdentifier()
  const record = useLoad(() => api.publicLot(gtin, lot), [gtin, lot])
  const data = record.data?.gtin === gtin && record.data.number === lot ? record.data : undefined
  const productLink = <Button asChild variant="outline" size="sm"><Link to={publicProductPathOf(gtin)}>View product</Link></Button>
  if (data == null) {
    const missing = isNotFound(record.error)
    return (
      <Page width="reading" title={'Lot ' + lot}>
        {record.loading ? <Loading what="Reading the lot" /> : (
          <ErrorNotice
            error={missing ? new Error('Nothing is published under this lot number. Check it against the label.') : error ?? record.error ?? new Error('no answer')}
            title={missing ? 'Lot not found' : 'Could not load the lot'}
            action={<>{missing ? null : <Button variant="outline" size="sm" onClick={record.reload}>Try again</Button>}{productLink}</>}
          />
        )}
      </Page>
    )
  }
  return (
    <Page width="form" documentTitle={'Lot ' + lot}>
      {error == null ? null : <ErrorNotice error={error} title="The API is not answering" />}
      <PublicSheet
        gtin={gtin}
        kind="Production batch"
        icon={Boxes}
        title={'Lot ' + lot}
        facts={[{ label: 'Product number (GTIN)', value: gtin, mono: true }, { label: 'Belongs to', value: `Product version ${data.revision}` }]}
        identifier={loading || error ? undefined : identifier}
        links={productLink}
      >
        <DocSection title="About this batch"><p className="max-w-prose whitespace-pre-wrap">{data.details}</p></DocSection>
        <FindItem>This page describes the whole batch. It cannot confirm that one item belongs to it.</FindItem>
      </PublicSheet>
      <ReadMore refs={['standard', 'digitalLink']} />
    </Page>
  )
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
          <ReadPassport
            showCode={!error}
            productPath={gtin == null ? undefined : publicProductPathOf(gtin)}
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
            page="apps/web/src/pages/public-passport.tsx"
            title="How a scan reaches this page"
            flow={[['QR code', 'holds the identifier'], ['Resolver', 'sends a browser here'], ['This page', 'opens under /passport'], ['Reader', 'runs the checks'], ['Report', 'shows each answer']]}
            summary="The code holds an address, not this page. The API answers that address and sends a browser here."
            routes={['GET /01/:gtin/21/:serial', 'GET /api/verify']}
            files={[
              ['apps/web/src/components/reading.tsx', 'Draws the report'],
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
  const { gtin = '' } = useParams()
  const product = useLoad(() => api.publicProduct(gtin), [gtin])
  const details = product.data?.['gs1:gtin'] === gtin ? product.data : undefined

  if (details) {
    const description = details['gs1:productDescription']
    return (
      <Page width="form" documentTitle={details['gs1:productName']}>
        {error == null ? null : <ErrorNotice error={error} title="The API is not answering" />}
        <PublicSheet
          gtin={gtin}
          kind="Product information"
          icon={Package}
          title={details['gs1:productName']}
          facts={[{ label: 'Product number (GTIN)', value: gtin, mono: true }, { label: 'Details from', value: `Product version ${details['schema:version']}` }]}
          identifier={loading || error ? undefined : identifier}
        >
          {description ? <DocSection title="About this product"><p className="max-w-prose whitespace-pre-wrap">{description}</p></DocSection> : null}
          <FindItem>This page is about every item of this product. It cannot confirm an individual serial or lot. An item’s own address ends with <Mono>/21/</Mono> and its serial number.</FindItem>
        </PublicSheet>
        <ReadMore refs={['standard', 'digitalLink']} />
      </Page>
    )
  }

  // The brand has published nothing about the product, or it could not be read: the page still says what the number is.
  return (
    <Page width="reading" title={`GTIN ${gtin}`} identifier={loading ? undefined : <Copyable text={identifier} label="Copy the identifier" sunk />}>
      {error == null ? null : <ErrorNotice error={error} title="The API is not answering" />}
      {product.loading && <Loading what="Reading the product" />}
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
