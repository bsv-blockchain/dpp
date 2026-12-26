// The developer's layer of the app. Each page describes its own code with a
// DevNote, which draws nothing where it stands. The Code button in the bar
// at the top shows the note of the screen being looked at, in a panel at the
// side, so help is in one place on every screen. None of it is rendered
// outside development.
import { useState, type ReactNode } from 'react'
import { ArrowRight, Check, CodeXml, Copy, SquareArrowOutUpRight } from 'lucide-react'
import { Link } from 'react-router'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { CodeChip, ReferenceList, useCopied } from '@/components/guide'
import { canOpen, openInEditor, useScreenNote, useShowNote, type ScreenNote } from '@/lib/developer'

/**
 * A file of this project. Pressing its name opens it in the editor, and the
 * button beside it copies the path. Where the page cannot open a file, the
 * name copies the path instead. `short` shows the file's name alone.
 */
export function FileChip({
  path,
  short = false,
  dark = false,
  className,
}: {
  path: string
  short?: boolean
  dark?: boolean
  className?: string
}) {
  const [copied, copy] = useCopied(path)
  const at = path.lastIndexOf('/', path.length - 2) + 1
  if (!canOpen(path)) {
    return (
      <CodeChip dark={dark} copy={path} className={className}>
        {short ? path.slice(at) : path}
      </CodeChip>
    )
  }
  const press = cn('inline-flex items-center transition-colors', dark ? 'hover:bg-white/20' : 'hover:bg-secondary')
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-stretch rounded-md font-mono text-xs leading-4',
        dark ? 'bg-white/10 text-environment-foreground' : 'bg-well text-foreground',
        className
      )}
    >
      <button
        type="button"
        onClick={() => void openInEditor(path)}
        title={`Open ${path} in your editor`}
        className={cn(press, 'min-w-0 gap-1.5 rounded-l-md px-2 py-1 text-left')}
      >
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {short || at === 0 ? null : <span className="opacity-70">{path.slice(0, at)}</span>}
          {/* A long path breaks before the file's name, not inside it. */}
          <wbr />
          {path.slice(at)}
        </span>
        <SquareArrowOutUpRight className="size-3 shrink-0 opacity-60" aria-hidden />
        <span className="sr-only">Open in your editor</span>
      </button>
      <button
        type="button"
        onClick={copy}
        title="Copy the path"
        className={cn(press, 'justify-center rounded-r-md px-1.5')}
      >
        {copied ? <Check className="size-3" aria-hidden /> : <Copy className="size-3 opacity-60" aria-hidden />}
        <span className="sr-only">Copy the path {path}</span>
      </button>
    </span>
  )
}

/** What a page says about its own code. It draws nothing here: the Code button in the bar at the top shows it. */
export function DevNote(note: ScreenNote): null {
  useShowNote(note)
  return null
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-[0.8125rem] leading-5 font-semibold">{label}</h3>
      {children}
    </section>
  )
}

/** Things to press, each with a few words under it. */
function Listed({
  entries,
  chip,
}: {
  entries: Array<[text: string, what: string]>
  chip: (text: string) => ReactNode
}) {
  return (
    <ul className="space-y-2.5">
      {entries.map(([text, what]) => (
        <li key={text} className="space-y-1">
          {chip(text)}
          <p className="text-[0.8125rem] leading-5 text-environment-foreground/75">{what}</p>
        </li>
      ))}
    </ul>
  )
}

const chips = (entries: string[]) => (
  <ul className="flex flex-wrap gap-1.5">
    {entries.map((entry) => (
      <li key={entry} className="max-w-full">
        <CodeChip dark>{entry}</CodeChip>
      </li>
    ))}
  </ul>
)

/** The note of the screen behind the panel. It is read only while the panel is open. */
function Note() {
  const note = useScreenNote()
  if (note == null) {
    return (
      <div className="space-y-5 px-5 py-5">
        <p className="text-sm">This screen has no notes. Its address is matched to a page here.</p>
        <FileChip dark path="apps/web/src/app.tsx" />
      </div>
    )
  }
  const { page, title, summary, flow, commands, files, routes, settings, refs } = note
  return (
    <div className="space-y-6 px-5 py-5">
      <FileChip dark path={page} />
      <section className="space-y-3">
        <h3 className="type-heading">{title}</h3>
        {summary == null ? null : (
          <p className="text-sm leading-[1.375rem] text-environment-foreground/85">{summary}</p>
        )}
        {flow == null ? null : (
          <ol className="code-flow">
            {flow.map(([name, what]) => (
              <li key={name}>
                <span className="font-semibold">{name}</span>{' '}
                <span className="text-environment-foreground/75">{what}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
      {files == null ? null : (
        <Group label="Other files">
          <Listed entries={files} chip={(path) => <FileChip dark path={path} />} />
        </Group>
      )}
      {commands == null ? null : (
        <Group label="Commands">
          <Listed entries={commands} chip={(command) => <CodeChip dark>{command}</CodeChip>} />
        </Group>
      )}
      {routes == null ? null : <Group label="API routes">{chips(routes)}</Group>}
      {settings == null ? null : <Group label="Settings in .env">{chips(settings)}</Group>}
      {refs == null ? null : (
        <Group label="Read more">
          <ReferenceList refs={refs} />
        </Group>
      )}
    </div>
  )
}

/** The Code button, and the panel it opens for the screen being looked at. */
export function CodePanel({ className }: { className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        {/* A sheet names its trigger's slot, and a button's look hangs on that name, so it is given back. */}
        <Button variant="ghost" size="xs" data-slot="button" className={className}>
          <CodeXml className="max-sm:hidden" aria-hidden />
          Code
        </Button>
      </SheetTrigger>
      <SheetContent
        side="right"
        className="code-panel w-[min(27rem,calc(100vw-2rem))] gap-0 overflow-y-auto border-l-0 bg-environment text-environment-foreground sm:max-w-none"
      >
        <div className="border-b border-white/15 px-5 py-4 pr-14">
          <SheetTitle className="type-heading text-environment-foreground">Code for this screen</SheetTitle>
          <SheetDescription className="text-[0.8125rem] leading-5 text-environment-foreground/75">
            Shown in development only.
          </SheetDescription>
        </div>
        <Note />
        <div className="mt-auto border-t border-white/15 px-5 py-4 text-sm">
          <Link
            to="/start"
            onClick={() => setOpen(false)}
            className="inline-flex min-h-7 items-center gap-1.5 rounded-sm font-medium underline decoration-current/40 underline-offset-4 hover:decoration-current"
          >
            What each section does
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      </SheetContent>
    </Sheet>
  )
}
