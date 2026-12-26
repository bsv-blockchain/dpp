// Small pieces the bound-profile pages share: the tier of a property, the
// outcome of a view, a validator's findings, and the warning that goes with
// anything public.
import type { ComponentProps, ReactNode } from 'react'
import { cn } from 'cn'
import { Globe, Lock, TriangleAlert } from 'lucide-react'
import { CheckBadge, Mono, Tag } from '@/components/bits'
import type { Finding, ViewCheck, ViewStatus } from '@/lib/api'
import type { Tier } from '@/lib/bound/form-model'

/**
 * Whether a field is public or restricted. Tier is information, not a warning: beside a field's
 * label it is a quiet icon and word, and with `tag` it is a square label, plain for Public and
 * filled for Restricted. Neither wears the caution colour.
 */
export function TierBadge({ tier, tag = false }: { tier: Tier; tag?: boolean }) {
  const Mark = tier === 'public' ? Globe : Lock
  const word = tier === 'public' ? 'Public' : 'Restricted'
  const title = tier === 'public' ? 'Anyone can read it. Permanent when published.' : 'Encrypted and kept off chain for the holder.'
  if (tag) {
    return (
      <Tag variant={tier === 'public' ? 'plain' : 'quiet'} icon={Mark} title={title} className="shrink-0">
        {word}
      </Tag>
    )
  }
  return (
    <span title={title} className={cn('inline-flex shrink-0 items-center gap-1 text-xs leading-4 font-medium', tier === 'public' ? 'text-muted-foreground' : 'text-neutral-status')}>
      <Mark className="size-[0.8125rem]" aria-hidden />
      {word}
    </span>
  )
}

/** The outcome of a view, with the icon and the word of its answer. A check that did not run to a decision is shown as that, never as a pass. */
export function ViewBadge({ status }: { status: ViewStatus }) {
  return <CheckBadge status={status === 'pass' || status === 'fail' ? status : 'not-checked'} />
}

const STEP_LABELS: Record<string, string> = {
  envelope: 'The payload is the profile\'s envelope',
  binding: 'It declares the binding this reader holds',
  access: 'It carries public properties only',
  assembly: 'The two parts rejoin into one document',
  'json-schema': 'The document fits the profile\'s schema',
  'json-ld-expand': 'The document reads under the profile\'s contexts',
  shacl: 'The document keeps the profile\'s rules',
  'passport-identity': 'The document describes this passport\'s item',
}

const GENERIC_MESSAGES: Array<[RegExp, string]> = [
  [/^Less than \d+ values?$/i, 'A value is required here.'],
  [/^More than \d+ values?$/i, 'There are too many values here.'],
]

/** What a finding says, in a sentence: the rule's own message, or a plain one where the engine gave only a count. */
export function findingText(finding: Finding): string {
  const message = finding.message ?? ''
  const plain = GENERIC_MESSAGES.find(([pattern]) => pattern.test(message))?.[1]
  if (plain != null) return plain
  if (message !== '') return /[.!?]$/.test(message) ? message : `${message}.`
  return `The rule ${finding.constraint} does not hold.`
}

// A violation is a failure. A warning is reported and does not block: it is ink, not the caution colour, which is kept for two notices only.
const severityTone = (severity: Finding['severity']): string => (severity === 'Violation' ? 'text-destructive' : 'text-foreground')

/** Findings under the field they concern. A warning is reported and does not block. */
export function FindingLines({ findings, problems }: { findings?: Finding[]; problems?: string[] }) {
  if ((findings == null || findings.length === 0) && (problems == null || problems.length === 0)) return null
  return (
    // Part of the field, not an alert: a problem can come and go as the member types. The summary of a refused submit is what interrupts.
    <ul className="space-y-0.5 text-xs font-medium">
      {(problems ?? []).map((problem, i) => (
        <li key={`p${i}`} className="text-destructive">
          {problem}
        </li>
      ))}
      {(findings ?? []).map((finding, i) => (
        <li key={`f${i}`} className={severityTone(finding.severity)}>
          {finding.severity === 'Violation' ? '' : `${finding.severity}: `}
          {findingText(finding)}
        </li>
      ))}
    </ul>
  )
}

/** One view's outcome with its steps and findings. The title says which view it is, so a public result is never read as a statement about restricted data. */
export function ViewPanel({ title, check, children }: { title: ReactNode; check: ViewCheck; children?: ReactNode }) {
  return (
    <div className="space-y-3 border-y py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="type-label">{title}</h3>
        <span className="flex items-center gap-2">
          <ViewBadge status={check.status} />
          {check.cause == null ? null : <Mono className="text-muted-foreground">{check.cause}</Mono>}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">{check.summary}</p>
      {children}
      {check.steps.length === 0 ? null : (
        <ul className="divide-y rounded-md border text-sm">
          {check.steps.map((step, i) => (
            <li key={`${step.step}${i}`} className="space-y-1 p-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>{STEP_LABELS[step.step] ?? step.step}</span>
                <ViewBadge status={step.status} />
              </div>
              {step.messages.length === 0 ? null : (
                <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                  {step.messages.map((message, j) => (
                    <li key={j}>{message}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {check.findings.length === 0 ? null : (
        <div className="space-y-1">
          <p className="text-xs font-medium">Findings</p>
          <ul className="space-y-1 text-xs">
            {check.findings.map((finding, i) => (
              <li key={i} className={severityTone(finding.severity)}>
                {finding.severity}: {findingText(finding)} {finding.property == null ? null : <Mono className="text-muted-foreground">{finding.pointer ?? finding.property}</Mono>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {check.withheld.length === 0 ? null : (
        <div className="space-y-1">
          <p className="text-xs font-medium">Not decided from this view</p>
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
            {check.withheld.map((rule, i) => (
              <li key={i}>
                The rule on <Mono>{rule.property}</Mono> needs a restricted property.
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** What publishing means, said beside the review of what is about to be public. */
export function PublicWarning({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="public-warning">
      <TriangleAlert aria-hidden />
      <div>
        <p className="font-semibold">{title}</p>
        {children}
      </div>
    </div>
  )
}

export function PublicDataWarning({ split }: { split: boolean }) {
  return (
    <PublicWarning title="Published details are permanent">
      <p>
        {split ? 'Publishing puts every public field' : 'Publishing puts the whole document'} on a public blockchain. Anyone can read it. You can’t remove or hide it later.
      </p>
      {split && <p>Check for private names and links to private files, even inside other values.</p>}
    </PublicWarning>
  )
}

/** A plain select, for forms with many of them. An empty choice writes nothing. */
export function NativeSelect({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'select-arrow h-10 w-full min-w-0 rounded-md border border-input bg-card py-1 pr-9 pl-3 text-base outline-none transition-[border-color] duration-150 hover:border-foreground focus-visible:border-ring disabled:cursor-not-allowed disabled:border-border disabled:bg-muted disabled:text-muted-foreground md:text-[0.9375rem] dark:bg-well',
        className
      )}
      {...props}
    >
      {children}
    </select>
  )
}
