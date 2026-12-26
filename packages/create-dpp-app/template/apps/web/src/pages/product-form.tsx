// The two forms for what a brand says about a product: the product itself,
// new or edited, and a lot of it. Both are filled in on one page and then
// reviewed before anything becomes public. A product can also be kept as a
// draft, which needs no review because nobody outside the brand sees it.
import { useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { DemoTag, ErrorNotice, Field, Loading, Mono, Notice } from '@/components/bits'
import { PublicWarning, TierBadge } from '@/components/bound/pieces'
import { DevNote } from '@/components/developer'
import { ErrorSummary, FormActions, FormSection, goTo, useFocusOnRefusal, type FormError } from '@/components/form-frame'
import { RequireAccount } from '@/components/layout'
import { Page } from '@/components/page'
import { useProductCrumbs } from '@/components/product-crumbs'
import { Review, type ReviewField, type ReviewSubject } from '@/components/review'
import { api, type ProductRecord } from '@/lib/api'
import { demoReference, isQualifier } from '@/lib/bound/identity'
import { brandPathOf, isDemonstrationGtin, numberFromGtin, numberFromReference, productPathOf, useProduct, type ProductNumber } from '@/lib/products'
import { useHealth } from '@/lib/session'
import { useLoad } from '@/lib/use-load'
import { ProductUnavailable } from './product'

type NumberPolicy = Awaited<ReturnType<typeof api.productNumbers>>

const NUMBER_SECTION = 'section-identifier'
const DETAILS_SECTION = 'section-details'

const PRODUCT_SUBJECT: ReviewSubject = {
  title: 'Review product',
  identifier: 'Product identifier',
  reach: 'Anyone can read these details as soon as you publish.',
  warning: (
    <PublicWarning title="You can’t undo publishing">
      <p>You can publish a correction later, but you can’t take the product down from here.</p>
    </PublicWarning>
  ),
}

const LOT_SUBJECT: ReviewSubject = {
  title: 'Review lot',
  identifier: 'Lot identifier',
  reach: 'Anyone can read these details as soon as you publish.',
  warning: (
    <PublicWarning title="A published lot can’t be changed">
      <p>You can’t edit or remove its number or details later.</p>
    </PublicWarning>
  ),
}

function ProductFormNote() {
  return (
    <DevNote
      page="apps/web/src/pages/product-form.tsx"
      title="Adding a product, editing one and adding a lot"
      flow={[['Form', 'saved as a private draft'], ['Review', 'shows what will be public'], ['Publish', 'makes a new version']]}
      summary="All three forms are in this file. None of them uses the wallet."
      files={[['apps/web/src/lib/products.ts', 'How a product number is made and checked']]}
      routes={['POST /api/brands/:brandId/products', 'POST /api/brands/:brandId/products/:gtin/lots']}
      settings={['GS1_PREFIX', 'GS1_BRAND_ALLOCATIONS']}
      refs={['identifiers', 'api']}
    />
  )
}

export function ProductNew() {
  return (
    <RequireAccount>
      <ProductNewPage />
      <ProductFormNote />
    </RequireAccount>
  )
}

export function ProductEdit() {
  const { gtin } = useParams()
  return (
    <RequireAccount>
      <ProductEditPage key={gtin} />
      <ProductFormNote />
    </RequireAccount>
  )
}

export function LotNew() {
  const { gtin } = useParams()
  return (
    <RequireAccount>
      <LotNewPage key={gtin} />
      <ProductFormNote />
    </RequireAccount>
  )
}

function ProductNewPage() {
  const { brandId = '' } = useParams()
  const numbers = useLoad(() => api.productNumbers(brandId), [brandId])
  const crumbs = useProductCrumbs(brandId, undefined, 'Add product')
  return (
    <Page width="form" crumbs={crumbs} title="Add product" description="Enter what every item of this product shares. You can issue passports for it once it is published.">
      {numbers.data != null ? (
        <ProductForm brandId={brandId} policy={numbers.data} />
      ) : numbers.loading ? (
        <Loading what="Loading the product number settings" />
      ) : (
        <ErrorNotice
          error={numbers.error ?? new Error('no answer')}
          title="The product number settings could not be loaded"
          action={
            <Button variant="outline" size="sm" onClick={numbers.reload}>
              Try again
            </Button>
          }
        />
      )}
    </Page>
  )
}

function ProductEditPage() {
  const { brandId = '', gtin = '' } = useParams()
  const { state } = useLocation()
  const { product, loading, error, reload } = useProduct(brandId, gtin)
  const crumbs = useProductCrumbs(brandId, product, 'Edit')
  return (
    <Page width="form" crumbs={crumbs} title="Edit product" description={product?.published == null ? 'Your edits stay private until you publish the product.' : 'The public page keeps the current version until you publish your edits. Passports already issued do not change.'}>
      {product != null ? (
        <ProductForm key={product.revision} brandId={brandId} product={product} startInReview={state?.review === true} />
      ) : loading ? (
        <Loading what="Loading the product" />
      ) : (
        <ProductUnavailable brandId={brandId} error={error} reload={reload} />
      )}
    </Page>
  )
}

/** Moves between filling a form in and reviewing it, taking the keyboard along. */
function useReview(start = false) {
  const [reviewing, setReviewing] = useState(start)
  return {
    reviewing,
    review() {
      setReviewing(true)
      requestAnimationFrame(() => goTo('review'))
    },
    edit(section: string) {
      setReviewing(false)
      requestAnimationFrame(() => goTo(section))
    },
  }
}

function ProductForm({ brandId, policy, product, startInReview = false }: { brandId: string; /** How this brand's numbers are made. A saved product keeps the number it has, so an edit needs none. */ policy?: NumberPolicy; product?: ProductRecord; startInReview?: boolean }) {
  const navigate = useNavigate()
  const { health } = useHealth()
  // A brand can bring a number it was licensed. Under the demonstration prefix that is a choice; under a licensed one it is where the form starts.
  const canUseExisting = policy != null && (policy.companyPrefix != null || policy.gtins != null || !policy.demonstration)
  const [existing, setExisting] = useState(policy != null && !policy.demonstration)
  const [number, setNumber] = useState('')
  const [reference, setReference] = useState(() => (policy?.demonstration ? demoReference(policy.prefix) : ''))
  const [name, setName] = useState(product?.name ?? '')
  const [description, setDescription] = useState(product?.description ?? '')
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState<'draft' | 'publish'>()
  const [error, setError] = useState<unknown>()
  const { reviewing, review, edit } = useReview(startInReview)
  const summary = useFocusOnRefusal(attempt)

  const made: ProductNumber = product != null ? { gtin: product.gtin } : existing ? (policy?.gtins != null && number === '' ? { problem: 'Choose one of your licensed numbers.' } : numberFromGtin(number)) : numberFromReference(policy?.prefix ?? '', reference)
  const numberField = existing ? 'product-gtin' : 'product-reference'
  const errors: FormError[] = [
    ...('problem' in made ? [{ id: numberField, label: existing ? 'GTIN' : 'Item reference', section: NUMBER_SECTION, message: made.problem }] : []),
    ...(name.trim() === '' ? [{ id: 'product-name', label: 'Product name', section: DETAILS_SECTION, message: 'Enter the name people know it by.' }] : []),
  ]
  const shown = attempt > 0 ? errors : []
  const problemOf = (id: string) => shown.find((failure) => failure.id === id)?.message

  function checked(): boolean {
    if (errors.length === 0) return true
    setAttempt(attempt + 1)
    return false
  }

  async function save(publish: boolean) {
    if (busy != null || !checked()) return
    setBusy(publish ? 'publish' : 'draft')
    setError(undefined)
    try {
      const saved = await api.saveProduct(brandId, {
        ...(product != null ? { itemReference: product.itemReference } : existing ? { gtin: number } : { itemReference: reference }),
        name: name.trim(),
        description: description.trim(),
        expectedRevision: product?.revision ?? null,
        publish,
      })
      toast.success(publish ? 'Product published' : 'Draft saved')
      void navigate(productPathOf(brandId, saved.gtin))
    } catch (cause) {
      setError(cause)
      setBusy(undefined)
    }
  }

  const gtin = 'gtin' in made ? made.gtin : undefined
  const failure = error == null ? null : <ErrorNotice error={error} title="The product was not saved" />
  if (reviewing) {
    const fields: ReviewField[] = [
      { label: 'Product name', value: name.trim(), section: DETAILS_SECTION, tier: 'public' },
      ...(description.trim() === '' ? [] : [{ label: 'Description', value: description.trim(), section: DETAILS_SECTION, tier: 'public' as const }]),
    ]
    return (
      <div className="space-y-4">
        {failure}
        <Review
          subject={PRODUCT_SUBJECT}
          identifier={gtin == null ? undefined : `https://${health?.identifiers.host ?? window.location.host}/01/${gtin}`}
          fields={fields}
          // A saved product's number is fixed, so there is nothing in it to go back to.
          sections={[...(product == null ? [{ id: NUMBER_SECTION, title: 'Product number' }] : []), { id: DETAILS_SECTION, title: 'Product details' }]}
          split={false}
          busy={busy != null}
          submitLabel="Publish product"
          edit={edit}
          submit={() => void save(true)}
        />
      </div>
    )
  }

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault()
        if (checked()) review()
      }}
    >
      <ErrorSummary ref={summary} title="Check these before you go on" errors={shown} />
      {failure}
      <FormSection id={NUMBER_SECTION} title="Product number" description={product == null ? 'The Global Trade Item Number (GTIN) identifies this type of product. You can’t change it after you save.' : 'The number was fixed when the product was first saved.'}>
        {product != null || policy == null ? null : (
          <>
            {canUseExisting ? (
              <label className="flex min-h-11 items-center gap-2.5 text-sm font-medium">
                <Checkbox checked={existing} disabled={busy != null} onCheckedChange={(next) => setExisting(next === true)} />
                Use my existing GS1 GTIN
              </label>
            ) : null}
            {existing ? (
              policy.gtins != null ? (
                <Field label="Licensed GTIN" htmlFor="product-gtin" required tags={<TierBadge tier="public" />} error={problemOf('product-gtin')} className="max-w-md">
                  <NativeSelect id="product-gtin" value={number} disabled={busy != null} onChange={(event) => setNumber(event.target.value)}>
                    <option value="">Choose a number</option>
                    {policy.gtins.map((code) => (
                      <option key={code}>{code}</option>
                    ))}
                  </NativeSelect>
                </Field>
              ) : (
                <Field label="Existing GTIN" htmlFor="product-gtin" required tags={<TierBadge tier="public" />} error={problemOf('product-gtin')} help="8, 12, 13 or 14 digits, as printed under the barcode." className="max-w-md">
                  <Input id="product-gtin" inputMode="numeric" value={number} disabled={busy != null} onChange={(event) => setNumber(event.target.value.trim())} />
                </Field>
              )
            ) : (
              <Field label="Item reference" htmlFor="product-reference" required tags={<TierBadge tier="public" />} error={problemOf('product-reference')} help={`${12 - policy.prefix.length} digits after prefix ${policy.prefix}. Keep leading zeroes.`} className="max-w-md">
                <Input id="product-reference" inputMode="numeric" value={reference} disabled={busy != null} onChange={(event) => setReference(event.target.value.trim())} />
              </Field>
            )}
          </>
        )}
        {gtin == null ? null : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-well px-3.5 py-2.5 text-sm text-muted-foreground" aria-live="polite">
            <span>
              GTIN <Mono className="font-medium text-foreground">{gtin}</Mono>
            </span>
            {isDemonstrationGtin(gtin) ? <DemoTag /> : product == null ? <span>The service checks that this brand may use the number when you save.</span> : null}
          </div>
        )}
      </FormSection>

      <FormSection id={DETAILS_SECTION} title="Product details" description="These become public when you publish. A draft stays private.">
        <Field label="Product name" htmlFor="product-name" required tags={<TierBadge tier="public" />} error={problemOf('product-name')}>
          <Input id="product-name" value={name} maxLength={128} disabled={busy != null} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label="Description" htmlFor="product-description" tags={<TierBadge tier="public" />} help="What the product is, in a sentence or two.">
          <Textarea id="product-description" rows={3} value={description} maxLength={2000} disabled={busy != null} onChange={(event) => setDescription(event.target.value)} />
        </Field>
      </FormSection>

      <FormActions>
        <Button asChild variant="ghost">
          <Link to={product == null ? brandPathOf(brandId, 'products') : productPathOf(brandId, product.gtin)}>Cancel</Link>
        </Button>
        <Button type="button" variant="outline" size="lg" loading={busy === 'draft'} onClick={() => void save(false)}>
          Save draft
        </Button>
        <Button type="submit" size="lg" disabled={busy != null}>
          Review <ChevronRight aria-hidden />
        </Button>
      </FormActions>
    </form>
  )
}

function LotNewPage() {
  const { brandId = '', gtin = '' } = useParams()
  const { product, loading, error, reload } = useProduct(brandId, gtin)
  const crumbs = useProductCrumbs(brandId, product, 'Add lot')
  const frame = (children: ReactNode) => (
    <Page width="form" crumbs={crumbs} title="Add lot" description="Give one production batch its own number and public page. Which items belong to it stays private.">
      {children}
    </Page>
  )
  if (product == null) return frame(loading ? <Loading what="Loading the product" /> : <ProductUnavailable brandId={brandId} error={error} reload={reload} />)
  if (product.published == null) {
    return frame(
      <Notice
        title="Publish the product first"
        action={
          <Button asChild variant="outline" size="sm">
            <Link to={productPathOf(brandId, gtin)}>Back to the product</Link>
          </Button>
        }
      >
        <p>A lot belongs to a published version of a product, and this one is still a draft.</p>
      </Notice>
    )
  }
  return frame(<LotForm brandId={brandId} product={product} revision={product.published.revision} />)
}

function LotForm({ brandId, product, revision }: { brandId: string; product: ProductRecord; revision: number }) {
  const navigate = useNavigate()
  const { health } = useHealth()
  const back = productPathOf(brandId, product.gtin)
  const [number, setNumber] = useState('')
  const [details, setDetails] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const { reviewing, review, edit } = useReview()
  const summary = useFocusOnRefusal(attempt)

  const taken = product.lots?.some((lot) => lot.number === number.trim()) === true
  const errors: FormError[] = [
    ...(!isQualifier(number.trim())
      ? [{ id: 'lot-number', label: 'Lot number', section: DETAILS_SECTION, message: 'Enter 1 to 20 letters, digits or allowed punctuation, such as RUN-42. Leave out spaces.' }]
      : taken
        ? [{ id: 'lot-number', label: 'Lot number', section: DETAILS_SECTION, message: 'This product already has a lot with that number.' }]
        : []),
    ...(details.trim() === '' ? [{ id: 'lot-details', label: 'Batch details', section: DETAILS_SECTION, message: 'Say what readers should know about this batch.' }] : []),
  ]
  const shown = attempt > 0 ? errors : []
  const problemOf = (id: string) => shown.find((failure) => failure.id === id)?.message

  async function publish() {
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      await api.publishLot(brandId, product.gtin, { revision, number: number.trim(), details: details.trim() })
      toast.success('Lot published')
      void navigate(back)
    } catch (cause) {
      setError(cause)
      setBusy(false)
    }
  }

  const failure = error == null ? null : <ErrorNotice error={error} title="The lot was not published" />
  if (reviewing) {
    return (
      <div className="space-y-4">
        {failure}
        <Review
          subject={LOT_SUBJECT}
          identifier={`https://${health?.identifiers.host ?? window.location.host}/01/${product.gtin}/10/${encodeURIComponent(number.trim())}`}
          fields={[
            { label: 'Lot number', value: number.trim(), section: DETAILS_SECTION, tier: 'public' },
            { label: 'Batch details', value: details.trim(), section: DETAILS_SECTION, tier: 'public' },
            { label: 'Product', value: `${product.published?.name ?? product.name}, version ${revision}`, section: DETAILS_SECTION, tier: 'public' },
          ]}
          sections={[{ id: DETAILS_SECTION, title: 'Lot details' }]}
          split={false}
          busy={busy}
          submitLabel="Publish lot"
          edit={edit}
          submit={() => void publish()}
        />
      </div>
    )
  }

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault()
        if (errors.length === 0) review()
        else setAttempt(attempt + 1)
      }}
    >
      <ErrorSummary ref={summary} title="Check these before you go on" errors={shown} />
      {failure}
      <FormSection id={DETAILS_SECTION} title="Lot details" description={`For ${product.published?.name ?? product.name}, version ${revision}.`}>
        <Field label="Lot number" htmlFor="lot-number" required tags={<TierBadge tier="public" />} error={problemOf('lot-number')} help="As printed on the item or its packaging, up to 20 characters." className="max-w-md">
          <Input id="lot-number" value={number} maxLength={20} spellCheck={false} autoCapitalize="none" onChange={(event) => setNumber(event.target.value)} />
        </Field>
        <Field label="Batch details" htmlFor="lot-details" required tags={<TierBadge tier="public" />} error={problemOf('lot-details')} help="What sets this batch apart, such as when and where it was made.">
          <Textarea id="lot-details" rows={3} value={details} maxLength={2000} onChange={(event) => setDetails(event.target.value)} />
        </Field>
      </FormSection>
      <FormActions>
        <Button asChild variant="ghost">
          <Link to={back}>Cancel</Link>
        </Button>
        <Button type="submit" size="lg">
          Review <ChevronRight aria-hidden />
        </Button>
      </FormActions>
    </form>
  )
}
