// The brand's view of one passport, in four tabs: what it says, its history
// in the journal, handing it on, and the claims and events that concern it.
// Updating and signing a claim are pages of their own; handing on and
// retiring are dialogs. A passport that was handed on is held by a recipient,
// and every action then needs the claim code they accepted with.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowLeftRight, Ellipsis, ExternalLink, Link2, Pencil, Send, Trash2, UserCheck } from 'lucide-react'
import { useHealth } from '@/lib/session'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { TabsContent } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { Copyable, CopyButton, DefinitionList, DemoTag, ErrorNotice, Field, Loading, Mono, Notice, Section, Status, StatusBadge, Time, YesNo, entriesOf, linkClass } from '@/components/bits'
import { TierBadge } from '@/components/bound/pieces'
import { HolderReading, boundPayload } from '@/components/bound/readings'
import { DeclareErrorDialog } from '@/components/claim-dialog'
import { DevNote } from '@/components/developer'
import { CodeChip, Steps } from '@/components/guide'
import { ClaimCodeField } from '@/components/claim-code-field'
import { EventsNaming, SuppliedDataNotice } from '@/components/epcis-events'
import { RequireAccount } from '@/components/layout'
import { LifecycleClaims } from '@/components/lifecycle-claims'
import { Page } from '@/components/page'
import { PageTab, usePageTab } from '@/components/page-tabs'
import { passportPathOf, passportTitleOf, usePassportCrumbs } from '@/components/passport-crumbs'
import { RecordNotice } from '@/components/reading'
import { TermHint } from '@/components/term-hint'
import { api, type OfferView, type PassportView, type StateView } from '@/lib/api'
import { useBrandName } from '@/lib/brands'
import { passportSpellings } from '@/lib/epcis'
import { STAMP_KEYS, holderLabel, humanise, parseIdentifier, passportIdFromRef, publicPathOf, shortKey, shortTxid } from '@/lib/format'
import type { LifecycleClaimView } from '@/lib/lifecycle'
import { opLabel } from '@/lib/reading'
import { useUnits } from '@/lib/units'
import { useLoad } from '@/lib/use-load'

type DialogKind = 'offer' | 'retire'

const TABS = ['overview', 'history', 'hand-on', 'claims'] as const

export function Passport() {
  return (
    <RequireAccount>
      <PassportPage />
    </RequireAccount>
  )
}

function PassportPage() {
  const { health } = useHealth()
  const { state, search } = useLocation()
  const navigate = useNavigate()
  const { ref = '' } = useParams()
  const passportId = passportIdFromRef(ref)
  const passport = useLoad(() => api.passport(passportId), [passportId])
  const offers = useLoad(() => api.passportOffers(passportId), [passportId])
  const claims = useLoad(() => api.passportClaims(passportId), [passportId])
  const [dialog, setDialog] = useState<DialogKind>()
  const [declaring, setDeclaring] = useState<LifecycleClaimView>()
  const [tab, setTab] = usePageTab(TABS)
  const crumbs = usePassportCrumbs(passportId, passport.data)
  const brand = useBrandName(passport.data?.brandId)
  const title = passportTitleOf(passportId, passport.data)
  // Arriving from the issue form is kept for this visit only: the entry is cleared, so a reload or a step back is an ordinary visit.
  const [issued] = useState(() => (state?.issued === true ? passportId : undefined))
  useEffect(() => {
    if (state?.issued === true) void navigate({ search }, { replace: true, state: null })
  }, [navigate, search, state])
  const units = useUnits(passport.data == null || boundPayload(passport.data.payload) != null ? undefined : passport.data.profile)

  if (passport.loading) {
    return (
      <Page crumbs={crumbs} title={title}>
        <Loading what="Loading the passport" />
      </Page>
    )
  }
  if (passport.error != null || passport.data == null) {
    return (
      <Page crumbs={crumbs} title={title}>
        <ErrorNotice
          error={passport.error ?? new Error('no answer')}
          title="This passport could not be loaded"
          action={
            <>
              <Button variant="outline" size="sm" onClick={passport.reload}>
                Try again
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link to="/brands">Back to your brands</Link>
              </Button>
            </>
          }
        />
      </Page>
    )
  }

  const view = passport.data
  const needsClaimCode = view.holder.party.startsWith('recipient:')
  const retired = view.status === 'retired'
  // A passport under a retired profile is shown as it was written. The API refuses every write for it, so none is offered.
  const profileRetired = view.profileRetired
  const unsettled = view.states.some((s) => s.network !== 'accepted' && s.network !== 'dry-run')
  const closed = view.status !== 'active' || profileRetired != null || unsettled
  const ident = parseIdentifier(view.passportId)
  const publicPath = publicPathOf(view.passportId, health?.identifiers.host)
  // Straight after issuing, the next thing to do is see what the public sees, so that leads. On every other visit the page is for managing the passport.
  const justIssued = issued === passportId && publicPath != null
  const close = () => setDialog(undefined)
  // Under a profile held by a binding the payload is one product document, split into a public and a restricted part.
  const bound = boundPayload(view.payload)
  const openOffers = offers.data?.filter((offer) => offer.status === 'open').length ?? 0
  const claimCount = claims.data == null ? 0 : claims.data.lifecycle.length + claims.data.historical.length
  const updatePath = `${passportPathOf(view.passportId).split('?')[0]}/update`
  const claimPath = `${passportPathOf(view.passportId).split('?')[0]}/claim`

  return (
    <Page
      crumbs={crumbs}
      title={title}
      // The Demonstration notice comes before the name, as it does on the public page.
      notice={<RecordNotice payload={view.payload} />}
      tags={
        <>
          <StatusBadge status={view.status} />
          {view.demonstration ? <DemoTag /> : null}
        </>
      }
      identifier={<div className="min-w-0 flex-1 space-y-2">
        {justIssued && (
          <Notice tone="positive" role="status" title="Your passport is ready" className="mb-4" action={<Button asChild><Link to={publicPath}><ExternalLink aria-hidden />View public passport</Link></Button>}>
            <p>Check what anyone with its link can read.</p>
          </Notice>
        )}
        <Copyable text={view.passportId} label="Copy passport link" sunk />
        {health && !health.livePublishing && <p className="type-meta text-muted-foreground">This app previews the public page locally. A localhost link may not open on another phone.</p>}
      </div>}
      facts={[
        ...(ident == null ? [] : [{ label: 'Serial', value: ident.serial, mono: true }, { label: 'GTIN', value: ident.gtin, mono: true }]),
        { label: 'Profile', value: view.profile, mono: true },
        { label: 'Managed holder', value: <Party party={view.holder.party} brandId={view.brandId} brandName={brand.name} />, detail: <Mono className="text-xs">{shortKey(view.holder.controllerKey)}</Mono> },
        { label: 'Issued', value: <Time iso={view.createdAt} /> },
      ]}
      tabs={{
        value: tab,
        onValueChange: setTab,
        list: (
          <>
            <PageTab value="overview">Overview</PageTab>
            <PageTab value="history" count={view.journal.states}>
              History
            </PageTab>
            <PageTab value="hand-on" count={openOffers === 0 ? undefined : openOffers}>
              Transfers
            </PageTab>
            <PageTab value="claims" count={claimCount === 0 ? undefined : claimCount}>
              Claims and events
            </PageTab>
          </>
        ),
      }}
      actions={
        <>
          {/* A passport that takes no more changes only has its public page. The notice below the tabs says why. */}
          {closed ? null : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                {/* A menu names its trigger's slot, and a button's look hangs on that name, so it is given back. */}
                <Button variant="outline" size="icon" data-slot="button" aria-label="More actions">
                  <Ellipsis aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56">
                <DropdownMenuItem variant="destructive" onSelect={() => setDialog('retire')}>
                  <Trash2 aria-hidden />
                  Retire the passport
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {publicPath && !justIssued && <Button asChild variant="outline"><Link to={publicPath}><ExternalLink aria-hidden />View public passport</Link></Button>}
          {closed ? null : (
            <>
              <Button variant="outline" onClick={() => setDialog('offer')}>
                <ArrowLeftRight aria-hidden />
                Transfer passport
              </Button>
              <Button asChild variant={justIssued ? 'outline' : 'default'}>
                <Link to={updatePath}>
                  <Pencil aria-hidden />
                  Update
                </Link>
              </Button>
            </>
          )}
        </>
      }
    >
      {retired ? <Notice title="Retired">No further state can be written.</Notice> : null}
      {!retired && unsettled ? (
        <Notice title="An entry has not been accepted by the network">
          <p>
            Nothing new can be written until it is settled. The{' '}
            <Link to="?tab=history" className={linkClass}>
              History tab
            </Link>{' '}
            shows which entry it is.
          </p>
        </Notice>
      ) : null}
      {profileRetired == null ? null : (
        <Notice title={`Profile ${view.profile} is retired`}>
          <p>
            This passport stays as it was written, and its product data is not checked against the retired profile. No further state, hand-on or claim is made for it. {profileRetired.replacedBy} replaces the profile, and nothing converts this passport: issue a new one under the replacement.
          </p>
        </Notice>
      )}
      {needsClaimCode ? (
        <Notice title="Managed for the recipient">
          <p>The operator holds the spending key. Holder requests now need the claim code the recipient accepted with.</p>
        </Notice>
      ) : null}

        <TabsContent value="overview" className="space-y-8">
          {bound == null ? (
            <Section title="Public data" aside={<TierBadge tier="public" tag />} description="What anyone can read on the public page. Restricted fields are sealed, so they are not shown here.">
              <div className="rounded-card border bg-card px-5 py-2 shadow-elevation-1 sm:px-6">
                <DefinitionList entries={entriesOf(view.payload, STAMP_KEYS, humanise, units)} twoUp />
              </div>
            </Section>
          ) : (
            <HolderReading passportId={view.passportId} payload={bound} needsClaimCode={needsClaimCode} />
          )}

          <DevNote
            page="apps/web/src/pages/passport.tsx"
            title="Where this page reads from"
            flow={[['Journal', 'holds what the platform wrote'], ['API', 'answers /api/passports/:ref'], ['This page', 'shows the brand’s view']]}
            summary="The public page reads the same passport another way: through the reader, as a stranger would."
            routes={['GET /api/passports/:ref', 'GET /api/verify']}
            refs={['api', 'custody', 'bindings']}
          />
        </TabsContent>

        <TabsContent value="history" className="space-y-8">
          <Section title="Journal">
            <dl className="grid grid-cols-3 gap-3 sm:max-w-lg">
              <Stat label="Entries" value={view.journal.states} />
              <Stat label={<TermHint term="Proven">Entries with a proof of being in a block that has also been given to the index.</TermHint>} value={view.journal.proven} />
              <Stat label={<TermHint term="Pending">Entries still waiting for that proof, or for it to reach the index.</TermHint>} value={view.journal.pending} />
            </dl>
          </Section>
          <Section
            title="States"
            description={
              <>
                One row per entry, oldest first. Pending means the proof is missing or hasn’t reached the index yet.{' '}
                <Link to="/operations" className={linkClass}>
                  Operations
                </Link>{' '}
                shows anything still owed.
              </>
            }
          >
            <StatesTable states={view.states} party={(party) => <Party party={party} brandId={view.brandId} brandName={brand.name} />} />
            <StateCards states={view.states} party={(party) => <Party party={party} brandId={view.brandId} brandName={brand.name} />} />
          </Section>
          <DevNote
            page="apps/web/src/pages/passport.tsx"
            title="The journal"
            flow={[['Build', 'and sign the entry'], ['Check', 'it by a reader’s rules'], ['Announce', 'it to the index'], ['Send', 'it to the network'], ['Prove', 'it once it is in a block'], ['Keep', 'the transaction and its proof']]}
            summary="Each step is written to the journal first, so a retry never builds a second transaction."
            files={[
              ['apps/api/src/writer.ts', 'The six steps of a write'],
              ['apps/api/src/worker.ts', 'The waiting steps'],
            ]}
            commands={[['npm run operations', 'Lists what is owed and does one pass']]}
            refs={['writes', 'custody']}
          />
        </TabsContent>

        <TabsContent value="hand-on" className="space-y-8">
          <Section title="Offers">
            {offers.loading ? (
              <Loading what="Loading the offers" />
            ) : offers.error != null || offers.data == null ? (
              <ErrorNotice error={offers.error ?? new Error('no answer')} title="The offers could not be loaded" action={<RetryButton onClick={offers.reload} />} />
            ) : offers.data.length === 0 ? (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">{closed ? 'No offers were made.' : <>No offers yet. Choose <strong className="font-semibold text-foreground">Transfer passport</strong> at the top of the page to make one. The recipient only needs the link and a private code.</>}</p>
                {closed ? null : <Steps
                  steps={[
                    { icon: Link2, title: 'Make an offer', body: 'You get a link and a claim code.' },
                    { icon: Send, title: 'Send both, apart', body: 'The code is shown once. Copy it.' },
                    { icon: UserCheck, title: 'They accept', body: 'The operator holds their key. They use the code for later requests.' },
                  ]}
                />}
              </div>
            ) : (
              <ul className="divide-y overflow-hidden rounded-card border bg-card shadow-elevation-1">
                {offers.data.map((offer) => (
                  <li key={offer.requestId} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="type-label">{String(offer.terms.word ?? '')}</span>
                        <StatusBadge status={offer.status} family="offer" />
                      </div>
                      {typeof offer.terms.note === 'string' && offer.terms.note !== '' ? <p className="text-sm text-muted-foreground">{offer.terms.note}</p> : null}
                      <p className="type-meta text-muted-foreground">
                        Made <Time iso={offer.createdAt} /> · Expires <Time iso={offer.expiresAt} />
                      </p>
                      <p className="type-meta text-muted-foreground">
                        Request <Mono>{offer.requestId}</Mono>
                        {offer.transferTxid == null ? null : (
                          <>
                            {' '}
                            · Transfer <Mono>{shortTxid(offer.transferTxid)}</Mono>
                          </>
                        )}
                      </p>
                    </div>
                    {offer.status === 'open' ? <WithdrawButton offer={offer} needsClaimCode={needsClaimCode} onDone={offers.reload} /> : null}
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <DevNote
            page="apps/web/src/pages/passport.tsx"
            title="Why a recipient needs only a code"
            flow={[['Offer', 'makes a link and a claim code'], ['Recipient', 'enters the code'], ['Platform', 'signs for them'], ['Transfer', 'is written']]}
            summary="The operator holds the spending keys. The claim code authorises requests to this service."
            routes={['POST /api/passports/:ref/offer', 'POST /api/offers/:requestId/accept']}
            refs={['custody', 'api']}
          />
        </TabsContent>

        <TabsContent value="claims" className="space-y-10">
          <Section
            title="Lifecycle claims"
            action={
              profileRetired != null ? null : (
                <Button asChild variant="outline" size="sm">
                  <Link to={claimPath}>Sign a lifecycle claim</Link>
                </Button>
              )
            }
          >
            {claims.loading ? (
              <Loading what="Loading the claims" />
            ) : claims.error != null || claims.data == null ? (
              <ErrorNotice error={claims.error ?? new Error('no answer')} title="The claims could not be loaded" action={<RetryButton onClick={claims.reload} />} />
            ) : (
              <LifecycleClaims reading={claims.data} onDeclareError={closed ? undefined : setDeclaring} emptyText="No lifecycle claim concerns this passport. A claim is one EPCIS event a named party signed, on its own rail; it never spends the passport." />
            )}
          </Section>

          {/* Kept apart from everything above. The sections above are this passport's own record: states its holder signed and claims their issuers signed. What follows is data other parties supplied, and none of it is signed. */}
          <Section title="Events that name this product">
            <div className="space-y-4">
              <SuppliedDataNotice />
              {/* Where this list looked, and where else to look: one line, with the two spellings to copy. */}
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5 type-meta text-muted-foreground">
                Searched under
                {passportSpellings(view.passportId).map((spelling) => (
                  <CodeChip key={spelling}>{spelling}</CodeChip>
                ))}
                <span>
                  This list changes nothing in the passport's own record. An event that writes this product another way is found on the{' '}
                  <Link to="/events?tab=find" className={linkClass}>
                    Events page
                  </Link>
                  .
                </span>
              </p>
              <EventsNaming identifiers={passportSpellings(view.passportId)} />
            </div>
          </Section>
          <DevNote
            page="apps/web/src/pages/passport.tsx"
            title="Signing a claim needs a grant first"
            flow={[['Grant file', 'is written by the operator'], ['Member', 'fills in a claim'], ['API', 'checks the grant'], ['Claim', 'is signed']]}
            summary="With no grant file every claim is refused as authority-unavailable."
            settings={['LIFECYCLE_AUTHORITY_GRANTS_FILE']}
            routes={['POST /api/passports/:ref/claims']}
            refs={['claims', 'epcisExchange', 'epcis']}
          />
        </TabsContent>

      {dialog === 'offer' ? <HandOnDialog passportId={view.passportId} needsClaimCode={needsClaimCode} onClose={close} refreshOffers={offers.reload} /> : null}
      {dialog === 'retire' ? <RetireDialog passportId={view.passportId} needsClaimCode={needsClaimCode} onClose={close} onDone={passport.setData} /> : null}
      {declaring == null ? null : <DeclareErrorDialog passportId={view.passportId} claim={declaring} onClose={() => setDeclaring(undefined)} onDone={claims.reload} />}
    </Page>
  )
}

/** A party of the journal by a name a person reads: a brand by its name, a recipient by the offer they accepted, shortened. The whole identifier is in the title. */
function Party({ party, brandId, brandName }: { party: string; brandId: string; brandName: string | undefined }) {
  const separator = party.indexOf(':')
  const scope = separator < 0 ? '' : party.slice(0, separator)
  const id = party.slice(separator + 1)
  if (scope === 'brand' && id === brandId && brandName != null) return <span title={party}>{brandName}</span>
  if (scope === 'recipient') {
    return (
      // The offer's short key stays in one piece; the words before it wrap in a narrow cell.
      <span title={party}>
        Recipient of offer <Mono className="whitespace-nowrap">{shortKey(id)}</Mono>
      </span>
    )
  }
  return <span title={party}>{holderLabel(party)}</span>
}

function RetryButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="outline" size="sm" onClick={onClick}>
      Try again
    </Button>
  )
}

function Stat({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-card border bg-card px-4 py-3.5 shadow-elevation-1">
      {/* As tall as a term that can be pressed, so the figures line up whether or not their label is one. */}
      <dt className="flex min-h-7 items-center text-xs font-medium tracking-[0.02em] text-muted-foreground touch:min-h-11">{label}</dt>
      <dd className="text-[1.75rem] leading-8 font-semibold tracking-[-0.02em] tabular-nums">{value}</dd>
    </div>
  )
}

/** What each column of the journal means. The same words serve the table's headings and the cards a narrow screen gets. */
const TERMS = {
  index: 'What the index said when this entry was announced to it. Readers ask the index for a passport, so an entry it has not admitted is one they cannot see yet.',
  network: 'What the BSV network said when the transaction was sent. Dry run means the test wallet stood in for the network and nothing was sent.',
  proven: 'Whether this platform holds a proof that the transaction is in a block.',
  proofPushed: 'Has the index received the proof that this transaction is in a block?',
}

function StateIndex({ state }: { state: StateView }) {
  return (
    <>
      <Status family="index" value={state.index} />
      {state.refusal == null ? null : <div className="mt-1 max-w-xs text-xs whitespace-normal text-muted-foreground">{state.refusal}</div>}
    </>
  )
}

/** The journal's states as a table, on a screen wide enough for one. */
function StatesTable({ states, party }: { states: StateView[]; party: (party: string) => ReactNode }) {
  return (
    <div className="hidden xl:block">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Entry</TableHead>
            <TableHead>Time</TableHead>
            <TableHead>Actor</TableHead>
            <TableHead>
              <TermHint term="Index">{TERMS.index}</TermHint>
            </TableHead>
            <TableHead>
              <TermHint term="Network">{TERMS.network}</TermHint>
            </TableHead>
            <TableHead>
              <TermHint term="Proven">{TERMS.proven}</TermHint>
            </TableHead>
            <TableHead>
              <TermHint term="Proof pushed">{TERMS.proofPushed}</TermHint>
            </TableHead>
            <TableHead>Block</TableHead>
            <TableHead>Txid</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {states.map((state) => (
            <TableRow key={state.txid}>
              <TableCell>
                <span className="font-medium">{opLabel(state.op)}</span> <span className="font-mono text-xs text-muted-foreground">{state.op}</span>
              </TableCell>
              <TableCell>
                <Time iso={state.timestamp} />
              </TableCell>
              <TableCell>{party(state.actor)}</TableCell>
              <TableCell>
                <StateIndex state={state} />
              </TableCell>
              <TableCell>
                <Status family="network" value={state.network} />
              </TableCell>
              <TableCell>
                <YesNo value={state.proven} />
              </TableCell>
              <TableCell>
                <YesNo value={state.proofPushed} />
              </TableCell>
              <TableCell>{state.blockHeight ?? <span className="text-muted-foreground">none</span>}</TableCell>
              <TableCell>
                <Copyable text={state.txid} label="Copy transaction ID">
                  {shortTxid(state.txid)}
                </Copyable>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

/** The same states as one card each, for a screen too narrow for the table's nine columns. */
function StateCards({ states, party }: { states: StateView[]; party: (party: string) => ReactNode }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:hidden">
      {states.map((state) => (
        <li key={state.txid} className="space-y-3 rounded-card border bg-card p-4 shadow-elevation-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span>
              <span className="font-medium">{opLabel(state.op)}</span> <span className="font-mono text-xs text-muted-foreground">{state.op}</span>
            </span>
            <Time iso={state.timestamp} className="text-sm text-muted-foreground" />
          </div>
          <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)] items-center gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Actor</dt>
            <dd className="min-w-0 break-words">{party(state.actor)}</dd>
            <dt className="text-muted-foreground">
              <TermHint term="Index">{TERMS.index}</TermHint>
            </dt>
            <dd>
              <StateIndex state={state} />
            </dd>
            <dt className="text-muted-foreground">
              <TermHint term="Network">{TERMS.network}</TermHint>
            </dt>
            <dd>
              <Status family="network" value={state.network} />
            </dd>
            <dt className="text-muted-foreground">
              <TermHint term="Proven">{TERMS.proven}</TermHint>
            </dt>
            <dd>
              <YesNo value={state.proven} />
            </dd>
            <dt className="text-muted-foreground">
              <TermHint term="Proof pushed">{TERMS.proofPushed}</TermHint>
            </dt>
            <dd>
              <YesNo value={state.proofPushed} />
            </dd>
            <dt className="text-muted-foreground">Block</dt>
            <dd>{state.blockHeight ?? <span className="text-muted-foreground">none</span>}</dd>
            <dt className="text-muted-foreground">Txid</dt>
            <dd className="min-w-0">
              <Copyable text={state.txid} label="Copy transaction ID">
                {shortTxid(state.txid)}
              </Copyable>
            </dd>
          </dl>
        </li>
      ))}
    </ul>
  )
}

function WithdrawButton({ offer, needsClaimCode, holderClaimCode, onDone }: { offer: OfferView; needsClaimCode: boolean; holderClaimCode?: string; onDone: (withdrawn: OfferView) => void }) {
  const [claimCode, setClaimCode] = useState(holderClaimCode ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  async function withdraw() {
    setBusy(true)
    setError(undefined)
    try {
      onDone(await api.withdrawOffer(offer.requestId, needsClaimCode ? claimCode : undefined))
      toast.success('Offer withdrawn')
    } catch (cause) {
      setError(cause)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
      <div className="flex items-center gap-2">
        {needsClaimCode && holderClaimCode == null ? <Input type="password" value={claimCode} onChange={(e) => setClaimCode(e.target.value)} placeholder="Claim code" className="w-40" aria-label="Claim code" autoComplete="off" spellCheck={false} /> : null}
        <Button variant="outline" size="sm" onClick={withdraw} disabled={busy || (needsClaimCode && claimCode === '')}>
          {busy ? 'Working' : 'Withdraw'}
        </Button>
      </div>
      {error == null ? null : <span className="max-w-xs whitespace-normal text-xs text-destructive">{error instanceof Error ? error.message : String(error)}</span>}
    </div>
  )
}

function HandOnDialog({ passportId, needsClaimCode, onClose, refreshOffers }: { passportId: string; needsClaimCode: boolean; onClose: () => void; refreshOffers: () => void }) {
  const [word, setWord] = useState('Handed on')
  const [note, setNote] = useState('')
  const [claimCode, setClaimCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const [result, setResult] = useState<{ offer: OfferView; claimCode?: string }>()

  const attempt = useRef<{ termsKey: string; requestId: string; pending: boolean } | undefined>(undefined)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (attempt.current?.pending) return
    const terms = { word: word.trim(), ...(note.trim() === '' ? {} : { note: note.trim() }) }
    const termsKey = JSON.stringify([passportId, terms])
    if (attempt.current?.termsKey !== termsKey) attempt.current = { termsKey, requestId: crypto.randomUUID(), pending: false }
    const submission = attempt.current
    submission.pending = true
    setBusy(true)
    setError(undefined)
    try {
      const answer = await api.offerPassport(passportId, { requestId: submission.requestId, terms, ...(needsClaimCode ? { claimCode } : {}) })
      setResult(answer)
      if (answer.offer.status === 'open') toast.success('Offer made')
    } catch (cause) {
      setError(cause)
    } finally {
      submission.pending = false
      setBusy(false)
      // The server may have saved the offer even if its response was lost.
      refreshOffers()
    }
  }

  const open = result?.offer.status === 'open' && Date.parse(result.offer.expiresAt) > Date.now()
  const acceptUrl = result == null ? '' : `${window.location.origin}/accept/${encodeURIComponent(result.offer.requestId)}`

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Transfer passport</DialogTitle>
          <DialogDescription>The passport transfers only when the recipient accepts with a private code. The operator holds the spending key and signs for them. Anyone who keeps the code can act for them.</DialogDescription>
        </DialogHeader>
        {result == null ? (
          <form onSubmit={submit} className="space-y-4">
            <Field label="Reason for transfer" htmlFor="offer-word" required help="One word for what is happening, for example Sold or Gifted.">
              <Input id="offer-word" disabled={busy} value={word} onChange={(e) => setWord(e.target.value)} required pattern=".*\S.*" maxLength={40} />
            </Field>
            <Field label="Note" htmlFor="offer-note" help="Shown to the recipient before they decide.">
              <Textarea id="offer-note" disabled={busy} value={note} onChange={(e) => setNote(e.target.value)} maxLength={400} />
            </Field>
            {needsClaimCode ? <ClaimCodeField value={claimCode} onChange={setClaimCode} disabled={busy} /> : null}
            {error == null ? null : <ErrorNotice error={error} title="The offer could not be confirmed" />}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? 'Working' : 'Create transfer offer'}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="space-y-4">
            <p className="text-sm">
              Offer <Mono>{result.offer.requestId}</Mono> is {result.offer.status === 'open' && !open ? 'expired' : result.offer.status}. {open ? (
                <>
                  Expires <Time iso={result.offer.expiresAt} />.
                </>
              ) : null}
            </p>
            {result.offer.status === 'open' && result.claimCode == null ? (
              <div className="space-y-2">
                <p>The claim code was returned when this offer was created. If you need a replacement code, withdraw this offer and make a new one.</p>
                <WithdrawButton
                  offer={result.offer}
                  needsClaimCode={needsClaimCode}
                  holderClaimCode={claimCode}
                  onDone={(offer) => {
                    setResult({ offer })
                    refreshOffers()
                  }}
                />
              </div>
            ) : null}
            {open ? (
              <>
                {result.claimCode != null ? (
                  <div className="rounded-lg border border-input bg-well p-4">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Claim code</p>
                    <div className="mt-1 flex items-center gap-2">
                      <code className="text-2xl font-semibold tracking-wider">{result.claimCode}</code>
                      <CopyButton text={result.claimCode} label="Copy the claim code" />
                    </div>
                    <p className="mt-3 text-sm">Send the code privately, separately from the link. It is shown once. Delete your copy after delivery. Anyone with the code can act for the recipient while they hold the passport.</p>
                  </div>
                ) : null}
                <Field label="Accept link" help="Where the recipient enters the code.">
                  <Copyable text={acceptUrl} label="Copy the accept link" />
                </Field>
              </>
            ) : null}
            <DialogFooter>
              {result.offer.status === 'withdrawn' ? (
                <Button variant="outline" onClick={() => { attempt.current = undefined; setResult(undefined) }}>Make a new offer</Button>
              ) : null}
              <Button onClick={onClose}>Done</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function RetireDialog({ passportId, needsClaimCode, onClose, onDone }: { passportId: string; needsClaimCode: boolean; onClose: () => void; onDone: (view: PassportView) => void }) {
  const [reason, setReason] = useState('')
  const [claimCode, setClaimCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      const view = await api.retirePassport(passportId, { reason: reason.trim(), ...(needsClaimCode ? { claimCode } : {}) })
      onDone(view)
      toast.success('Passport retired')
      onClose()
    } catch (cause) {
      setError(cause)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Retire the passport</DialogTitle>
          <DialogDescription>This permanently closes the passport. People can still read its history. You cannot update or transfer it again.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Reason" htmlFor="retire-reason" required>
            <Input id="retire-reason" value={reason} onChange={(e) => setReason(e.target.value)} required pattern=".*\S.*" maxLength={200} placeholder="Recycled, destroyed, withdrawn" />
          </Field>
          {needsClaimCode ? <ClaimCodeField value={claimCode} onChange={setClaimCode} /> : null}
          {error == null ? null : <ErrorNotice error={error} title="The retirement was refused" />}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={busy}>
              {busy ? 'Working' : 'Retire'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

