// One product of a brand, for its members: what the public page says, what
// has been edited since, and its lots. Editing it and publishing a lot are
// pages of their own, each with a review before anything becomes public.
import type { ReactNode } from 'react'
import { ExternalLink, Pencil, Plus } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Copyable, DefinitionList, DemoTag, ErrorNotice, Loading, Notice, Section, StatusBadge } from '@/components/bits'
import { TierBadge } from '@/components/bound/pieces'
import { DevNote } from '@/components/developer'
import { RequireAccount } from '@/components/layout'
import { Page } from '@/components/page'
import { useProductCrumbs } from '@/components/product-crumbs'
import { RowLink, RowList } from '@/components/row-list'
import type { ProductDetails, ProductRecord } from '@/lib/api'
import { brandPathOf, isDemonstrationGtin, issuePathOf, productPathOf, productStateOf, publicProductPathOf, useProduct } from '@/lib/products'
import { useHealth } from '@/lib/session'

export function Product() {
  const { gtin } = useParams()
  return (
    <RequireAccount>
      <ProductPage key={gtin} />
    </RequireAccount>
  )
}

function ProductPage() {
  const { brandId = '', gtin = '' } = useParams()
  const { health } = useHealth()
  const { product, loading, error, reload } = useProduct(brandId, gtin)
  const crumbs = useProductCrumbs(brandId, product)

  if (product == null) {
    return (
      <Page crumbs={crumbs} title={`GTIN ${gtin}`}>
        {loading ? <Loading what="Loading the product" /> : <ProductUnavailable brandId={brandId} error={error} reload={reload} />}
      </Page>
    )
  }

  const state = productStateOf(product)
  const editPath = productPathOf(brandId, gtin, 'edit')
  const { published } = product
  return (
    <Page
      crumbs={crumbs}
      title={product.name}
      tags={
        <>
          <StatusBadge status={state} family="product" />
          {isDemonstrationGtin(gtin) ? <DemoTag /> : null}
        </>
      }
      identifier={published && health ? <Copyable text={`https://${health.identifiers.host}/01/${gtin}`} label="Copy the product identifier" sunk /> : undefined}
      facts={[
        { label: 'GTIN', value: gtin, mono: true },
        { label: 'Public version', value: published?.revision ?? 'None' },
        { label: 'Latest version', value: product.revision },
      ]}
      actions={
        <>
          {published == null ? null : (
            <Button asChild variant="outline">
              <Link to={publicProductPathOf(gtin)}>
                <ExternalLink aria-hidden />
                View public page
              </Link>
            </Button>
          )}
          <Button asChild variant="outline">
            <Link to={editPath}>
              <Pencil aria-hidden />
              Edit
            </Link>
          </Button>
          {published == null ? (
            <Button asChild>
              <Link to={editPath} state={{ review: true }}>
                Review and publish
              </Link>
            </Button>
          ) : (
            <Button asChild>
              <Link to={issuePathOf(brandId, gtin)}>
                <Plus aria-hidden />
                Issue a passport
              </Link>
            </Button>
          )}
        </>
      }
    >
      {state === 'changed' ? (
        <Section
          title="Unpublished changes"
          description={`Only members of this brand can see these. The public page and new passports still use version\u00a0${published?.revision}.`}
          action={
            <Button asChild variant="outline" size="sm">
              <Link to={editPath} state={{ review: true }}>
                Review and publish
              </Link>
            </Button>
          }
        >
          <Details details={product} since={published} />
        </Section>
      ) : null}

      {published == null ? (
        <Section title="Draft details" description="Only members of this brand can see these. Publish the product to issue passports for it.">
          <Details details={product} />
        </Section>
      ) : (
        <Section title="Public details" aside={<TierBadge tier="public" tag />} description="Anyone can read these. Each new passport for this product starts from them.">
          <Details details={published} />
        </Section>
      )}
      {published == null ? null : <Lots brandId={brandId} product={product} />}

      <DevNote
        page="apps/web/src/pages/product.tsx"
        title="Products, lots and items"
        flow={[['Product', 'has a product number (GTIN)'], ['Lot', 'is an optional batch'], ['Item', 'has the GTIN and a serial number'], ['Passport', 'covers one item']]}
        summary="Saving or publishing a product or a lot never uses the wallet. A passport keeps the product version it was issued from."
        routes={['POST /api/brands/:brandId/products', 'POST /api/brands/:brandId/products/:gtin/lots']}
        settings={['GS1_PREFIX', 'GS1_BRAND_ALLOCATIONS']}
        refs={['identifiers', 'api']}
      />
    </Page>
  )
}

/** What a version of the product says. `since` leaves out what an earlier version already said. */
function Details({ details, since }: { details: ProductDetails; since?: ProductDetails }) {
  const named = details.name !== since?.name
  const described = details.description !== since?.description
  return (
    <div className="rounded-card border bg-card px-5 py-2 shadow-elevation-1 sm:px-6">
      <DefinitionList
        entries={[
          ...(named || !described ? [['Product name', details.name] as [string, ReactNode]] : []),
          ...(described || !named ? [['Description', details.description === '' ? <span className="text-muted-foreground">None given</span> : <span className="whitespace-pre-wrap">{details.description}</span>] as [string, ReactNode]] : []),
        ]}
      />
    </div>
  )
}

function Lots({ brandId, product }: { brandId: string; product: ProductRecord }) {
  const lots = product.lots ?? []
  return (
    <Section
      title="Lots"
      description="Optional. A lot is one production batch. Its number and details are public, and only your brand sees which items belong to it."
      action={
        <Button asChild variant="outline" size="sm">
          <Link to={productPathOf(brandId, product.gtin, 'lots/new')}>
            <Plus aria-hidden />
            Add lot
          </Link>
        </Button>
      }
    >
      {lots.length === 0 ? (
        <p className="text-sm text-muted-foreground">No lots yet.</p>
      ) : (
        <RowList>
          {lots.map((lot) => (
            <RowLink key={lot.number} to={publicProductPathOf(product.gtin, lot.number)} title={`Lot ${lot.number}`} sub={<span className="line-clamp-2">{lot.details}</span>} detail={<span>Product version {lot.revision}</span>} />
          ))}
        </RowList>
      )}
    </Section>
  )
}

/** The product could not be read, or the brand has none under that number. */
export function ProductUnavailable({ brandId, error, reload }: { brandId: string; error: Error | undefined; reload: () => void }) {
  const back = (
    <Button asChild variant="outline" size="sm">
      <Link to={brandPathOf(brandId, 'products')}>Back to the products</Link>
    </Button>
  )
  if (error == null) {
    return (
      <Notice title="This brand has no product under that number" action={back}>
        <p>The address may have been typed wrong, or the product belongs to another brand.</p>
      </Notice>
    )
  }
  return (
    <ErrorNotice
      error={error}
      title="The product could not be loaded"
      action={
        <>
          <Button variant="outline" size="sm" onClick={reload}>
            Try again
          </Button>
          {back}
        </>
      }
    />
  )
}
