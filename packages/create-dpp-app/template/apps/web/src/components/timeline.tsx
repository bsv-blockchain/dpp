// A history as a timeline: one entry per thing that happened, oldest first,
// each with a label a person reads, the moment it happened and whatever
// detail the page has for it.
import type { ReactNode } from 'react'
import { cn } from 'cn'
import { Time } from '@/components/bits'

export interface TimelineEntry {
  key: string
  /** What happened, in words: Issued, Updated. */
  title: ReactNode
  /** The protocol's own name for it, kept visible beside the words. */
  code?: ReactNode
  /** Beside the title: how far it has got. */
  tag?: ReactNode
  time?: string
  /** A line under the title: who did it, or what it wrote. */
  detail?: ReactNode
  /** Set apart at the end of the entry: a transaction identifier and its copy button. */
  aside?: ReactNode
  /** Something still to come: its node is an empty dashed ring. */
  open?: boolean
}

export function Timeline({ entries, className }: { entries: TimelineEntry[]; className?: string }) {
  return (
    <ol className={cn('flex flex-col', className)}>
      {entries.map((entry, at) => (
        <li key={entry.key} className="relative grid grid-cols-[1.25rem_minmax(0,1fr)] gap-3 pb-5 last:pb-0">
          {/* The line that joins this entry to the next. */}
          {at === entries.length - 1 ? null : <span className="absolute top-[1.125rem] -bottom-0.5 left-[9px] w-0.5 bg-border" aria-hidden />}
          <span className={cn('relative mt-px grid size-5 place-content-center rounded-full border-2 bg-card', entry.open ? 'border-dashed border-input' : 'border-primary')} aria-hidden>
            {entry.open ? null : <span className="size-2 rounded-full bg-primary" />}
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <div className={cn('flex flex-wrap gap-x-2 gap-y-0.5', entry.tag == null ? 'items-baseline' : 'items-center')}>
              <span className="type-label">{entry.title}</span>
              {entry.code == null ? null : <span className="font-mono text-xs text-muted-foreground">{entry.code}</span>}
              {entry.tag}
              {entry.time == null ? null : <Time iso={entry.time} className="text-sm text-muted-foreground sm:ml-auto" />}
            </div>
            {entry.detail == null ? null : <div className="text-sm text-muted-foreground">{entry.detail}</div>}
            {entry.aside == null ? null : <div className="text-sm">{entry.aside}</div>}
          </div>
        </li>
      ))}
    </ol>
  )
}
