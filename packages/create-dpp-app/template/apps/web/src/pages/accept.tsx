import { useState, type ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Copyable, DefinitionList, ErrorNotice, Field, Loading, Notice, Section, StatusBadge, Time, ValueView } from '@/components/bits'
import { DevNote } from '@/components/developer'
import { ReadMore } from '@/components/guide'
import { Page } from '@/components/page'
import { api, type AcceptResult, type OfferView } from '@/lib/api'
import { verifyPathOf } from '@/components/verify-form'
import { humanise, offerIdFromPath, publicPathOf, shortTxid } from '@/lib/format'
import { productNameOf, serialTitleOf } from '@/lib/reading'
import { useHealth } from '@/lib/session'
import { useLoad } from '@/lib/use-load'

const TITLE = 'Review a transfer offer'

export function Accept() {
  const requestId = offerIdFromPath(useLocation().pathname)
  if (requestId == null) {
    return (
      <Page width="reading" title="This offer link does not work">
        <ErrorNotice error={new Error('The offer link contains an invalid request ID.')} title="The offer could not be loaded" />
        <p className="text-sm text-muted-foreground">Check that the whole link was copied, or ask the person who sent it for a new one.</p>
      </Page>
    )
  }
  return <AcceptOffer key={requestId} requestId={requestId} />
}

/** The passport an offer is for, so a recipient can look before deciding. The name is read from this platform's journal when it has the passport; the link works either way. */
function OfferedPassport({ passportId, open }: { passportId: string; open: boolean }) {
  const journal = useLoad(() => api.passport(passportId).catch(() => undefined), [passportId])
  const publicPath = publicPathOf(passportId, useHealth().health?.identifiers.host)
  return (
    <Section title="The passport" description={open ? 'Read it before you decide. Looking at it accepts nothing.' : undefined}>
      <div className="space-y-3 rounded-card border bg-card p-4 shadow-elevation-1 sm:p-5">
        <div className="space-y-1.5">
          {journal.loading ? <Loading shape="line" what="Reading the passport" /> : <p className="type-heading [overflow-wrap:anywhere]">{productNameOf(journal.data?.payload) ?? serialTitleOf(passportId)}</p>}
          <Copyable text={passportId} label="Copy the identifier" sunk />
        </div>
        <Button asChild variant="outline" size="sm">
          <Link to={publicPath ?? verifyPathOf(passportId)} target="_blank" rel="noopener">
            Read the passport
            <ExternalLink aria-hidden />
            <span className="sr-only">(opens in a new tab)</span>
          </Link>
        </Button>
      </div>
    </Section>
  )
}

function AcceptOffer({ requestId }: { requestId: string }) {
  const { health } = useHealth()
  const offer = useLoad(() => api.offer(requestId), [requestId])
  const [claimCode, setClaimCode] = useState('')
  const [busy, setBusy] = useState<'accept' | 'decline'>()
  const [error, setError] = useState<unknown>()
  const [missingCode, setMissingCode] = useState(false)
  const [accepted, setAccepted] = useState<AcceptResult>()
  const [declined, setDeclined] = useState<OfferView>()

  if (offer.loading) {
    return (
      <Page width="reading" title={TITLE}>
        <Loading what="Loading the offer" />
      </Page>
    )
  }
  if (offer.error != null || offer.data == null) {
    return (
      <Page width="reading" title="This offer could not be loaded">
        <ErrorNotice
          error={offer.error ?? new Error('no answer')}
          title="The offer could not be loaded"
          action={
            <Button variant="outline" size="sm" onClick={offer.reload}>
              Try again
            </Button>
          }
        />
        <p className="text-sm text-muted-foreground">If the link is old, the offer may have been withdrawn or replaced. Ask the person who sent it.</p>
      </Page>
    )
  }
  const preview = offer.data
  const publicPath = publicPathOf(preview.passportId, health?.identifiers.host)
  const open = preview.status === 'open' && accepted == null && declined == null
  const { word, note, ...otherTerms } = preview.terms

  async function act(kind: 'accept' | 'decline') {
    if (claimCode.trim() === '') {
      setMissingCode(true)
      document.getElementById('claimCode')?.focus()
      return
    }
    setBusy(kind)
    setError(undefined)
    try {
      if (kind === 'accept') {
        setAccepted(await api.acceptOffer(requestId, claimCode.trim()))
        toast.success('Accepted. The operator manages this passport for you.')
      } else {
        setDeclined(await api.declineOffer(requestId, claimCode.trim()))
        toast.success('Declined. Nothing was written.')
      }
      offer.reload()
    } catch (cause) {
      setError(cause)
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <Page width="reading" title={accepted != null ? 'Transfer accepted' : declined != null ? 'Transfer declined' : TITLE} description={accepted != null || declined != null ? undefined : "Check the item and the offer before you decide. Accepting gives you control of the passport through this service. It does not prove ownership of the item."}>
      <OfferedPassport passportId={preview.passportId} open={open} />

      <Section title="The offer">
        <div className="rounded-card border bg-card px-4 py-1 shadow-elevation-1 sm:px-5">
        <DefinitionList
          entries={[
            ['Reason for transfer', <span key="w" className="font-medium">{String(word ?? '')}</span>],
            ...(typeof note === 'string' && note !== '' ? [['Note', note] as [string, string]] : []),
            ...Object.entries(otherTerms).map(([k, v]) => [humanise(k), <ValueView key={k} value={v} />] as [string, ReactNode]),
            ['Expires', <Time key="e" iso={preview.expiresAt} />],
            ['Status', <StatusBadge key="s" status={preview.status} family="offer" />],
          ]}
        />
        </div>
      </Section>

      {accepted != null ? (
        <Card className="border-[color-mix(in_oklab,var(--positive)_45%,var(--border))]">
          <CardHeader>
            <CardTitle>Accepted</CardTitle>
            <CardDescription>The service recorded the transfer and holds your spending key.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Field label="Transaction">
              <Copyable text={accepted.transferTxid} label="Copy the transaction ID">
                {shortTxid(accepted.transferTxid)}
              </Copyable>
            </Field>
            <p className="text-sm">Keep your claim code private. You need it for later requests to this service. Anyone who kept a copy can also act for you while you hold the passport.</p>
            {publicPath == null ? null : (
              <Button asChild variant="outline">
                <Link to={publicPath}>Open the passport page</Link>
              </Button>
            )}
          </CardContent>
        </Card>
      ) : declined != null ? (
        <Card>
          <CardHeader>
            <CardTitle>Declined</CardTitle>
            <CardDescription>Nothing was written. The offer is closed.</CardDescription>
          </CardHeader>
        </Card>
      ) : !open ? (
        <Notice title={`This offer is ${humanise(preview.status).toLowerCase()}`}>
          {preview.status === 'superseded' ? (
            <p>The passport changed edition. Ask the holder for a new offer. Any earlier acceptance stays with the previous record.</p>
          ) : (
            <p>Nothing can be done with it.</p>
          )}
        </Notice>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Your claim code</CardTitle>
            <CardDescription>Accept to have the operator manage the passport for you. Decline to close this offer and leave the current holder in control.</CardDescription>
            <p className="pt-1 text-sm">The operator holds the spending key and signs for you. If the service disappears, the code cannot recover the key or let you continue in another wallet.</p>
            <p className="text-sm">Anyone with the code can act for you after acceptance, including the sender if they kept a copy.</p>
          </CardHeader>
          <CardContent className="space-y-4">
            <Field
              label="Claim code"
              htmlFor="claimCode"
              required
              error={missingCode ? 'Enter the claim code first.' : undefined}
              help="Ask the sender to share the code privately, separately from the link. Keep it safe. Anyone with it can accept or decline. This service cannot recover it."
            >
              <Input id="claimCode" type="password" aria-describedby="claimCode-help" required value={claimCode} onChange={(e) => { setClaimCode(e.target.value); setMissingCode(false) }} autoComplete="off" autoCapitalize="none" spellCheck={false} />
            </Field>
            {error == null ? null : <ErrorNotice error={error} title="We couldn’t confirm your decision. Check the code and the offer status before trying again." />}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={() => act('decline')} loading={busy === 'decline'} disabled={busy != null}>
                Decline
              </Button>
              <Button onClick={() => act('accept')} loading={busy === 'accept'} disabled={busy != null}>
                Accept
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      <ReadMore refs={['standard']} />
      <DevNote
        page="apps/web/src/pages/accept.tsx"
        title="How acceptance is written"
        flow={[['Claim code', 'is entered by the recipient'], ['Platform', 'signs for them'], ['Transfer', 'is written to the passport']]}
        summary="Only a hash of the code is stored, so a lost code cannot be recovered."
        routes={['POST /api/offers/:requestId/accept', 'POST /api/offers/:requestId/decline']}
        refs={['custody', 'api']}
      />
    </Page>
  )
}
