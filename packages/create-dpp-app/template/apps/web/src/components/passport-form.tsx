// The product-data form a profile describes: one control per field, chosen
// from the field's valueType and, for a field that holds a structure, from
// the shape the profile's schema gives it. The fields are in the sections the
// manifest groups them in. Public fields go to the payload; every other tier
// goes to the owner fields the API encrypts off chain. The same form issues
// and updates.
//
// What the form is careful about:
//
//   - every field starts empty unless the passport already has a value for
//     it: invented sample data is only ever loaded on request;
//   - every field says whether it will be public or restricted, and the
//     member reads the public list and confirms it before anything is sent;
//   - what is wrong is said in one summary that leads to each field, and at
//     the field itself.
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { cn } from 'cn'
import { Plus, Sparkles, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Field, FieldHint, Notice, ValueView, describedBy } from '@/components/bits'
import { PublicDataWarning, TierBadge } from '@/components/bound/pieces'
import { ErrorSummary, FieldGrid, FormFrame, FormSection, FormStatus, OptionalFields, useFocusOnRefusal, type FormError, type SectionInfo } from '@/components/form-frame'
import { ApiError, type ManifestProfile, type ProfileField } from '@/lib/api'
import { humanise, isRecord } from '@/lib/format'

export interface PassportFormValues {
  payload: Record<string, unknown>
  ownerFields: Record<string, unknown>
}

/** A section the page adds around the product fields: the identifier inputs, or a claim code. */
export interface ExtraSection {
  id: string
  title: string
  description?: ReactNode
  /** The section's controls. `showErrors` is true once a submit was refused, which is when a field says what is wrong with it. */
  content: (showErrors: boolean) => ReactNode
  /** What is wrong in the section as it stands. */
  errors: FormError[]
  required?: { done: number; total: number }
}

interface Props {
  profile: ManifestProfile
  /** Where the values start: nothing but the stamps for a new passport, the current payload for an update. Keys that are not fields are carried as they came. */
  initial: { payload: Record<string, unknown>; ownerFields?: Record<string, unknown> }
  /** Invented values the member can ask for, to see the form filled in. Never loaded unasked. */
  example?: Record<string, unknown>
  /** Called when the example is loaded, for a page to fill the fields it keeps itself. It returns the way to put them back. */
  onExample?: () => () => void
  submitLabel: string
  busy?: boolean
  error?: unknown
  onSubmit: (values: PassportFormValues) => void
  /** Sections before the product fields. */
  before?: ExtraSection[]
  /** Sections after the product fields. */
  after?: ExtraSection[]
  /** The way out without writing, beside the submit button. */
  cancel?: ReactNode
  /** First in the card above the sections: the page's own control, such as the choice of profile. */
  lead?: ReactNode
  /** In the review, after the confirmation: what pressing the button does and what happens next. */
  whatHappens?: ReactNode
}

// ------------------------------------------------------------ field shapes

interface Column {
  key: string
  label: string
  required: boolean
  numeric: boolean
  pattern?: string
}

/** How a field is edited. A structure whose shape the schema gives is edited as rows or as a few inputs; one it does not is edited as JSON. */
type Control = { kind: 'text' | 'textarea' | 'number' | 'select' | 'date' | 'url' | 'json' } | { kind: 'rows'; columns: Column[] } | { kind: 'record'; columns: Column[] } | { kind: 'choices' }

const SCALARS = new Set(['string', 'number', 'integer'])

/** The inputs an object schema asks for, when every member is a plain value. */
function columnsOf(schema: unknown): Column[] | undefined {
  if (!isRecord(schema) || schema.type !== 'object' || !isRecord(schema.properties)) return undefined
  const required = Array.isArray(schema.required) ? schema.required : []
  const columns: Column[] = []
  for (const [key, member] of Object.entries(schema.properties)) {
    if (!isRecord(member) || typeof member.type !== 'string' || !SCALARS.has(member.type)) return undefined
    columns.push({ key, label: humanise(key), required: required.includes(key), numeric: member.type !== 'string', ...(typeof member.pattern === 'string' ? { pattern: member.pattern } : {}) })
  }
  return columns.length === 0 ? undefined : columns
}

function controlFor(field: ProfileField, schema: unknown): Control {
  if (field.cardinality === 'many' || field.valueType === 'record' || field.valueType === 'multi' || field.valueType === 'any') {
    if (isRecord(schema) && schema.type === 'array') {
      const columns = columnsOf(schema.items)
      if (columns != null) return { kind: 'rows', columns }
      if (isRecord(schema.items) && schema.items.type === 'string') return { kind: 'choices' }
    }
    const columns = columnsOf(schema)
    if (columns != null) return { kind: 'record', columns }
    return { kind: 'json' }
  }
  switch (field.valueType) {
    case 'decimal':
    case 'integer':
    case 'percent':
      return { kind: 'number' }
    case 'enum':
      return { kind: field.codeList != null && field.codeList.options.length > 0 ? 'select' : 'text' }
    case 'date':
      return { kind: 'date' }
    case 'url':
    case 'document':
    case 'graphic':
      return { kind: 'url' }
    default:
      return { kind: (field.constraints?.maxLength ?? 0) > 200 ? 'textarea' : 'text' }
  }
}

function placeholderFor(field: ProfileField): string | undefined {
  if (field.constraints?.patternHint != null) return field.constraints.patternHint
  if (field.valueType === 'monthYear') return 'YYYY-MM'
  if (field.valueType === 'country') return 'Two-letter country code, for example AU'
  if (field.valueType === 'url' || field.valueType === 'document' || field.valueType === 'graphic') return 'https://'
  return undefined
}

const COUNTRY = '^[A-Z]{2}$'
/** The value of the entry that empties a choice. A list's own values never begin with a colon. */
const NO_ANSWER = ':none'

// ------------------------------------------------------------- draft values

type Row = Record<string, string>
/** What the form holds for one field while it is edited: text, the rows of a list, the members of a record, or the entries of a set. */
type Draft = string | Row | Row[] | string[]

const asText = (value: unknown): string => (value == null ? '' : typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : JSON.stringify(value))
const asRow = (value: unknown): Row => (isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, member]) => [key, asText(member)])) : {})

function toDraft(field: ProfileField, control: Control, value: unknown): Draft {
  switch (control.kind) {
    case 'rows': {
      const rows = Array.isArray(value) ? value.map(asRow) : []
      // A list the profile requires shows its first row from the start.
      return rows.length === 0 && field.obligation === 'required' ? [{}] : rows
    }
    case 'record':
      return asRow(value)
    case 'choices':
      return Array.isArray(value) ? value.map(asText) : []
    case 'json':
      return value == null ? '' : JSON.stringify(value, null, 2)
    default:
      return asText(value)
  }
}

const rowIsEmpty = (row: Row): boolean => Object.values(row).every((member) => member.trim() === '')

function isEmpty(draft: Draft | undefined): boolean {
  if (draft == null) return true
  if (typeof draft === 'string') return draft.trim() === ''
  if (Array.isArray(draft)) return draft.every((entry) => (typeof entry === 'string' ? entry.trim() === '' : rowIsEmpty(entry)))
  return rowIsEmpty(draft)
}

const idOf = (key: string): string => `field-${key}`
/** The name the fold of a group's recommended fields is kept under, beside the group's own name for its optional ones. */
const recommendedKey = (group: string): string => `recommended:${group}`
const sectionId = (group: string): string => `section-${group}`
const REVIEW = 'section-review'
const CONFIRM = 'confirm-public'

interface Planned {
  field: ProfileField
  control: Control
  group: string
  label: string
}

/** One row of inputs as the value it writes, with what is wrong with it. */
function rowValue(row: Row, columns: Column[], idPrefix: string, label: string, section: string, errors: FormError[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const column of columns) {
    const raw = (row[column.key] ?? '').trim()
    const id = `${idPrefix}-${column.key}`
    if (raw === '') {
      if (column.required) errors.push({ id, label, section, message: `${column.label} is needed.` })
      continue
    }
    if (column.numeric) {
      const number = Number(raw)
      if (Number.isNaN(number)) errors.push({ id, label, section, message: `${column.label} must be a number.` })
      else out[column.key] = number
    } else {
      if (column.pattern != null && !new RegExp(column.pattern).test(raw)) errors.push({ id, label, section, message: column.pattern === COUNTRY ? `${column.label} must be a two-letter country code, for example AU.` : `${column.label} is not in the form the profile asks for.` })
      out[column.key] = raw
    }
  }
  return out
}

/** The value a field writes for what the form holds, or nothing when it is empty, with what is wrong with it. */
function fieldValue(planned: Planned, draft: Draft | undefined, errors: FormError[]): unknown {
  const { field, control, label } = planned
  const id = idOf(field.key)
  const section = sectionId(planned.group)
  const fail = (message: string): undefined => {
    errors.push({ id, label, section, message })
    return undefined
  }
  if (isEmpty(draft)) {
    if (field.obligation === 'required') fail('The profile requires this.')
    return undefined
  }
  switch (control.kind) {
    case 'rows': {
      const all = draft as Row[]
      return all.flatMap((row, at) => (rowIsEmpty(row) ? [] : [rowValue(row, control.columns, `${id}-${at}`, `${label}, entry ${at + 1}`, section, errors)]))
    }
    case 'record':
      return rowValue(draft as Row, control.columns, id, label, section, errors)
    case 'choices':
      return [...new Set((draft as string[]).map((entry) => entry.trim()).filter((entry) => entry !== ''))]
    case 'json':
      try {
        return JSON.parse(draft as string)
      } catch (cause) {
        return fail(`This must be valid JSON: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
    case 'number': {
      const number = Number(draft as string)
      if (Number.isNaN(number)) return fail('This must be a number.')
      const { minimum, maximum } = field.constraints ?? {}
      if (field.valueType === 'integer' && !Number.isInteger(number)) return fail('This must be a whole number.')
      if (minimum != null && number < minimum) return fail(`This must be ${minimum} or more.`)
      if (maximum != null && number > maximum) return fail(`This must be ${maximum} or less.`)
      return number
    }
    default: {
      const text = draft as string
      const { pattern, patternHint, maxLength } = field.constraints ?? {}
      if (maxLength != null && text.length > maxLength) return fail(`This must be ${maxLength} characters or fewer.`)
      if (pattern != null && !new RegExp(`^(?:${pattern})$`).test(text)) return fail(patternHint == null ? 'This is not in the form the profile asks for.' : `This must look like ${patternHint}.`)
      if (control.kind === 'url' && !URL.canParse(text)) return fail('This must be a full web address, starting with https://')
      return text
    }
  }
}

export function PassportForm({ profile, initial, example, onExample, submitLabel, busy, error, onSubmit, before = [], after = [], cancel, lead, whatHappens }: Props) {
  const planned = useMemo<Planned[]>(
    () =>
      profile.fields.map((field) => {
        const schema = field.accessTier === 'public' ? profile.publicSchema : profile.restrictedSchema
        const property = isRecord(schema) && isRecord(schema.properties) ? schema.properties[field.key] : undefined
        return { field, control: controlFor(field, property), group: field.group ?? 'other', label: field.label }
      }),
    [profile]
  )
  const fieldKeys = useMemo(() => new Set(profile.fields.map((f) => f.key)), [profile])
  const groups = useMemo(() => {
    const map = new Map<string, Planned[]>()
    for (const entry of planned) map.set(entry.group, [...(map.get(entry.group) ?? []), entry])
    return [...map.entries()]
  }, [planned])

  const draftFrom = (payload: Record<string, unknown>, ownerFields: Record<string, unknown>): Record<string, Draft> => Object.fromEntries(planned.map((entry) => [entry.field.key, toDraft(entry.field, entry.control, (entry.field.accessTier === 'public' ? payload : ownerFields)[entry.field.key])]))
  // A fold starts open when something in it already has a value: the optional fields of a group under the group's name, its recommended fields under that name with a mark before it.
  const openFor = (values: Record<string, Draft>): Set<string> =>
    new Set(
      groups.flatMap(([group, entries]) => {
        const has = (obligation: string): boolean => entries.some((entry) => entry.field.obligation === obligation && !isEmpty(values[entry.field.key]))
        return [...(has('optional') ? [group] : []), ...(has('recommended') ? [recommendedKey(group)] : [])]
      })
    )

  const [draft, setDraft] = useState<Record<string, Draft>>(() => draftFrom(initial.payload, initial.ownerFields ?? {}))
  // The groups whose optional fields are unfolded: at the start, the ones that already hold a value.
  const [open, setOpen] = useState<Set<string>>(() => openFor(draftFrom(initial.payload, initial.ownerFields ?? {})))
  const [confirmed, setConfirmed] = useState(false)
  const [refusals, setRefusals] = useState(0)
  const [attempted, setAttempted] = useState(false)
  const summaryRef = useFocusOnRefusal(refusals)

  // A refusal by the API is a refusal too: the summary takes the focus for it.
  useEffect(() => {
    if (error != null) setRefusals((n) => n + 1)
  }, [error])

  const set = (key: string, value: Draft): void => {
    setDraft((current) => ({ ...current, [key]: value }))
    setConfirmed(false)
  }

  // What would be sent now, and what stops it.
  const built = useMemo(() => {
    const errors: FormError[] = []
    const payload: Record<string, unknown> = {}
    const ownerFields: Record<string, unknown> = {}
    // Stamps and the notice are not fields; they are carried as they came.
    for (const [key, value] of Object.entries(initial.payload)) if (!fieldKeys.has(key)) payload[key] = value
    for (const entry of planned) {
      const value = fieldValue(entry, draft[entry.field.key], errors)
      if (value === undefined) continue
      ;(entry.field.accessTier === 'public' ? payload : ownerFields)[entry.field.key] = value
    }
    return { payload, ownerFields, errors }
  }, [planned, draft, initial.payload, fieldKeys])

  const confirmError: FormError[] = confirmed ? [] : [{ id: CONFIRM, label: 'Before you write it', section: REVIEW, message: 'Confirm that you have read the public list.' }]
  const errors = [...before.flatMap((section) => section.errors), ...built.errors, ...after.flatMap((section) => section.errors), ...confirmError]
  const shown = attempted ? errors : []
  const errorAt = (id: string): string | undefined => shown.find((entry) => entry.id === id)?.message
  const errorsIn = (section: string): number => shown.filter((entry) => entry.section === section).length

  function openFieldsOf(failed: FormError[]) {
    // A folded field that is wrong is unfolded, so the summary can lead to it.
    const hidden = planned.filter((entry) => entry.field.obligation !== 'required' && failed.some((failure) => failure.id?.startsWith(idOf(entry.field.key)))).map((entry) => (entry.field.obligation === 'recommended' ? recommendedKey(entry.group) : entry.group))
    if (hidden.length > 0) setOpen((current) => new Set([...current, ...hidden]))
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (errors.length > 0) {
      setAttempted(true)
      openFieldsOf(errors)
      setRefusals((n) => n + 1)
      return
    }
    onSubmit({ payload: built.payload, ownerFields: built.ownerFields })
  }

  function loadExample() {
    if (example == null) return
    const earlier = draft
    const earlierOpen = open
    const next = draftFrom(example, example)
    setDraft(next)
    setOpen(openFor(next))
    setConfirmed(false)
    const undoOutside = onExample?.()
    toast.success('Example loaded', {
      description: 'It is invented data. Replace it before you write anything.',
      action: {
        label: 'Undo',
        onClick: () => {
          setDraft(earlier)
          setOpen(earlierOpen)
          undoOutside?.()
        },
      },
    })
  }

  const sections: SectionInfo[] = [
    ...before.map((section) => ({ id: section.id, title: section.title, required: section.required, errors: attempted ? section.errors.length : 0 })),
    ...groups.map(([group, entries]) => {
      const required = entries.filter((entry) => entry.field.obligation === 'required')
      return { id: sectionId(group), title: humanise(group), required: { done: required.filter((entry) => !isEmpty(draft[entry.field.key])).length, total: required.length }, errors: errorsIn(sectionId(group)) }
    }),
    ...after.map((section) => ({ id: section.id, title: section.title, required: section.required, errors: attempted ? section.errors.length : 0 })),
    { id: REVIEW, title: 'Before you write it', required: { done: confirmed ? 1 : 0, total: 1 }, errors: errorsIn(REVIEW) },
  ]

  const notice = typeof initial.payload.notice === 'string' ? initial.payload.notice : undefined
  const labelOf = (key: string): string => planned.find((entry) => entry.field.key === key)?.label ?? humanise(key)
  const apiError = error == null ? undefined : error instanceof Error ? error : new Error(String(error))
  const extra = (section: ExtraSection) => (
    <FormSection key={section.id} id={section.id} title={section.title} description={section.description}>
      {section.content(attempted)}
    </FormSection>
  )

  return (
    <FormFrame
      sections={sections}
      onSubmit={submit}
      status={<FormStatus errors={shown.length} sections={sections} />}
      intro={
        lead == null && notice == null && example == null ? null : (
          <>
            {lead}
            {notice == null ? null : (
              <Notice title="Demonstration prefix">
                <p>This platform issues under the GS1 demonstration prefix, so every passport carries this notice first: "{notice}"</p>
              </Notice>
            )}
            {example == null ? null : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <Button type="button" variant="outline" size="sm" onClick={loadExample} disabled={busy}>
                  <Sparkles aria-hidden />
                  Load example
                </Button>
                <span className="text-[0.8125rem] leading-5 text-muted-foreground">The form starts empty. An example fills it with invented data, to show what goes where.</span>
              </div>
            )}
          </>
        )
      }
      summary={
        shown.length === 0 && apiError == null ? null : (
          <ErrorSummary ref={summaryRef} title={shown.length > 0 ? `${shown.length} ${shown.length === 1 ? 'thing needs' : 'things need'} fixing before this can be written` : 'The API refused it'} errors={shown} onGo={(failure) => openFieldsOf([failure])}>
            {apiError == null ? null : (
              <p className="[overflow-wrap:anywhere]">
                {shown.length > 0 ? 'The API refused the last attempt: ' : null}
                {apiError.message}
                {apiError instanceof ApiError ? <span className="ml-2 font-mono text-xs whitespace-nowrap opacity-80">{apiError.code}</span> : null}
              </p>
            )}
          </ErrorSummary>
        )
      }
      actions={
        <>
          <Button type="submit" disabled={busy}>
            {busy ? 'Working' : submitLabel}
          </Button>
          {cancel}
          <span className="text-xs text-muted-foreground">
            <span className="text-destructive">*</span> required by the profile
          </span>
        </>
      }
    >
      {before.map(extra)}

      {groups.map(([group, entries]) => {
        const needed = entries.filter((entry) => entry.field.obligation === 'required')
        const recommended = entries.filter((entry) => entry.field.obligation === 'recommended')
        const optional = entries.filter((entry) => entry.field.obligation === 'optional')
        const controlOf = (entry: Planned) => <FieldControl key={entry.field.key} planned={entry} value={draft[entry.field.key]} onChange={(value) => set(entry.field.key, value)} errorAt={errorAt} disabled={busy} />
        const filledOf = (list: Planned[]): number => list.filter((entry) => !isEmpty(draft[entry.field.key])).length
        const toggleOf =
          (key: string) =>
          (next: boolean): void =>
            setOpen((current) => {
              const copy = new Set(current)
              if (next) copy.add(key)
              else copy.delete(key)
              return copy
            })
        const toggle = toggleOf(group)
        // Nothing in the section has to be filled or is recommended: the whole section folds to its heading.
        if (needed.length === 0 && recommended.length === 0) {
          const filled = filledOf(optional)
          return (
            <FormSection key={group} id={sectionId(group)} title={humanise(group)} fold={{ open: open.has(group), onOpenChange: toggle, summary: `${optional.length} optional ${optional.length === 1 ? 'field' : 'fields'} · ${filled === 0 ? 'none filled' : `${filled} filled`}` }}>
              <FieldGrid>{optional.map(controlOf)}</FieldGrid>
            </FormSection>
          )
        }
        return (
          <FormSection key={group} id={sectionId(group)} title={humanise(group)}>
            {needed.length === 0 ? null : <FieldGrid>{needed.map(controlOf)}</FieldGrid>}
            {/* Worth filling, not needed to issue: folded until wanted, and open from the start when any of them has a value. */}
            <OptionalFields kind="recommended" count={recommended.length} names={recommended.map((entry) => entry.label)} filled={filledOf(recommended)} open={open.has(recommendedKey(group))} onOpenChange={toggleOf(recommendedKey(group))}>
              <FieldGrid>{recommended.map(controlOf)}</FieldGrid>
            </OptionalFields>
            <OptionalFields count={optional.length} names={optional.map((entry) => entry.label)} filled={filledOf(optional)} open={open.has(group)} onOpenChange={toggle}>
              <FieldGrid>{optional.map(controlOf)}</FieldGrid>
            </OptionalFields>
          </FormSection>
        )
      })}

      {after.map(extra)}

      <FormSection id={REVIEW} title="Before you write it" description="What this form will write, as it stands now. Read the public list: it is what anyone will be able to see.">
        <PublicDataWarning split />
        {/* One under the other: these panels show the values themselves, and a list or a table of them needs the width. */}
        <div className="grid grid-cols-1 gap-3">
          <TierValues tier="public" title="On chain for good" values={built.payload} labelOf={labelOf} empty="Nothing yet." />
          <TierValues tier="restricted" title="Encrypted off chain" values={built.ownerFields} labelOf={labelOf} empty="Nothing. No restricted field has a value." />
        </div>
        <div className="space-y-1.5">
          <label className="flex items-start gap-2.5 text-sm touch:min-h-11 touch:items-center">
            <Checkbox id={CONFIRM} className="mt-0.5 touch:mt-0" checked={confirmed} onCheckedChange={(next) => setConfirmed(next === true)} disabled={busy} {...describedBy(CONFIRM, { error: errorAt(CONFIRM) != null })} />
            <span>I have read the public list. Nothing in it, and nothing its values repeat or link to, has to stay private.</span>
          </label>
          {errorAt(CONFIRM) == null ? null : (
            <p id={`${CONFIRM}-error`} className="pl-7 text-[0.8125rem] leading-5 font-medium text-destructive">
              {errorAt(CONFIRM)}
            </p>
          )}
        </div>
        {whatHappens}
      </FormSection>
    </FormFrame>
  )
}

/** The values one tier will be written with, each under its field's label. The restricted panel sits on the muted surface, a step back from the public one. */
function TierValues({ tier, title, values, labelOf, empty }: { tier: 'public' | 'restricted'; title: string; values: Record<string, unknown>; labelOf: (key: string) => string; empty: string }) {
  const entries = Object.entries(values)
  return (
    <div className={cn('overflow-hidden rounded-card border', tier === 'public' ? 'bg-card shadow-elevation-1' : 'bg-muted')}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b px-4 py-3">
        <TierBadge tier={tier} tag />
        <span className="text-sm font-semibold">{title}</span>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {entries.length} {entries.length === 1 ? 'field' : 'fields'}
        </span>
      </div>
      <div className="px-4 py-3">
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm leading-[1.375rem] sm:grid-cols-[minmax(8rem,12rem)_minmax(0,1fr)]">
            {entries.map(([key, value]) => (
              <div key={key} className="contents">
                <dt className="text-[0.8125rem] text-muted-foreground">{labelOf(key)}</dt>
                <dd className="min-w-0">
                  <ValueView value={value} />
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  )
}

const sentence = (text: string): string => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`)

function FieldControl({ planned, value, onChange, errorAt, disabled }: { planned: Planned; value: Draft | undefined; onChange: (value: Draft) => void; errorAt: (id: string) => string | undefined; disabled?: boolean }) {
  const { field, control } = planned
  const id = idOf(field.key)
  const required = field.obligation === 'required'
  const restricted = field.accessTier !== 'public'
  // The profile's note on a field is background, kept one press away beside the label. What is said under the control is only what must be seen: that the value is encrypted and kept off chain.
  const hint = field.note == null || field.note.trim() === '' ? undefined : sentence(field.note)
  const help = restricted ? sentence(`${humanise(field.accessTier)} tier, encrypted off chain`) : undefined
  const error = errorAt(id)
  const wide = control.kind === 'json' || control.kind === 'textarea' || control.kind === 'rows' || control.kind === 'record' || control.kind === 'choices'
  const described = describedBy(id, { error: error != null, help: help != null || hint != null })
  const text = typeof value === 'string' ? value : ''
  const tags = <TierBadge tier={restricted ? 'restricted' : 'public'} />

  let input: ReactNode
  switch (control.kind) {
    case 'select': {
      const options = [...(field.codeList?.options ?? [])]
      if (text !== '' && !options.some((o) => o.value === text)) options.unshift({ value: text, label: text })
      input = (
        <Select value={text} onValueChange={(next) => onChange(next === NO_ANSWER ? '' : next)} disabled={disabled}>
          <SelectTrigger id={id} className="w-full min-w-0" aria-required={required} {...described}>
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            {/* A choice nobody has to make can be unmade: the first entry puts the field back to empty. */}
            {required || text === '' ? null : (
              <SelectItem value={NO_ANSWER} className="text-muted-foreground">
                No answer
              </SelectItem>
            )}
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )
      break
    }
    case 'json':
      input = <Textarea id={id} value={text} onChange={(e) => onChange(e.target.value)} aria-required={required} className="min-h-28 font-mono text-xs" spellCheck={false} placeholder="JSON" disabled={disabled} {...described} />
      break
    case 'textarea':
      input = <Textarea id={id} value={text} onChange={(e) => onChange(e.target.value)} aria-required={required} maxLength={field.constraints?.maxLength} disabled={disabled} {...described} />
      break
    case 'number':
      input = (
        <div className="relative">
          <Input
            id={id}
            type="number"
            inputMode="decimal"
            value={text}
            onChange={(e) => onChange(e.target.value)}
            aria-required={required}
            min={field.constraints?.minimum}
            max={field.constraints?.maximum}
            step={field.constraints?.step ?? (field.valueType === 'integer' ? 1 : 'any')}
            disabled={disabled}
            // The unit is drawn at the end of the box, so the browser's own stepper is left out of its way.
            className={field.unit == null ? undefined : '[appearance:textfield] pr-16 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none'}
            {...described}
          />
          {field.unit == null ? null : (
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground" aria-hidden>
              {field.unit}
            </span>
          )}
        </div>
      )
      break
    case 'rows':
      input = <RowsEditor id={id} columns={control.columns} rows={Array.isArray(value) ? (value as Row[]) : []} onChange={onChange} errorAt={errorAt} disabled={disabled} />
      break
    case 'record':
      input = <RowInputs idPrefix={id} columns={control.columns} row={isRecord(value) ? (value as Row) : {}} onChange={onChange} errorAt={errorAt} disabled={disabled} />
      break
    case 'choices':
      input = <ChoicesEditor id={id} label={field.label} options={field.codeList?.options ?? []} closed={field.codeList?.closed === true} entries={Array.isArray(value) ? (value as string[]) : []} onChange={onChange} disabled={disabled} />
      break
    default:
      input = (
        <Input
          id={id}
          type={control.kind === 'date' ? 'date' : control.kind === 'url' ? 'url' : 'text'}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          aria-required={required}
          maxLength={field.constraints?.maxLength}
          placeholder={placeholderFor(field)}
          disabled={disabled}
          {...described}
        />
      )
  }

  // A structure is a group of controls, so its label names the group, and the group is what the summary leads to.
  const grouped = control.kind === 'rows' || control.kind === 'record' || control.kind === 'choices'
  // The unit is said with the label for a screen reader, and drawn in the box for everyone else.
  const label =
    field.unit == null ? (
      field.label
    ) : (
      <>
        {field.label}
        <span className="sr-only"> ({field.unit})</span>
      </>
    )
  if (!grouped) {
    return (
      <Field label={label} htmlFor={id} required={required} tags={tags} error={error} help={help} hint={hint} wide={wide}>
        {input}
      </Field>
    )
  }
  return (
    <fieldset id={id} tabIndex={-1} data-wide="" className="min-w-0 space-y-2 outline-none">
      <legend className="float-left flex min-h-6 w-full items-end justify-between gap-3">
        <span className="flex min-w-0 items-center gap-1 text-sm leading-5 font-semibold">
          <span>
            {field.label}
            {required ? (
              <span className="ml-0.5 text-destructive" aria-hidden>
                *
              </span>
            ) : null}
          </span>
          {hint == null ? null : <FieldHint about={field.label}>{hint}</FieldHint>}
        </span>
        <span className="inline-flex shrink-0 items-center gap-2.5 pb-0.5 text-xs leading-4 font-normal text-muted-foreground">{tags}</span>
      </legend>
      <div className="clear-both">{input}</div>
      {error == null ? null : <p className="text-[0.8125rem] leading-5 font-medium text-destructive">{error}</p>}
      {help == null ? null : <p className="text-[0.8125rem] leading-5 text-pretty text-muted-foreground">{help}</p>}
    </fieldset>
  )
}

/** The inputs of one row: one per member the schema gives the record. */
function RowInputs({ idPrefix, columns, row, onChange, errorAt, disabled }: { idPrefix: string; columns: Column[]; row: Row; onChange: (row: Row) => void; errorAt: (id: string) => string | undefined; disabled?: boolean }) {
  return (
    <FieldGrid columns={columns.length >= 3 ? 3 : 2} className="gap-y-3">
      {columns.map((column) => {
        const id = `${idPrefix}-${column.key}`
        const country = column.pattern === COUNTRY
        const error = errorAt(id)
        return (
          <Field key={column.key} label={column.label} htmlFor={id} required={column.required} error={error} sub>
            <Input
              id={id}
              value={row[column.key] ?? ''}
              onChange={(e) => onChange({ ...row, [column.key]: country ? e.target.value.toUpperCase() : e.target.value })}
              inputMode={column.numeric ? 'decimal' : undefined}
              maxLength={country ? 2 : undefined}
              placeholder={country ? 'AU' : undefined}
              spellCheck={country ? false : undefined}
              aria-required={column.required}
              disabled={disabled}
              {...describedBy(id, { error: error != null })}
            />
          </Field>
        )
      })}
    </FieldGrid>
  )
}

/** A list of like records, one row of inputs each, in place of a JSON array. */
function RowsEditor({ id, columns, rows, onChange, errorAt, disabled }: { id: string; columns: Column[]; rows: Row[]; onChange: (rows: Row[]) => void; errorAt: (id: string) => string | undefined; disabled?: boolean }) {
  return (
    <div className="space-y-3">
      {rows.map((row, at) => (
        <div key={at} className="flex items-start gap-3 rounded-lg border bg-well py-3 pr-2 pl-3.5">
          <span className="mt-[1.875rem] grid size-6 shrink-0 place-content-center rounded-full bg-card text-[0.6875rem] font-semibold tabular-nums shadow-elevation-1" aria-hidden>
            {at + 1}
          </span>
          <div className="min-w-0 flex-1">
            <RowInputs idPrefix={`${id}-${at}`} columns={columns} row={row} onChange={(next) => onChange(rows.map((entry, index) => (index === at ? next : entry)))} errorAt={errorAt} disabled={disabled} />
          </div>
          <Button type="button" variant="ghost" size="icon" className="mt-6 shrink-0 text-muted-foreground" onClick={() => onChange(rows.filter((_, index) => index !== at))} aria-label={`Remove entry ${at + 1}`} title="Remove" disabled={disabled}>
            <Trash2 aria-hidden />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => onChange([...rows, {}])} disabled={disabled}>
        <Plus aria-hidden />
        Add {rows.length === 0 ? 'an' : 'another'} entry
      </Button>
    </div>
  )
}

/** A set of values: a tick for each one the profile lists, and a line for each one it does not, unless its list is closed. */
function ChoicesEditor({ id, label, options, closed, entries, onChange, disabled }: { id: string; label: string; options: Array<{ value: string; label: string }>; closed: boolean; entries: string[]; onChange: (entries: string[]) => void; disabled?: boolean }) {
  const listed = new Set(options.map((option) => option.value))
  const toggle = (value: string, on: boolean): void => onChange(on ? [...entries, value] : entries.filter((entry) => entry !== value))
  return (
    <div className="space-y-3">
      {options.length === 0 ? null : (
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
          {options.map((option) => (
            <label key={option.value} className="flex items-center gap-2.5 py-1 text-sm touch:min-h-11">
              <Checkbox checked={entries.includes(option.value)} onCheckedChange={(next) => toggle(option.value, next === true)} disabled={disabled} />
              {option.label}
            </label>
          ))}
        </div>
      )}
      {closed ? null : (
        <div className="space-y-2">
          {entries.map((entry, at) =>
            listed.has(entry) ? null : (
              <div key={at} className="flex gap-2">
                <Input id={`${id}-${at}`} value={entry} onChange={(e) => onChange(entries.map((current, index) => (index === at ? e.target.value : current)))} aria-label={`${label}, another value`} disabled={disabled} />
                <Button type="button" variant="ghost" size="icon" onClick={() => onChange(entries.filter((_, index) => index !== at))} aria-label="Remove this value" title="Remove" disabled={disabled}>
                  <X aria-hidden />
                </Button>
              </div>
            )
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => onChange([...entries, ''])} disabled={disabled}>
            <Plus aria-hidden />
            {options.length === 0 ? 'Add a value' : 'Add one that is not listed'}
          </Button>
        </div>
      )}
    </div>
  )
}
