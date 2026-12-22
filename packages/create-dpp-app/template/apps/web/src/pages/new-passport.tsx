import { ProductArt } from '@/components/product-art'
import { ArrowRight, ChevronDown, ArrowLeftRight, KeyRound } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ErrorNotice, Field, Loading, Mono, Section, describedBy } from '@/components/bits'
import { DevNote } from '@/components/guide'
import { TierBadge } from '@/components/bound/pieces'
import { Page } from '@/components/page'
import { Skeleton } from '@/components/ui/skeleton'
import { BoundPassportForm, type BoundSubmission } from '@/components/bound/bound-passport-form'
import { RequireAccount } from '@/components/layout'
import { PassportForm, type PassportFormValues } from '@/components/passport-form'
import { exampleFor } from '@/lib/examples'
import { api, passportRef, type ManifestProfile, type Profile } from '@/lib/api'
import { identifierErrors, mintIdentity } from '@/lib/bound/identity'
import { useBrandName } from '@/lib/brands'
import { useHealth } from '@/lib/session'
import { useLoad } from '@/lib/use-load'

/** What a new passport's payload carries that is not a field: the notice and the profile's stamps, as the profile's sample gives them. */
function stampsOf(profile: ManifestProfile): Record<string, unknown> {
  const fields = new Set(profile.fields.map((field) => field.key))
  return Object.fromEntries(Object.entries(profile.sample).filter(([key]) => !fields.has(key)))
}

export function NewPassport() {
  return (
    <RequireAccount>
      <NewPassportPage />
    </RequireAccount>
  )
}

function NewPassportPage() {
  const { brandId = '' } = useParams()
  const navigate = useNavigate()
  const { health } = useHealth()
  const profiles = useLoad(() => api.profiles(), [])
  const entering = useRef(false)
  const [dirty, setDirty] = useState(false)
  const [profileId, setProfileId] = useState('')
  const profile = useLoad<Profile | undefined>(() => (profileId === '' ? Promise.resolve(undefined) : api.profile(profileId)), [profileId])
  const [itemReference, setItemReference] = useState('')
  const [serial, setSerial] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()

  async function issue(values: PassportFormValues) {
    setBusy(true)
    setError(undefined)
    try {
      const view = await api.issuePassport(brandId, { profile: profileId, itemReference: itemReference.trim(), serial: serial.trim(), ...values })
      toast.success('Passport issued')
      void navigate(`/passports/${passportRef(view.passportId)}`, { state: { issued: true } })
    } catch (cause) {
      setError(cause)
    } finally {
      setBusy(false)
    }
  }

  /** A profile held by a binding: the whole product document goes to the API, which splits it. */
  async function issueBound(submission: BoundSubmission) {
    setBusy(true)
    setError(undefined)
    try {
      const view = await api.issuePassport(brandId, { profile: profileId, ...submission })
      toast.success('Passport issued')
      void navigate(`/passports/${passportRef(view.passportId)}`, { state: { issued: true } })
    } catch (cause) {
      setError(cause)
    } finally {
      setBusy(false)
    }
  }

  const chosen = profiles.data?.find((p) => p.id === profileId)
  const prefix = health?.identifiers.prefix ?? '952'
  const digits = Math.max(0, 12 - prefix.length)
  const brand = useBrandName(brandId)
  const sandbox = health != null && !health.livePublishing
  const whatHappens = (
    <p className="text-sm font-medium">{!health ? 'Wait for the publishing settings before saving.' : sandbox
      ? 'Issue saves a draft here. It won’t go on the blockchain. A local link may only work on this computer.'
      : 'Issue publishes the public details permanently on the blockchain. You cannot withdraw them.'}</p>
  )
  const cancel = (
    <Button asChild variant="ghost">
      <Link to={`/brands/${encodeURIComponent(brandId)}`}>Cancel</Link>
    </Button>
  )
  // A preview of the identifier the two parts make. The API mints the real one and has the last word on it.
  const minted = mintIdentity({ host: health?.identifiers.host ?? window.location.host, prefix }, itemReference.trim(), serial.trim())
  const errors = identifierErrors(prefix, itemReference.trim(), serial.trim())
  const brandName = brand.name ?? <Skeleton className="inline-block h-[1em] w-32 align-middle" />

  const offered = profiles.data?.filter((p) => p.issueSuccessor == null) ?? []
  function choose(id: string) {
    if (busy || (dirty && !window.confirm('Change product type and discard your unsaved details?'))) return
    setDirty(false)
    setItemReference('')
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
      <details className="min-w-0 text-sm">
        <summary
          className="flex list-none items-center gap-2"
          ref={(node) => {
            if (!node || !entering.current) return
            entering.current = false
            if (window.matchMedia('(width < 64rem)').matches) {
              node.focus({ preventScroll: true })
              node.scrollIntoView({ block: 'start' })
            }
          }}
        >
          {typeFor(profileId)?.[1] ?? chosen?.title} profile <ChevronDown className="size-4" aria-hidden />
        </summary>
        <Mono>{profileId}</Mono> {chosen?.description}
      </details>
      <Button variant="ghost" size="sm" type="button" disabled={busy} onClick={() => choose('')}><ArrowLeftRight aria-hidden />Change type</Button>
    </div>
  )
  return (
    <Page width="form" compact={!!profileId} title="Issue a passport" crumbs={[{ label: 'Brands', to: '/brands' }, { label: brandName, to: `/brands/${encodeURIComponent(brandId)}` }, { label: 'Issue a passport' }]} description={<div className="custody-line"><KeyRound aria-hidden /><span>The operator holds the spending key and signs for {brandName}. You need this service to update, transfer or retire the passport.</span></div>}>
      {profiles.loading ? <Loading what="Loading product types" /> : profiles.error ? (
        <ErrorNotice title="Couldn’t load product types" error={profiles.error} action={<Button onClick={profiles.reload}>Try again</Button>} />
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
                    <details>
                      <summary>Profile details<span className="sr-only"> for {title}</span><ChevronDown aria-hidden /></summary>
                      <p><Mono>{p.id}</Mono> · {p.title}<br />{p.description}</p>
                    </details>
                  </li>
                )
              })}
            </ul>
          </Section>
          <DevNote
            title="Where this form comes from"
            flow={[['Profile', 'from the API'], ['Form', 'drawn from it'], ['API', 'checks it again'], ['Writer', 'signs the entry'], ['Passport', 'issued']]}
            summary="A profile is data, not code: add one and its form appears here."
            routes={['GET /api/profiles', 'POST /api/brands/:brandId/passports']}
            files={[
              ['src/components/passport-form.tsx', 'General profiles'],
              ['src/components/bound/', 'Sector profiles'],
              ['src/lib/bound/', 'Sector form definitions'],
            ]}
            settings={['GS1_PREFIX', 'PASSPORT_HOST']}
            refs={['identifiers', 'bindings', 'profiles', 'api']}
          />
        </>
      )}
      {profileId === '' ? null : !health ? <p role="alert">We couldn’t check the identifier prefix or publishing settings. Reload this page before issuing.</p> : profile.loading || (profile.data?.id !== profileId && !profile.error) ? (
        <Loading what="Loading the profile" />
      ) : profile.error != null || profile.data == null ? (
        <ErrorNotice error={profile.error ?? new Error('no answer')} title={`${profileId} could not be loaded`} action={profileField} />
      ) : profile.data.format === 'binding' ? (
        <BoundPassportForm onDirty={() => { setDirty(true); setError(undefined) }} key={profileId} profile={profile.data} policy={{ host: health?.identifiers.host ?? window.location.host, prefix }} submitLabel={sandbox ? "Issue draft passport" : "Issue passport"} busy={busy} error={error} onSubmit={issueBound} cancel={cancel} lead={profileField}
          whatHappens={whatHappens} />
      ) : (
        <PassportForm
          key={profileId}
          profile={profile.data}
          // The form starts empty. Only what is not a field is taken from the sample: the notice and the profile's stamps, which are carried as they came.
          initial={{ payload: stampsOf(profile.data) }}
          example={exampleFor(profile.data)}
          hasIdentifierInput={Boolean(itemReference || serial)}
          identifier={minted.ok ? minted.passportId : undefined}
          onDirty={() => { setDirty(true); setError(undefined) }}
          // The identifier is this page's own, so the example fills it here: a product number of the right length, and a serial not used before.
          onExample={(exampleSerial) => {
            const earlier = { itemReference, serial }
            setItemReference('12345'.padStart(digits, '0').slice(-digits))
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
                      <Field label="Item reference" htmlFor="itemReference" required tags={<TierBadge tier="public" />} error={referenceError} help={`Enter ${digits} digits after prefix ${prefix}. Keep leading zeroes.`}>
                        <Input id="itemReference" value={itemReference} onChange={(e) => (setItemReference(e.target.value), setDirty(true), setError(undefined))} aria-required inputMode="numeric" placeholder={'0'.repeat(digits)} disabled={busy} {...describedBy('itemReference', { error: referenceError != null, help: true })} />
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
