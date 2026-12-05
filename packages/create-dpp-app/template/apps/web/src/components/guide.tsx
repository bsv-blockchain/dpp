// Guidance on the page itself, built to be scanned and not read: steps with
// an icon and one line each, facts as small cells, and commands, files and
// routes as chips that copy. There are two layers. The plain one is for
// whoever is using the app. The developer's one is a dark panel, like a
// console, shown only in development: what runs behind a screen, where its
// code is and what to read.
import { useState, type ComponentType, type ReactNode } from 'react'
import { cn } from 'cn'
import { ArrowRight, ArrowUpRight, Check, ChevronDown, ChevronRight, CodeXml, Copy, FileText } from 'lucide-react'
import { toast } from 'sonner'
import { REFERENCES, type ReferenceKey } from '@/lib/references'
import { useHealth } from '@/lib/session'

type Icon = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>

/** Whether the developer's layer is shown: the app is served by the development server, or it is running the development session with no sign-in. */
export function useIsDeveloper(): boolean {
  const { health } = useHealth()
  return import.meta.env.DEV || health?.devSession != null
}

/**
 * Something to copy, set in the monospace face: a command, a file's path or
 * an API route. Pressing it copies it. `dark` is for a chip on the
 * developer's panel.
 */
export function CodeChip({ children, copy, dark = false, className }: { children: string; /** What is copied, when it is not the text shown. */ copy?: string; dark?: boolean; className?: string }) {
  const [copied, setCopied] = useState(false)
  async function press() {
    try {
      await navigator.clipboard.writeText(copy ?? children)
      setCopied(true)
      toast.success('Copied to the clipboard')
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('Copying is not available here')
    }
  }
  return (
    <button
      type="button"
      onClick={press}
      title="Copy"
      className={cn('group inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-left font-mono text-xs leading-4 transition-colors', dark ? 'bg-white/10 text-environment-foreground hover:bg-white/20' : 'bg-well text-foreground hover:bg-secondary', className)}
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
      {copied ? <Check className="size-3 shrink-0" aria-hidden /> : <Copy className="size-3 shrink-0 opacity-50 group-hover:opacity-100" aria-hidden />}
      <span className="sr-only">Copy</span>
    </button>
  )
}

/** One reference: a link that opens in a new tab, or, for a file of this project, its name and where it is. */
export function RefLink({ to, children }: { to: ReferenceKey; children?: ReactNode }) {
  const reference: { label: string; href?: string; file?: string; section?: string } = REFERENCES[to]
  if (reference.href != null) {
    return (
      <a href={reference.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 rounded-sm font-medium underline decoration-current/40 underline-offset-[3px] hover:decoration-current">
        {children ?? reference.label}
        <ArrowUpRight className="size-3 shrink-0" aria-hidden />
        <span className="sr-only">(opens in a new tab)</span>
      </a>
    )
  }
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-1.5">
      <span className="font-medium">{children ?? reference.label}</span>
      <span className="font-mono text-[0.6875rem] opacity-70">
        {reference.file}
        {reference.section == null ? '' : ` › ${reference.section}`}
      </span>
    </span>
  )
}

/** References as a short list: a name each, and where it is. What each one covers is in its title, for a pointer that rests on it. */
export function ReferenceList({ refs, className }: { refs: ReferenceKey[]; className?: string }) {
  return (
    <ul className={cn('flex flex-col gap-1.5 text-[0.8125rem] leading-5', className)}>
      {refs.map((key) => {
        const reference: { about: string; href?: string } = REFERENCES[key]
        return (
          <li key={key} title={reference.about} className="flex items-start gap-2">
            {reference.href == null ? <FileText className="mt-[3px] size-3.5 shrink-0 opacity-60" aria-hidden /> : <ArrowUpRight className="mt-[3px] size-3.5 shrink-0 opacity-60" aria-hidden />}
            <RefLink to={key} />
          </li>
        )
      })}
    </ul>
  )
}

/** Links to read more, at the foot of a page: one quiet line, so it never competes with the page's own content. */
export function ReadMore({ refs, title = 'Read more', className }: { refs: ReferenceKey[]; title?: string; className?: string }) {
  return (
    <p className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 type-meta text-muted-foreground', className)}>
      <span>{title}</span>
      {refs.map((key) => {
        const reference: { label: string; about: string; href?: string } = REFERENCES[key]
        return (
          <a key={key} href={reference.href} target="_blank" rel="noopener noreferrer" title={reference.about} className="inline-flex items-center gap-1 font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">
            {reference.label}
            <ArrowUpRight className="size-3 shrink-0" aria-hidden />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        )
      })}
    </p>
  )
}

interface DevNoteProps {
  title: ReactNode
  /** One sentence. The rest is in the flow and the chips. */
  summary?: ReactNode
  /** What calls what, in order: drawn as a row of boxes joined by arrows, so the path reads at a glance. A step may carry a word under it. */
  flow?: Array<string | [name: string, note: string]>
  /** Commands to run, each with a few words on what it does. */
  commands?: Array<[command: string, what: string]>
  /** Files to open, each with a few words on what it holds. */
  files?: Array<[path: string, what: string]>
  /** The API routes behind this screen. */
  routes?: string[]
  /** Settings in `.env` that matter here. */
  settings?: string[]
  refs?: ReferenceKey[]
  className?: string
}

function DevGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <p className="text-[0.6875rem] leading-4 font-semibold tracking-[0.04em] text-environment-foreground/60 uppercase">{label}</p>
      {children}
    </div>
  )
}

const DEV_NOTES_OPEN = 'dev-notes-open'

/** Whether the developer's notes are unfolded. One choice for every page, remembered in this browser where it can be. */
function useDevNotesOpen(): [boolean, (next: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      return window.localStorage.getItem(DEV_NOTES_OPEN) === '1'
    } catch {
      return false
    }
  })
  return [
    open,
    (next) => {
      setOpen(next)
      try {
        window.localStorage.setItem(DEV_NOTES_OPEN, next ? '1' : '0')
      } catch {
        // Storage is blocked: the choice lasts for this page only.
      }
    },
  ]
}

/**
 * The developer's layer: what is behind a screen. Folded, it is one quiet
 * line at the foot of the page, so it never competes with the page's own
 * job. Unfolded, it is a dark panel that reads like a console: a sentence,
 * what calls what, then chips to copy and things to read. It is not rendered
 * at all outside development.
 */
export function DevNote({ title, summary, flow, commands, files, routes, settings, refs, className }: DevNoteProps) {
  const developer = useIsDeveloper()
  const [open, setOpen] = useDevNotesOpen()
  if (!developer) return null
  return (
    <aside aria-label="For developers" className={cn('overflow-hidden', open ? 'rounded-card bg-environment text-environment-foreground shadow-elevation-2' : 'rounded-lg border border-dashed text-muted-foreground', className)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} title="Shown in development only" className={cn('flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm transition-colors sm:px-5', open ? 'hover:bg-white/5' : 'hover:bg-muted hover:text-foreground')}>
        <CodeXml className="size-4 shrink-0" aria-hidden />
        <span className="shrink-0 font-semibold">For developers</span>
        <span className={cn('min-w-0 flex-1 truncate', open ? 'text-environment-foreground/75' : undefined)}>{title}</span>
        <ChevronDown className={cn('size-4 shrink-0 transition-transform', open ? 'rotate-180' : undefined)} aria-hidden />
      </button>

      {!open ? null : (
        <div className="space-y-4 border-t border-white/10 px-4 py-4 sm:px-5">
          {summary == null ? null : <p className="text-sm leading-[1.375rem] text-environment-foreground/85">{summary}</p>}

          {flow == null ? null : (
            <ol className="flex flex-wrap items-stretch gap-y-2">
              {flow.map((step, at) => {
                const [name, note] = typeof step === 'string' ? [step, undefined] : step
                return (
                  <li key={name} className="flex items-stretch">
                    {at === 0 ? null : (
                      <span className="grid w-7 shrink-0 place-content-center text-environment-foreground/50" aria-hidden>
                        <ArrowRight className="size-4" />
                      </span>
                    )}
                    <span className={cn('flex min-w-[5.5rem] flex-col justify-center rounded-md border px-3 py-2', at === flow.length - 1 ? 'border-transparent bg-environment-foreground text-environment' : 'border-white/20 bg-white/5')}>
                      <span className="text-[0.8125rem] leading-5 font-semibold">{name}</span>
                      {note == null ? null : <span className={cn('text-[0.6875rem] leading-4', at === flow.length - 1 ? 'opacity-70' : 'text-environment-foreground/60')}>{note}</span>}
                    </span>
                  </li>
                )
              })}
            </ol>
          )}

          {commands == null && files == null && routes == null && settings == null && refs == null ? null : (
            <div className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]">
              {commands == null ? null : (
                <DevGroup label="Run">
                  <ul className="space-y-1.5">
                    {commands.map(([command, what]) => (
                      <li key={command} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <CodeChip dark>{command}</CodeChip>
                        <span className="text-[0.75rem] leading-4 text-environment-foreground/70">{what}</span>
                      </li>
                    ))}
                  </ul>
                </DevGroup>
              )}
              {files == null ? null : (
                <DevGroup label="Code">
                  <ul className="space-y-1.5">
                    {files.map(([path, what]) => (
                      <li key={path} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <CodeChip dark>{path}</CodeChip>
                        <span className="text-[0.75rem] leading-4 text-environment-foreground/70">{what}</span>
                      </li>
                    ))}
                  </ul>
                </DevGroup>
              )}
              {routes == null && settings == null ? null : (
                <DevGroup label={routes == null ? 'Settings' : 'API'}>
                  <ul className="flex flex-wrap gap-1.5">
                    {[...(routes ?? []), ...(settings ?? [])].map((entry) => (
                      <li key={entry}>
                        <CodeChip dark>{entry}</CodeChip>
                      </li>
                    ))}
                  </ul>
                </DevGroup>
              )}
              {refs == null || refs.length === 0 ? null : (
                <DevGroup label="Read">
                  <ReferenceList refs={refs} />
                </DevGroup>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  )
}

export interface GuideStep {
  title: string
  /** One short line. */
  body: ReactNode
  /** Where the reader is with this step: behind them, the one to do now, or still ahead. Left out for steps that are only explained. */
  state?: 'done' | 'now' | 'later'
  icon: Icon
  /** The thing to press for this step. */
  action?: ReactNode
}

/**
 * How something goes, as steps in a row: an icon, a name and one line each,
 * joined by arrows so the order reads at a glance. A step may say where the
 * reader is with it and carry the thing to press next.
 */
export function Steps({ steps, className }: { steps: GuideStep[]; className?: string }) {
  const columns = { 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5' }[steps.length] ?? 'lg:grid-cols-4'
  return (
    <ol className={cn('grid grid-cols-1 gap-3 sm:grid-cols-2', columns, className)}>
      {steps.map((step, at) => {
        const Mark = step.state === 'done' ? Check : step.icon
        return (
          <li key={step.title} className={cn('relative flex flex-col gap-2 rounded-card border p-4', step.state === 'now' ? 'border-primary bg-card shadow-elevation-2' : 'bg-card shadow-elevation-1', step.state === 'later' ? 'opacity-70' : undefined)}>
            {/* An arrow to the next step, on a screen wide enough to set them in one row. */}
            {at === steps.length - 1 ? null : (
              <span className="absolute top-1/2 -right-[0.6875rem] z-[1] hidden size-[1.125rem] -translate-y-1/2 place-content-center rounded-full border bg-card text-muted-foreground lg:grid" aria-hidden>
                <ChevronRight className="size-3" />
              </span>
            )}
            <div className="flex items-center gap-2.5">
              <span className={cn('grid size-8 shrink-0 place-content-center rounded-md', step.state === 'done' ? 'bg-positive-surface text-positive' : step.state === 'now' ? 'bg-primary text-primary-foreground' : 'bg-accent text-primary')}>
                <Mark className="size-4" aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="text-[0.6875rem] leading-4 font-medium text-muted-foreground tabular-nums">
                  Step {at + 1}
                  {step.state === 'done' ? ' · done' : step.state === 'now' ? ' · next' : ''}
                </p>
                <p className="type-label">{step.title}</p>
              </div>
            </div>
            <p className="text-[0.8125rem] leading-5 text-pretty text-muted-foreground">{step.body}</p>
            {step.action == null ? null : <div className="mt-auto pt-1">{step.action}</div>}
          </li>
        )
      })}
    </ol>
  )
}

/** A few things said side by side, each with an icon, a name and one line: what to have ready, what a passport tells you. */
export function Points({ points, className }: { points: Array<{ icon: Icon; title: string; body: ReactNode }>; className?: string }) {
  const columns = { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-2 lg:grid-cols-4' }[points.length] ?? 'sm:grid-cols-3'
  return (
    <ul className={cn('grid grid-cols-1 gap-3', columns, className)}>
      {points.map((point) => (
        <li key={point.title} className="flex gap-3 rounded-card border bg-card p-4 shadow-elevation-1">
          <span className="grid size-8 shrink-0 place-content-center rounded-md bg-accent text-primary">
            <point.icon className="size-4" aria-hidden />
          </span>
          <div className="min-w-0 space-y-0.5">
            <p className="type-label">{point.title}</p>
            <p className="text-[0.8125rem] leading-5 text-pretty text-muted-foreground">{point.body}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}

/** A text's own sentences, so a long notice can be set out a fact at a time without rewording it. */
export function sentencesOf(text: string): string[] {
  return text.split(/(?<=\.)\s+/).filter((sentence) => sentence !== '')
}

/**
 * A notice or definition set out as short labelled cells, one fact to a cell.
 * The words in each cell stay the notice's own: this changes how a warning is
 * read, never what it says. `plain` drops the frame, for use inside a notice.
 */
export function FactStrip({ facts, plain = false, className }: { facts: Array<{ icon: Icon; label: string; text: ReactNode }>; plain?: boolean; className?: string }) {
  const columns = { 2: 'md:grid-cols-2', 3: 'md:grid-cols-3', 4: 'sm:grid-cols-2 xl:grid-cols-4' }[facts.length] ?? 'md:grid-cols-3'
  return (
    <dl className={cn('grid grid-cols-1', columns, plain ? 'gap-x-6 gap-y-3' : 'gap-px overflow-hidden rounded-lg border bg-border shadow-elevation-1', className)}>
      {facts.map((fact) => (
        <div key={fact.label} className={cn('flex gap-2.5', plain ? null : 'bg-card px-3.5 py-3')}>
          <fact.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0 space-y-0.5">
            <dt className="type-label">{fact.label}</dt>
            <dd className="text-[0.8125rem] leading-5 text-pretty text-muted-foreground">{fact.text}</dd>
          </div>
        </div>
      ))}
    </dl>
  )
}
