// What a reader sees for one passport, as one document: the notice first,
// then a cover with what the passport is called, its state and its
// identifier, then the product data, the verification report, the history
// and any claims. There is no overall verdict on purpose: the report is one
// answer per check, counted per answer and never summed into one, and a
// reader decides what the answers mean for their own purpose.
import type { ReactNode } from 'react'
import { cn } from 'cn'
import { ArrowDown, BookOpen, Info, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { CheckBadge, Copyable, DefinitionList, DemoTag, ErrorNotice, Mono, Notice, StatusBadge, Time, checkAnswer } from '@/components/bits'
import { PublicReading, boundPayload } from '@/components/bound/readings'
import { DocCover, DocSection, DocSheet, Guilloche } from '@/components/doc'
import { Fold, FoldList, FoldText, ToggleAll, useFolds } from '@/components/fold'
import { LifecycleClaims } from '@/components/lifecycle-claims'
import { Facts, type Fact } from '@/components/page'
import { FieldSections, manifestFields } from '@/components/record-details'
import { Timeline } from '@/components/timeline'
import type { Check, PassportView, Verification } from '@/lib/api'
import type { PassportClaimsReading } from '@/lib/lifecycle'
import { isRecord, parseIdentifier, publicPathOf, shortTxid } from '@/lib/format'
import { groupChecks, opLabel, productNameOf, reasonSentence, serialTitleOf, type CheckGroup } from '@/lib/reading'
import { useHealth } from '@/lib/session'
import { describeValue } from '@/lib/bound/display'
import { StructuredValue } from '@/components/bound/structured-value'
import { tally } from '@/lib/status'
import { sectorLabels } from '@/lib/record'
import { useManifest } from '@/lib/use-manifest'

/**
 * How many checks gave each answer. `pills` draws each count as the pill of
 * its answer, for the report as a whole; without it the counts are quiet
 * words with their icons, for one group. Counts per answer, in a fixed order:
 * never a total bar, a percentage or one colour for the lot.
 */
export function StatusCounts({ checks, pills = false, className }: { checks: Array<{ status: string }>; pills?: boolean; className?: string }) {
  return (
    <ul className={cn('flex flex-wrap items-center', pills ? 'gap-1.5' : 'gap-x-3 gap-y-1 text-sm text-muted-foreground', className)}>
      {tally(checks).map(({ status, count }) => {
        if (pills) {
          return (
            <li key={status}>
              <CheckBadge status={status} count={count} />
            </li>
          )
        }
        const answer = checkAnswer(status)
        const Mark = answer.icon
        return (
          <li key={status} className="inline-flex items-center gap-1 whitespace-nowrap">
            <Mark className="size-3.5" aria-hidden />
            <span className="tabular-nums">{count}</span> {answer.label.toLowerCase()}
          </li>
        )
      })}
    </ul>
  )
}

/** The checks of one group, a line each: what was checked, why it answered as it did, and the answer. */
function CheckRows({ group }: { group: CheckGroup }) {
  return (
    <>
      <p className="pb-2 text-sm text-muted-foreground">{group.about}</p>
      <ul>
        {group.checks.map((check) => {
          const sentence = reasonSentence(check.reasonCode)
          return (
            <li key={check.name} className="flex flex-col gap-1.5 border-t py-3 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="min-w-0 space-y-0.5">
                <p>{check.label}</p>
                {check.reasonCode == null ? null : (
                  <p className="text-sm text-muted-foreground">
                    {sentence ?? 'The reader supplied a reason code.'} <Mono className="text-xs">{check.reasonCode}</Mono>
                  </p>
                )}
              </div>
              <CheckBadge status={check.status} className="shrink-0 self-start" />
            </li>
          )
        })}
      </ul>
    </>
  )
}

const failedIn = (group: CheckGroup): boolean => group.checks.some((check) => check.status === 'fail')

/** The report's checks in their groups, with the count of each answer for the report and for each group. A group with a failure is always open and cannot be closed. */
export function ReportChecks({ checks, as = 'h3' }: { checks: Check[]; as?: 'h3' | 'h4' }) {
  const groups = groupChecks(checks)
  const closable = groups.filter((group) => !failedIn(group)).map((group) => group.id)
  const folds = useFolds(closable)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="text-sm font-semibold">
            {checks.length} {checks.length === 1 ? 'check' : 'checks'}
          </span>
          <StatusCounts checks={checks} pills />
        </div>
        {closable.length === 0 ? null : <ToggleAll folds={folds} about="checks" className="-mr-2.5 ml-auto" />}
      </div>
      <FoldList flat>
        {groups.map((group) => (
          <Fold key={group.id} as={as} title={group.title} aside={<StatusCounts checks={group.checks} />} locked={failedIn(group)} open={folds.isOpen(group.id)} onOpenChange={(open) => folds.set(group.id, open)}>
            <CheckRows group={group} />
          </Fold>
        ))}
      </FoldList>
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <Info className="mt-1 size-3.5 shrink-0" aria-hidden />
        <span>Unknown means the evidence was unavailable. This does not mean the check failed.</span>
      </p>
      <AnswerLegend />
    </div>
  )
}

/** What each answer a check can give means, in a sentence each, beside the pill it is drawn as. */
const ANSWERS: Array<[string, string]> = [
  ['pass', 'The evidence meets this check’s requirements.'],
  ['fail', 'The evidence contradicts this check or breaks a rule.'],
  ['unknown', 'Evidence was not available. Not a failure.'],
  ['not-applicable', 'Nothing for this check to apply to.'],
  ['not-checked', 'The reader skipped this check.'],
]

function AnswerLegend() {
  return (
    // Folded until asked for: the one answer most often misread is said in the line above, always.
    <FoldText title="How to read the answers">
      <dl className="grid grid-cols-1 gap-x-3 gap-y-1.5 sm:grid-cols-[max-content_minmax(0,1fr)] sm:items-center">
        {ANSWERS.map(([status, meaning]) => (
          <div key={status} className="contents">
            <dt>
              <CheckBadge status={status} />
            </dt>
            <dd className="pb-1 text-sm text-muted-foreground sm:pb-0">{meaning}</dd>
          </div>
        ))}
      </dl>
    </FoldText>
  )
}

/**
 * The notice a passport's payload carries: under the demonstration prefix,
 * that the record describes no real product. `band` draws it as a strip
 * across the top of a document; otherwise it is a notice on the page.
 */
export function RecordNotice({ payload, band = false }: { payload: unknown; band?: boolean }) {
  if (!isRecord(payload) || typeof payload.notice !== 'string') return null
  if (band) {
    return (
      <p className="flex flex-wrap gap-3 border-b border-caution-border bg-caution-surface px-[1.125rem] py-3 text-sm sm:px-6">
        <TriangleAlert className="mt-0.5 size-[1.125rem] shrink-0 text-caution" aria-hidden />
        <span className="flex-[1_1_12rem]">
          <span className="font-semibold text-caution">Notice</span> {payload.notice}
        </span>
      </p>
    )
  }
  return (
    <Notice tone="caution">
      <p>
        <span className="font-semibold text-caution">Notice</span> {payload.notice}
      </p>
    </Notice>
  )
}

interface ReadingProps {
  passportId: string
  verification?: Verification
  notices?: ReactNode
  /** The identifier's QR code, folded beside the passport's link. */
  code?: ReactNode
  verifyError?: unknown
  journal?: PassportView
  claims?: PassportClaimsReading
  /** Link to the brand's view when this platform's journal holds the passport. */
  manageLink?: boolean
  /** Link to the identifier's own page; off when this is that page. */
  publicLink?: boolean
  /** The page about the product this item is one of. */
  productPath?: string
  /** The level of the reading's own heading: `h1` when the reading is the page, `h2` when it sits under a page's heading. */
  heading?: 'h1' | 'h2'
}

/** The newest payload a reading has: the journal's, or the newest entry the report read. */
export function latestPayloadOf(read: { journal?: PassportView; verification?: Verification }): Record<string, unknown> | undefined {
  const latest = read.verification?.lineage.at(-1)?.payloadPublic ?? read.journal?.payload
  return isRecord(latest) ? latest : undefined
}

/** What a reading is called: the product's name, or the passport's serial when no name was read. */
export const readingTitleOf = (passportId: string, read: { journal?: PassportView; verification?: Verification }): string => productNameOf(latestPayloadOf(read)) ?? serialTitleOf(passportId)

// Translate only recognised care symbols. Keep the complete supplied values
// (including unfamiliar symbols) available in the public document.
function careSummary(care: unknown): unknown {
  if (!isRecord(care)) return care
  const phrases = new Map([
    ['eutex:DoNotBleach', 'Do not bleach'], ['eutex:DripDry', 'Drip dry'],
    ['eutex:DryFlat', 'Dry flat'], ['eutex:DoNotIron', 'Do not iron'],
    ['eutex:DoNotDryClean', 'Do not dry clean'],
  ])
  const lines: string[] = []
  for (const [key, value] of Object.entries(care)) {
    if (key === 'type') continue
    if (!isRecord(value)) return care
    if (key === 'eutex:additionalCareInstructions' && typeof value['@value'] === 'string') {
      lines.push(value['@value'])
      continue
    }
    const code = value['@id']
    if (typeof code !== 'string') return care
    const wash = /^eutex:Wash(30|40|50|60|70|95)$/.exec(code)
    const phrase = wash ? `Wash at ${wash[1]} °C` : phrases.get(code)
    if (!phrase) return care
    lines.push(phrase + '.')
  }
  return lines.length ? lines.join(' ') : care
}

function literal(value: unknown) {
  return isRecord(value) && typeof value['@value'] === 'string' ? value['@value'] : value
}

function compositionSummary(materials: unknown) {
  if (!Array.isArray(materials) || materials.length === 0) return materials
  const summary = []
  for (const material of materials) {
    if (!isRecord(material)) return materials
    const share = literal(material['gs1:textileMaterialPercentage'])
    const fibre = literal(material['gs1:textileMaterialDescription'])
    if (typeof fibre !== 'string' || (typeof share !== 'number' && typeof share !== 'string')) return materials
    summary.push(`${share}% ${fibre}`)
  }
  return summary.join(', ')
}

export function PassportReading({ passportId, verification, verifyError, journal, claims, notices, code, manageLink, publicLink, productPath, heading: Heading = 'h1' }: ReadingProps) {
  const payload = latestPayloadOf({ journal, verification })
  const profile = journal?.profile ?? (payload?.profile == null ? undefined : `${String(payload.profile)}@${String(payload.profile_version ?? '')}`)
  const history = verification?.lineage.map((entry) => ({ op: entry.op, txid: entry.txid, timestamp: entry.timestamp })) ?? journal?.states.map((s) => ({ op: s.op, txid: s.txid, timestamp: s.timestamp })) ?? []
  const { health } = useHealth()
  const path = publicPathOf(passportId, health?.identifiers.host)
  const name = productNameOf(payload)
  const manifest = useManifest(boundPayload(payload) == null ? profile : undefined)
  const serial = parseIdentifier(passportId)?.serial
  const sub = Heading === 'h1' ? 'h2' : 'h3'
  // The report's own reading of the product document, or the journal's payload when no report was read.
  const envelope = boundPayload(payload)
  const product = verification?.product ?? (envelope == null ? undefined : { profile: envelope.profile, bindingDigest: envelope.bindingDigest, publicProduct: envelope.product })
  const notice = payload?.notice ?? product?.notice ?? (isRecord(journal?.payload) ? journal.payload.notice : undefined)
  const showManage = manageLink === true && journal != null && path != null
  const showPublic = publicLink === true && path != null
  const data = product?.publicProduct ?? payload ?? {}
  const manufacturer = data['gs1:manufacturer'] ?? data.manufacturer
  const maker = isRecord(manufacturer) ? manufacturer['gs1:organizationName'] : manufacturer
  const highlights = [
    ['eutex:hasCareInstructions', careSummary(data['eutex:hasCareInstructions'])],
    ['careNote', data.careNote],
    ['gs1:textileMaterial', compositionSummary(data['gs1:textileMaterial'])],
    ['schema:model', literal(data['schema:model'])],
    ['modelIdentifier', data.modelIdentifier],
    ['eubat:batteryModelIdentifier', data['eubat:batteryModelIdentifier']],
    ['materials', data.materials],
    ['gs1:netWeight', data['gs1:netWeight']],
  ] as const
  // Named as the form that wrote them names them, here and in the sections below.
  const names = product == null ? undefined : sectorLabels(product.profile)
  const available = highlights.filter(([,value]) => value != null && value !== '')
  const failures = verification?.checks.some(check => check.status === 'fail') || verification?.payloadChecks?.some(check => check.publicView.status === 'fail')
  const gtin = parseIdentifier(passportId)?.gtin
  const last = history.at(-1)?.timestamp
  const facts: Fact[] = [
    ...(serial == null ? [] : [{ label: 'Serial', value: serial, mono: true }]),
    ...(gtin == null ? [] : [{ label: 'Product number (GTIN)', value: gtin, mono: true }]),
    ...(last == null ? [] : [{ label: 'Last entry', value: <Time iso={last} /> }]),
  ]

  return (
    <DocSheet className="passport-document">
      {/* The notice comes before anything else, the passport's own name included: nothing is read ahead of it. */}
      <RecordNotice payload={{ notice }} band />
      <DocCover art={<Guilloche />}>
        <div className="passport-heading">
          <p className="document-label"><BookOpen aria-hidden />Digital product passport</p>
          <Heading className={cn('max-w-[23ch] [overflow-wrap:anywhere]', Heading === 'h1' ? 'type-display' : 'type-title')}>{name ?? serialTitleOf(passportId)}</Heading>
          {typeof maker === 'string' && maker.trim() && <p className="text-lg text-muted-foreground">{maker}</p>}
          {journal == null ? (typeof notice === 'string' && notice.toLowerCase().includes('demonstration') ? <DemoTag /> : null) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">Lifecycle</span><StatusBadge status={journal.status} />
              {journal.demonstration ? <DemoTag /> : null}
            </div>
          )}
        </div>
        <Facts facts={facts} className="passport-facts" />
      </DocCover>
      <div className="passport-tools">
        <div className="passport-checks">
          {/* It only moves down the page, so it is never the filled button. */}
          <Button asChild variant="outline"><a href="#checks">View checks <ArrowDown aria-hidden /></a></Button>
          {verification && <StatusCounts checks={verification.checks} pills />}
        </div>
        {showManage || showPublic || productPath ? (
          <div className="passport-links">
            {showPublic ? (
              <Button asChild variant="outline">
                <Link to={path}>Open the public page</Link>
              </Button>
            ) : null}
            {showManage ? (
              <Button asChild variant="outline">
                <Link to={`/passports/${encodeURIComponent(passportId)}`}>Open the brand's view</Link>
              </Button>
            ) : null}
            {productPath ? (
              <Button asChild variant="outline">
                <Link to={productPath}>View product</Link>
              </Button>
            ) : null}
          </div>
        ) : null}
        {failures && <p role="alert" className="font-semibold text-destructive">One or more checks failed. Read the findings before relying on this record.</p>}
        {notices}
        {!verification?.lineage.at(-1)?.payloadPublic && journal && <p className="text-sm">These details come from the local journal. They haven’t been independently checked here.</p>}
        <div className="passport-folds">
          {code}
          <FoldText title="Passport link and profile">
            <div className="space-y-1.5 text-muted-foreground">
            <Copyable text={passportId} label="Copy passport link" sunk />
            {profile && <p>Profile <Mono>{profile}</Mono></p>}
            <p>The Global Trade Item Number (GTIN) identifies a product type. The serial identifies one item.</p>
            </div>
          </FoldText>
        </div>
        {publicLink && !path && <p className="text-sm">This address is outside this app’s passport links. Check the original issuer’s address on the item.</p>}
      </div>

      {available.length > 0 && <DocSection title="At a glance" as={sub}>
        <DefinitionList entries={available.map(([key, value]) => [names?.get(key) ?? manifest.label(key), <StructuredValue key={key} shown={describeValue(value, names, key)} />])} />
      </DocSection>}
      {product != null ? (
        // A product document under a binding: its public part as structure, and the check of that part, kept apart from anything about restricted data.
        <PublicReading product={product} verification={verification} as={sub} />
      ) : payload == null ? (
        <DocSection title="Public details" as={sub}>
          <p className="text-sm text-muted-foreground">Product details unavailable. Check the serial on the label.</p>
        </DocSection>
      ) : (
        <FieldSections sheet title="Public details" as={sub} fields={manifestFields(payload, manifest)} groups={manifest.groups} />
      )}

      <DocSection id="checks" title="Verification" as={sub} description={verification == null ? undefined : 'Each result is about the record. It cannot prove who owns the item or whether it meets a legal requirement.'}>
        {verifyError != null ? <ErrorNotice error={verifyError} title="The reader could not verify this passport" /> : null}
        {verification == null ? (
          verifyError == null ? (
            <p className="text-sm text-muted-foreground">Waiting for the report.</p>
          ) : null
        ) : (
          <>
            <ReportChecks checks={verification.checks} as={Heading === 'h1' ? 'h3' : 'h4'} />
            {verification.report.checkedAt == null ? null : (
              <p className="text-sm text-muted-foreground">
                Checked <Time iso={verification.report.checkedAt} />.
              </p>
            )}
          </>
        )}
      </DocSection>

      <DocSection title="History" as={sub} description={!verification ? 'From the local journal. These entries haven’t been independently checked here.' : 'Entries returned by the index. See the checks for the evidence available.'}>
        {history.length === 0 ? (
          <p className="text-sm text-muted-foreground">No states were read.</p>
        ) : (
          <Timeline
            entries={history.map((entry) => ({
              key: entry.txid,
              title: opLabel(entry.op),
              code: entry.op,
              time: entry.timestamp,
              aside: (
                <span className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 text-muted-foreground">
                  <span className="text-sm">Transaction</span>
                  <Copyable text={entry.txid} label="Copy the transaction ID">
                    {shortTxid(entry.txid)}
                  </Copyable>
                </span>
              ),
            }))}
          />
        )}
      </DocSection>

      {claims != null ? (
        <DocSection title="Lifecycle claims" as={sub}>
          <LifecycleClaims reading={claims} />
        </DocSection>
      ) : null}
    </DocSheet>
  )
}
