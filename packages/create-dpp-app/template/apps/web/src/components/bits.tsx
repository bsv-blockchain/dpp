// Small pieces every page uses: loading and error states, notices and empty
// states, a copy button, badges for check and journal answers, dates,
// section headings, a definition list and a value drawn as the structure it
// has.
import { cloneElement, isValidElement, useState, type ComponentType, type ReactNode } from 'react'
import { cn } from 'cn'
import { Archive, Check, CircleAlert, CircleCheck, CircleDashed, CircleDot, CircleHelp, CircleMinus, CircleX, Clock, Copy, FileText, FlaskConical, Info, Send, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ApiError, type CheckStatus } from '@/lib/api'
import { formatDate, formatTime, humanise, isRecord, withUnit } from '@/lib/format'
import { statusLook, type StatusFamily, type StatusIcon, type StatusKind } from '@/lib/status'

type Icon = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>

/**
 * Something is being read. A reader with a screen sees the shape of what is
 * coming; a screen reader hears what it is. `shape` picks the outline: a few
 * lines of text, the rows of a table, or one short line for a small gap.
 */
export function Loading({ what = 'Loading', shape = 'lines', className }: { what?: string; shape?: 'lines' | 'table' | 'line'; className?: string }) {
  return (
    <div role="status" className={cn('py-1', className)}>
      <span className="sr-only">{what}</span>
      {shape === 'line' ? (
        <Skeleton className="h-9 w-full max-w-xs" />
      ) : shape === 'table' ? (
        <div className="space-y-2" aria-hidden>
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : (
        <div className="space-y-2.5" aria-hidden>
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-3/5" />
        </div>
      )}
    </div>
  )
}

const NOTICE_TONES = {
  // Plain information that is part of the page.
  info: { box: 'border-transparent bg-muted', mark: 'text-muted-foreground', title: '', icon: Info },
  // A caution the reader should take in before going on. Kept for two things only: the Demonstration notice, and the warning that public data is permanent.
  caution: { box: 'border-caution-border bg-caution-surface', mark: 'text-caution', title: 'text-caution', icon: TriangleAlert },
  // Something the page was asked for has been done, and what comes next.
  positive: { box: 'border-[color-mix(in_oklab,var(--positive)_35%,transparent)] bg-positive-surface', mark: 'text-positive', title: '', icon: CircleCheck },
  // Something went wrong.
  negative: { box: 'border-[color-mix(in_oklab,var(--destructive)_45%,transparent)] bg-destructive-surface', mark: 'text-destructive', title: 'text-destructive', icon: CircleAlert },
  // Data from outside the passport's own record: a dashed edge and no fill, and never a success colour.
  supplied: { box: 'border-dashed border-input bg-transparent', mark: 'text-muted-foreground', title: '', icon: FileText },
} satisfies Record<string, { box: string; mark: string; title: string; icon: Icon }>

export type NoticeTone = keyof typeof NOTICE_TONES | 'warn'

/**
 * A standing notice: part of the page, there from the start. It is not an
 * alert and does not interrupt a screen reader. An error that follows an
 * action is `ErrorNotice`. `warn` is the older name for `caution`.
 */
export function Notice({ tone = 'info', title, children, icon, action, aside, role, className }: { tone?: NoticeTone; title?: ReactNode; children?: ReactNode; icon?: Icon; action?: ReactNode; /** Set beside the title: a tag that says what kind of thing this is. */ aside?: ReactNode; role?: 'alert' | 'status'; className?: string }) {
  const look = NOTICE_TONES[tone === 'warn' ? 'caution' : tone]
  const Mark = icon ?? look.icon
  return (
    <div role={role} className={cn('flex gap-3 rounded-lg border px-4 py-3.5 text-sm', look.box, className)}>
      <Mark className={cn('mt-0.5 size-[1.125rem] shrink-0', look.mark)} aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        {title == null ? null : (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn('font-semibold', look.title)}>{title}</span>
            {aside}
          </p>
        )}
        {children == null ? null : <div className="space-y-1 [overflow-wrap:anywhere]">{children}</div>}
        {action == null ? null : <div className="flex flex-wrap gap-2 pt-1.5">{action}</div>}
      </div>
    </div>
  )
}

/**
 * Something failed after the page asked for it. This is the one notice that
 * interrupts a screen reader. `action` is the way on from here: a retry, or a
 * link back.
 */
export function ErrorNotice({ error, title = 'Something went wrong', help, action }: { error: unknown; title?: string; /** What the reader can do about it, said before what the service answered. */ help?: string; action?: ReactNode }) {
  const said = error instanceof Error ? error.message : String(error)
  // The service's own words, as a sentence. A first word that is a name, such as authorityScope, is left alone.
  const message = said.replace(/^[a-z]+(?=[\s,.])/, (word) => word[0].toUpperCase() + word.slice(1))
  // The code is not said twice: some messages carry it already.
  const code = error instanceof ApiError && !said.includes(error.code) ? error.code : undefined
  return (
    <Notice tone="negative" role="alert" title={title} action={action}>
      {help == null ? null : <p>{help}</p>}
      <p>
        {message}
        {code == null ? null : <span className="ml-2 font-mono text-xs text-muted-foreground">{code}</span>}
      </p>
    </Notice>
  )
}

/** Nothing is here yet. Says so in a sentence and carries the next thing to do. */
export function EmptyState({ icon: Mark, title, children, action, className }: { icon?: Icon; title: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-start gap-2.5 rounded-card border border-dashed border-input px-6 py-8', className)}>
      {Mark == null ? null : (
        <span className="flex size-10 items-center justify-center rounded-card bg-muted text-muted-foreground">
          <Mark className="size-5" aria-hidden />
        </span>
      )}
      <div className="space-y-1">
        <p className="type-label">{title}</p>
        {children == null ? null : <div className="max-w-prose text-sm text-muted-foreground">{children}</div>}
      </div>
      {action == null ? null : <div className="flex flex-wrap gap-2 pt-1">{action}</div>}
    </div>
  )
}

export function CopyButton({ text, label = 'Copy', className }: { text: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      toast.success('Copied to the clipboard')
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('Copying is not available here', { description: 'Select the text and copy it by hand.' })
    }
  }
  return (
    <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon-sm" onClick={copy} aria-label={label} className={cn('shrink-0 text-muted-foreground hover:text-foreground', className)}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
    </Button></TooltipTrigger><TooltipContent>{copied ? 'Copied' : label}</TooltipContent></Tooltip>
  )
}

const STATUS_ICONS: Record<StatusIcon, Icon> = { check: CircleCheck, cross: CircleX, help: CircleHelp, minus: CircleMinus, dashed: CircleDashed, clock: Clock, dot: CircleDot, flask: FlaskConical, archive: Archive, send: Send }
const STATUS_VARIANTS = { positive: 'status-positive', negative: 'status-negative', neutral: 'status-neutral', open: 'status-open' } as const satisfies Record<StatusKind, string>

/** A state, as a round pill with an icon and a word. Nothing is told by colour alone. */
export function StatusPill({ kind, icon, children, className }: { kind: StatusKind; icon: StatusIcon; children: ReactNode; className?: string }) {
  const Mark = STATUS_ICONS[icon]
  return (
    <Badge variant={STATUS_VARIANTS[kind]} className={className}>
      <Mark aria-hidden />
      {children}
    </Badge>
  )
}

/** An answer from one of the families the app knows, drawn the one way that answer is drawn everywhere. */
export function Status({ family, value, count, className }: { family: StatusFamily; value: string; /** How many gave this answer, for a tally: "8 pass". */ count?: number; className?: string }) {
  const look = statusLook(family, value)
  return (
    <StatusPill kind={look.kind} icon={look.icon} className={className}>
      {count == null ? (
        look.word
      ) : (
        <>
          <span className="tabular-nums">{count}</span> {look.word.toLowerCase()}
        </>
      )}
    </StatusPill>
  )
}

/** A label, as a square tag: it describes the thing and is not an outcome. */
export function Tag({ variant = 'plain', icon: Mark, children, className, title }: { variant?: 'plain' | 'quiet' | 'supplied'; icon?: Icon; children: ReactNode; className?: string; title?: string }) {
  return (
    <Badge variant={variant === 'quiet' ? 'tag-restricted' : variant === 'supplied' ? 'tag-supplied' : 'tag'} className={className} title={title}>
      {Mark == null ? null : <Mark aria-hidden />}
      {children}
    </Badge>
  )
}

/** The Demonstration tag: shown wherever a passport issued under the demonstration prefix is named. The one tag that wears the caution colour. */
export function DemoTag({ className }: { className?: string }) {
  return (
    <Badge variant="tag-demo" className={className}>
      <TriangleAlert aria-hidden />
      Demonstration
    </Badge>
  )
}

export type Tone = 'pass' | 'fail' | 'unknown' | 'muted' | 'neutral' | 'warn'

/**
 * A badge by tone, for the answers the app's libraries describe in tones. A
 * pass, a failure and an unknown are pills with their icons. `neutral` and
 * `muted` are labels. `warn` is something to notice that is not a failure: an
 * outline with a warning mark, because the caution colour is kept for the
 * Demonstration notice and the warning that public data is permanent.
 */
export function ToneBadge({ tone, children, className, icon: Mark }: { tone: Tone; children: ReactNode; className?: string; icon?: Icon }) {
  if (tone === 'muted' || tone === 'neutral') {
    return (
      <Tag variant={tone === 'neutral' ? 'quiet' : 'plain'} icon={Mark} className={className}>
        {children}
      </Tag>
    )
  }
  const Fallback = tone === 'pass' ? CircleCheck : tone === 'fail' ? CircleX : tone === 'unknown' ? CircleHelp : TriangleAlert
  const Shown = Mark ?? Fallback
  return (
    <Badge variant={tone === 'pass' ? 'status-positive' : tone === 'fail' ? 'status-negative' : tone === 'unknown' ? 'status-neutral' : 'status-open'} className={className}>
      <Shown aria-hidden />
      {children}
    </Badge>
  )
}

/**
 * The answer of a check. "Unknown" is evidence that was not available, and
 * "Not checked" is a check that did not run: neither is drawn like a pass or
 * like a failure.
 */
export function CheckBadge({ status, count, className }: { status: CheckStatus | 'not-checked' | string; count?: number; className?: string }) {
  return <Status family="check" value={status} count={count} className={className} />
}

/** The icon and the word of a check's answer, for a count that is written without a pill. */
export const checkAnswer = (status: string): { kind: StatusKind; label: string; icon: Icon } => {
  const look = statusLook('check', status)
  return { kind: look.kind, label: look.word, icon: STATUS_ICONS[look.icon] }
}

/** The status of a passport, or with `family` of a transfer offer or a product. */
export function StatusBadge({ status, family = 'passport', className }: { status: string; family?: 'passport' | 'offer' | 'product'; className?: string }) {
  return <Status family={family} value={status} className={className} />
}

export function YesNo({ value }: { value: boolean }) {
  return <Status family="yes-no" value={value ? 'yes' : 'no'} />
}

/** A moment, written the same way everywhere and readable by a machine. `date` leaves the time of day out. */
export function Time({ iso, date = false, className }: { iso: string | undefined; date?: boolean; className?: string }) {
  if (iso == null || iso === '') return null
  const text = date ? formatDate(iso) : formatTime(iso)
  // Text that is not a date is shown as it came.
  if (Number.isNaN(new Date(iso).getTime())) return <span className={className}>{text}</span>
  return (
    <time dateTime={iso} title={iso} className={cn('whitespace-nowrap', className)}>
      {text}
    </time>
  )
}

/** The heading of a page: its one `h1`, what the page is for, and its actions. Most pages get this from `Page`. */
export function PageTitle({ title, description, action, eyebrow, tags, display = false }: { title: ReactNode; description?: ReactNode; action?: ReactNode; eyebrow?: ReactNode; /** Under the title: the state of the thing the page is about, and its tags. */ tags?: ReactNode; /** The larger size, for the page that opens the app. */ display?: boolean }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 flex-[1_1_22rem] space-y-2">
        {eyebrow == null ? null : <div className="type-eyebrow">{eyebrow}</div>}
        <h1 className={cn(display ? 'type-display' : 'type-title', '[overflow-wrap:anywhere]')}>{title}</h1>
        {tags == null ? null : <div className="flex flex-wrap items-center gap-2">{tags}</div>}
        {description == null ? null : <div className="type-lead">{description}</div>}
      </div>
      {action == null ? null : <div className="page-actions flex max-w-full flex-wrap items-center gap-2">{action}</div>}
    </div>
  )
}

/** A section of a page under its own heading. `as` is the heading's level when the section sits inside another. `aside` sits on the heading's baseline: a tag, or a count. */
export function Section({ title, children, action, description, aside, className, as: Heading = 'h2', id }: { title: ReactNode; children: ReactNode; action?: ReactNode; description?: ReactNode; aside?: ReactNode; className?: string; as?: 'h2' | 'h3'; id?: string }) {
  return (
    <section className={cn('space-y-4', className)} id={id}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Heading className={Heading === 'h2' ? 'type-section' : 'type-heading'}>{title}</Heading>
            {aside}
          </div>
          {description == null ? null : <div className="max-w-[36rem] text-sm text-muted-foreground">{description}</div>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

const isScalar = (value: unknown): value is string | number | boolean => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

/** A list of records is a small table when the records share a few plain members. A record that lacks a member the others have shows "None given" there. */
function tableColumns(rows: unknown[]): string[] | undefined {
  if (rows.length === 0 || !rows.every(isRecord)) return undefined
  const columns: string[] = []
  for (const row of rows as Array<Record<string, unknown>>) {
    for (const [key, member] of Object.entries(row)) {
      if (member != null && !isScalar(member)) return undefined
      if (!columns.includes(key)) columns.push(key)
    }
  }
  return columns.length === 0 || columns.length > 4 ? undefined : columns
}

const NONE = <span className="text-muted-foreground">None given</span>

/**
 * A value as the page shows it, drawn as the structure it has: text and
 * numbers inline, a list as a list, a record as labelled pairs, and a list of
 * like records as a small table. No boxes inside boxes. JSON is the fallback,
 * for a value nested deeper than the page can lay out.
 */
export function ValueView({ value, depth = 0 }: { value: unknown; depth?: number }) {
  if (value == null || value === '') return NONE
  if (typeof value === 'string') {
    if (/^https?:\/\//.test(value)) return <span className="break-all">{value}</span>
    // Words stay whole where there is room: only a word longer than its line is broken.
    return <span className="whitespace-pre-wrap break-words">{value}</span>
  }
  if (typeof value === 'number') return <span className="tabular-nums">{String(value)}</span>
  if (typeof value === 'boolean') return <span>{value ? 'Yes' : 'No'}</span>
  if (depth >= 3) return <pre className="overflow-x-auto rounded-lg bg-well p-2.5 text-xs">{JSON.stringify(value, null, 2)}</pre>
  if (Array.isArray(value)) {
    if (value.length === 0) return NONE
    if (value.every(isScalar) && value.length <= 4 && value.join(', ').length <= 60) return <span className="[overflow-wrap:anywhere]">{value.map((entry) => (typeof entry === 'boolean' ? (entry ? 'Yes' : 'No') : String(entry))).join(', ')}</span>
    const columns = tableColumns(value)
    if (columns != null) {
      return (
        <div className="overflow-x-auto rounded-lg bg-well">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column} scope="col" className="px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                    {humanise(column)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(value as Array<Record<string, unknown>>).map((row, i) => (
                <tr key={i} className="border-t">
                  {columns.map((column) => (
                    <td key={column} className="px-3 py-[7px] align-top">
                      <ValueView value={row[column]} depth={depth + 1} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    }
    return (
      <ul className={cn('space-y-1.5', value.every(isScalar) ? 'list-disc pl-5' : undefined)}>
        {value.map((entry, i) => (
          <li key={i} className={isScalar(entry) ? undefined : 'rounded-lg bg-well px-3 py-2'}>
            <ValueView value={entry} depth={depth + 1} />
          </li>
        ))}
      </ul>
    )
  }
  if (isRecord(value)) {
    const entries = Object.entries(value)
    if (entries.length === 0) return NONE
    return (
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-0.5 text-sm">
        {entries.map(([key, member]) => (
          <div key={key} className="contents">
            <dt className="text-muted-foreground">{humanise(key)}</dt>
            <dd className="min-w-0">
              <ValueView value={member} depth={depth + 1} />
            </dd>
          </div>
        ))}
      </dl>
    )
  }
  return <span>{String(value)}</span>
}

/**
 * Terms and their details, one hairline row each. `twoUp` sets two pairs to
 * the row on a wide page, so a card that runs the page's width is filled. An
 * entry whose third part is true keeps a row to itself.
 */
export function DefinitionList({ entries, className, twoUp = false }: { entries: Array<[ReactNode, ReactNode, boolean?]>; className?: string; twoUp?: boolean }) {
  if (entries.length === 0) return <p className="text-sm text-muted-foreground">Nothing here.</p>
  return (
    <dl className={cn('grid grid-cols-1 gap-x-10', twoUp ? 'lg:grid-cols-2' : undefined, className)}>
      {entries.map(([term, detail, wide], i) => (
        // Each pair draws its own top line; the first row of each column has none.
        <div key={i} className={cn('grid grid-cols-1 gap-x-4 border-t py-[11px] first:border-t-0 sm:grid-cols-[minmax(8rem,11rem)_minmax(0,1fr)]', !twoUp ? undefined : wide ? 'lg:col-span-2' : i === 1 && !entries[0][2] ? 'lg:border-t-0' : undefined)}>
          <dt className="text-sm font-medium text-muted-foreground">{term}</dt>
          <dd className="min-w-0 text-base [overflow-wrap:anywhere]">{detail}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Entries for a definition list from a plain object, skipping the keys given. `units` holds the unit of each number that has one. */
export function entriesOf(value: unknown, skip: Set<string> = new Set(), label: (key: string) => string = (k) => k, units: Record<string, string> = {}): Array<[ReactNode, ReactNode]> {
  if (!isRecord(value)) return []
  return Object.entries(value)
    .filter(([key]) => !skip.has(key))
    .map(([key, v]) => [label(key), <ValueView key={key} value={withUnit(v, units[key])} />])
}

/**
 * A labelled control. `tags` sit beside the label as quiet words: whether
 * what is entered will be public or restricted, and whether the field is
 * recommended. `error` is what is wrong with the value, shown under the
 * control.
 */
export function Field({ label, htmlFor, help, hint, required, tags, error, children, className, wide, sub }: { label: ReactNode; htmlFor?: string; /** Said under the control, always in view: a format to follow, a limit. */ help?: ReactNode; /** Background on the field, one press away beside its label, so a long form is not a wall of notes. */ hint?: ReactNode; required?: boolean; tags?: ReactNode; error?: ReactNode; children: ReactNode; className?: string; /** Takes the whole width of a grid of fields. */ wide?: boolean; /** One part of a larger field: its label is set a step lighter than a field's own. */ sub?: boolean }) {
  return (
    <div data-slot="field" data-wide={wide ? '' : undefined} className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      {/* The label at the start of the row and the tags at its end, so the tags of a column of fields sit in one line down the page. */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-h-6 min-w-0 items-center gap-1">
          <Label htmlFor={htmlFor} className={sub ? 'text-sm font-medium text-muted-foreground' : 'text-sm font-semibold'}>
            {label}
            {required ? (
              <span className="-ml-1 font-semibold text-destructive" aria-hidden>
                *
              </span>
            ) : null}
          </Label>
          {hint == null ? null : <FieldHint about={label}>{hint}</FieldHint>}
        </div>
        {tags == null ? null : <span className="inline-flex h-6 shrink-0 items-center gap-2.5 text-xs text-muted-foreground">{tags}</span>}
      </div>
      <div className="min-w-0">
        {htmlFor && isValidElement<{ id?: string; 'aria-required'?: boolean; 'aria-describedby'?: string; 'aria-invalid'?: boolean }>(children) && children.props.id === htmlFor
          ? cloneElement(children, {
              'aria-required': required || undefined,
              ...describedBy(htmlFor, { error: error != null, help: help != null || hint != null }),
            })
          : children}
      </div>
      {/* The control names these by id, so a screen reader reads them with it. The hint is read too, though it is only shown when asked for. */}
      {error == null && help == null && hint == null ? null : (
        <div className={cn('min-w-0 space-y-1', error == null && help == null ? 'sr-only' : undefined)}>
          {error == null ? null : (
            <p id={htmlFor == null ? undefined : `${htmlFor}-error`} className="flex items-start gap-1.5 text-sm font-medium text-destructive">
              <CircleX className="mt-1 size-3.5 shrink-0" aria-hidden />
              <span>{error}</span>
            </p>
          )}
          {help == null && hint == null ? null : (
            <p id={htmlFor == null ? undefined : `${htmlFor}-help`} className={cn('text-sm text-pretty text-muted-foreground', help == null ? 'sr-only' : undefined)}>
              {help}
              {hint == null ? null : <span className="sr-only"> {hint}</span>}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Background on a field, behind a small mark beside its label: it opens on a
 * press, a hover or the keyboard. The mark's target is taller than the
 * label's line, and its negative margin keeps the line at its own height, so
 * the control below stays level with the one in the next column.
 */
export function FieldHint({ about, children }: { about?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button type="button" data-inline="" onClick={(event) => { event.preventDefault(); setOpen(true) }} aria-label={typeof about === 'string' ? `About ${about}` : 'About this field'} className="-my-1 grid size-8 shrink-0 cursor-help place-content-center rounded-full text-muted-foreground hover:bg-accent hover:text-primary touch:-my-2.5 touch:size-11">
          <Info className="size-3.5" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-72 text-left font-normal leading-relaxed">{children}</TooltipContent>
    </Tooltip>
  )
}

/** What a control says about itself to a screen reader: that it is wrong, and where its error and its help are. */
export function describedBy(id: string, parts: { error?: boolean; help?: boolean }): { 'aria-invalid'?: true; 'aria-describedby'?: string } {
  const ids = [parts.error ? `${id}-error` : undefined, parts.help ? `${id}-help` : undefined].filter((part): part is string => part != null)
  return { ...(parts.error ? { 'aria-invalid': true as const } : {}), ...(ids.length === 0 ? {} : { 'aria-describedby': ids.join(' ') }) }
}

export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <code className={cn('font-mono text-sm break-all', className)}>{children}</code>
}

/** A long identifier with the button that copies it. `sunk` sets it in a well, for the one identifier a page is about. */
export function Copyable({ text, label, className, children, sunk = false }: { text: string; label: string; className?: string; children?: ReactNode; sunk?: boolean }) {
  return (
    <span className={cn('inline-flex max-w-full items-center gap-1', sunk ? 'rounded-lg bg-well py-1 pr-1 pl-3 text-muted-foreground' : undefined, className)}>
      <Mono className="min-w-0">{children ?? text}</Mono>
      <CopyButton text={text} label={label} />
    </span>
  )
}
