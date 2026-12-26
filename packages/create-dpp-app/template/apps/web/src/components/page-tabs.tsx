// The tabs a page is divided into. The open tab is in the address, as
// `?tab=`, so a link can lead straight to it and the back button returns to
// it. The first tab is the one with no parameter. `Page` draws the row of
// names in its band; the panels are the page's children.
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { Badge } from '@/components/ui/badge'
import { TabsTrigger } from '@/components/ui/tabs'

/** The tab the address names, or the first one, and the way to change it. */
export function usePageTab<T extends string>(tabs: readonly T[]): [T, (next: string) => void] {
  const [params, setParams] = useSearchParams()
  const asked = params.get('tab')
  const tab = tabs.includes(asked as T) ? (asked as T) : tabs[0]
  const set = (next: string): void => {
    const copy = new URLSearchParams(params)
    if (next === tabs[0]) copy.delete('tab')
    else copy.set('tab', next)
    setParams(copy)
  }
  return [tab, set]
}

/** One tab's name, with a count beside it when there is something to count. The open tab is in the accent, with a line of it beneath. */
export function PageTab({ value, count, children }: { value: string; count?: number; children: ReactNode }) {
  return (
    <TabsTrigger value={value} className="h-auto flex-none gap-2 rounded-none border-0 px-0 pt-2.5 pb-3 text-sm text-muted-foreground group-data-[orientation=horizontal]/tabs:after:bottom-0 after:bg-primary hover:text-foreground data-[state=active]:text-foreground touch:min-h-11">
      {children}
      {count == null ? null : <Badge variant="count">{count}</Badge>}
    </TabsTrigger>
  )
}
