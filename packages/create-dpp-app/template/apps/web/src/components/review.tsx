import { useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ChevronRight, Globe, Lock, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Mono } from '@/components/bits'
import { PublicDataWarning, TierBadge } from '@/components/bound/pieces'
import { StructuredValue } from '@/components/bound/structured-value'
import { describeValue } from '@/lib/bound/display'
import { useHealth } from '@/lib/session'
import { ApiError } from '@/lib/api'
import './review.css'

export interface ReviewField {
  label: string
  value: unknown
  section?: string
  tier: 'public' | 'restricted'
  key?: string
}

/** What is being reviewed, in the words the sheet uses for it. */
export interface ReviewSubject {
  title: string
  /** What its web address is called. */
  identifier: string
  /** Who can read the public details. */
  reach: string
  /** What publishing means. */
  warning: ReactNode
}

export interface ReviewProps {
  /** Left out for a passport. */
  subject?: ReviewSubject
  consentKey?: number
  identifier?: string
  fields: ReviewField[]
  sections: { id: string; title: string }[]
  labels?: Map<string, string>
  split: boolean
  busy?: boolean
  submitLabel: string
  edit: (section: string) => void
  submit: () => void
  children?: ReactNode
}

export function saveError(error: unknown) {
  return error instanceof ApiError && error.status >= 400 && error.status < 500
    ? 'We couldn’t save this passport. Check the details below and edit the affected section.'
    : 'We couldn’t confirm whether the passport was saved. Check the brand’s passports for this serial before trying again.'
}

// Only mounted while reviewing. Returning to any field discards consent,
// including when the user leaves the original value unchanged.
export function Review({ subject, identifier, fields, sections, labels, split, busy, submitLabel, edit, submit, children }: ReviewProps) {
  const { health } = useHealth()
  const gtin = identifier?.match(/\/01\/(\d{14})(?:\/|$)/)?.[1]
  const demonstration = gtin ? gtin.slice(1, 4) === '952' : health?.identifiers.demonstration
  const [confirmed, setConfirmed] = useState(false)
  // Consume consent synchronously, even if a second click arrives before React renders.
  const submitted = useRef(false)
  const tiers = split ? (['public', 'restricted'] as const) : (['public'] as const)
  const groupedIdentifier = fields.some((field) => field.section === 'section-identifier' && field.tier === 'public')
  const primary = fields.find((field) => field.tier === 'public' && field.section && field.section !== 'section-identifier')?.section
  const [expanded, setExpanded] = useState<string[]>(primary ? ['public-' + primary] : [])
  const groups = [...sections, { id: undefined, title: 'Record details' }]
  return (
    <section id="review" tabIndex={-1} aria-labelledby="review-title" className="review-sheet">
      <header className="review-guide">
        <h2 id="review-title" className="type-section">{subject?.title ?? 'Review passport'}</h2>
        <p className="text-sm text-muted-foreground">{subject ? 'These details are not public yet. The service checks them again when you publish.' : 'No changes saved yet. The service checks your details again when you save.'}</p>
        <div className="review-links">
          {tiers.map((tier) => (
            <a key={tier} href={'#review-' + tier}>
              <TierBadge tier={tier} />
              <strong>{fields.filter((field) => field.tier === tier).length}</strong>
              <ArrowDown aria-hidden />
            </a>
          ))}
        </div>
        {demonstration && <p className="type-meta font-medium text-caution">Demonstration · This record describes no real product.</p>}
        {subject?.warning ?? <PublicDataWarning split={split} />}
      </header>
      <div className="min-w-0">
        {tiers.map((tier) => {
          const rows = fields.filter((field) => field.tier === tier)
          const privateArea = tier === 'restricted'
          const Icon = privateArea ? Lock : Globe
          const keys = groups.filter(({ id }) => rows.some((row) => row.section === id)).map(({ id }) => tier + '-' + id)
          const allOpen = keys.every((key) => expanded.includes(key))
          return (
            <section id={'review-' + tier} tabIndex={-1} key={tier} className="review-tier">
              <div className="flex flex-wrap items-center justify-between gap-x-2">
                <h3 className="flex items-center gap-2 type-heading">
                  <Icon aria-hidden className="size-5" />
                  {privateArea ? 'Restricted details' : 'Public details'}
                </h3>
                {keys.length > 0 && (
                  <Button type="button" variant="ghost" className="text-primary"
                    onClick={() => {
                      const rest = expanded.filter((key) => !keys.includes(key))
                      setExpanded(allOpen ? rest : [...rest, ...keys])
                    }}>
                    {allOpen ? 'Collapse all' : 'Show all'}<span className="sr-only"> {tier} details</span>
                  </Button>
                )}
              </div>
              <p className="mb-4 text-sm text-muted-foreground">{privateArea
                ? 'Encrypted for the holder and kept off the public page. The operator manages the keys and can read these details.'
                : (subject?.reach ?? 'Anyone with the passport link can read these details.')}</p>
              {!privateArea && identifier && (
                <div className="review-identifier">
                  <div className="flex items-center justify-between">
                    <p className="type-meta text-muted-foreground">{subject?.identifier ?? 'Passport identifier'}</p>
                    {sections[0].id === 'section-identifier' && !groupedIdentifier && (
                      <Button
                        type="button"
                        variant="ghost"
                        className="text-primary"
                        aria-label={`Edit ${(subject?.identifier ?? 'Passport identifier').toLowerCase()}`}
                        disabled={busy}
                        onClick={() => edit(sections[0].id)}
                      >
                        <Pencil aria-hidden />
                        Edit
                      </Button>
                    )}
                  </div>
                  <Mono>{identifier}</Mono>
                </div>
              )}
              {rows.length === 0 && <p className="mt-3 text-sm">No {tier} values in this version.</p>}
              {groups.map((section) => {
                const group = rows.filter((field) => field.section === section.id)
                if (!group.length) return null
                const id = section.id
                const key = tier + '-' + id
                const open = expanded.includes(key)
                const exact = group.filter((field) => field.key != null)
                return (
                  <div key={key} className="review-group">
                    <div className="flex min-h-12 items-center justify-between gap-2">
                      <h4 className="min-w-0 flex-1">
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-controls={key}
                          className="flex min-h-14 w-full items-center gap-2 py-2 text-left hover:text-primary"
                          onClick={() => setExpanded(open ? expanded.filter((item) => item !== key) : [...expanded, key])}
                        >
                          <ChevronRight aria-hidden className={open ? 'size-4 shrink-0 rotate-90' : 'size-4 shrink-0'} />
                          <span className="min-w-0">
                            <span className="inline-flex max-w-full items-baseline type-label">
                              <span>{section.title}</span>
                              <span className="review-count shrink-0">{group.length}</span>
                            </span>
                            {!open && (
                              <span className="block truncate type-meta text-muted-foreground">
                                {privateArea
                                  ? 'Show restricted values'
                                  : id === 'section-identifier'
                                    ? 'GTIN and serial'
                                    : group.map((field) => field.label).join(', ')}
                              </span>
                            )}
                          </span>
                        </button>
                      </h4>
                      {id && (
                        <Button
                          type="button"
                          variant="ghost"
                          className="text-primary"
                          disabled={busy}
                          onClick={() => edit(id)}
                          aria-label={`Edit ${section.title}, ${tier} details`}
                        >
                          <Pencil aria-hidden />
                          Edit
                        </Button>
                      )}
                    </div>
                    <div id={key} hidden={!open} className="review-values">
                      <dl>
                        {group.map(({ label, value }, index) => (
                          <div key={index}>
                            <dt className="text-muted-foreground">{label}</dt>
                            <dd className="min-w-0"><StructuredValue shown={describeValue(value, labels)} /></dd>
                          </div>
                        ))}
                      </dl>
                      {exact.length > 0 && (
                        <details className="type-meta text-muted-foreground">
                          <summary>Exact values<span className="sr-only"> for {section.title}</span></summary>
                          {open && <pre className="whitespace-pre-wrap">{JSON.stringify(Object.fromEntries(exact.map(({ key, value }) => [key, value])), null, 2)}</pre>}
                        </details>
                      )}
                    </div>
                  </div>
                )
              })}
            </section>
          )
        })}
        <footer className="review-submit space-y-4 border-t">
          {children}
          <label className="flex min-h-11 items-start gap-3 text-sm">
            <Checkbox
              id="confirm-public"
              checked={confirmed}
              disabled={busy}
              onCheckedChange={(next) => {
                submitted.current = false
                setConfirmed(next === true)
              }}
            />
            I’ve checked every public value and link. Nothing they contain or refer to needs to stay private.
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button type="button" variant="outline" disabled={busy} onClick={() => edit(sections[0].id)}>
              Back to editing
            </Button>
            {!health && <p>Publishing settings are unavailable. Saving is paused.</p>}
            <Button
              type="button"
              size="lg"
              loading={busy}
              disabled={!health || !confirmed}
              onClick={() => {
                if (!busy && confirmed && !submitted.current) {
                  submitted.current = true
                  setConfirmed(false)
                  submit()
                }
              }}
            >
              {busy ? 'Saving…' : submitLabel}
            </Button>
          </div>
        </footer>
      </div>
    </section>
  )
}
