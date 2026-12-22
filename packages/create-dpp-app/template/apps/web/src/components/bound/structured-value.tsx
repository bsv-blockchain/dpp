// A product document on a reader's page, drawn as the structure it has: a
// measurement as a value with its unit, text with its language, a code as a
// code, a list as a list and a nested object nested. Every property is
// shown, with the tier it was read from; one the page has no label for
// appears under the name the document gives it.
import { cn } from 'cn'
import { Mono, Time, ToneBadge } from '@/components/bits'
import { TierBadge } from '@/components/bound/pieces'
import type { Shown, ShownProperty } from '@/lib/bound/display'

/** `depth` counts the objects a value sits inside: past the second, labels go above their values, so a deep value keeps room to be read. */
export function StructuredValue({ shown, depth = 0 }: { shown: Shown; depth?: number }) {
  switch (shown.kind) {
    case 'empty':
      return <span className="text-muted-foreground">none</span>
    case 'text':
      return <span className="whitespace-pre-wrap break-words">{shown.text}</span>
    case 'link':
      return <span className="break-all">{shown.href}</span>
    case 'date':
      // A moment is written as the pages write one, with the document's own text beside it; a calendar date has no time to move.
      return shown.text.includes('T') ? (
        <span>
          <Time iso={shown.text} /> <Mono className="text-muted-foreground">{shown.text}</Mono>
        </span>
      ) : (
        <Time iso={shown.text} date />
      )
    case 'number':
      return <span className="tabular-nums">{shown.text}</span>
    case 'boolean':
      return <span>{shown.value ? 'Yes' : 'No'}</span>
    case 'langText':
      return (
        <span className="whitespace-pre-wrap break-words">
          {shown.text} <Mono className="language-code">{shown.language}</Mono>
        </span>
      )
    case 'typed':
      return (
        <span className="tabular-nums">
          {shown.text} <Mono className="text-muted-foreground">{shown.type}</Mono>
        </span>
      )
    case 'quantity':
      return (
        <span className="tabular-nums">
          {shown.value} {shown.unitName} <Mono className="text-muted-foreground">{shown.unitCode}</Mono>
        </span>
      )
    case 'reference':
      return (
        <span>
          {shown.label} <Mono className="text-muted-foreground">{shown.id}</Mono>
        </span>
      )
    case 'list':
      if (shown.items.length === 0) return <span className="text-muted-foreground">none</span>
      return (
        <ol className="space-y-2">
          {shown.items.map((item, i) => (
            <li key={i} className={item.kind === 'object' ? 'border-l-2 pl-3' : undefined}>
              <StructuredValue shown={item} depth={depth} />
            </li>
          ))}
        </ol>
      )
    case 'object':
      return (
        <div className="space-y-1">
          {shown.type == null && shown.id == null ? null : (
            <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
              {shown.type == null ? null : <Mono>{shown.type}</Mono>}
              {shown.id == null ? null : <Mono>{shown.id}</Mono>}
            </div>
          )}
          {shown.entries.length === 0 ? null : (
            <dl className={cn('grid grid-cols-1 gap-x-4 gap-y-1', depth >= 2 ? undefined : 'sm:grid-cols-[minmax(8rem,1fr)_2fr]')}>
              {shown.entries.map((entry) => (
                <div key={entry.key} className="contents">
                  <dt className="text-muted-foreground" title={entry.key}>
                    {entry.label}
                  </dt>
                  <dd className="min-w-0">
                    <StructuredValue shown={entry.value} depth={depth + 1} />
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )
  }
}

/** The top-level properties of a product document, each with the tier it was read from. */
export function ProductView({ properties }: { properties: ShownProperty[] }) {
  if (properties.length === 0) return <p className="text-sm text-muted-foreground">No product data was read.</p>
  return (
    <ul className="divide-y text-sm">
      {properties.map((property) => (
        <li key={`${property.tier}:${property.key}`} className="grid grid-cols-1 gap-x-4 gap-y-1 p-3 sm:grid-cols-[minmax(13rem,1fr)_2.5fr]">
          <div className="space-y-1">
            <div className="font-medium">{property.label}</div>
            <div className="flex flex-wrap items-center gap-2">
              <TierBadge tier={property.tier} />
              {property.disclosed ? <ToneBadge tone="fail">Not listed as public</ToneBadge> : null}
            </div>
            <details className="type-meta text-muted-foreground"><summary>Field code<span className="sr-only"> for {property.label}</span></summary><Mono>{property.key}</Mono></details>
          </div>
          <div className="min-w-0">
            <StructuredValue shown={property.value} />
          </div>
        </li>
      ))}
    </ul>
  )
}
