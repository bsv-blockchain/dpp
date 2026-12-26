// A list of things a page leads to: one card, a row for each, and the whole
// row is the link. A row has a title and a line of detail under it, an
// optional second column of detail, the state and tags of the thing, and
// something set at its end such as a date, which drops out on a phone.
import type { ComponentType, ReactNode } from 'react'
import { cn } from 'cn'
import { BatteryFull, ChevronRight, Package, Shirt } from 'lucide-react'
import { Link } from 'react-router'

export function RowList({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cn('divide-y overflow-hidden rounded-card border bg-card shadow-elevation-1', className)}>{children}</ul>
}

interface RowProps {
  to: string
  title: ReactNode
  profile?: string
  /** The mark at the start of the row, for a thing that has no profile to pick one by. */
  icon?: ComponentType<{ 'aria-hidden'?: boolean }>
  /** Under the title: identifiers, or who and what. */
  sub?: ReactNode
  /** A second column of detail, beside the first on a wide screen. */
  detail?: ReactNode
  /** The state of the thing and its tags. */
  tags?: ReactNode
  /** At the end of the row, before the chevron: a date. Left out on a phone. */
  aside?: ReactNode
}

export function RowLink({ to, title, sub, detail, tags, aside, profile, icon }: RowProps) {
  const marked = profile != null || icon != null
  const Icon = icon ?? (profile?.startsWith('eu-battery@') ? BatteryFull : profile?.startsWith('eu-textile@') ? Shirt : Package)
  return (
    <li>
      <Link to={to} className={cn(marked && 'record-row', 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3.5 transition-colors hover:bg-accent sm:gap-x-4 sm:px-5', detail == null ? 'sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]' : 'sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto_auto_auto]')}>
        {marked && <span className="record-symbol"><Icon aria-hidden /></span>}
        <span className="record-title flex min-w-0 flex-col gap-0.5">
          <span className="type-label [overflow-wrap:anywhere]">{title}</span>
          {sub == null ? null : <span className="type-meta text-muted-foreground [overflow-wrap:anywhere]">{sub}</span>}
        </span>
        {detail == null ? null : <span className="row-detail col-start-1 flex min-w-0 flex-col type-meta text-muted-foreground sm:col-start-auto">{detail}</span>}
        <span className="row-tags col-start-1 flex flex-wrap items-center gap-1.5 sm:col-start-auto sm:justify-end">{tags}</span>
        <span className="row-aside hidden type-meta whitespace-nowrap text-muted-foreground sm:block">{aside}</span>
        <ChevronRight className="col-start-2 row-span-full row-start-1 size-4 shrink-0 text-muted-foreground sm:col-start-auto sm:row-auto" aria-hidden />
      </Link>
    </li>
  )
}
