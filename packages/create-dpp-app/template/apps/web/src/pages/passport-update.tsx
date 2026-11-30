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
import { RequireAccount } from '@/components/layout'
import { Page } from '@/components/page'
import { passportPathOf, usePassportCrumbs } from '@/components/passport-crumbs'
import { PassportForm, type PassportFormValues } from '@/components/passport-form'
import { api, type AuthorisedReading, type BoundProfile, type PassportView } from '@/lib/api'
import { isRecord, passportIdFromRef } from '@/lib/format'
import { useHealth } from '@/lib/session'
import { useLoad } from '@/lib/use-load'

const TITLE = 'Update the passport'

export function PassportUpdate() {
  return (
    <RequireAccount>
      <PassportUpdatePage />
    </RequireAccount>
  )
}

function PassportUpdatePage() {
  const { ref = '' } = useParams()
  const passportId = passportIdFromRef(ref)
  const passport = useLoad(() => api.passport(passportId), [passportId])
  const crumbs = usePassportCrumbs(passportId, passport.data, 'Update')
  const navigate = useNavigate()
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
  const lead = (
    <Notice title="An update adds, it does not replace">
      <p>Earlier versions stay in the history. Change only what is different now.</p>
    </Notice>
  )
  const whatHappens = (
    <div className="space-y-2.5 rounded-lg bg-well px-3.5 py-3">
      <p className="type-label">When you write the update</p>
      <ol className="grid grid-cols-1 gap-2 text-[0.8125rem] leading-5 sm:grid-cols-3">
        {['The form is checked.', 'A new entry is added.', 'The public page shows it.'].map((line, at) => (
          <li key={line} className="flex items-start gap-2">
            <span className="grid size-5 shrink-0 place-content-center rounded-full bg-card text-[0.6875rem] font-semibold tabular-nums shadow-elevation-1">{at + 1}</span>
            {line}
          </li>
        ))}
      </ol>
      <p className="type-meta text-muted-foreground">An update cannot withdraw a fact an earlier entry made public.</p>
    </div>
  )

  return bound == null ? (
    <Page width="form" crumbs={crumbs} title={TITLE} description="A new state carrying the payload you submit. The current public payload is filled in.">
      <ManifestUpdate passport={view} needsClaimCode={needsClaimCode} onDone={done} cancel={cancel} whatHappens={whatHappens} lead={lead} />
    </Page>
  ) : (
    <Page width="form" crumbs={crumbs} title={TITLE} description="A new state carrying the complete product document you submit. Its public part is written on chain and its restricted part is sealed again.">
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
          profile={profile.data}
          initial={{ payload: isRecord(passport.payload) ? passport.payload : {} }}
          submitLabel="Write the update"
          busy={busy}
          error={error}
          onSubmit={submit}
          cancel={cancel}
          whatHappens={whatHappens}
          lead={
            <>
              {lead}
              {/* Not a caution in the caution colour, which is kept for two notices; it is still said before the fields it is about. */}
              <Notice title="Owner-tier fields start empty">
                <p>The API never returns the encrypted owner tier, so those fields are blank here. What you submit becomes the new owner tier; leave them blank and it is written blank.</p>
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
  const [opened, setOpened] = useState<{ reading?: AuthorisedReading; error?: unknown }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  // A brand member's restricted part is opened straight away; a recipient gives the claim code first.
  const auto = useLoad(() => (needsClaimCode ? Promise.resolve(undefined) : api.authorisedView(passport.passportId)), [passport.passportId, needsClaimCode])
  const reading = opened?.reading ?? auto.data
  const ready = needsClaimCode ? opened != null : !auto.loading

  async function open(event: FormEvent) {
    event.preventDefault()
    try {
      setOpened({ reading: await api.authorisedView(passport.passportId, claimCode) })
    } catch (cause) {
      setOpened({ error: cause })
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
          <ClaimCodeField value={claimCode} onChange={setClaimCode} />
          {opened?.error == null ? null : <ErrorNotice error={opened.error} title="The restricted part was not opened" />}
          <Button type="submit" variant="outline">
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
            key={whole == null ? 'public' : 'whole'}
            profile={profile.data as BoundProfile}
            policy={{ host: health?.identifiers.host ?? window.location.host, prefix: health?.identifiers.prefix ?? '952' }}
            passportId={passport.passportId}
            initialProduct={whole ?? publicProduct}
            submitLabel="Write the update"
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
