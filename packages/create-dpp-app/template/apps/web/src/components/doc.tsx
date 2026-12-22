// The passport as a document: one sheet, raised off the canvas, with a tinted
// cover and its sections separated by hairlines. On a wide sheet a section's
// title sits in a column to the left of what the section holds.
import type { ReactNode } from 'react'
import { cn } from 'cn'

export function DocSheet({ children, className }: { children: ReactNode; className?: string }) {
  return <article className={cn('@container/doc overflow-hidden rounded-dialog border bg-card shadow-elevation-2 sm:rounded-sheet', className)}>{children}</article>
}

/** The cover of the sheet: what the document is, on the muted surface. `art` is decoration behind it. */
export function DocCover({ children, art }: { children: ReactNode; art?: ReactNode }) {
  return (
    <header className="doc-cover relative isolate flex flex-col gap-4 overflow-hidden border-b bg-linear-to-bl from-accent via-card to-card px-[1.125rem] pt-[1.375rem] pb-5 sm:gap-[1.375rem] sm:px-10 sm:pt-9 sm:pb-8">
      {art}
      {children}
    </header>
  )
}

/** One section of the sheet. `as` is the level of its heading. */
export function DocSection({ title, description, children, as: Heading = 'h2', id }: { title: ReactNode; description?: ReactNode; children: ReactNode; as?: 'h2' | 'h3'; id?: string }) {
  return (
    <section id={id} tabIndex={id ? -1 : undefined} className="grid grid-cols-1 gap-4 border-t px-[1.125rem] pt-[1.375rem] pb-6 first:border-t-0 sm:px-10 sm:pt-7 sm:pb-8 @[51.25rem]/doc:grid-cols-[13rem_minmax(0,1fr)] @[51.25rem]/doc:gap-x-10">
      <div className="space-y-1">
        <Heading className="type-section">{title}</Heading>
        {description == null ? null : <p className="text-[0.8125rem] leading-5 text-pretty text-muted-foreground">{description}</p>}
      </div>
      <div className="min-w-0 space-y-4">{children}</div>
    </section>
  )
}

/** A rosette of fine lines in the accent, faint, in the corner of a cover: the look of a printed document. Decoration only. */
export function Guilloche({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 420 360" fill="none" stroke="currentColor" strokeWidth=".75" aria-hidden className={cn('guilloche', className)}>
      {Array.from({ length: 58 }, (_, i) => (
        <path key={i} transform={`rotate(${i * 360 / 58} 210 180)`} d="M210 18C274 -5 329 91 237 185S159 374 105 254 99 163 210 18Z" />
      ))}
    </svg>
  )
}
