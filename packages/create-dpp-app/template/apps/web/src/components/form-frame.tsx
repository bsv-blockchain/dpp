// One active section per editor. Field values live in the parent.
import './form-frame.css'
import { Button } from '@/components/ui/button'
import { Review, type ReviewProps } from '@/components/review'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { cn } from 'cn'
import { Check, ChevronDown, ChevronRight, CircleX, X } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'

export interface SectionInfo {
  id: string
  summary?: string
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
  const control = target.matches('fieldset, [role="group"]') ? target.querySelector<HTMLElement>('input,textarea,select,button') : null
  const destination = control ?? target
  destination.focus({ preventScroll: true })
}

/** The sections of the form a section card is in, so each card can number itself and say how far it has got. */
const FrameSections = createContext<{ sections: SectionInfo[]; active: string; select: (id: string) => void } | null>(null)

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

interface FrameProps {
  sections: SectionInfo[]
  intro?: ReactNode
  summary?: ReactNode
  cancel?: ReactNode
  status?: ReactNode
  children: ReactNode
  review: Omit<ReviewProps, 'edit'>
  validate: () => boolean
}

export function FormFrame({ sections, intro, summary, cancel, status, children, review, validate }: FrameProps) {
  const [active, setActive] = useState(sections[0].id)
  const [reviewing, setReviewing] = useState(false)
  const index = sections.findIndex(section => section.id === active)
  const next = sections[index + 1]
  const done = sections.reduce((sum, section) => sum + (section.required?.done ?? 0), 0)
  const total = sections.reduce((sum, section) => sum + (section.required?.total ?? 0), 0)
  function select(id: string, focus = true) {
    if (review.busy) return
    setReviewing(false)
    setActive(id)
    requestAnimationFrame(() => {
      const rail = document.querySelector<HTMLElement>('.editor-nav')
      const step = rail?.querySelector<HTMLElement>('[aria-current="step"]')
      if (rail && step && rail.scrollHeight > rail.clientHeight) {
        const top = step.getBoundingClientRect().top - rail.getBoundingClientRect().top
        if (top < 0 || top + step.offsetHeight > rail.clientHeight) rail.scrollTop += top - rail.clientHeight / 2
      }
      if (focus) goTo(id)
    })
  }
  function showReview() {
    if (!validate()) return
    setReviewing(true)
    requestAnimationFrame(() => goTo('review'))
  }
  return (
    <FrameSections value={{ sections, active, select: id => select(id, false) }}>
      <form noValidate onSubmit={event => event.preventDefault()} className={reviewing ? undefined : 'passport-editor'}>
        {reviewing ? (
          <div className="space-y-4">
            {summary}
            <Review key={review.consentKey} {...review} edit={select} />
          </div>
        ) : (
          <>
            <div className="editor-tools">
              {intro}
            </div>
            {summary}
            <div className="editor-workspace">
              <nav aria-label="Sections of this form" className="editor-nav">
                <label className="block lg:hidden">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="type-eyebrow">Section {index + 1} of {sections.length}</span>
                    {sections[index] && <SectionState section={sections[index]} />}
                  </span>
                  <select aria-label={`Section ${index + 1} of ${sections.length}, jump to a section`} className="select-arrow mt-2 w-full rounded-md border border-input pr-10 pl-3 text-sm font-medium" value={active} onChange={event => select(event.target.value, false)}>
                    {sections.map((s, at) => <option key={s.id} value={s.id}>{at + 1}. {s.title} {s.errors ? `(${s.errors} to fix)` : s.summary ? `· ${s.summary}` : ''}</option>)}
                  </select>
                </label>
                <p className="editor-index-label hidden lg:flex">Sections <span>{index + 1} of {sections.length}</span></p>
                <ol className="hidden space-y-1 lg:block">
                  {sections.map((s, at) => (
                    <li key={s.id}>
                      <button type="button" aria-current={active === s.id ? 'step' : undefined} onClick={() => select(s.id)}
                        className="flex min-h-12 w-full items-center gap-2 rounded-lg border border-transparent p-2 text-left text-sm hover:bg-accent">
                        <SectionMark section={s} number={at + 1} current={active === s.id} />
                        <span className="min-w-0 flex-1 font-medium">{s.title}<span className="block truncate text-xs font-normal text-muted-foreground">{s.summary}</span></span>
                        <SectionProgress section={s} />
                      </button>
                    </li>
                  ))}
                </ol>
              </nav>
              <div className="editor-section">
                {children}
                <div className="editor-paging flex flex-wrap items-center justify-between gap-2 border-t p-3">
                  {index > 0 && <Button type="button" variant="ghost" onClick={() => select(sections[index - 1].id)}>Previous</Button>}
                  {next && <Button type="button" variant="outline" className="ml-auto" onClick={() => select(next.id)}>Next · {next.title}<ChevronRight aria-hidden /></Button>}
                </div>
              </div>
            </div>
            <FormActions
              status={
                <>
                  {status}
                  {total > 0 && <div aria-hidden className="mt-1.5 h-1 max-w-56 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width: `${100 * done / total}%`}} /></div>}
                </>
              }
            >
              {cancel}
              <Button type="button" size="lg" onClick={showReview}>Review <ChevronRight aria-hidden /></Button>
            </FormActions>
          </>
        )}
      </form>
    </FrameSections>
  )
}

/**
 * The bar at the foot of a form, in one order everywhere: where the form
 * stands, then the way out, then any lesser action, and last its one filled
 * button.
 */
export function FormActions({ status, children }: { status?: ReactNode; children: ReactNode }) {
  return (
    <div className="editor-actions">
      <div className="min-w-0 flex-1 type-meta" role="status">
        {status}
      </div>
      {children}
    </div>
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
  const frame = useContext(FrameSections)
  if (frame && frame.active !== id) return null
  if (frame) fold = undefined
  const sections = frame?.sections ?? []
  const at = sections.findIndex((section) => section.id === id)
  const info = at < 0 ? undefined : sections[at]
  const shut = fold != null && !fold.open
  const wrong = info?.errors != null && info.errors > 0
  return (
    <section id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className={cn('scroll-mt-20 rounded-card border bg-card outline-none lg:scroll-mt-6', shut ? undefined : 'shadow-elevation-1', frame && 'rounded-b-none border-0 shadow-none', className)}>
      <div className={cn('relative flex flex-wrap items-start gap-3 px-4 py-3.5 sm:px-6', frame && 'max-lg:sr-only', shut ? 'rounded-card hover:bg-accent' : 'rounded-t-card border-b bg-card')}>
        {info != null ? <span className="section-number" aria-hidden>{at + 1}</span> : number == null ? null : <SectionMark section={{ id, title: '' }} number={number} raised={!shut} />}
        <div className="min-w-0 flex-[1_1_6rem] space-y-1">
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
          {frame || shut || description == null ? null : <div className="max-w-prose text-[0.8125rem] leading-5 text-pretty text-muted-foreground">{description}</div>}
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
          {frame && description && <div className="text-sm leading-relaxed text-muted-foreground">{description}</div>}
          {frame && info?.required && info.required.total > 0 && <p className="editor-legend"><span aria-hidden>*</span> Required fields</p>}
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
 * opening it. Each trigger keeps the count visible when the group is open.
 */
export function OptionalFields({ count, filled, names, open, onOpenChange, kind = 'optional', children }: { count: number; filled: number; names?: string[]; open: boolean; onOpenChange: (open: boolean) => void; kind?: 'optional' | 'recommended'; children: ReactNode }) {
  if (count === 0) return null
  const recommended = kind === 'recommended'
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="field-fold">
      <CollapsibleTrigger className={cn('group flex min-h-12 w-full flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg px-3.5 py-2.5 text-left text-sm hover:bg-accent', recommended ? 'bg-accent text-primary' : 'bg-well')}>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-data-[state=open]:rotate-90" aria-hidden />
        <span className="font-semibold">
          {count} {kind} {count === 1 ? 'field' : 'fields'}
        </span>
        <span className="hidden min-w-0 flex-1 truncate text-[0.8125rem] text-muted-foreground sm:block">{names == null || names.length === 0 ? null : names.join(', ')}</span>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">{filled === 0 ? 'None filled' : `${filled} of ${count} filled`}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-5">{children}</CollapsibleContent>
    </Collapsible>
  )
}

/**
 * What is wrong with the form, in one place, after a submit that was refused.
 * Each line leads to its field. The summary takes the focus when it appears,
 * so a keyboard and a screen reader land on it.
 */
export function ErrorSummary({ title, errors, onGo, children, ref }: { title: string; errors: FormError[]; /** Called before the summary leads to a field, to open whatever hides it. */ onGo?: (error: FormError) => void; children?: ReactNode; ref?: Ref<HTMLDivElement> }) {
  const frame = useContext(FrameSections)
  if (errors.length === 0 && children == null) return null
  return (
    <div ref={ref} role="alert" tabIndex={-1} className="flex flex-col gap-2.5 rounded-card border border-[color-mix(in_oklab,var(--destructive)_45%,transparent)] bg-destructive-surface px-4 py-4 text-sm leading-[1.375rem] sm:px-5">
      <p className="flex items-center gap-2 font-semibold text-destructive">
        <CircleX className="size-4 shrink-0" aria-hidden />
        {title}
      </p>
      {children}
      {errors.length === 0 ? null : (
        <ul className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]">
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
                    if (error.section) frame?.select(error.section)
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
        {errors} {errors === 1 ? 'issue' : 'issues'} to fix
      </span>
    )
  }
  const done = sections.reduce((sum, section) => sum + (section.required?.done ?? 0), 0)
  const total = sections.reduce((sum, section) => sum + (section.required?.total ?? 0), 0)
  if (total === 0) return null
  return (
    <span className="text-muted-foreground tabular-nums">
      {done} of {total} required fields ready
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
