import { useRef, useState, type ReactNode } from 'react'
import { ArrowDown, Globe, Lock, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DefinitionList, Mono } from '@/components/bits'
import { Fold, FoldList, FoldText, ToggleAll, useFolds } from '@/components/fold'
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
  /** Shown letter for letter: a time keeps its own zone, because that is what gets signed. */
  asWritten?: boolean
}

/** What is being reviewed, in the words the sheet uses for it. */
export interface ReviewSubject {
  title: string
  /** What its web address is called. */
  identifier: string
  /** Said under the title: that nothing has happened yet, and what the service still checks. */
  lead?: string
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

type Tier = ReviewField['tier']

function EditButton({ about, busy, onClick }: { about: string; busy?: boolean; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="sm" className="text-primary" disabled={busy} onClick={onClick} aria-label={`Edit ${about}`}>
      <Pencil aria-hidden />
      Edit
    </Button>
  )
}

/** The public details, or the restricted ones: who can read them, then the form's own sections, each with the way back to it. */
function ReviewTier({ tier, subject, identifier, fields, sections, labels, busy, edit }: Pick<ReviewProps, 'subject' | 'identifier' | 'fields' | 'sections' | 'labels' | 'busy' | 'edit'> & { tier: Tier }) {
  const restricted = tier === 'restricted'
  const Icon = restricted ? Lock : Globe
  const rows = fields.filter((field) => field.tier === tier)
  const groups = [...sections, { id: undefined, title: 'Record details' }]
    .map((section) => ({ ...section, key: `${tier}-${section.id}`, rows: rows.filter((row) => row.section === section.id) }))
    .filter((group) => group.rows.length > 0)
  // The first section about the product itself is open: the one most likely to hold a mistake everyone will see.
  const first = restricted ? undefined : groups.find((group) => group.id != null && group.id !== 'section-identifier')
  const folds = useFolds(groups.map((group) => group.key), first == null ? [] : [first.key])
  const about = subject?.identifier ?? 'Passport identifier'
  return (
    <section id={'review-' + tier} tabIndex={-1} className="review-tier">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h3 className="flex items-center gap-2 type-heading">
          <Icon aria-hidden className="size-5" />
          {restricted ? 'Restricted details' : 'Public details'}
        </h3>
        {groups.length === 0 ? null : <ToggleAll folds={folds} about={`${tier} details`} />}
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        {restricted
          ? 'Encrypted for the holder and kept off the public page. The operator manages the keys and can read these details.'
          : (subject?.reach ?? 'Anyone with the passport link can read these details.')}
      </p>
      {restricted || !identifier ? null : (
        <div className="review-identifier">
          <div className="flex items-center justify-between gap-2">
            <p className="type-eyebrow">{about}</p>
            {sections[0].id === 'section-identifier' && !groups.some((group) => group.id === 'section-identifier') ? <EditButton about={about.toLowerCase()} busy={busy} onClick={() => edit(sections[0].id)} /> : null}
          </div>
          <Mono>{identifier}</Mono>
        </div>
      )}
      {groups.length === 0 ? <p className="text-sm">No {tier} values in this version.</p> : (
        <FoldList flat>
          {groups.map((group) => {
            const { id } = group
            const exact = group.rows.filter((field) => field.key != null)
            return (
              <Fold
                key={group.key}
                as="h4"
                title={group.title}
                count={group.rows.length}
                summary={restricted ? 'Hidden until opened' : id === 'section-identifier' ? 'GTIN and serial' : group.rows.map((field) => field.label).join(', ')}
                action={id == null ? undefined : <EditButton about={`${group.title}, ${tier} details`} busy={busy} onClick={() => edit(id)} />}
                open={folds.isOpen(group.key)}
                onOpenChange={(open) => folds.set(group.key, open)}
              >
                <DefinitionList entries={group.rows.map(({ key, label, value, asWritten }) => [label, <StructuredValue shown={asWritten ? { kind: 'text', text: String(value) } : describeValue(value, labels, key)} />])} />
                {exact.length === 0 ? null : (
                  <FoldText title="Exact values" about={`for ${group.title}`} className="border-t py-1.5">
                    <pre className="overflow-x-auto rounded-lg bg-well p-3 text-xs whitespace-pre-wrap">{JSON.stringify(Object.fromEntries(exact.map(({ key, value }) => [key, value])), null, 2)}</pre>
                  </FoldText>
                )}
              </Fold>
            )
          })}
        </FoldList>
      )}
    </section>
  )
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
  return (
    <section id="review" tabIndex={-1} aria-labelledby="review-title" className="review-sheet">
      <header className="review-guide">
        <h2 id="review-title" className="type-section">{subject?.title ?? 'Review passport'}</h2>
        <p className="text-sm text-muted-foreground">{subject?.lead ?? (subject ? 'These details are not public yet. The service checks them again when you publish.' : 'No changes saved yet. The service checks your details again when you save.')}</p>
        <div className="review-links">
          {tiers.map((tier) => (
            <a key={tier} href={'#review-' + tier}>
              <TierBadge tier={tier} />
              <strong>{fields.filter((field) => field.tier === tier).length}</strong>
              <ArrowDown aria-hidden />
            </a>
          ))}
        </div>
        {demonstration && <p className="text-sm font-medium text-caution">This is a demonstration. The record describes no real product.</p>}
        {subject?.warning ?? <PublicDataWarning split={split} />}
      </header>
      <div className="min-w-0">
        {tiers.map((tier) => (
          <ReviewTier key={tier} tier={tier} subject={subject} identifier={identifier} fields={fields} sections={sections} labels={labels} busy={busy} edit={edit} />
        ))}
        <footer className="review-submit space-y-4 border-t">
          {children}
          <label className="flex min-h-11 items-start gap-3">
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
              {submitLabel}
            </Button>
          </div>
        </footer>
      </div>
    </section>
  )
}
