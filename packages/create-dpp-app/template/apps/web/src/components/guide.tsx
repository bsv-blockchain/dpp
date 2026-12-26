// Guidance on the page itself, built to be scanned and not read: steps with
// an icon and one line each, facts as small cells, things to copy as chips,
// and links to what to read. What only a developer sees is in developer.tsx.
import { useState, type ComponentType, type ReactNode } from 'react'
import { cn } from 'cn'
import { ArrowUpRight, Check, ChevronRight, Copy, FileText } from 'lucide-react'
import { toast } from 'sonner'
import { canOpen, openInEditor } from '@/lib/developer'
import { REFERENCES, type ReferenceKey } from '@/lib/references'

type Icon = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>

/** Copy some text on a press, and say for a moment that it was copied. */
export function useCopied(text: string): [copied: boolean, copy: () => void] {
  const [copied, setCopied] = useState(false)
  async function press() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      toast.success('Copied to the clipboard')
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('Copying is not available here')
    }
  }
  return [copied, () => void press()]
}

/**
 * Something to copy, set in the monospace face: a command, a file's path or
 * an API route. Pressing it copies it. `dark` is for a chip on the
 * developer's panel.
 */
export function CodeChip({ children, copy, dark = false, className }: { children: string; /** What is copied, when it is not the text shown. */ copy?: string; dark?: boolean; className?: string }) {
  const [copied, press] = useCopied(copy ?? children)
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

/** One reference: a link that opens in a new tab, or a file of this project, which opens in the editor while the app is being developed. */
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
  const { file = '', section } = reference
  const label = children ?? reference.label
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-1.5">
      {canOpen(file) ? (
        <button type="button" data-inline onClick={() => void openInEditor(file, section)} title={`Open ${file} in your editor`} className="rounded-sm text-left font-medium underline decoration-current/40 underline-offset-[3px] hover:decoration-current">
          {label}
        </button>
      ) : (
        <span className="font-medium">{label}</span>
      )}
      <span className="font-mono text-[0.75rem]">
        {file}
        {section == null || section === label ? '' : ` › ${section}`}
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
