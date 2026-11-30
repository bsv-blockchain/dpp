// What the platform still owes the passports it has written. This is the
// operator's page: a member rarely needs it, and it says in plain words what
// the worker does before it shows the worker's own terms.
import { useState, type ReactNode } from 'react'
import { CircleCheck, Play } from 'lucide-react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Copyable, EmptyState, ErrorNotice, Loading, Mono, Section, StatusBadge, Time, ToneBadge } from '@/components/bits'
import { DevNote } from '@/components/guide'
import { Page } from '@/components/page'
import { RequireAccount } from '@/components/layout'
import { passportPathOf } from '@/components/passport-crumbs'
import { api } from '@/lib/api'
import { useBrands } from '@/lib/brands'
import { identifierPathOf, parseIdentifier, shortTxid } from '@/lib/format'
import { opLabel } from '@/lib/reading'
import { useLoad } from '@/lib/use-load'

export function Operations() {
  return (
    <RequireAccount>
      <OperationsPage />
    </RequireAccount>
  )
}

/** A duty in words, with the worker's own name for it kept beside them. */
const DUTIES: Record<string, string> = {
  announce: 'Announce the entry to the index',
  prove: 'Fetch the proof that it is in a block',
  'push-proof': 'Give that proof to the index',
}

/** A passport as the journal's tables name it: its serial and GTIN, leading to its page. */
function PassportLink({ passportId }: { passportId: string }): ReactNode {
  const ident = parseIdentifier(passportId)
  return (
    <Link to={passportPathOf(passportId)} className="group inline-block rounded-sm">
      {ident == null ? (
        <span className="font-mono text-xs underline-offset-4 group-hover:underline">{identifierPathOf(passportId) ?? passportId}</span>
      ) : (
        <>
          <span className="block type-label underline-offset-4 group-hover:underline">Serial {ident.serial}</span>
          <span className="block text-xs text-muted-foreground">GTIN {ident.gtin}</span>
        </>
      )}
    </Link>
  )
}

function OperationsPage() {
  const ops = useLoad(() => api.operations(), [])
  const brands = useBrands()
  const [running, setRunning] = useState(false)
  const [done, setDone] = useState<string[]>()
  const [runError, setRunError] = useState<unknown>()
  const brandName = (brandId: string): string => brands.data?.find((brand) => brand.id === brandId)?.name ?? brandId

  async function run() {
    setRunning(true)
    setRunError(undefined)
    try {
      const answer = await api.runOperations()
      setDone(answer.done)
      toast.success(answer.done.length === 0 ? 'Run finished. Nothing was owed.' : `Run finished. ${answer.done.length} ${answer.done.length === 1 ? 'thing' : 'things'} done.`)
      ops.reload()
    } catch (cause) {
      setRunError(cause)
    } finally {
      setRunning(false)
    }
  }

  return (
    <Page
      title="Operations"
      description="After a passport is written, the platform still has three things to do for each entry: announce it to the index so readers can find it, fetch the proof once the transaction is in a block, and give that proof to the index. A worker does this on its own. This page shows what is still owed, and Run now does one pass straight away."
      actions={
        <Button onClick={run} disabled={running}>
          <Play aria-hidden />
          {running ? 'Running' : 'Run now'}
        </Button>
      }
    >
      {runError == null ? null : <ErrorNotice error={runError} title="The run failed" />}
      {done == null ? null : (
        <div className="rounded-card border bg-card p-4 shadow-elevation-1" role="status">
          <p className="mb-2 text-sm font-medium">Last run</p>
          {done.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing was owed.</p>
          ) : (
            <ul className="list-disc space-y-1 pl-5 font-mono text-xs">
              {done.map((line, i) => (
                <li key={i} className="[overflow-wrap:anywhere]">
                  {line}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {ops.loading ? (
        <Loading what="Loading the duties" shape="table" />
      ) : ops.error != null || ops.data == null ? (
        <ErrorNotice
          error={ops.error ?? new Error('no answer')}
          title="The operations could not be loaded"
          action={
            <Button variant="outline" size="sm" onClick={ops.reload}>
              Try again
            </Button>
          }
        />
      ) : (
        <>
          {ops.data.profiles == null || (ops.data.profiles.engine.available && ops.data.profiles.refused.length === 0) ? null : (
            <Section title="Profiles" description="Problems with the profiles passports are written under.">
              {ops.data.profiles.engine.available ? null : <ErrorNotice error={new Error(ops.data.profiles.engine.problem ?? 'The validation engine cannot be used: its libraries did not load, or the validator service did not answer.')} title="The validation engine is not available" />}
              {ops.data.profiles.refused.length === 0 ? null : (
                <ul className="divide-y rounded-card border bg-card text-sm shadow-elevation-1">
                  {ops.data.profiles.refused.map((refusal) => (
                    <li key={refusal.source} className="space-y-1 p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <ToneBadge tone="fail">Not registered</ToneBadge>
                        <Mono>{refusal.source}</Mono>
                        <Mono className="text-muted-foreground">{refusal.code}</Mono>
                      </div>
                      <p className="text-muted-foreground">{refusal.detail}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}
          <Section title="Still owed">
            {ops.data.duties.length === 0 ? (
              <EmptyState icon={CircleCheck} title="All caught up">
                Nothing is owed. Every entry has been announced, and every proof that exists has been fetched and given to the index.
              </EmptyState>
            ) : (
              <ul className="divide-y overflow-hidden rounded-card border bg-card shadow-elevation-1">
                {ops.data.duties.map((duty) => (
                  <li key={`${duty.txid}-${duty.duty}`} className="grid grid-cols-1 gap-x-6 gap-y-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] sm:items-center">
                    <PassportLink passportId={duty.passportId} />
                    <div className="min-w-0 text-sm">
                      <p>
                        {DUTIES[duty.duty] ?? duty.duty} <span className="font-mono text-xs text-muted-foreground">{duty.duty}</span>
                      </p>
                      <p className="type-meta text-muted-foreground">
                        For the entry {opLabel(duty.op)} <span className="font-mono text-xs">{duty.op}</span>, owed since <Time iso={duty.since} />
                      </p>
                    </div>
                    <Copyable text={duty.txid} label="Copy the txid">
                      {shortTxid(duty.txid)}
                    </Copyable>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Passports" description="Every passport in this platform's journal, with how many of its entries are proven.">
            {ops.data.passports.length === 0 ? (
              <EmptyState title="No passports in the journal">A passport appears here once a brand issues one.</EmptyState>
            ) : (
              <ul className="divide-y overflow-hidden rounded-card border bg-card shadow-elevation-1">
                {ops.data.passports.map((p) => (
                  <li key={p.passportId} className="grid grid-cols-1 gap-x-6 gap-y-2 px-4 py-3 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] sm:items-center">
                    <PassportLink passportId={p.passportId} />
                    <div className="type-meta text-muted-foreground">
                      <p>{brandName(p.brandId)}</p>
                      <p className="tabular-nums">
                        {p.journal.states} {p.journal.states === 1 ? 'entry' : 'entries'} · {p.journal.proven} proven · {p.journal.pending} pending
                      </p>
                    </div>
                    <StatusBadge status={p.status} className="justify-self-start sm:justify-self-end" />
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
      <DevNote
        title="The worker"
        flow={[['Journal', 'what is owed'], ['Worker', 'a loop in the API'], ['Index + network', 'announce, prove, push']]}
        summary="Run now does one pass of the same loop."
        commands={[['npm run operations', 'The same list, and one pass']]}
        routes={['POST /api/operations/run']}
        files={[['apps/api/src/worker.ts', 'The loop']]}
        refs={['writes', 'api']}
      />
    </Page>
  )
}
