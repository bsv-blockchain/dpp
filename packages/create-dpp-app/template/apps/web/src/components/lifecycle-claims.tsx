// The lifecycle claims of one passport, on the public reading and on the
// brand's page alike: EPCIS lifecycle claims with each finding on its own
// line, and historical native claims, labelled as historical, apart from
// them. No claim gets an overall verdict, and an anchor is never shown as
// proof of the event, of ownership or of compliance.
import type { ReactNode } from 'react'
import { Anchor, ChevronRight, CircleSlash, Download, FileSignature, KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Mono, Time, ToneBadge, ValueView } from '@/components/bits'
import { FactStrip, sentencesOf } from '@/components/guide'
import { humanise } from '@/lib/format'
import { HISTORICAL_LABEL, HISTORICAL_NOTICE, LIFECYCLE_NOTICE, correctionLabel, findingRows, participationLabel, roleWords, type LifecycleClaimView, type PassportClaimsReading, type RegistryAnswer } from '@/lib/lifecycle'

/**
 * What every list of claims says above it. Its point is always in view, in
 * one line; the notice's own sentences are one press away, a fact to a cell.
 * Reworded into another number of sentences, the notice is shown whole.
 */
function LifecycleFacts() {
  const said = sentencesOf(LIFECYCLE_NOTICE)
  if (said.length !== 5) return <p className="text-sm text-muted-foreground">{LIFECYCLE_NOTICE}</p>
  return (
    <div className="flex gap-3 rounded-lg border bg-well px-4 py-3 text-sm leading-[1.375rem]">
      <CircleSlash className="mt-0.5 size-[1.125rem] shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-semibold">Neither a valid signature nor an anchor proves the event happened, who owns the product, or that anything complies with a rule.</p>
        <details className="group">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 type-meta font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-3.5 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
            What a claim does say
          </summary>
          <FactStrip
            className="mt-2.5"
            facts={[
              { icon: FileSignature, label: 'A claim', text: `${said[0]} ${said[1]}` },
              { icon: KeyRound, label: 'A valid signature', text: said[2] },
              { icon: Anchor, label: 'An anchor', text: said[3] },
              { icon: CircleSlash, label: 'What neither proves', text: said[4] },
            ]}
          />
        </details>
      </div>
    </div>
  )
}

function Registry({ answer }: { answer?: RegistryAnswer }) {
  if (answer == null) return <span className="text-muted-foreground">Not sent to a registry.</span>
  return (
    <span>
      <ToneBadge tone={answer.accepted ? 'neutral' : answer.status === 0 ? 'unknown' : 'fail'}>{answer.accepted ? 'Accepted for storage. Check anchoring separately.' : answer.status === 0 ? 'No response from the registry. Check for the claim before retrying.' : `Registry answered HTTP ${answer.status}`}</ToneBadge>
      {answer.detail == null ? null : <span className="ml-2 text-muted-foreground">{answer.detail}</span>}
    </span>
  )
}

/** A part of a claim that is read only when wanted, folded under its name: an arrow that turns, the name, and a word on how much is inside. */
function Unfold({ title, aside, children }: { title: string; aside?: string; children: ReactNode }) {
  return (
    <details className="group overflow-hidden rounded-lg border bg-well">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 font-medium hover:bg-muted [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
        <span className="min-w-0 flex-1">{title}</span>
        {aside == null ? null : <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">{aside}</span>}
      </summary>
      <div className="border-t bg-card">{children}</div>
    </details>
  )
}

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

function LifecycleClaimItem({ claim, passportId, onDeclareError }: { claim: LifecycleClaimView; passportId: string; onDeclareError?: (claim: LifecycleClaimView) => void }) {
  const participation = participationLabel(claim)
  const correction = correctionLabel(claim)
  const event = claim.event ?? {}
  const others = claim.boundPassports.filter((passportId) => !claim.bindingsHere.some((b) => b.passportId === passportId))
  const canDeclare = onDeclareError != null && claim.record != null && !claim.declaresError && claim.findings?.correction.status !== 'declared-in-error'
  return (
    <li className="space-y-4 p-4 text-sm sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="type-label">{claim.eventType ?? 'EPCIS lifecycle claim'}</span>
        {text(event.bizStep) == null ? null : <ToneBadge tone="muted">{humanise(text(event.bizStep)!)}</ToneBadge>}
        {text(event.action) == null ? null : <ToneBadge tone="muted">{text(event.action)}</ToneBadge>}
        <ToneBadge tone={participation.tone}>{participation.label}</ToneBadge>
        {correction == null ? null : <ToneBadge tone={correction.tone}>{correction.label}</ToneBadge>}
        <Time iso={text(event.eventTime)} className="text-muted-foreground" />
      </div>
      <p className="text-muted-foreground">{participation.sentence}</p>
      {!claim.held ? (
        <p>
          The claim <Mono>{claim.attestationId}</Mono> could not be read: {claim.unavailable}
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-[11rem_minmax(0,1fr)]">
            <dt className="text-muted-foreground">Signed by</dt>
            <dd className="min-w-0">
              <Mono>{claim.issuer}</Mono> <span className="text-muted-foreground">{roleWords(claim.assertedRole)}</span>
            </dd>
            <dt className="text-muted-foreground">Event identifier</dt>
            <dd className="min-w-0">
              <Mono>{claim.eventId}</Mono>
            </dd>
            <dt className="text-muted-foreground">Bound here by</dt>
            <dd className="min-w-0">
              {claim.bindingsHere.length === 0 ? (
                <span className="text-muted-foreground">No binding names this passport.</span>
              ) : (
                claim.bindingsHere.map((binding) => (
                  <div key={`${binding.field}-${binding.identifier}`}>
                    <Mono>{binding.identifier}</Mono>
                    <span className="text-muted-foreground">
                      {' '}
                      in {binding.field}, {binding.level === 'class' ? 'a class of products' : 'one item'}, {binding.status}
                    </span>
                  </div>
                ))
              )}
            </dd>
            <dt className="text-muted-foreground">Other passports</dt>
            <dd>{others.length === 0 ? 'None' : `${others.length} passport${others.length === 1 ? '' : 's'} bound by the same event`}</dd>
            {claim.authorityScope == null ? null : (
              <>
                <dt className="text-muted-foreground">Declared role scope</dt>
                <dd className="min-w-0">
                  <p>{claim.authorityScope.includes(passportId) ? 'The issuer declares this role for this passport.' : 'This passport is outside the issuer’s declared role scope.'}</p>
                  <ul>{claim.authorityScope.map((id) => <li key={id}><Mono>{id}</Mono></li>)}</ul>
                </dd>
              </>
            )}
            <dt className="text-muted-foreground">Found</dt>
            <dd>{claim.foundBy.map((how) => (how === 'anchor' ? 'by an anchor naming this passport' : "among this application's claims")).join(' and ')}</dd>
            {claim.source == null ? null : (
              <>
                <dt className="text-muted-foreground">Source</dt>
                <dd>
                  Imported, from a document with SHA-256 <Mono>{String(claim.source.sourceDigest)}</Mono>. The issuer reports an event someone else supplied.
                </dd>
              </>
            )}
            {claim.record == null ? null : (
              <>
                <dt className="text-muted-foreground">Registry</dt>
                <dd>
                  <Registry answer={claim.record.registry} />
                </dd>
              </>
            )}
          </dl>
          {/* Each finding is a line of three: what was looked at, the answer, and what the answer means. No line is summed into a verdict. */}
          <Unfold title="Findings, one by one" aside={claim.findings == null ? undefined : `${findingRows(claim.findings).length} findings`}>
            {claim.findings == null ? null : (
              <ul className="divide-y">
                {findingRows(claim.findings).map((row) => (
                  <li key={row.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[11rem_8.5rem_minmax(0,1fr)]">
                    <span className="leading-6 font-medium">{row.key === 'authority' ? 'Authority for declared scope' : row.label}</span>
                    <span className="flex min-h-6 items-center justify-self-end sm:justify-self-start">
                      <ToneBadge tone={row.tone}>{humanise(row.status)}</ToneBadge>
                    </span>
                    <span className="col-span-2 leading-6 text-pretty text-muted-foreground sm:col-span-1">{row.sentence}</span>
                  </li>
                ))}
              </ul>
            )}
          </Unfold>
          <Unfold title="The signed event">
            <div className="px-4 py-3">
              <ValueView value={claim.event} />
            </div>
          </Unfold>
          <div className="flex flex-wrap items-center gap-3">
            {claim.record == null ? null : (
              <a href={`/api/lifecycle-claims/${encodeURIComponent(claim.attestationId)}`} download className="inline-flex items-center gap-1 underline underline-offset-4">
                <Download className="size-3.5" aria-hidden />
                Download the signed claim
              </a>
            )}
            {canDeclare ? (
              <Button variant="outline" size="sm" onClick={() => onDeclareError(claim)}>
                Declare in error
              </Button>
            ) : null}
          </div>
        </>
      )}
    </li>
  )
}

export function LifecycleClaims({ reading, onDeclareError, emptyText }: { reading: PassportClaimsReading; onDeclareError?: (claim: LifecycleClaimView) => void; emptyText?: string }) {
  const incomplete = reading.discovery.index !== 'asked' || reading.discovery.relatedClaims === 'incomplete'
  if (reading.lifecycle.length === 0 && reading.historical.length === 0) {
    return (
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>{!incomplete ? (emptyText ?? 'No lifecycle claim was found for this passport.') : 'No lifecycle claim was found in the available records.'}</p>
        {incomplete ? <p>Claim discovery was incomplete. Additional claims may exist.</p> : null}
      </div>
    )
  }
  return (
    <div className="space-y-6">
      {incomplete ? <p className="text-sm text-muted-foreground">Claim discovery was incomplete. This list shows the claims found so far.</p> : null}
      {reading.lifecycle.length === 0 ? null : (
        <div className="space-y-3">
          <LifecycleFacts />
          <ul className="divide-y overflow-hidden rounded-card border bg-card shadow-elevation-1">
            {reading.lifecycle.map((claim) => (
              <LifecycleClaimItem key={claim.attestationId} claim={claim} passportId={reading.passportId} onDeclareError={onDeclareError} />
            ))}
          </ul>
        </div>
      )}
      {reading.historical.length === 0 ? null : (
        <div className="space-y-3">
          <h3 className="text-sm font-medium">{HISTORICAL_LABEL}s</h3>
          <p className="text-sm text-muted-foreground">{HISTORICAL_NOTICE}</p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Historical category</TableHead>
                <TableHead>When</TableHead>
                <TableHead>Issued by</TableHead>
                <TableHead>Signature</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reading.historical.map((claim) => (
                <TableRow key={claim.id}>
                  <TableCell>
                    {claim.claim.eventType} <ToneBadge tone="muted">{HISTORICAL_LABEL}</ToneBadge>
                  </TableCell>
                  <TableCell>
                    <Time iso={claim.claim.timestamp} />
                  </TableCell>
                  <TableCell>{claim.issuedBy}</TableCell>
                  <TableCell>
                    <ToneBadge tone={claim.signature === 'verified' ? 'pass' : 'fail'}>{humanise(claim.signature)}</ToneBadge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}
