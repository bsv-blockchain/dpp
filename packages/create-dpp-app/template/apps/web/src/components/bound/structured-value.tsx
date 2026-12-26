// A value of a product document, drawn as the structure it has: a
// measurement with its unit in words, text with its language, a coded value
// by its name, a list as a list and a nested object nested. The codes
// themselves are not repeated beside every value: wherever values are drawn,
// the page has a place that shows them exactly as written.
import { cn } from 'cn'
import { Mono, Time } from '@/components/bits'
import type { Shown } from '@/lib/bound/display'
import { measured } from '@/lib/bound/units'

/** `AU` as `Australia`, in the reader's own language. A code the browser does not know is left as it is. */
function countryName(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return code
  try {
    return new Intl.DisplayNames(undefined, { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}

/**
 * `depth` counts the objects a value sits inside: past the second, labels go
 * above their values, so a deep value keeps room to be read. `languages` says
 * which language each text is in, for a value given in more than one.
 */
export function StructuredValue({ shown, depth = 0, languages = false }: { shown: Shown; depth?: number; languages?: boolean }) {
  switch (shown.kind) {
    case 'empty':
      return <span className="text-muted-foreground">none</span>
    case 'text':
      return <span className="whitespace-pre-wrap break-words">{shown.text}</span>
    case 'link':
      return <span className="break-all">{shown.href}</span>
    case 'date':
      // A calendar date has no time to move into the reader's own zone.
      return <Time iso={shown.text} date={!shown.text.includes('T')} />
    case 'number':
      return <span className="tabular-nums">{shown.text}</span>
    case 'boolean':
      return <span>{shown.value ? 'Yes' : 'No'}</span>
    case 'langText':
      return (
        <span className="whitespace-pre-wrap break-words">
          {shown.text} {languages ? <Mono className="language-code">{shown.language}</Mono> : null}
        </span>
      )
    case 'typed':
      return <span className="tabular-nums">{shown.text}</span>
    case 'quantity':
      return <span className="tabular-nums">{measured(shown.value, shown.unitCode)}</span>
    case 'reference':
      return <span title={shown.id}>{shown.label}</span>
    case 'list':
      if (shown.items.length === 0) return <span className="text-muted-foreground">none</span>
      if (shown.items.length === 1) return <StructuredValue shown={shown.items[0]} depth={depth} />
      return (
        <ol className="space-y-2">
          {shown.items.map((item, i) => (
            <li key={i} className={item.kind === 'object' ? 'border-l-2 pl-3' : undefined}>
              <StructuredValue shown={item} depth={depth} languages />
            </li>
          ))}
        </ol>
      )
    case 'object': {
      const [only] = shown.entries
      if (only == null && shown.id == null) return <span className="text-muted-foreground">none</span>
      // A country is a node with nothing but its code.
      if (shown.id == null && shown.entries.length === 1 && only.key === 'gs1:countryCode' && only.value.kind === 'text') return <span title={only.value.text}>{countryName(only.value.text)}</span>
      return (
        <dl className={cn('grid grid-cols-1 gap-x-4 gap-y-0.5 text-sm', depth >= 2 ? undefined : 'sm:grid-cols-[minmax(8rem,1fr)_2fr]')}>
          {shown.id == null ? null : (
            <div className="contents">
              <dt className="text-muted-foreground">Identifier</dt>
              <dd className="min-w-0">
                <Mono>{shown.id}</Mono>
              </dd>
            </div>
          )}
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
      )
    }
  }
}
