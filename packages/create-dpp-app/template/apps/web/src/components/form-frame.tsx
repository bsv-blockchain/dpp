// The frame a long form sits in: its sections as numbered cards under their
// own headings, a list of those sections that stays in view (a rail of steps
// beside the form on a wide screen, a strip of chips above it on a narrow
// one) with how far each has got, an action bar that stays at the bottom with
// the submit button, and the summary of what is wrong after a submit that was
// refused.
//
// The order of importance is drawn, not left to be worked out: a section says
// in its head whether it is complete; inside it the fields that must be
// filled come first, the ones worth filling sit under a heading of their own,
// and the ones nobody has to fill are folded away.
import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react'
import { cn } from 'cn'
import { Check, ChevronDown, ChevronRight, CircleX, X } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'

export interface SectionInfo {
  id: string
  title: string
  /** How many of the section's required fields have a value. Left out for a section with none. */
  required?: { done: number; total: number }
  /** How many things in the section need fixing. */
  errors?: number
}

/** One thing wrong with the form, and the control it is about. */
export interface FormError {
  /** The id of the control, so the summary can lead to it. */
  id?: string
  /** The field's label. */
  label?: string
  message: string
  /** The section the field is in. */
  section?: string
}

/** Move to something on the page and put the keyboard there. A control takes the focus itself; anything else is focused as a landmark. */
export function goTo(id: string): void {
  const target = document.getElementById(id)
  if (target == null) return
  target.scrollIntoView({ block: target.tagName === 'SECTION' ? 'start' : 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  target.focus({ preventScroll: true })
}

/** The sections of the form a section card is in, so each card can number itself and say how far it has got. */
const FrameSections = createContext<SectionInfo[]>([])

const isComplete = (section: SectionInfo): boolean => section.required != null && section.required.total > 0 && section.required.done === section.required.total

/** A section's place in the form, as a round mark: its number, a tick once its required fields are filled, a cross while something in it needs fixing. */
function SectionMark({ section, number, current = false, raised = false }: { section: SectionInfo; number: number; current?: boolean; /** On a section's own head, where the mark stands on a tinted band. */ raised?: boolean }) {
  const wrong = section.errors != null && section.errors > 0
  const complete = isComplete(section)
  return (
    <span
      className={cn(
        'grid size-6 shrink-0 place-content-center rounded-full text-[0.6875rem] leading-none font-semibold tabular-nums',
        wrong ? 'bg-destructive text-white' : complete ? 'bg-positive text-white' : current ? 'bg-primary text-primary-foreground' : raised ? 'bg-card text-foreground shadow-elevation-1' : 'bg-muted text-muted-foreground'
      )}
      aria-hidden
    >
      {wrong ? <X className="size-3.5" /> : complete ? <Check className="size-3.5" /> : number}
    </span>
  )
}

/** How far a section has got, in a few words at the end of a line: what needs fixing, or how many of its required fields are filled. */
function SectionProgress({ section }: { section: SectionInfo }) {
  if (section.errors != null && section.errors > 0) {
    return (
      <span className="shrink-0 text-xs font-medium text-destructive tabular-nums">
        {section.errors}
        <span className="sr-only"> to fix</span>
      </span>
    )
  }
  if (section.required == null || section.required.total === 0 || isComplete(section)) return isComplete(section) ? <span className="sr-only">required fields filled</span> : null
  return (
    <span className="shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
      {section.required.done}/{section.required.total}
      <span className="sr-only"> required fields filled</span>
    </span>
  )
}

/** The same, as a pill for the head of a section's card. A section that asks for nothing says so quietly. */
function SectionState({ section }: { section: SectionInfo }) {
  const pill = 'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs leading-4 font-medium whitespace-nowrap tabular-nums'
  if (section.errors != null && section.errors > 0) {
    return (
      <span className={cn(pill, 'bg-destructive-surface text-destructive')}>
        <CircleX className="size-3.5" aria-hidden />
        {section.errors} to fix
      </span>
    )
  }
  if (section.required == null || section.required.total === 0) return <span className="shrink-0 pt-1 text-xs whitespace-nowrap text-muted-foreground">Nothing required</span>
  if (isComplete(section)) {
    return (
      <span className={cn(pill, 'bg-positive-surface text-positive')}>
        <Check className="size-3.5" aria-hidden />
        Complete
      </span>
    )
  }
  return (
    <span className={cn(pill, 'bg-card text-muted-foreground shadow-elevation-1')}>
      {section.required.done} of {section.required.total} required
    </span>
  )
}

/** The progress of a section in words, for the head of its card: "2 of 4 required". */
export function requiredWords(required: { done: number; total: number } | undefined): string | undefined {
  return required == null || required.total === 0 ? undefined : `${required.done} of ${required.total} required`
}

interface FrameProps {
  sections: SectionInfo[]
  onSubmit: (event: FormEvent) => void
  /** Above the sections, in a card of its own: the choice of profile, notices, and the ways to load a document. */
  intro?: ReactNode
  /** The summary of what is wrong, shown first in the form once a submit is refused. */
  summary?: ReactNode
  /** The bar that stays at the bottom: the submit button and what goes with it. */
  actions: ReactNode
  /** At the far end of the bar: where the form stands, in a few words. */
  status?: ReactNode
  children: ReactNode
}

export function FormFrame({ sections, onSubmit, intro, summary, actions, status, children }: FrameProps) {
  const [active, setActive] = useState(sections[0]?.id)
  const ids = sections.map((section) => section.id).join('\n')
  const rail = useRef<HTMLOListElement>(null)

  // The section nearest the top of the screen is the current one.
  useEffect(() => {
    const elements = ids
      .split('\n')
      .map((id) => document.getElementById(id))
      .filter((element): element is HTMLElement => element != null)
    if (elements.length === 0 || typeof IntersectionObserver === 'undefined') return
    const visible = new Set<string>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id)
          else visible.delete(entry.target.id)
        }
        const first = elements.find((element) => visible.has(element.id))
        if (first != null) setActive(first.id)
      },
      { rootMargin: '-15% 0px -70% 0px' }
    )
    for (const element of elements) observer.observe(element)
    return () => observer.disconnect()
  }, [ids])

  // On a narrow screen the list is a strip that scrolls sideways: the current section's chip is kept in view.
  useEffect(() => {
    const list = rail.current
    const chip = list?.querySelector<HTMLElement>('[aria-current="location"]')
    if (list == null || chip == null || list.scrollWidth <= list.clientWidth) return
    list.scrollTo({ left: chip.offsetLeft - list.offsetLeft - 16, behavior: 'auto' })
  }, [active])

  const done = sections.reduce((sum, section) => sum + (section.required?.done ?? 0), 0)
  const total = sections.reduce((sum, section) => sum + (section.required?.total ?? 0), 0)

  return (
    // The form checks itself and says what is wrong in one place, so the browser's own bubbles are off.
    <FrameSections value={sections}>
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      {intro == null ? null : <div className="space-y-4 rounded-card border bg-card p-4 shadow-elevation-1 sm:p-6">{intro}</div>}
      <div className="lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:items-start lg:gap-8">
        <nav aria-label="Sections of this form" className="sticky top-0 z-10 -mx-4 border-b bg-background/95 backdrop-blur sm:-mx-6 lg:top-4 lg:mx-0 lg:border-0 lg:bg-transparent lg:backdrop-blur-none">
          {/* How far the whole form has got, above the list of its sections. */}
          {total === 0 ? null : (
            <div className="hidden px-1 pb-3.5 lg:block">
              <p className="flex items-baseline justify-between gap-2 text-[0.8125rem]">
                <span className="font-semibold">Required fields</span>
                <span className="text-muted-foreground tabular-nums">
                  {done} of {total}
                </span>
              </p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                <div className={cn('h-full rounded-full transition-[width] duration-300', done === total ? 'bg-positive' : 'bg-primary')} style={{ width: `${Math.round((done / total) * 100)}%` }} />
              </div>
            </div>
          )}
          <ol ref={rail} className="flex gap-1 overflow-x-auto px-4 py-2 [scrollbar-width:none] sm:px-6 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:p-0">
            {sections.map((section, at) => (
              <li key={section.id} className="shrink-0">
                <a
                  href={`#${section.id}`}
                  onClick={(event) => {
                    event.preventDefault()
                    goTo(section.id)
                  }}
                  aria-current={active === section.id ? 'location' : undefined}
                  className={cn(
                    'flex items-center gap-2.5 rounded-md border px-2 py-[7px] text-sm whitespace-nowrap transition-colors touch:min-h-11 lg:whitespace-normal',
                    active === section.id ? 'border-border bg-card font-semibold text-foreground shadow-elevation-1' : 'border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground lg:border-transparent lg:bg-transparent'
                  )}
                >
                  <SectionMark section={section} number={at + 1} current={active === section.id} />
                  <span className="min-w-0 flex-1">{section.title}</span>
                  <SectionProgress section={section} />
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="mt-6 flex min-w-0 flex-col gap-6 lg:mt-0">
          {summary}
          {children}
        </div>
      </div>

      {/* The bar is as wide as the content, and draws its surface across the whole window behind it. */}
      <div className="sticky bottom-0 z-10 before:absolute before:inset-y-0 before:left-1/2 before:w-[200vw] before:-translate-x-1/2 before:border-t before:bg-[color-mix(in_oklab,var(--card)_92%,transparent)] before:shadow-[0_-6px_20px_rgb(10_15_30/0.06)] before:backdrop-blur-md dark:before:shadow-[0_-6px_20px_rgb(0_0_0/0.4)]">
        <div className="relative flex min-h-16 flex-wrap items-center gap-x-3 gap-y-2 py-2.5 [&>[data-slot=button][type=submit]]:flex-1 sm:[&>[data-slot=button][type=submit]]:flex-none">
          {actions}
          {status == null ? null : <div className="order-first min-w-0 basis-full text-right type-meta sm:order-none sm:ml-auto sm:basis-auto">{status}</div>}
        </div>
      </div>
    </form>
    </FrameSections>
  )
}

/** A section that can be folded to its heading: whether it is open, the way to change that, and what to say of it while it is shut. */
export interface SectionFold {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Said in the head while the section is shut: what is inside, and whether any of it is filled. */
  summary?: ReactNode
}

/**
 * One section of the form, as a card under its own heading. The section list
 * leads here. Inside a form's frame the card numbers itself and says in its
 * head how far it has got; `aside` is shown there instead where there is no
 * frame to ask. A section in which nothing has to be filled can be given a
 * `fold`: it is then one line until it is opened, so the sections that need
 * something stand out from the ones that do not.
 */
export function FormSection({ id, title, description, aside, fold, number, children, className }: { id: string; title: ReactNode; description?: ReactNode; aside?: ReactNode; fold?: SectionFold; /** The section's number, for a form that has no frame to count its sections. */ number?: number; children: ReactNode; className?: string }) {
  const sections = useContext(FrameSections)
  const at = sections.findIndex((section) => section.id === id)
  const info = at < 0 ? undefined : sections[at]
  const shut = fold != null && !fold.open
  const wrong = info?.errors != null && info.errors > 0
  return (
    <section id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className={cn('scroll-mt-20 rounded-card border bg-card outline-none lg:scroll-mt-6', shut ? undefined : 'shadow-elevation-1', className)}>
      <div className={cn('relative flex items-start gap-3 px-4 py-3.5 sm:px-6', shut ? 'rounded-card hover:bg-accent' : 'rounded-t-card border-b bg-muted')}>
        {info != null ? <SectionMark section={info} number={at + 1} raised={!shut} /> : number == null ? null : <SectionMark section={{ id, title: '' }} number={number} raised={!shut} />}
        <div className="min-w-0 flex-1 space-y-1">
          <h2 id={`${id}-title`} className={shut ? 'text-[0.9375rem] leading-6 font-semibold' : 'type-heading'}>
            {fold == null ? (
              title
            ) : (
              // The button is the heading's own text; its target is stretched over the whole head.
              <button type="button" aria-expanded={fold.open} aria-controls={`${id}-body`} onClick={() => fold.onOpenChange(!fold.open)} className="text-left outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:outline-2 focus-visible:after:outline-offset-[-2px] focus-visible:after:outline-ring">
                {title}
              </button>
            )}
          </h2>
          {shut || description == null ? null : <div className="max-w-prose text-[0.8125rem] leading-5 text-pretty text-muted-foreground">{description}</div>}
        </div>
        {fold != null ? (
          <span className="flex shrink-0 items-center gap-2.5 pt-0.5 text-xs text-muted-foreground">
            {wrong && info != null ? <SectionState section={info} /> : <span className="hidden text-right sm:inline">{fold.summary}</span>}
            <ChevronDown className={cn('size-4 shrink-0 transition-transform', fold.open ? 'rotate-180' : undefined)} aria-hidden />
          </span>
        ) : info != null ? (
          <SectionState section={info} />
        ) : aside == null ? null : (
          <div className="shrink-0 pt-1 text-xs font-medium whitespace-nowrap text-muted-foreground tabular-nums">{aside}</div>
        )}
      </div>
      {shut ? null : (
        <div id={`${id}-body`} className="flex flex-col gap-6 px-4 pt-5 pb-6 sm:px-6">
          {children}
        </div>
      )}
    </section>
  )
}

/** Fields side by side, two to a line on a wide screen (or three), their labels, controls and notes level with each other. */
export function FieldGrid({ children, columns = 2, className }: { children: ReactNode; columns?: 2 | 3; className?: string }) {
  return <div className={cn('field-grid grid-cols-1', columns === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2', className)}>{children}</div>
}

/**
 * A heading inside a section, over the fields that are worth filling but are
 * not needed: it sets them a step below the required ones above it. `aside`
 * says how many have a value.
 */
export function FieldGroupHeading({ title, note, aside }: { title: string; note?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="-mb-2 flex items-center gap-3">
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="type-eyebrow text-foreground">{title}</span>
        {note == null ? null : <span className="text-[0.8125rem] leading-5 text-muted-foreground">{note}</span>}
      </p>
      <span className="h-px min-w-6 flex-1 bg-border" aria-hidden />
      {aside == null ? null : <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{aside}</span>}
    </div>
  )
}

/**
 * The fields of a section nobody has to fill, folded away until they are
 * wanted. `names` says which they are, so the fold can be judged without
 * opening it. Recommended fields are drawn a step firmer than optional ones:
 * a solid edge and a tinted head, against a dashed outline.
 */
export function OptionalFields({ count, filled, names, open, onOpenChange, kind = 'optional', children }: { count: number; filled: number; names?: string[]; open: boolean; onOpenChange: (open: boolean) => void; kind?: 'optional' | 'recommended'; children: ReactNode }) {
  if (count === 0) return null
  const recommended = kind === 'recommended'
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className={cn('overflow-hidden rounded-lg border', recommended ? 'border-border' : 'border-dashed border-input')}>
      <CollapsibleTrigger className={cn('group flex min-h-11 w-full flex-wrap items-center gap-x-2.5 gap-y-1 px-3.5 py-2.5 text-left text-sm', recommended ? 'bg-well hover:bg-muted' : 'hover:bg-accent')}>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-data-[state=open]:rotate-90" aria-hidden />
        <span className="font-semibold">
          {count} {kind} {count === 1 ? 'field' : 'fields'}
        </span>
        <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-muted-foreground">{names == null || names.length === 0 ? null : names.join(', ')}</span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{filled === 0 ? 'None filled' : `${filled} of ${count} filled`}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className={cn('border-t px-3.5 pt-4 pb-4', recommended ? 'border-border' : 'border-dashed border-input')}>{children}</CollapsibleContent>
    </Collapsible>
  )
}

/**
 * What is wrong with the form, in one place, after a submit that was refused.
 * Each line leads to its field. The summary takes the focus when it appears,
 * so a keyboard and a screen reader land on it.
 */
export function ErrorSummary({ title, errors, onGo, children, ref }: { title: string; errors: FormError[]; /** Called before the summary leads to a field, to open whatever hides it. */ onGo?: (error: FormError) => void; children?: ReactNode; ref?: Ref<HTMLDivElement> }) {
  if (errors.length === 0 && children == null) return null
  return (
    <div ref={ref} role="alert" tabIndex={-1} className="flex flex-col gap-2.5 rounded-card border border-[color-mix(in_oklab,var(--destructive)_45%,transparent)] bg-destructive-surface px-4 py-4 text-sm leading-[1.375rem] sm:px-5">
      <p className="flex items-center gap-2 font-semibold text-destructive">
        <CircleX className="size-4 shrink-0" aria-hidden />
        {title}
      </p>
      {children}
      {errors.length === 0 ? null : (
        <ul className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]">
          {errors.map((error, at) => (
            <li key={`${error.id ?? 'e'}-${at}`}>
              {error.id == null ? (
                <span>
                  {error.label == null ? null : <span className="font-semibold">{error.label}: </span>}
                  {error.message}
                </span>
              ) : (
                <a
                  href={`#${error.id}`}
                  className="rounded-sm underline decoration-[color-mix(in_oklab,var(--destructive)_50%,transparent)] underline-offset-[3px] hover:decoration-current touch:inline-flex touch:min-h-11 touch:items-center"
                  onClick={(event) => {
                    event.preventDefault()
                    onGo?.(error)
                    // Whatever hid the field has a moment to open before the page goes to it.
                    window.setTimeout(() => goTo(error.id!), 60)
                  }}
                >
                  {error.label == null ? null : <span className="font-semibold">{error.label}: </span>}
                  {error.message}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Where a form stands, for the end of its action bar: what needs fixing once a submit was refused, or how many required fields are filled. */
export function FormStatus({ errors, sections }: { errors: number; sections: SectionInfo[] }) {
  if (errors > 0) {
    return (
      <span className="inline-flex items-center gap-1.5 font-semibold text-destructive">
        <CircleX className="size-3.5" aria-hidden />
        {errors} {errors === 1 ? 'thing needs' : 'things need'} fixing
      </span>
    )
  }
  const done = sections.reduce((sum, section) => sum + (section.required?.done ?? 0), 0)
  const total = sections.reduce((sum, section) => sum + (section.required?.total ?? 0), 0)
  if (total === 0) return null
  return (
    <span className="text-muted-foreground tabular-nums">
      {done} of {total} required filled
    </span>
  )
}

/** Put the focus on the summary once it is on the page. Call it with a number that changes on every refused submit. */
export function useFocusOnRefusal(attempt: number): Ref<HTMLDivElement> {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (attempt === 0) return
    ref.current?.scrollIntoView({ block: 'center' })
    ref.current?.focus({ preventScroll: true })
  }, [attempt])
  return ref
}
