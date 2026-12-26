import { Registration } from '@/components/registration'
import { registrationKeys } from '@/lib/registrations'
import { ProductArt } from '@/components/product-art'
import { ArrowRight, ArrowLeftRight, KeyRound } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { ErrorNotice, Field, Loading, Mono, Section, describedBy } from '@/components/bits'
import { FoldText } from '@/components/fold'
import { DevNote } from '@/components/developer'
import { TierBadge } from '@/components/bound/pieces'
import { Page } from '@/components/page'
import { useProductCrumbs } from '@/components/product-crumbs'
import { Skeleton } from '@/components/ui/skeleton'
import { BoundPassportForm, type BoundSubmission } from '@/components/bound/bound-passport-form'
import { RequireAccount } from '@/components/layout'
import { PassportForm, type PassportFormValues } from '@/components/passport-form'
import { exampleFor } from '@/lib/examples'
import { api, ApiError, passportRef, type Health, type RegistrationReceipt, type ManifestProfile, type Profile } from '@/lib/api'
import { demoReference, identifierErrors, mintIdentity } from '@/lib/bound/identity'
import { useBrandName } from '@/lib/brands'
import { brandPathOf, productPathOf } from '@/lib/products'
import { useHealth } from '@/lib/session'
import { useLoad } from '@/lib/use-load'

/** What a new passport's payload carries that is not a field: the notice and the profile's stamps, as the profile's sample gives them. */
function stampsOf(profile: ManifestProfile, allocated = false): Record<string, unknown> {
  const fields = new Set(profile.fields.map((field) => field.key))
  return Object.fromEntries(Object.entries(profile.sample).filter(([key]) => !fields.has(key) && !(allocated && key === 'notice')))
}

export function NewPassport() {
  const { brandId } = useParams()
  return (
    <RequireAccount>
      <RegistrationScope key={brandId} />
    </RequireAccount>
  )
}

function RegistrationScope() {
  const [query] = useSearchParams()
  const gtin = query.get('product')
  const { brandId = '' } = useParams()
  const models = useLoad(() => gtin ? api.products(brandId) : Promise.resolve([]), [brandId, gtin])
  const account = useLoad(api.me, [])
  const { health, error } = useHealth()
  // Nothing to fill in yet: the page says what it is and why it is waiting or stopped.
  const waiting = (children: ReactNode) => <Page width="form" title="Issue a passport">{children}</Page>
  if (error || account.error) return waiting(<ErrorNotice title="Couldn’t check your account or network" error={error ?? account.error} />)
  if (!health || !account.data) return waiting(<Loading what="Checking registration settings" />)
  const { userId } = account.data
  const model = models.data?.find(m => m.gtin === gtin)
  if (gtin && models.loading) return waiting(<Loading what="Loading product" />)
  if (gtin && !model?.published) {
    return waiting(
      <ErrorNotice
        title="Product unavailable"
        error={models.error ?? new Error('Choose a published product.')}
        action={
          <Button asChild variant="outline" size="sm">
            <Link to={brandPathOf(brandId, 'products')}>Back to the products</Link>
          </Button>
        }
      />
    )
  }
  return <NewPassportPage model={model} key={JSON.stringify([userId, brandId, health.network, gtin])} userId={userId} brandId={brandId} health={health} />
}

function NewPassportPage({ userId, brandId, health, model }: { model?: import('@/lib/api').ProductRecord; userId: string; brandId: string; health: Health }) {
  const navigate = useNavigate()
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const [keys] = useState(() => registrationKeys(userId, brandId, health.network))
  const [reminders, setReminders] = useState<Map<string, RegistrationReceipt | undefined>>(
    () => new Map(keys.list().map(id => [id, undefined])),
  )
  const profiles = useLoad(() => api.profiles(), [])
  const entering = useRef(false)
  const [dirty, setDirty] = useState(false)
  const [profileId, setProfileId] = useState('')
  const profile = useLoad<Profile | undefined>(() => (profileId === '' ? Promise.resolve(undefined) : api.profile(profileId)), [profileId])
  const [lot, setLot] = useState('')
  const lots = model?.lots?.filter(entry => entry.revision === model.published?.revision)
  const [itemReference, setItemReference] = useState(model?.itemReference ?? '')
  const [serial, setSerial] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()

  async function submit(body: Parameters<typeof api.issuePassport>[1]) {
    const operationId = crypto.randomUUID()
    setBusy(true)
    setError(undefined)
    let receipt: RegistrationReceipt | undefined
    try {
      keys.save(operationId)
      const view = await api.issuePassport(brandId, model ? { ...body, modelRevision: model.published?.revision, ...(lot ? { lot } : {}) } : body, operationId, health.network)
      // Leave the reference for the next visit if the user has already left the form.
      if (!mounted.current) return
      if (!('operationId' in view)) {
        keys.forget(operationId)
        toast.success('Passport issued')
        void navigate(`/passports/${passportRef(view.passportId)}`, { state: { issued: true } })
        return
      }
      receipt = view
    } catch (cause) {
      if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500 && cause.status !== 408) {
        keys.forget(operationId)
        setError(cause)
        return
      }
      // The response may have been lost after signing. Keep the original reference and only read its status.
    } finally {
      setBusy(false)
    }
    if (!mounted.current) return
    setReminders(previous => new Map(previous).set(operationId, receipt))
    setDirty(false)
    setProfileId('')
    setItemReference(model?.itemReference ?? '')
    setSerial('')
    window.scrollTo(0, 0)
  }

  const issue = (values: PassportFormValues) =>
    submit({ profile: profileId, itemReference: itemReference.trim(), serial: serial.trim(), ...values })
  const issueBound = (submission: BoundSubmission) => submit({ profile: profileId, ...submission })

  const chosen = profiles.data?.find((p) => p.id === profileId)
  const prefix = health?.identifiers.prefix ?? '952'
  const fixedGtin = model?.itemReference === model?.gtin ? model?.gtin : undefined
  const policy = { host: health.identifiers.host, prefix, fixedGtin }
  const digits = Math.max(0, 12 - prefix.length)
  const brand = useBrandName(brandId)
  const productCrumbs = useProductCrumbs(brandId, model, 'Issue a passport')
  const sandbox = health != null && !health.livePublishing
  const whatHappens = (
    <p className="text-sm font-medium">{!health ? 'Wait for the publishing settings before saving.' : sandbox
      ? 'Issue saves a draft here. It won’t go on the blockchain. A local link may only work on this computer.'
      : 'Issue publishes the public details permanently on the blockchain. You cannot withdraw them.'}</p>
  )
  const cancel = (
    <Button asChild variant="ghost">
      <Link to={model ? productPathOf(brandId, model.gtin) : brandPathOf(brandId)}>Cancel</Link>
    </Button>
  )
  // A preview of the identifier the two parts make. The API mints the real one and has the last word on it.
  const minted = mintIdentity(policy, itemReference.trim(), serial.trim())
  const errors = identifierErrors(prefix, itemReference.trim(), serial.trim(), fixedGtin)
  const brandName = brand.name ?? <Skeleton className="inline-block h-[1em] w-32 align-middle" />

  const offered = profiles.data?.filter((p) => p.issueSuccessor == null) ?? []
  function choose(id: string) {
    // A lot chosen before any type is kept, so there is nothing to discard yet.
    if (busy || (dirty && profileId !== '' && !window.confirm('Change product type and discard your unsaved details?'))) return
    setDirty(false)
    setItemReference(model?.itemReference ?? '')
    setSerial('')
    entering.current = !!id
    setProfileId(id)
    setError(undefined)
    window.scrollTo(0, 0)
    document.getElementById('main')?.focus({ preventScroll: true })
  }
  const types = {
    'general@2': ['general', 'General', 'Everyday products, from bags to furniture.'],
    'eu-battery@2': ['battery', 'Battery', 'Battery models, capacity and performance.'],
    'eu-textile@2': ['textile', 'Textile', 'Clothing, fibre content and care.'],
  } as const
  const typeFor = (id: string) => Object.hasOwn(types, id) ? types[id as keyof typeof types] : undefined
  const profileField = (
    <div className="chosen-type">
      <ProductArt kind={typeFor(profileId)?.[0] ?? 'general'} />
      <div className="min-w-0 flex-[1_1_10rem]">
        <p className="type-heading">{typeFor(profileId)?.[1] ?? chosen?.title}</p>
        <FoldText
          title="Profile details"
          ref={(node) => {
            if (!node || !entering.current) return
            entering.current = false
            if (window.matchMedia('(width < 64rem)').matches) {
              node.focus({ preventScroll: true })
              node.scrollIntoView({ block: 'start' })
            }
          }}
        >
          <p className="text-muted-foreground"><Mono>{profileId}</Mono> {chosen?.description}</p>
        </FoldText>
      </div>
      <Button variant="ghost" size="sm" type="button" disabled={busy} onClick={() => choose('')}><ArrowLeftRight aria-hidden />Change type</Button>
    </div>
  )
  return (
    <Page width="form" compact={!!profileId} title="Issue a passport" crumbs={model ? productCrumbs : [{ label: 'Brands', to: '/brands' }, { label: brandName, to: brandPathOf(brandId) }, { label: 'Issue a passport' }]} description={<div className="custody-line"><KeyRound aria-hidden /><span>The operator holds the spending key and signs for {brandName}. You need this service to update, transfer or retire the passport.</span></div>}>
      {Array.from(reminders, ([id, receipt]) => (
        <Registration key={id} brandId={brandId} network={health.network} operationId={id} initial={receipt}
          dismiss={() => { keys.forget(id); setReminders(previous => { const next = new Map(previous); next.delete(id); return next }) }} />
      ))}
      {model?.published && (
        <section aria-label="Product" className="flex flex-wrap items-start gap-x-10 gap-y-4 rounded-card border bg-card px-4 py-4 shadow-elevation-1 sm:px-6">
          <div className="min-w-0 flex-[1_1_16rem] space-y-1">
            <p className="type-heading [overflow-wrap:anywhere]">{model.published.name}</p>
            <p className="text-sm text-muted-foreground">GTIN <Mono>{model.gtin}</Mono>, version {model.published.revision}</p>
          </div>
          {!!lots?.length && (
            <Field label="Lot (optional)" htmlFor="lot" help="Only the brand sees which serials belong to a lot." className="flex-[0_1_20rem]">
              <NativeSelect id="lot" disabled={busy} value={lot} onChange={event => { setLot(event.target.value); setDirty(true) }}>
                <option value="">No lot</option>
                {lots.map(entry => <option key={entry.number}>{entry.number}</option>)}
              </NativeSelect>
            </Field>
          )}
        </section>
      )}
      {profiles.loading ? <Loading what="Loading product types" /> : profiles.error ? (
        <ErrorNotice title="Couldn’t load product types" error={profiles.error} action={<Button variant="outline" size="sm" onClick={profiles.reload}>Try again</Button>} />
      ) : profileId ? null : (
        <>
          <Section title="Choose a product type" description="Each profile sets the fields you’ll fill in and which details anyone can read.">
            {!offered.length && <p>No profiles are available for new passports. Ask the operator to enable a current profile.</p>}
            <ul className="profile-options">
              {offered.map(p => {
                const [kind, title, detail] = typeFor(p.id) ?? ['general', p.title, 'Use the fields and visibility rules for this product.']
                return (
                  <li key={p.id}>
                    <button type="button" onClick={() => choose(p.id)}>
                      <span className="profile-art"><ProductArt kind={kind} /></span>
                      <span className="type-section">{title}</span>
                      <span className="profile-caption">{detail}</span>
                      <span className="profile-arrow"><ArrowRight aria-hidden /></span>
                    </button>
                    <FoldText title="Profile details" about={'for ' + title} className="profile-more">
                      <p className="text-muted-foreground"><Mono>{p.id}</Mono> {p.title}<br />{p.description}</p>
                    </FoldText>
                  </li>
                )
              })}
            </ul>
          </Section>
          <DevNote
            page="apps/web/src/pages/new-passport.tsx"
            title="Where this form comes from"
            flow={[['Profile', 'comes from the API'], ['Form', 'is drawn from it'], ['API', 'checks the details again'], ['Writer', 'signs the entry'], ['Passport', 'is issued']]}
            summary="A profile is data, not code: add one and its form appears here."
            routes={['GET /api/profiles', 'POST /api/brands/:brandId/passports']}
            files={[
              ['apps/web/src/components/passport-form.tsx', 'General profiles'],
              ['apps/web/src/components/bound/', 'Sector profiles'],
              ['apps/web/src/lib/bound/', 'Sector form definitions'],
            ]}
            settings={['GS1_PREFIX', 'GS1_BRAND_ALLOCATIONS', 'PASSPORT_HOST']}
            refs={['identifiers', 'bindings', 'profiles', 'api']}
          />
        </>
      )}
      {profileId === '' ? null : !health ? <p role="alert">We couldn’t check the identifier prefix or publishing settings. Reload this page before issuing.</p> : profile.loading || (profile.data?.id !== profileId && !profile.error) ? (
        <Loading what="Loading the profile" />
      ) : profile.error != null || profile.data == null ? (
        <ErrorNotice error={profile.error ?? new Error('no answer')} title={`${profileId} could not be loaded`} action={profileField} />
      ) : profile.data.format === 'binding' ? (
        <BoundPassportForm modelReference={model?.itemReference} onDirty={() => { setDirty(true); setError(undefined) }} key={profileId} profile={profile.data} policy={policy} submitLabel={sandbox ? "Issue draft passport" : "Issue passport"} busy={busy} error={error} onSubmit={issueBound} cancel={cancel} lead={profileField}
          whatHappens={whatHappens} />
      ) : (
        <PassportForm
          key={profileId}
          profile={model?.published && profileId === 'general@2'
            ? { ...profile.data, fields: profile.data.fields.filter(field => !['name', 'serialNumber'].includes(field.key)) }
            : profile.data}
          // Keep the model name and selected serial visible in the review and out of the editable fields.
          initial={{ payload: { ...stampsOf(profile.data, !!fixedGtin), ...(model?.published && profileId === 'general@2' ? { name: model.published.name, serialNumber: serial.trim() } : {}) } }}
          example={health.identifiers.demonstration && !fixedGtin ? exampleFor(profile.data) : undefined}
          // A product brings its own number, which nobody typed here.
          hasIdentifierInput={Boolean((model ? '' : itemReference) || serial)}
          identifier={minted.ok ? minted.passportId : undefined}
          onDirty={() => { setDirty(true); setError(undefined) }}
          // The identifier is this page's own, so the example fills it here: a product number of the right length, and a serial not used before.
          onExample={(exampleSerial) => {
            const earlier = { itemReference, serial }
            if (!model) setItemReference(demoReference(prefix))
            setSerial(exampleSerial)
            return () => {
              setItemReference(earlier.itemReference)
              setSerial(earlier.serial)
            }
          }}
          submitLabel={sandbox ? "Issue draft passport" : "Issue passport"}
          busy={busy}
          error={error}
          onSubmit={issue}
          cancel={cancel}
          lead={profileField}
          whatHappens={whatHappens}
          before={[
            {
              id: 'section-identifier',
              title: 'Identifier',
              description: "The Global Trade Item Number (GTIN) identifies the product type. The serial identifies one item. Both are public.",
              required: { done: 2 - errors.length, total: 2 },
              errors,
              content: (showErrors) => {
                const referenceError = showErrors ? errors.find((failure) => failure.id === 'itemReference')?.message : undefined
                const serialError = showErrors ? errors.find((failure) => failure.id === 'serial')?.message : undefined
                return (
                  <div className="space-y-4">
                    <div className="field-grid grid-cols-1 sm:grid-cols-2">
                      <Field label={fixedGtin ? 'Product GTIN' : 'Item reference'} htmlFor="itemReference"  required tags={<TierBadge tier="public" />} error={referenceError} help={fixedGtin ? 'Fixed by the saved product.' : `Enter ${digits} digits after prefix ${prefix}. Keep leading zeroes.`}>
                        <Input id="itemReference" readOnly={!!model} value={itemReference} onChange={(e) => (setItemReference(e.target.value), setDirty(true), setError(undefined))} aria-required inputMode="numeric" placeholder={'0'.repeat(digits)} disabled={busy} {...describedBy('itemReference', { error: referenceError != null, help: true })} />
                      </Field>
                      <Field label="Serial" htmlFor="serial" required tags={<TierBadge tier="public" />} error={serialError} help="Use 1 to 20 characters from the item label, such as AB-0042.">
                        <Input id="serial" value={serial} onChange={(e) => (setSerial(e.target.value), setDirty(true), setError(undefined))} aria-required maxLength={20} spellCheck={false} disabled={busy} {...describedBy('serial', { error: serialError != null, help: true })} />
                      </Field>
                    </div>
                    {minted.ok ? (
                      <p className="rounded-lg bg-well px-3.5 py-2.5 text-sm text-muted-foreground">
                        Passport identifier: <Mono>{minted.passportId}</Mono>
                      </p>
                    ) : null}
                  </div>
                )
              },
            },
          ]}
        />
      )}
    </Page>
  )
}
