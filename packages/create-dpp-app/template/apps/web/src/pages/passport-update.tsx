// Updating one passport, on a page of its own: a new state carrying the
// payload, or under a binding the complete product document, that the member
// submits. A passport held by a recipient needs their claim code.
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ErrorNotice, Loading, Notice } from '@/components/bits'
import { BoundPassportForm, type BoundSubmission } from '@/components/bound/bound-passport-form'
import { boundPayload } from '@/components/bound/readings'
import { ClaimCodeField } from '@/components/claim-code-field'
import { DevNote } from '@/components/developer'
import { RequireAccount } from '@/components/layout'
import { Page } from '@/components/page'
import { passportPathOf, usePassportCrumbs } from '@/components/passport-crumbs'
import { PassportForm, type PassportFormValues } from '@/components/passport-form'
import { api, type AuthorisedReading, type BoundProfile, type PassportView } from '@/lib/api'
import { useOpensBrand } from '@/lib/brands'
import { isRecord, passportIdFromRef } from '@/lib/format'
import { useHealth } from '@/lib/session'
import { useLoad } from '@/lib/use-load'

const TITLE = 'Update the passport'

export function PassportUpdate() {
  return (
    <RequireAccount>
      <PassportUpdatePage />
      <DevNote
        page="apps/web/src/pages/passport-update.tsx"
        title="How an update is written"
        flow={[['Form', 'opens with the current details'], ['Review', 'shows what everyone will see'], ['API', 'checks it again'], ['Writer', 'adds an entry to the history']]}
        summary="An update never edits an earlier entry. The old details stay in the passport’s history."
        files={[
          ['apps/web/src/components/passport-form.tsx', 'General profiles'],
          ['apps/web/src/components/bound/', 'Sector profiles'],
          ['apps/api/src/writer.ts', 'The six steps of a write'],
        ]}
        routes={['POST /api/passports/:ref/update', 'POST /api/passports/:ref/authorised-view']}
        refs={['writes', 'bindings']}
      />
    </RequireAccount>
  )
}

function PassportUpdatePage() {
  const { ref = '' } = useParams()
  const passportId = passportIdFromRef(ref)
  const passport = useLoad(() => api.passport(passportId), [passportId])
  const crumbs = usePassportCrumbs(passportId, passport.data, 'Update')
  useOpensBrand(passport.data?.brandId)
  const navigate = useNavigate()
  const { health } = useHealth()
  const back = passportPathOf(passportId)
  const backButton = (
    <Button asChild variant="outline" size="sm">
      <Link to={back}>Back to the passport</Link>
    </Button>
  )

  if (passport.loading) {
    return (
      <Page width="form" crumbs={crumbs} title={TITLE}>
        <Loading what="Loading the passport" />
      </Page>
    )
  }
  if (passport.error != null || passport.data == null) {
    return (
      <Page width="form" crumbs={crumbs} title={TITLE}>
        <ErrorNotice error={passport.error ?? new Error('no answer')} title="This passport could not be loaded" action={backButton} />
      </Page>
    )
  }

  const view = passport.data
  const needsClaimCode = view.holder.party.startsWith('recipient:')
  const bound = boundPayload(view.payload)
  // The same test the passport's page disables its Update button by.
  const closed = view.status !== 'active' || view.profileRetired != null || view.states.some((s) => s.network !== 'accepted' && s.network !== 'dry-run')

  function done() {
    toast.success('Update written')
    void navigate(back)
  }

  if (closed) {
    return (
      <Page width="form" crumbs={crumbs} title={TITLE}>
        <Notice title="This passport cannot be updated" action={backButton}>
          <p>{view.status === 'retired' ? 'It is retired: no further state can be written.' : view.profileRetired != null ? `Its profile, ${view.profile}, is retired, so no further state is made for it.` : 'An entry of its journal has not been accepted by the network, and nothing new can be written until that is settled.'}</p>
        </Notice>
      </Page>
    )
  }

  const cancel = (
    <Button asChild variant="ghost">
      <Link to={back}>Cancel</Link>
    </Button>
  )
  // What an update is, said before the form, and what pressing the button does, said beside it.
  const lead = <p className="text-sm">You’re editing the existing record. Earlier versions stay in its history.</p>
  const whatHappens = (
    <Notice tone="caution" title="Check what this version keeps">
      <p>{bound == null ? 'Re-enter any restricted details you want to keep. This form can’t show their previous values. Fields left blank will be blank in the new version.' : 'You’re saving the whole document. Any omitted details, including restricted values you couldn’t open, will be missing from the new version.'}</p>
      <p>{health?.livePublishing === false ? 'This update stays in the app.' : 'Publishing makes the new public details permanent.'} An update cannot withdraw earlier public information.</p>
    </Notice>
  )

  return bound == null ? (
    <Page width="form" crumbs={crumbs} title={TITLE} description="Edit the current public details and review the new version before saving.">
      <ManifestUpdate passport={view} needsClaimCode={needsClaimCode} onDone={done} cancel={cancel} whatHappens={whatHappens} lead={lead} />
    </Page>
  ) : (
    <Page width="form" crumbs={crumbs} title={TITLE} description="Check the current document and edit the facts that have changed.">
      <BoundUpdate passport={view} publicProduct={bound.product} needsClaimCode={needsClaimCode} onDone={done} cancel={cancel} whatHappens={whatHappens} lead={lead} />
    </Page>
  )
}

function ManifestUpdate({ passport, needsClaimCode, onDone, cancel, whatHappens, lead }: { passport: PassportView; needsClaimCode: boolean; onDone: () => void; cancel: ReactNode; whatHappens: ReactNode; lead: ReactNode }) {
  const profile = useLoad(() => api.profile(passport.profile), [passport.profile])
  const [claimCode, setClaimCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()

  async function submit(values: PassportFormValues) {
    setBusy(true)
    setError(undefined)
    try {
      await api.updatePassport(passport.passportId, { ...values, ...(needsClaimCode ? { claimCode } : {}) })
      onDone()
    } catch (cause) {
      setError(cause)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {profile.loading ? (
        <Loading what="Loading the profile" />
      ) : profile.error != null || profile.data == null || profile.data.format !== 'manifest' ? (
        <ErrorNotice error={profile.error ?? new Error('no answer')} title={`${passport.profile} could not be loaded`} />
      ) : (
        <PassportForm
          onDirty={() => setError(undefined)}
          profile={profile.data}
          identifier={passport.passportId}
          initial={{ payload: isRecord(passport.payload) ? passport.payload : {} }}
          submitLabel="Save update"
          busy={busy}
          error={error}
          onSubmit={submit}
          cancel={cancel}
          whatHappens={whatHappens}
          lead={
            <>
              {lead}
              {/* Not a caution in the caution colour, which is kept for two notices; it is still said before the fields it is about. */}
              <Notice title="Re-enter any restricted details you want to keep">
                <p>This form can’t show previous restricted values. Anything left blank will be blank in the new version.</p>
              </Notice>
            </>
          }
          after={
            needsClaimCode
              ? [
                  {
                    id: 'section-claim-code',
                    title: 'Claim code',
                    description: 'This passport is held by a recipient, so the update needs the claim code they accepted with.',
                    required: { done: claimCode.trim() === '' ? 0 : 1, total: 1 },
                    errors: claimCode.trim() === '' ? [{ id: 'claimCode', label: 'Claim code', section: 'section-claim-code', message: 'Enter the claim code.' }] : [],
                    content: () => (
                      <div className="max-w-md">
                        <ClaimCodeField value={claimCode} onChange={setClaimCode} disabled={busy} />
                      </div>
                    ),
                  },
                ]
              : []
          }
        />
      )}
    </>
  )
}

/**
 * An update under a profile held by a binding: a new complete product
 * document. The form starts from the document as it stands, which needs the
 * restricted part opened. Where it cannot be opened the form starts from
 * the public part and says what that means.
 */
function BoundUpdate({ passport, publicProduct, needsClaimCode, onDone, cancel, whatHappens, lead }: { passport: PassportView; publicProduct: Record<string, unknown>; needsClaimCode: boolean; onDone: () => void; cancel: ReactNode; whatHappens: ReactNode; lead: ReactNode }) {
  const { health } = useHealth()
  const profile = useLoad(() => api.profile(passport.profile), [passport.profile])
  const [claimCode, setClaimCode] = useState('')
  const [consentVersion, setConsentVersion] = useState(0)
  const [revision, setRevision] = useState(0)
  const [opened, setOpened] = useState<{ reading?: AuthorisedReading; error?: unknown }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  // A brand member's restricted part is opened straight away; a recipient gives the claim code first.
  const auto = useLoad(() => (needsClaimCode ? Promise.resolve(undefined) : api.authorisedView(passport.passportId)), [passport.passportId, needsClaimCode])
  const reading = opened?.reading ?? auto.data
  const ready = needsClaimCode ? opened != null : !auto.loading

  async function open(event: FormEvent) {
    event.preventDefault()
    if (busy || !claimCode.trim()) return
    if (opened && !window.confirm('Opening the full document replaces your current edits. Continue?')) return
    try {
      setBusy(true)
      const reading = await api.authorisedView(passport.passportId, claimCode)
      setRevision(value => value + 1)
      setOpened({ reading })
    } catch (cause) {
      setOpened({ error: cause })
    } finally {
      setBusy(false)
    }
  }

  async function submit(submission: BoundSubmission) {
    setBusy(true)
    setError(undefined)
    try {
      await api.updatePassport(passport.passportId, { product: submission.product, ...(needsClaimCode ? { claimCode } : {}) })
      onDone()
    } catch (cause) {
      setError(cause)
    } finally {
      setBusy(false)
    }
  }

  const whole = reading?.product
  return (
    <>
      {needsClaimCode && opened?.reading == null ? (
        <form onSubmit={open} className="max-w-md space-y-3">
          <ClaimCodeField value={claimCode} onChange={value => {
            setClaimCode(value)
            setConsentVersion(version => version + 1)
            setError(undefined)
          }} disabled={busy} />
          {opened?.error == null ? null : <ErrorNotice error={opened.error} title="The restricted part was not opened" />}
          <Button type="submit" variant="outline" disabled={busy || !claimCode.trim()}>
            Open the document
          </Button>
        </form>
      ) : null}
      {!ready || profile.loading ? (
        needsClaimCode && opened == null ? null : <Loading what="Loading the document" />
      ) : profile.error != null || profile.data == null || profile.data.format !== 'binding' ? (
        <ErrorNotice error={profile.error ?? new Error(`${passport.profile} is not registered in this application, so its documents cannot be written here`)} title={`${passport.profile} could not be loaded`} />
      ) : (
        <>
          {whole == null ? (
            <Notice title="The restricted part is not filled in">
              <p>
                {reading?.authorisedView.summary ?? (auto.error instanceof Error ? auto.error.message : 'The restricted part could not be opened.')} The form starts from the public part alone. What you submit becomes the whole document: a restricted property you do not enter again is no longer part
                of it.
              </p>
            </Notice>
          ) : null}
          <BoundPassportForm
            onDirty={() => setError(undefined)}
            key={revision}
            profile={profile.data as BoundProfile}
            policy={{ host: health?.identifiers.host ?? window.location.host, prefix: health?.identifiers.prefix ?? '952', fixedGtin: passport.passportId.match(/\/01\/(\d{14})\/21\//)?.[1] }}
            passportId={passport.passportId}
            consentKey={consentVersion}
            initialProduct={whole ?? publicProduct}
            submitLabel="Save update"
            busy={busy}
            error={error}
            onSubmit={submit}
            cancel={cancel}
            whatHappens={whatHappens}
            lead={lead}
          />
        </>
      )}
    </>
  )
}
