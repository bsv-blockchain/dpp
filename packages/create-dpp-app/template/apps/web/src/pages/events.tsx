// EPCIS events: upload a document, pull from a configured source, find the
// events that name an identifier, and download what was received.
//
// Everything on this page is data a source supplied. Nothing here signs,
// issues or changes a passport, and the page says so wherever an outcome is
// shown.
//
// One job to a tab, in the order they are done: bring events in, find what
// they say about an item, see what was received. Whatever is only needed
// sometimes (the source name, a pull, its filters) is folded until asked for,
// and a sample document lets the page be tried with no file to hand.
import { Fragment, useState, type FormEvent, type ReactNode } from 'react'
import { ChevronRight, Download, FileUp, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { TabsContent } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { EmptyState, ErrorNotice, Field, Loading, Mono, Notice, Section, Time, ToneBadge, linkClass } from '@/components/bits'
import { DevNote } from '@/components/developer'
import { CodeChip, RefLink } from '@/components/guide'
import { Page } from '@/components/page'
import { PageTab, usePageTab } from '@/components/page-tabs'
import { DescribedBox, EventsNaming, SuppliedDataNotice } from '@/components/epcis-events'
import { RequireAccount } from '@/components/layout'
import { TermHint } from '@/components/term-hint'
import { ApiError, api } from '@/lib/api'
import {
  countsLine,
  describePull,
  describePullRefusal,
  describeRefusal,
  describeRetained,
  describeSource,
  eventCounts,
  findingsOf,
  latestFirst,
  mediaTypeOf,
  originalPath,
  provenanceLabel,
  queryFromForm,
  validityLabel,
  type Described,
  type EpcisImportRecord,
  type EpcisImportSummary,
  type EpcisSource,
} from '@/lib/epcis'
import { humanise } from '@/lib/format'
import { useLoad } from '@/lib/use-load'

export function Events() {
  return (
    <RequireAccount>
      <EventsPage />
    </RequireAccount>
  )
}

/** An identifier for one upload. It stays with the chosen file, so sending the file again is the same request and is kept once. */
const newRequestId = (): string => `upload-${crypto.randomUUID()}`

/** An error the API did not describe is shown as it is. */
const unexpected = (cause: unknown, what: string): Described => ({ tone: 'fail', title: what, lines: [cause instanceof Error ? cause.message : String(cause)] })

const TABS = ['import', 'find', 'history'] as const

/** The item the sample document is about: invented, under the demonstration prefix 952. */
const SAMPLE_IDENTIFIER = 'urn:epc:id:sgtin:9521234.012345.SAMPLE-1'

/**
 * A small EPCIS 2.0 document, made here so the page can be tried with no
 * file to hand: one invented item, made and then shipped. It is the same
 * bytes every time, so sending it twice shows what a repeat looks like.
 */
function sampleDocument(): File {
  const event = (n: number, eventTime: string, action: string, bizStep: string, disposition: string) => ({ type: 'ObjectEvent', eventID: `urn:uuid:6f2a1c5e-0b7d-4c1e-9a54-1d2b3c4d5e0${n}`, eventTime, eventTimeZoneOffset: '+00:00', epcList: [SAMPLE_IDENTIFIER], action, bizStep, disposition })
  const document = {
    // The context this application checks documents against. Another version is kept as declared, with a warning.
    '@context': ['https://ref.gs1.org/standards/epcis/2.0.1/epcis-context.jsonld'],
    type: 'EPCISDocument',
    schemaVersion: '2.0',
    creationDate: '2026-03-03T07:00:00.000Z',
    epcisBody: { eventList: [event(1, '2026-03-02T08:00:00.000Z', 'ADD', 'commissioning', 'active'), event(2, '2026-03-02T15:30:00.000Z', 'OBSERVE', 'shipping', 'in_transit')] },
  }
  return new File([JSON.stringify(document, null, 2)], 'sample-events.json', { type: 'application/json' })
}

/** Something needed only sometimes, folded under its name until asked for. */
function Fold({ summary, children, className }: { summary: ReactNode; children: ReactNode; className?: string }) {
  return (
    <details className={`group ${className ?? ''}`}>
      <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
        {summary}
      </summary>
      <div className="pt-4">{children}</div>
    </details>
  )
}

function EventsPage() {
  const status = useLoad(() => api.epcisStatus(), [])
  const imports = useLoad(async () => latestFirst((await api.epcisImports()).imports), [])
  const [tab, setTab] = usePageTab(TABS)
  // An identifier handed from one tab to the next: the sample's, once it is uploaded.
  const [seed, setSeed] = useState<string>()
  const nothingYet = imports.data != null && imports.data.length === 0

  return (
    <Page
      title="Events"
      description={
        <>
          What happened to your products along the supply chain, such as a shipment or an inspection, brought in from other systems as <TermHint term="EPCIS" inline>GS1&apos;s standard format for recording what happened to a product, where and when.</TermHint> files. Importing signs nothing and changes no passport.
        </>
      }
      tabs={{
        value: tab,
        onValueChange: setTab,
        list: (
          <>
            <PageTab value="import">Import</PageTab>
            <PageTab value="find">Find events</PageTab>
            <PageTab value="history" count={imports.data == null || imports.data.length === 0 ? undefined : imports.data.length}>
              History
            </PageTab>
          </>
        ),
      }}
    >
      {/* Said once, above every tab: whatever the tab shows is supplied data. */}
      <SuppliedDataNotice />

      <TabsContent value="import" className="max-w-form space-y-6">
        {status.data?.artefacts.state === 'unavailable' ? (
          <Notice tone="negative" title="Imports are paused because the GS1 validation files are missing">
            <p>
              Documents are checked against the EPCIS files GS1 publishes, and this server does not have them in <Mono>{status.data.artefacts.dir}</Mono>. {status.data.artefacts.remedy}
            </p>
          </Notice>
        ) : null}
        <Upload
          inMemory={status.data?.storage === 'memory'}
          onDone={imports.reload}
          onFind={(identifier) => {
            setSeed(identifier)
            setTab('find')
          }}
        />
        <Pull sources={status.data?.sources} loading={status.loading} error={status.error} onDone={imports.reload} />
      </TabsContent>

      <TabsContent value="find" className="max-w-form space-y-6">
        {nothingYet ? (
          <EmptyState
            icon={Search}
            title="Nothing to search yet"
            action={
              <Button size="sm" onClick={() => setTab('import')}>
                Import a document
              </Button>
            }
          >
            Events are found in the documents this application holds. Import one first.
          </EmptyState>
        ) : (
          <Find key={seed ?? ''} initial={seed} />
        )}
      </TabsContent>

      <TabsContent value="history" className="space-y-6">
        {imports.loading ? (
          <Loading what="Loading the imports" shape="table" />
        ) : imports.error != null || imports.data == null ? (
          <ErrorNotice
            error={imports.error ?? new Error('no answer')}
            title="The imports could not be loaded"
            action={
              <Button variant="outline" size="sm" onClick={imports.reload}>
                Try again
              </Button>
            }
          />
        ) : imports.data.length === 0 ? (
          <EmptyState
            icon={FileUp}
            title="Nothing has been imported"
            action={
              <Button size="sm" variant="outline" onClick={() => setTab('import')}>
                Import a document
              </Button>
            }
          >
            Every document received is listed here, newest first, with what was found in it.
          </EmptyState>
        ) : (
          <ImportTable imports={imports.data} />
        )}
      </TabsContent>

      <DevNote
        page="apps/web/src/pages/events.tsx"
        title="How the events exchange works"
        flow={[['File or source', 'sends EPCIS 2.0 events'], ['Import', 'keeps the exact bytes'], ['Search', 'finds them by identifier'], ['Claim', 'is signed only if a member vouches for one']]}
        summary="Imported events are never mapped to a passport and never signed here. A member who vouches for one signs a lifecycle claim on the passport's page."
        files={[
          ['apps/api/src/epcis/', 'Import, pull and search'],
          ['local/gs1/', 'The GS1 files documents are checked against'],
        ]}
        settings={['EPCIS_SOURCES', 'EPCIS_STORAGE']}
        routes={['POST /api/epcis/imports', 'GET /api/epcis/events']}
        refs={['epcisExchange', 'epcis', 'api']}
      />
    </Page>
  )
}

function Upload({ inMemory, onDone, onFind }: { inMemory: boolean; onDone: () => void; onFind: (identifier: string) => void }) {
  const [file, setFile] = useState<File>()
  const [isSample, setIsSample] = useState(false)
  const [requestId, setRequestId] = useState('')
  const [sourceId, setSourceId] = useState('upload')
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Described>()
  const [record, setRecord] = useState<EpcisImportRecord>()

  function choose(chosen: File | undefined, sample = false) {
    setFile(chosen)
    setIsSample(sample && chosen != null)
    setOutcome(undefined)
    setRecord(undefined)
    // A new file is a new request. The same file sent again keeps the identifier it was given here.
    setRequestId(chosen == null ? '' : newRequestId())
  }

  async function send(event: FormEvent) {
    event.preventDefault()
    if (file == null) return
    setBusy(true)
    setOutcome(undefined)
    setRecord(undefined)
    try {
      const answer = await api.epcisImport(file, { requestId, mediaType: mediaTypeOf(file), sourceId: sourceId.trim(), filename: file.name })
      setOutcome(describeRetained(answer))
      setRecord(answer.record)
      toast.success('Document received')
      onDone()
    } catch (cause) {
      setOutcome(cause instanceof ApiError ? describeRefusal(cause) : unexpected(cause, 'The upload did not reach the API. Send it again: it is the same request.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section title="Upload a document" description="Choose one EPCIS 2.0 file in JSON or JSON-LD. Import keeps a copy exactly as supplied. It won’t sign events or change a passport.">
      <form onSubmit={send} className="space-y-4 rounded-card border bg-card p-4 shadow-elevation-2 sm:p-6">
        {/* The file input drawn as a drop target. The native input covers it, so a click, a drop and the keyboard all reach it. */}
        <div className="relative flex min-h-[6.5rem] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-input bg-well px-4 py-4 text-center text-sm focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring hover:border-foreground">
          <FileUp className="size-5 text-muted-foreground" aria-hidden />
          <label htmlFor="epcis-file" className="font-medium [overflow-wrap:anywhere]">
            {file == null ? 'Choose a file, or drop one here' : file.name}
          </label>
          {file == null ? null : <span className="type-meta text-muted-foreground tabular-nums">{file.size.toLocaleString('en-AU')} bytes</span>}
          <input
            id="epcis-file"
            type="file"
            accept=".json,.jsonld,application/json,application/ld+json"
            onChange={(event) => {
              choose(event.target.files?.[0])
              // The same file can be chosen again after a sample was loaded in its place.
              event.target.value = ''
            }}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </div>
        {/* Choosing a file is the first step, and the box above is where it is done. The button comes with the file. */}
        {file == null ? (
          <p className="text-sm text-muted-foreground">
            No file to hand?{' '}
            <button type="button" onClick={() => choose(sampleDocument(), true)} className={linkClass}>
              Use a sample
            </button>
          </p>
        ) : (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => choose(undefined)} disabled={busy}>
              Clear
            </Button>
            <Button type="submit" loading={busy}>
              {busy ? 'Uploading' : 'Upload'}
            </Button>
          </div>
        )}
        <Fold summary="Options">
          <div className="max-w-sm">
            <Field label="Source name" htmlFor="epcis-source" help="Events are filed under it. Two sources are never merged.">
              <Input id="epcis-source" value={sourceId} onChange={(event) => setSourceId(event.target.value)} />
            </Field>
          </div>
        </Fold>
      </form>
      {inMemory ? <p className="type-meta text-muted-foreground">No database is configured, so what is imported here lasts until the API stops.</p> : null}
      {outcome == null ? null : <DescribedBox described={outcome} />}
      {/* The outcome above already gives the digest and the counts, so only what was found is added here. */}
      {record == null ? null : <ImportFindings record={record} findingsOnly />}
      {record != null && isSample ? (
        <Button type="button" variant="outline" size="sm" onClick={() => onFind(SAMPLE_IDENTIFIER)}>
          <Search aria-hidden />
          Find the sample&apos;s events
        </Button>
      ) : null}
    </Section>
  )
}

function Pull({ sources, loading, error, onDone }: { sources: EpcisSource[] | undefined; loading: boolean; error: Error | undefined; onDone: () => void }) {
  const [sourceId, setSourceId] = useState<string>()
  const [queryId, setQueryId] = useState('default')
  const [form, setForm] = useState({ identifiers: '', eventTypes: '', eventIds: '', from: '', until: '', perPage: '' })
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Described>()
  const selected = sources?.find((source) => source.sourceId === (sourceId ?? sources[0]?.sourceId))

  async function run(event: FormEvent) {
    event.preventDefault()
    if (selected == null) return
    setBusy(true)
    setOutcome(undefined)
    try {
      setOutcome(describePull(await api.epcisPull(selected.sourceId, { queryId: queryId.trim(), query: queryFromForm(form) })))
      onDone()
    } catch (cause) {
      setOutcome(cause instanceof ApiError ? describePullRefusal(cause) : unexpected(cause, 'The request did not reach the API'))
    } finally {
      setBusy(false)
    }
  }

  if (loading) return null
  if (error != null || sources == null) return <ErrorNotice error={error ?? new Error('no answer')} title="The sources could not be loaded" />
  if (sources.length === 0 || selected == null) {
    // Setting a source up is the operator's job, on the server: one quiet line says so, and where.
    return (
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">Pull from a source</span>
        <span>None is configured. One is set on the server with</span>
        <CodeChip>EPCIS_SOURCES</CodeChip>
        <RefLink to="epcisExchange">How</RefLink>
      </p>
    )
  }
  return (
    <Fold summary={`Pull from a source instead (${sources.length} configured)`} className="rounded-card border bg-card px-4 py-3.5 shadow-elevation-1 sm:px-6">
      <p className="pb-4 text-sm text-muted-foreground">Ask a source the server is configured for, one bounded run at a time.</p>
      {(
        <form onSubmit={run} className="space-y-5">
          <div className="field-grid grid-cols-1 sm:grid-cols-2">
            <Field label="Source" htmlFor="pull-source">
              <Select value={selected.sourceId} onValueChange={setSourceId}>
                <SelectTrigger id="pull-source" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sources.map((source) => (
                    <SelectItem key={source.sourceId} value={source.sourceId}>
                      {source.sourceId}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Query name" htmlFor="pull-query" help="A later run under the same name continues this query from where it stopped. The same name with other filters is refused.">
              <Input id="pull-query" value={queryId} onChange={(event) => setQueryId(event.target.value)} required />
            </Field>
          </div>
          <div className="space-y-1 rounded-lg bg-well p-3.5 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Mono>{selected.sourceId}</Mono>
              {selected.localTest ? <ToneBadge tone="warn">Local test</ToneBadge> : null}
              {selected.problem == null ? null : <ToneBadge tone="fail">Cannot be pulled from</ToneBadge>}
            </div>
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              {describeSource(selected).map((line, i) => (
                <li key={i} className="break-words">
                  {line}
                </li>
              ))}
            </ul>
          </div>
          <Fold summary="Filters">
          <div className="field-grid grid-cols-1 sm:grid-cols-2">
            <Field label="Product identifiers" htmlFor="pull-identifiers" help="One a line, exactly as the source writes them. Empty asks for every event.">
              <Textarea id="pull-identifiers" rows={2} value={form.identifiers} onChange={(event) => setForm({ ...form, identifiers: event.target.value })} />
            </Field>
            <Field label="Event types" htmlFor="pull-types" help="Such as ObjectEvent, one a line. Empty asks for every type.">
              <Textarea id="pull-types" rows={2} value={form.eventTypes} onChange={(event) => setForm({ ...form, eventTypes: event.target.value })} />
            </Field>
            <Field label="Event time from" htmlFor="pull-from" help="A date and time with a zone, such as 2026-03-02T08:00:00Z.">
              <Input id="pull-from" value={form.from} onChange={(event) => setForm({ ...form, from: event.target.value })} />
            </Field>
            <Field label="Event time until" htmlFor="pull-until">
              <Input id="pull-until" value={form.until} onChange={(event) => setForm({ ...form, until: event.target.value })} />
            </Field>
            <Field label="Events a page" htmlFor="pull-per-page" help="Empty uses the limit in force.">
              <Input id="pull-per-page" inputMode="numeric" value={form.perPage} onChange={(event) => setForm({ ...form, perPage: event.target.value })} />
            </Field>
          </div>
          </Fold>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-[1_1_16rem] text-xs text-muted-foreground">One run reads a bounded number of pages and then stops. Run it again to continue.</p>
            <Button type="submit" disabled={busy}>
              {busy ? 'Pulling' : 'Run one pull'}
            </Button>
          </div>
        </form>
      )}
      {outcome == null ? null : <DescribedBox described={outcome} />}
    </Fold>
  )
}

function Find({ initial }: { initial?: string }) {
  const [text, setText] = useState(initial ?? '')
  const [granularity, setGranularity] = useState<'instance' | 'class'>('instance')
  // Handed an identifier, the search for it is already made.
  const [asked, setAsked] = useState<{ identifier: string; granularity: 'instance' | 'class' } | undefined>(initial == null ? undefined : { identifier: initial, granularity: 'instance' })

  function find(event: FormEvent) {
    event.preventDefault()
    if (text.trim() !== '') setAsked({ identifier: text.trim(), granularity })
  }

  return (
    <Section title="Find events about a product" description="What the documents held here say about one item, or about a class or a lot.">
      <form onSubmit={find} className="field-grid grid-cols-1 rounded-card border bg-card p-4 shadow-elevation-2 sm:grid-cols-[3fr_1fr_auto] sm:p-6">
        <Field label="Identifier" htmlFor="find-identifier" help="Exactly as events write it. Another spelling of the same product is another search.">
          <Input id="find-identifier" value={text} onChange={(event) => setText(event.target.value)} required pattern=".*\S.*" placeholder="urn:epc:id:sgtin:9521234.012345.SER1" />
        </Field>
        <Field label="Names" htmlFor="find-granularity">
          <Select value={granularity} onValueChange={(value) => setGranularity(value === 'class' ? 'class' : 'instance')}>
            <SelectTrigger id="find-granularity" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="instance">One item</SelectItem>
              <SelectItem value="class">A class or a lot</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {/* On the line of the two boxes, not of their labels. */}
        <Button type="submit" className="sm:col-start-3 sm:row-start-2">
          Find
        </Button>
      </form>
      {asked == null ? null : <EventsNaming identifiers={[asked.identifier]} granularity={asked.granularity} />}
    </Section>
  )
}

function ImportTable({ imports }: { imports: EpcisImportSummary[] }) {
  const [open, setOpen] = useState<string>()
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Received</TableHead>
          <TableHead>Source</TableHead>
          <TableHead>Format check</TableHead>
          <TableHead className="text-right">Events</TableHead>
          <TableHead className="text-right">Findings</TableHead>
          <TableHead className="text-right">Bytes</TableHead>
          <TableHead>Original</TableHead>
          <TableHead />
        </TableRow>
      </TableHeader>
      <TableBody>
        {imports.map((entry) => {
          const validity = validityLabel(entry.documentValidity)
          return (
            <Fragment key={entry.importId}>
              <TableRow>
                <TableCell>
                  <Time iso={entry.receivedAt} />
                </TableCell>
                <TableCell className="whitespace-normal">
                  <Mono>{entry.sourceId}</Mono>
                  <div className="text-xs text-muted-foreground">{provenanceLabel(entry.provenance)}</div>
                </TableCell>
                <TableCell>
                  <ToneBadge tone={validity.tone}>{validity.label}</ToneBadge>
                  {entry.conflicts > 0 ? (
                    <ToneBadge tone="warn" className="ml-1">
                      {entry.conflicts} in conflict
                    </ToneBadge>
                  ) : null}
                </TableCell>
                <TableCell className="text-right">{entry.events}</TableCell>
                <TableCell className="text-right">{entry.findings}</TableCell>
                <TableCell className="text-right tabular-nums">{entry.byteLength.toLocaleString('en-AU')}</TableCell>
                <TableCell>
                  <a href={originalPath(entry.importId)} download className="inline-flex items-center gap-1 text-sm underline underline-offset-4">
                    <Download className="size-3.5" aria-hidden />
                    Download
                  </a>
                </TableCell>
                <TableCell className="text-right">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(open === entry.importId ? undefined : entry.importId)} aria-expanded={open === entry.importId}>
                    {open === entry.importId ? 'Hide' : 'Findings'}
                  </Button>
                </TableCell>
              </TableRow>
              {open === entry.importId ? (
                <TableRow>
                  <TableCell colSpan={8} className="whitespace-normal">
                    <ImportDetail importId={entry.importId} />
                  </TableCell>
                </TableRow>
              ) : null}
            </Fragment>
          )
        })}
      </TableBody>
    </Table>
  )
}

function ImportDetail({ importId }: { importId: string }) {
  const record = useLoad(() => api.epcisImportRecord(importId), [importId])
  if (record.loading) return <Loading what="Loading the import" />
  if (record.error != null || record.data == null) return <ErrorNotice error={record.error ?? new Error('no answer')} title="The import could not be loaded" />
  return <ImportFindings record={record.data} />
}

function ImportFindings({ record, findingsOnly = false }: { record: EpcisImportRecord; /** Leave out the digest and the counts, where they are already said beside this. */ findingsOnly?: boolean }) {
  const findings = findingsOf(record)
  if (findingsOnly && findings.length === 0 && record.preservedExtensions.length === 0) return null
  return (
    <div className="space-y-2 py-2 text-sm">
      {findingsOnly ? null : (
        <>
          <p>
            <span className="text-muted-foreground">SHA-256 of the bytes as received </span>
            <Mono>{record.sha256}</Mono>
          </p>
          <p>{countsLine(eventCounts(record))}</p>
        </>
      )}
      {record.preservedExtensions.length === 0 ? null : (
        <p>
          <span className="text-muted-foreground">Document members outside the EPCIS schema, kept as received: </span>
          <Mono>{record.preservedExtensions.join(', ')}</Mono>
        </p>
      )}
      {findings.length === 0 ? (
        <p className="text-muted-foreground">No findings.</p>
      ) : (
        <ul className="divide-y rounded-lg bg-well">
          {findings.map((finding, i) => (
            <li key={i} className="space-y-1 p-2">
              <div className="flex flex-wrap items-center gap-2">
                <ToneBadge tone={finding.severity === 'error' ? 'fail' : finding.severity === 'warning' ? 'warn' : 'muted'}>{humanise(finding.severity)}</ToneBadge>
                <Mono>{finding.code}</Mono>
                {finding.path === '' ? null : <Mono className="text-muted-foreground">{finding.path}</Mono>}
              </div>
              <p className="break-words">{finding.message}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
