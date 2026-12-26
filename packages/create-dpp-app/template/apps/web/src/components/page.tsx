// The frame of one page. A page's identity sits on a band that runs the
// width of the window, on the card surface: its breadcrumbs, any notice that
// must come first, its one h1 with the state and tags of the thing it is
// about, its actions, the identifier, a strip of facts and its tabs. What the
// page holds sits on the canvas below, in one of three widths that share the
// band's left edge. Every page uses this, so every page starts at the same
// edge, has one h1 and names itself in the browser tab.
import { useEffect, type ReactNode } from 'react'
import { cn } from 'cn'
import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage } from '@/components/ui/breadcrumb'
import { Tabs, TabsList } from '@/components/ui/tabs'
import { PageTitle } from '@/components/bits'
import { SITE_NAME } from '@/lib/site'

/** The browser tab's title for a page: the page, then the application. `false` leaves the title alone, for a page whose content names it. */
export function useDocumentTitle(title: string | false | undefined): void {
  useEffect(() => {
    if (title === false) return
    document.title = title == null || title === '' ? SITE_NAME : `${title} · ${SITE_NAME}`
  }, [title])
}

export interface Crumb {
  label: ReactNode
  /** Where the crumb leads. The last crumb is the page itself and has none. */
  to?: string
}

export function Crumbs({ crumbs }: { crumbs: Crumb[] }) {
  if (crumbs.length === 0) return null
  return (
    <Breadcrumb>
      <BreadcrumbList className="gap-x-1.5 gap-y-0 text-[0.8125rem] leading-5 sm:gap-x-1.5">
        {crumbs.map((crumb, at) => (
          // The chevron travels with the crumb it leads, so a trail that wraps never ends a line on one.
          <BreadcrumbItem key={at} className="min-w-0 gap-1.5">
            {at === 0 ? null : <ChevronRight className="size-3.5 shrink-0" aria-hidden />}
            {crumb.to == null || at === crumbs.length - 1 ? (
              <BreadcrumbPage className="font-medium break-all">{crumb.label}</BreadcrumbPage>
            ) : (
              <BreadcrumbLink asChild className="inline-flex min-h-7 items-center hover:underline touch:min-h-11">
                <Link to={crumb.to}>{crumb.label}</Link>
              </BreadcrumbLink>
            )}
          </BreadcrumbItem>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  )
}

/** One fact about the thing a page is about, for the strip under its title. */
export interface Fact {
  label: string
  value: ReactNode
  /** A line under the value: a key, or a second identifier. */
  detail?: ReactNode
  /** Set in the monospace face: a serial, a number, a profile. */
  mono?: boolean
}

/** A strip of facts as an even grid that wraps back to the left edge. `boxed` draws each fact as a cell of one card, for a strip that sits on a tinted surface. */
export function Facts({ facts, boxed = false, className }: { facts: Fact[]; boxed?: boolean; className?: string }) {
  if (facts.length === 0) return null
  return (
    <dl className={cn(boxed ? 'flex flex-wrap gap-px overflow-hidden rounded-card border bg-border shadow-elevation-1' : 'grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] sm:gap-x-8 sm:gap-y-4', className)}>
      {facts.map((fact) => (
        <div key={fact.label} className={cn('flex min-w-0 flex-col gap-0.5', boxed ? 'min-w-[8.5rem] flex-1 bg-card px-4 py-3 sm:min-w-[9.5rem]' : undefined)}>
          <dt className="text-xs leading-4 font-medium tracking-[0.02em] text-muted-foreground">{fact.label}</dt>
          <dd className={cn('[overflow-wrap:anywhere]', fact.mono ? 'font-mono text-[0.84375rem] leading-[1.375rem] font-medium' : 'text-[0.9375rem] leading-[1.375rem] font-semibold')}>{fact.value}</dd>
          {fact.detail == null ? null : <dd className="type-meta text-muted-foreground">{fact.detail}</dd>}
        </div>
      ))}
    </dl>
  )
}

/**
 * The three widths a page's content can be. All start at the shell's left
 * edge: `reading` for a page that is read top to bottom, `form` for a form
 * with its section list beside it, `data` for lists, tables and dashboards.
 */
const WIDTHS = { reading: 'max-w-reading', form: 'max-w-form', data: 'max-w-data' } as const
export type PageWidth = keyof typeof WIDTHS

interface PageProps {
  width?: PageWidth
  /** The page's h1. Leave it out for a page that draws its own heading, which then has no band. */
  title?: ReactNode
  /** The browser tab's title, when the h1 is not plain text or should differ from it. `false` when something inside the page names the tab. */
  documentTitle?: string | false
  /** The sentence under the title that says what the page is for. */
  description?: ReactNode
  /** A small line above the h1. */
  eyebrow?: ReactNode
  crumbs?: Crumb[]
  actions?: ReactNode
  /** A notice that must come before the title: the Demonstration notice of a passport. */
  notice?: ReactNode
  /** Under the title: the state of the thing the page is about, and its tags. */
  tags?: ReactNode
  /** The identifier of the thing the page is about, with its copy button. */
  identifier?: ReactNode
  /** A strip of facts under the identifier. */
  facts?: Fact[]
  /** The page's tabs. The open one is given and changed here; the panels are among the children. */
  tabs?: { value: string; onValueChange: (next: string) => void; list: ReactNode }
  /** A taller band with a display-size title, for a page that opens the app to a visitor. */
  hero?: boolean
  /** A compact heading above a focused editor. */
  compact?: boolean
  /** Something decorative in the band, behind its content. */
  art?: ReactNode
  /** The first thing in the content straddles the band's bottom edge: the page's one input, lifted off both surfaces. */
  overlap?: boolean
  children?: ReactNode
  className?: string
}

export function Page({ width = 'data', title, documentTitle, description, eyebrow, crumbs, actions, notice, tags, identifier, facts, tabs, hero = false, compact = false, art, overlap = false, children, className }: PageProps) {
  useDocumentTitle(documentTitle ?? (typeof title === 'string' ? title : undefined))
  const band = crumbs != null || title != null
  const frame = (
    <>
      {band ? (
        <div className={cn('relative z-[1] border-b bg-card shadow-elevation-1', hero ? 'overflow-hidden' : undefined)}>
          <div className={cn('relative shell', width === 'form' && 'max-w-[calc(var(--container-form)+3rem)]', width === 'reading' && 'max-w-[calc(var(--container-reading)+3rem)]', hero ? 'pt-8 sm:pt-14' : compact ? 'pt-3 sm:pt-4' : 'pt-5 sm:pt-7', compact ? 'pb-4 sm:pb-5' : tabs != null ? 'pb-0' : overlap ? 'pb-[4.5rem] sm:pb-[5.25rem]' : hero ? 'pb-7 sm:pb-12' : 'pb-6 sm:pb-8')}>
            {art}
            <div className={cn('relative flex flex-col', compact ? 'gap-2' : 'gap-[1.125rem]')}>
              {crumbs == null ? null : <Crumbs crumbs={crumbs} />}
              {notice}
              {title == null ? null : <PageTitle title={title} description={description} action={actions} eyebrow={eyebrow} tags={tags} display={hero} />}
              {identifier == null ? null : <div className="flex min-w-0">{identifier}</div>}
              {facts == null || facts.length === 0 ? null : <Facts facts={facts} className="border-t pt-[1.125rem]" />}
              {tabs == null ? null : (
                // The names wrap when they run out of room, so nothing here scrolls: a scrolling box would cut off the line under the open tab and the ring around a focused one.
                <TabsList variant="line" className="mt-1.5 h-auto w-full flex-wrap justify-start gap-x-6 gap-y-0 p-0">
                  {tabs.list}
                </TabsList>
              )}
            </div>
          </div>
        </div>
      ) : null}
      <div className={cn('shell flex-1 pb-14 sm:pb-20', overlap ? 'relative z-[2] -mt-10 sm:-mt-12' : compact ? 'pt-3 sm:pt-5' : 'pt-6 sm:pt-9')}>
        <div className={cn(WIDTHS[width], 'mx-auto', 'space-y-9 sm:space-y-12', className)}>{children}</div>
      </div>
    </>
  )
  // The tabs' root wraps the band and the panels alike, and draws no box of its own.
  return tabs == null ? (
    frame
  ) : (
    <Tabs value={tabs.value} onValueChange={tabs.onValueChange} className="contents">
      {frame}
    </Tabs>
  )
}
