import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ErrorNotice, Field, Loading, Mono, Section, describedBy } from '@/components/bits'
import { DevNote } from '@/components/guide'
import { TierBadge } from '@/components/bound/pieces'
import type { FormError } from '@/components/form-frame'
import { Page } from '@/components/page'
import { Skeleton } from '@/components/ui/skeleton'
import { BoundPassportForm, type BoundSubmission } from '@/components/bound/bound-passport-form'
import { RequireAccount } from '@/components/layout'
import { PassportForm, type PassportFormValues } from '@/components/passport-form'
import { exampleFor } from '@/lib/examples'
import { api, passportRef, type ManifestProfile, type Profile } from '@/lib/api'
import { mintIdentity } from '@/lib/bound/identity'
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
      void navigate(`/passports/${passportRef(view.passportId)}`)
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
      void navigate(`/passports/${passportRef(view.passportId)}`)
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
  // What pressing the button does, said before it is pressed.
  const whatHappens = (
    <div className="space-y-2.5 rounded-lg bg-well px-3.5 py-3">
      <p className="type-label">When you press Issue</p>
      <ol className="grid grid-cols-1 gap-2 text-[0.8125rem] leading-5 sm:grid-cols-4">
        {['The form is checked.', 'The passport is written.', 'Its page opens.', 'Its web address works.'].map((line, at) => (
          <li key={line} className="flex items-start gap-2">
            <span className="grid size-5 shrink-0 place-content-center rounded-full bg-card text-[0.6875rem] font-semibold tabular-nums shadow-elevation-1">{at + 1}</span>
            {line}
          </li>
        ))}
      </ol>
      <p className={sandbox ? 'type-meta text-muted-foreground' : 'type-meta font-semibold'}>{sandbox ? 'Sandbox: this is a draft. Nothing goes on the chain.' : 'Live: this goes on the chain and cannot be taken back.'}</p>
    </div>
  )
  const cancel = (
    <Button asChild variant="ghost">
      <Link to={`/brands/${encodeURIComponent(brandId)}`}>Cancel</Link>
    </Button>
  )
  // A preview of the identifier the two parts make. The API mints the real one and has the last word on it.
  const minted = mintIdentity({ host: health?.identifiers.host ?? window.location.host, prefix }, itemReference.trim(), serial.trim())
  const identifierErrors: FormError[] = [
    ...(itemReference.trim() === '' ? [{ id: 'itemReference', label: 'Item reference', section: 'section-identifier', message: 'Enter the item reference.' }] : /^[0-9]+$/.test(itemReference.trim()) ? [] : [{ id: 'itemReference', label: 'Item reference', section: 'section-identifier', message: 'Use digits only.' }]),
    ...(serial.trim() === '' ? [{ id: 'serial', label: 'Serial', section: 'section-identifier', message: 'Enter the serial.' }] : []),
  ]
  const brandName = brand.name ?? <Skeleton className="inline-block h-[1em] w-32 align-middle" />

  const offered = profiles.data?.filter((p) => p.issueSuccessor == null) ?? []
  // The choice of profile leads the card above the form's sections. Until a profile is chosen it is the whole page.
  const profileField = (
    <div className="max-w-md">
        <Field label="Profile" htmlFor="profile" required help={chosen?.description}>
          {profiles.loading ? (
            <Loading what="Loading the profiles" shape="line" />
          ) : profiles.error != null || profiles.data == null ? (
            <ErrorNotice error={profiles.error ?? new Error('no answer')} title="The profiles could not be loaded" />
          ) : (
            <Select
              value={profileId}
              onValueChange={(id) => {
                setProfileId(id)
                setError(undefined)
              }}
            >
              <SelectTrigger id="profile" className="w-full">
                <SelectValue placeholder="Choose a profile" />
              </SelectTrigger>
              <SelectContent>
                {profiles.data.filter((p) => p.issueSuccessor == null).map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.title} ({p.id})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
    </div>
  )

  return (
    <Page width="form" title="Issue a passport" crumbs={[{ label: 'Brands', to: '/brands' }, { label: brandName, to: `/brands/${encodeURIComponent(brandId)}` }, { label: 'Issue a passport' }]} description={<>The operator signs for {brandName} and holds the spending key. Your brand needs this service to update, hand on or retire the passport.</>}>
      {(profileId === '' && offered.length === 0) || (profileId !== '' && (profile.loading || profile.error != null || profile.data == null)) ? <div className="rounded-card border bg-card p-4 shadow-elevation-1 sm:p-6">{profileField}</div> : null}
      {profileId !== '' ? null : (
        <>
          <Section title="Choose a profile" description="It decides which facts the form asks for, and which of them are public.">
            {offered.length === 0 ? null : (
              <ul className="divide-y overflow-hidden rounded-card border bg-card shadow-elevation-1">
                {offered.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => setProfileId(p.id)} className="flex w-full flex-col gap-1 px-4 py-3.5 text-left transition-colors hover:bg-accent sm:px-5">
                      <span className="flex flex-wrap items-baseline gap-x-2.5">
                        <span className="type-label">{p.title}</span>
                        <span className="font-mono text-xs text-muted-foreground">{p.id}</span>
                      </span>
                      {p.description == null ? null : <span className="type-meta text-muted-foreground">{p.description}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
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
      {profileId === '' ? null : profile.loading ? (
        <Loading what="Loading the profile" />
      ) : profile.error != null || profile.data == null ? (
        <ErrorNotice error={profile.error ?? new Error('no answer')} title={`${profileId} could not be loaded`} />
      ) : profile.data.format === 'binding' ? (
        <BoundPassportForm key={profileId} profile={profile.data} policy={{ host: health?.identifiers.host ?? window.location.host, prefix }} submitLabel="Issue the passport" busy={busy} error={error} onSubmit={issueBound} cancel={cancel} lead={profileField}
          whatHappens={whatHappens} />
      ) : (
        <PassportForm
          key={profileId}
          profile={profile.data}
          // The form starts empty. Only what is not a field is taken from the sample: the notice and the profile's stamps, which are carried as they came.
          initial={{ payload: stampsOf(profile.data) }}
          example={exampleFor(profile.data)}
          // The identifier is this page's own, so the example fills it here: a product number of the right length, and a serial not used before.
          onExample={() => {
            const earlier = { itemReference, serial }
            setItemReference('12345'.padStart(digits, '0').slice(-digits))
            setSerial(`EX-${Date.now().toString(36).toUpperCase().slice(-6)}`)
            return () => {
              setItemReference(earlier.itemReference)
              setSerial(earlier.serial)
            }
          }}
          submitLabel="Issue the passport"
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
              description: "The passport's web address is made of your GS1 prefix, this product number and this serial. Both are public.",
              required: { done: (itemReference.trim() === '' ? 0 : 1) + (serial.trim() === '' ? 0 : 1), total: 2 },
              errors: identifierErrors,
              content: (showErrors) => {
                const referenceError = showErrors ? identifierErrors.find((failure) => failure.id === 'itemReference')?.message : undefined
                const serialError = showErrors ? identifierErrors.find((failure) => failure.id === 'serial')?.message : undefined
                return (
                  <div className="space-y-4">
                    <div className="field-grid grid-cols-1 sm:grid-cols-2">
                      <Field label="Item reference" htmlFor="itemReference" required tags={<TierBadge tier="public" />} error={referenceError} help={`The digits after the GS1 prefix, nine for prefix 952. This platform's prefix is ${prefix}, so ${digits} digits.`}>
                        <Input id="itemReference" value={itemReference} onChange={(e) => setItemReference(e.target.value)} aria-required inputMode="numeric" placeholder={'0'.repeat(digits)} disabled={busy} {...describedBy('itemReference', { error: referenceError != null, help: true })} />
                      </Field>
                      <Field label="Serial" htmlFor="serial" required tags={<TierBadge tier="public" />} error={serialError} help="The item's serial, 1 to 20 characters.">
                        <Input id="serial" value={serial} onChange={(e) => setSerial(e.target.value)} aria-required maxLength={20} spellCheck={false} disabled={busy} {...describedBy('serial', { error: serialError != null, help: true })} />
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
