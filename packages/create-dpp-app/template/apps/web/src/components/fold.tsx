// The app's one way to fold something away: an arrow that turns, then a name.
// `Fold` is a row of a card, with how much is inside and, while it is shut, a
// line on what that is; `FoldList` is the card the rows sit in, and
// `useFolds` keeps which of them are open. `FoldText` is the same fold with
// no row of its own, for background inside a card or a notice.
import { useState, type ReactNode, type Ref } from 'react'
import { cn } from 'cn'
import { ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'

export interface Folds {
  isOpen: (id: string) => boolean
  set: (id: string, open: boolean) => void
  allOpen: boolean
  toggleAll: () => void
}

/** Which of the rows named are open. `initial` are the ones open at the start. */
export function useFolds(ids: string[], initial: string[] = []): Folds {
  const [open, setOpen] = useState(() => new Set(initial))
  const allOpen = ids.length > 0 && ids.every((id) => open.has(id))
  return {
    isOpen: (id) => open.has(id),
    set: (id, next) =>
      setOpen((current) => {
        const copy = new Set(current)
        if (next) copy.add(id)
        else copy.delete(id)
        return copy
      }),
    allOpen,
    toggleAll: () => setOpen(new Set(allOpen ? [] : ids)),
  }
}

/** Opens or shuts every row of a list. `about` finishes the sentence for a screen reader: "Show all public details". */
export function ToggleAll({ folds, about, className }: { folds: Folds; about: string; className?: string }) {
  return (
    <Button type="button" variant="ghost" size="sm" className={cn('text-primary', className)} onClick={folds.toggleAll}>
      {folds.allOpen ? 'Hide all' : 'Show all'}
      <span className="sr-only"> {about}</span>
    </Button>
  )
}

/** `flat` leaves the card's own edges off, for a list that already sits on a card. */
export function FoldList({ children, flat = false, className }: { children: ReactNode; flat?: boolean; className?: string }) {
  return <div className={cn('divide-y', flat ? 'border-y' : 'overflow-hidden rounded-card border bg-card shadow-elevation-1', className)}>{children}</div>
}

interface FoldProps {
  title: ReactNode
  /** How many things are inside. */
  count?: number
  /** Said under the title while the row is shut: what is inside, or what it is for. */
  summary?: ReactNode
  /** At the end of the row: the answer it holds. */
  aside?: ReactNode
  /** A button beside the row, for something other than opening it. */
  action?: ReactNode
  /** Left out, the row keeps itself. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Always open, with nothing to press: something in it must not be missed. */
  locked?: boolean
  as?: 'h2' | 'h3' | 'h4'
  children: ReactNode
}

export function Fold({ title, count, summary, aside, action, open: held, onOpenChange, locked = false, as: Heading = 'h3', children }: FoldProps) {
  const [own, setOwn] = useState(false)
  const open = held ?? own
  const name = (
    <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
      <span className="min-w-0 flex-[1_1_12rem]">
        <span className="flex items-center gap-2 type-label">
          {title}
          {count == null ? null : <Badge variant="count">{count}</Badge>}
        </span>
        {summary == null || open || locked ? null : <span className="block truncate text-sm text-muted-foreground">{summary}</span>}
      </span>
      {aside}
    </span>
  )
  if (locked) {
    return (
      <div>
        <Heading className="flex min-h-14 items-center px-4 py-3 sm:px-5">{name}</Heading>
        <div className="px-4 pb-4 sm:px-5">{children}</div>
      </div>
    )
  }
  return (
    <Collapsible open={open} onOpenChange={onOpenChange ?? setOwn}>
      <div className="flex items-center">
        <Heading className="min-w-0 flex-1">
          <CollapsibleTrigger className="group flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent sm:px-5">
            <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-data-[state=open]:rotate-90" aria-hidden />
            {name}
          </CollapsibleTrigger>
        </Heading>
        {action == null ? null : <div className="shrink-0 pr-1 sm:pr-2">{action}</div>}
      </div>
      {/* Set in from the arrow, so what is inside lines up under the row's name. */}
      <CollapsibleContent className="px-4 pb-4 sm:pr-5 sm:pl-12">{children}</CollapsibleContent>
    </Collapsible>
  )
}

/** `about` finishes the name for a screen reader, where several folds on a page share one. */
export function FoldText({ title, about, children, className, ref }: { title: ReactNode; about?: string; children: ReactNode; className?: string; /** The part that is pressed. */ ref?: Ref<HTMLButtonElement> }) {
  return (
    <Collapsible className={cn('min-w-0 text-sm', className)}>
      <CollapsibleTrigger ref={ref} className="group inline-flex min-h-8 items-center gap-1.5 rounded-sm text-left font-medium text-muted-foreground transition-colors hover:text-primary">
        <ChevronRight className="size-4 shrink-0 transition-transform duration-150 group-data-[state=open]:rotate-90" aria-hidden />
        {title}
        {about == null ? null : <span className="sr-only"> {about}</span>}
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-1.5 pb-1">{children}</CollapsibleContent>
    </Collapsible>
  )
}
