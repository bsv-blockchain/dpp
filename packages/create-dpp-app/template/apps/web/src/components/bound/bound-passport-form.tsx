// The form for a passport under a profile held by a binding. The user
// enters one product document; the API validates the whole of it, splits it
// by the binding's list into a public part and a restricted part, signs
// only the public part and seals the rest.
//
// What the page is careful about:
//
//   - the GTIN and serial are entered once, as the passport identifier's
//     own parts, and the document's identity members are written from them;
//   - every top-level property shows whether it will be public or
//     restricted, before anything is sent, and the user confirms the public
//     list under a warning that public means permanent;
//   - a field left empty is absent from the document;
//   - what the validator finds is shown at the field it concerns.
//
// A profile with no sector form here, such as a profile of your own, is
// written as a JSON document, with the same labelling and the same warning.
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import { FileUp, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Field as Labelled, Mono, Notice, describedBy } from '@/components/bits'
import { FieldView, idOf, type FieldContext } from '@/components/bound/field-view'
import { FindingLines, PublicDataWarning, TierBadge, ViewPanel, findingText } from '@/components/bound/pieces'
import { ErrorSummary, FieldGrid, FormFrame, FormSection, FormStatus, OptionalFields, useFocusOnRefusal, type FormError, type SectionInfo } from '@/components/form-frame'
import { ApiError, api, type BoundProfile, type Finding, type ViewCheck } from '@/lib/api'
import { humaniseName } from '@/lib/bound/display'
import { buildDocument, codeClasses, emptyState, escapePointer, fieldPointerFor, isObject, labelsOf, parseDocument, splitPreview, stripComments, tierOf, type Field, type FormState, type Json, type SectorForm, type Value } from '@/lib/bound/form-model'
import { sectorFormFor } from '@/lib/bound/forms'
import { identityFromDocument, mintIdentity, type IdentifierPolicy } from '@/lib/bound/identity'
import { useLoad } from '@/lib/use-load'

export interface BoundSubmission {
  itemReference: string
  serial: string
  product: Json
}

interface Props {
  profile: BoundProfile
  policy: IdentifierPolicy
  /** For an update: the passport's identifier, which cannot change. */
  passportId?: string
  /** For an update: the document as it stands, to start from. */
  initialProduct?: Json
  submitLabel: string
  busy?: boolean
  error?: unknown
  onSubmit: (submission: BoundSubmission) => void
  after?: ReactNode
  /** The way out without writing, beside the submit button. */
  cancel?: ReactNode
  /** First in the card above the sections: the page's own control, such as the choice of profile. */
  lead?: ReactNode
  /** In the review, after the confirmation: what pressing the button does and what happens next. */
  whatHappens?: ReactNode
}

interface Attempt {
  state: FormState
  rows: Map<string, number[]>
}

const IDENTITY = '/~identity'
const OTHERS = '/~others'

const IDENTIFIER_SECTION = 'section-identifier'
const OTHERS_SECTION = 'section-others'
const DOCUMENT_SECTION = 'section-document'
const REVIEW_SECTION = 'section-review'
const CONFIRM = 'confirm-public'
const OTHERS_INPUT = 'others-json'
const DOCUMENT_INPUT = 'document-json'
const sectionIdOf = (at: number): string => `section-${at + 1}`

/** Whether a field of the form holds anything: a blank text, a measurement with no value, an empty group and an empty list all hold nothing. */
function hasValue(value: Value): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim() !== ''
  if (typeof value === 'number' || typeof value === 'boolean') return true
  if (Array.isArray(value)) return value.some(hasValue)
  const members = value as Record<string, Value>
  // A measurement or a text in a language counts by its value, not by the unit or the language beside it.
  if ('value' in members && ('unit' in members || 'language' in members)) return hasValue(members.value)
  if ('code' in members && 'spelled' in members) return hasValue(members.code)
  return Object.values(members).some(hasValue)
}

/** The sections whose optional fields already hold something, which are the ones to show unfolded. */
const filledSections = (form: SectorForm | undefined, state: FormState): Set<number> => new Set((form?.sections ?? []).flatMap((section, at) => (section.fields.some((field) => !field.required && hasValue(state.values[field.key])) ? [at] : [])))

/** The top-level field a place in the form belongs to, and the section it is in. */
function topFieldOf(form: SectorForm, pointer: string): { field: Field; section: number } | undefined {
  const key = (pointer.split('/')[1] ?? '').replace(/~1/g, '/').replace(/~0/g, '~')
  for (const [section, entry] of form.sections.entries()) {
    const field = entry.fields.find((candidate) => candidate.key === key)
    if (field != null) return { field, section }
  }
  return undefined
}

export function BoundPassportForm({ profile, policy, passportId, initialProduct, submitLabel, busy, error, onSubmit, after, cancel, lead, whatHappens }: Props) {
  const form = sectorFormFor(profile.id)
  const fixed = passportId == null ? undefined : identityFromDocument(policy, passportId)
  const [itemReference, setItemReference] = useState(fixed != null && 'itemReference' in fixed ? fixed.itemReference : '')
  const [serial, setSerial] = useState(fixed != null && 'serial' in fixed ? fixed.serial : '')
  const [state, setState] = useState<FormState>(() => (form != null && initialProduct != null ? parseDocument(form, initialProduct).state : emptyState()))
  // Other properties, and for a profile with no sector form the whole document, are edited as JSON text.
  const [othersText, setOthersText] = useState(() => (form != null && initialProduct != null ? jsonText(parseDocument(form, initialProduct).state.others) : ''))
  const [othersOpen, setOthersOpen] = useState(false)
  const [documentText, setDocumentText] = useState(() => (form == null && initialProduct != null ? JSON.stringify(initialProduct, null, 2) : ''))
  const [confirmed, setConfirmed] = useState(false)
  const [loadNote, setLoadNote] = useState<string>()
  const [attempt, setAttempt] = useState<Attempt>()
  // The sections whose optional fields are unfolded: at the start, the ones that already hold a value.
  const [open, setOpen] = useState<Set<number>>(() => filledSections(form, form != null && initialProduct != null ? parseDocument(form, initialProduct).state : emptyState()))
  const [attempted, setAttempted] = useState(false)
  const [refusals, setRefusals] = useState(0)
  const summaryRef = useFocusOnRefusal(refusals)
  const fileInput = useRef<HTMLInputElement>(null)

  // A refusal by the API is a refusal too: the summary takes the focus for it.
  useEffect(() => {
    if (error != null) setRefusals((n) => n + 1)
  }, [error])
  const codes = useLoad(() => (form == null ? Promise.resolve({}) : api.profileCodes(profile.id, codeClasses(form))), [profile.id])

  const identity = mintIdentity(policy, itemReference.trim(), serial.trim())
  const contexts = useMemo(() => (form == null ? [] : form.contexts.map((path) => profile.contexts.find((context) => context.path === path)?.uri).filter((uri): uri is string => uri != null)), [form, profile.contexts])
  const others = useMemo(() => parseObject(othersText), [othersText])
  const written = useMemo(() => parseObject(documentText), [documentText])

  // The document as it would be sent now, and what stops it.
  const built = useMemo(() => {
    if (!identity.ok) return undefined
    if (form == null) return written.ok && written.value != null ? { product: written.value, problems: [], rows: new Map<string, number[]>() } : undefined
    return buildDocument(form, { ...state, others: others.ok ? (others.value ?? {}) : {} }, identity, contexts)
    // The identity is rebuilt on every render; its parts are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, state, others, written, contexts, identity.ok, identity.ok ? identity.passportId : ''])
  const preview = built == null ? undefined : splitPreview(built.product, profile.access)
  const labels = useMemo(() => (form == null ? new Map<string, string>() : labelsOf(form)), [form])

  // The validation of the last refused attempt, with each finding at the field it concerns.
  const refusal = error instanceof ApiError ? error.details : undefined
  const validation = (refusal?.publicView ?? refusal?.validation) as ViewCheck | undefined
  const { placed, unplaced } = useMemo(() => {
    const placed = new Map<string, Finding[]>()
    const unplaced: Finding[] = []
    for (const finding of validation?.findings ?? []) {
      const at = form == null || attempt == null || finding.pointer == null ? undefined : fieldPointerFor(form, attempt.state, attempt.rows, finding.pointer)
      if (at == null) unplaced.push(finding)
      else placed.set(at, [...(placed.get(at) ?? []), finding])
    }
    return { placed, unplaced }
  }, [validation, form, attempt])
  const problems = useMemo(() => {
    const map = new Map<string, string[]>()
    for (const problem of built?.problems ?? []) map.set(problem.pointer, [...(map.get(problem.pointer) ?? []), problem.message])
    return map
  }, [built])

  const engineDown = !profile.engine.available
  const jsonProblem = form == null ? (written.ok ? (written.value == null ? 'Enter the product document.' : undefined) : written.problem) : others.ok ? undefined : others.problem
  const blocked = !identity.ok || built == null || built.problems.length > 0 || jsonProblem != null || engineDown
  const context: FieldContext = { codes: codes.data ?? {}, findings: placed, problems, disabled: busy }

  function load(product: Json, source: string) {
    const clean = stripComments(product)
    const removed = JSON.stringify(product).includes('"_comment') ? ' Its note members, which the profile does not define, were removed.' : ''
    setConfirmed(false)
    setAttempt(undefined)
    if (passportId == null) {
      const named = identityFromDocument(policy, [clean.id, clean['@id']].find((value): value is string => typeof value === 'string'))
      if ('problem' in named) {
        setLoadNote(`${source} was not loaded. ${named.problem}`)
        return
      }
      setItemReference(named.itemReference)
      setSerial(named.serial)
    }
    if (form == null) {
      setDocumentText(JSON.stringify(clean, null, 2))
      setLoadNote(`${source} was loaded.${removed}`)
      return
    }
    const parsed = parseDocument(form, clean)
    setState(parsed.state)
    setOpen(filledSections(form, parsed.state))
    setOthersText(jsonText(parsed.state.others))
    setLoadNote(
      `${source} was loaded.${removed} ${parsed.kept.length === 0 ? 'Every property is in a field of the form.' : `${parsed.kept.length} ${parsed.kept.length === 1 ? 'property is' : 'properties are'} kept as JSON under Other properties, because the form has no field that holds ${parsed.kept.length === 1 ? 'it' : 'them'} exactly: ${parsed.kept.join(', ')}.`}`
    )
  }

  async function loadFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file == null) return
    try {
      const parsed: unknown = JSON.parse(await file.text())
      if (!isObject(parsed)) throw new Error('it is not one JSON object')
      load(parsed, file.name)
    } catch (cause) {
      setLoadNote(`${file.name} was not loaded: ${cause instanceof Error ? cause.message : String(cause)}.`)
    }
  }

  // Everything that stops the form being sent, each with the control it is about.
  const labelAt = (pointer: string): string => (form == null ? undefined : topFieldOf(form, pointer)?.field.label) ?? 'Other properties'
  const sectionAt = (pointer: string): string => {
    const top = form == null ? undefined : topFieldOf(form, pointer)
    return top == null ? OTHERS_SECTION : sectionIdOf(top.section)
  }
  const identityErrors: FormError[] =
    itemReference.trim() === '' || serial.trim() === ''
      ? [...(itemReference.trim() === '' ? [{ id: 'itemReference', label: 'Item reference', section: IDENTIFIER_SECTION, message: 'Enter the item reference.' }] : []), ...(serial.trim() === '' ? [{ id: 'serial', label: 'Serial', section: IDENTIFIER_SECTION, message: 'Enter the serial.' }] : [])]
      : identity.ok
        ? []
        : [{ id: 'itemReference', label: 'Identifier', section: IDENTIFIER_SECTION, message: identity.problem }]
  const errors: FormError[] = [
    ...(engineDown ? [{ message: 'The validation engine is not available, and a document that was not validated is never written.' }] : []),
    ...identityErrors,
    ...(built?.problems ?? []).map((problem) => (problem.pointer === OTHERS ? { id: OTHERS_INPUT, label: 'Other properties', section: OTHERS_SECTION, message: problem.message } : { id: idOf(problem.pointer), label: labelAt(problem.pointer), section: sectionAt(problem.pointer), message: problem.message })),
    ...(jsonProblem == null ? [] : form == null ? [{ id: DOCUMENT_INPUT, label: 'Product document', section: DOCUMENT_SECTION, message: jsonProblem }] : [{ id: OTHERS_INPUT, label: 'Other properties', section: OTHERS_SECTION, message: jsonProblem }]),
    ...(confirmed || preview == null ? [] : [{ id: CONFIRM, label: 'Before you write it', section: REVIEW_SECTION, message: 'Confirm that you have read the public list.' }]),
  ]
  // What the validator found in the last refused attempt, at the fields it could be placed at.
  const found: FormError[] = [...placed.entries()].flatMap(([pointer, findings]) =>
    findings.map((finding) => (pointer === IDENTITY ? { id: 'itemReference', label: 'Identifier', section: IDENTIFIER_SECTION, message: findingText(finding) } : pointer === OTHERS ? { id: OTHERS_INPUT, label: 'Other properties', section: OTHERS_SECTION, message: findingText(finding) } : { id: idOf(pointer), label: labelAt(pointer), section: sectionAt(pointer), message: findingText(finding) }))
  )
  const shown = [...(attempted ? errors : []), ...found]
  const errorAt = (id: string): string | undefined => (attempted ? errors.find((entry) => entry.id === id)?.message : undefined)
  const errorsIn = (section: string): number => shown.filter((entry) => entry.section === section).length

  /** Unfold the optional fields of every section something wrong is in, so the summary can lead there. */
  function unfold(failed: FormError[]) {
    const hidden = (form?.sections ?? []).flatMap((_, at) => (failed.some((failure) => failure.section === sectionIdOf(at)) ? [at] : []))
    if (hidden.length > 0) setOpen((current) => new Set([...current, ...hidden]))
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (errors.length > 0 || blocked || built == null || !identity.ok || !confirmed) {
      setAttempted(true)
      unfold(errors)
      setRefusals((n) => n + 1)
      return
    }
    setAttempt({ state: { ...state, others: others.ok ? (others.value ?? {}) : {} }, rows: built.rows })
    onSubmit({ itemReference: itemReference.trim(), serial: serial.trim(), product: built.product })
  }

  const setValue = (key: string, value: Value): void => {
    setState((current) => ({ ...current, values: { ...current.values, [key]: value } }))
    setConfirmed(false)
  }
  const digits = Math.max(0, 12 - policy.prefix.length)
  const referenceError = errorAt('itemReference')
  const serialError = errorAt('serial')
  const apiError = error == null ? undefined : error instanceof Error ? error : new Error(String(error))

  const sections: SectionInfo[] = [
    { id: IDENTIFIER_SECTION, title: 'Identifier', required: { done: (itemReference.trim() === '' ? 0 : 1) + (serial.trim() === '' ? 0 : 1), total: 2 }, errors: errorsIn(IDENTIFIER_SECTION) },
    ...(form == null
      ? [{ id: DOCUMENT_SECTION, title: 'Product document', required: { done: written.ok && written.value != null ? 1 : 0, total: 1 }, errors: errorsIn(DOCUMENT_SECTION) }]
      : [
          ...form.sections.map((section, at) => {
            const required = section.fields.filter((field) => field.required)
            return { id: sectionIdOf(at), title: section.title, required: { done: required.filter((field) => hasValue(state.values[field.key])).length, total: required.length }, errors: errorsIn(sectionIdOf(at)) }
          }),
          { id: OTHERS_SECTION, title: 'Other properties', errors: errorsIn(OTHERS_SECTION) },
        ]),
    { id: REVIEW_SECTION, title: 'Before you write it', required: { done: confirmed ? 1 : 0, total: 1 }, errors: errorsIn(REVIEW_SECTION) },
  ]

  return (
    <FormFrame
      sections={sections}
      onSubmit={submit}
      status={<FormStatus errors={shown.length} sections={sections} />}
      intro={
        <>
          {lead}
          {engineDown ? (
            <Notice tone="negative" title="This profile cannot be written yet">
              <p>The validation engine is not available, and a document that was not validated is never written. {profile.engine.problem}</p>
            </Notice>
          ) : null}
          {profile.demonstration ? (
            <Notice title="Demonstration prefix">
              <p>This platform issues under the GS1 demonstration prefix, so the API writes a notice first in every payload, saying the record describes no real product.</p>
            </Notice>
          ) : null}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {profile.examples.map((example) => (
                <Button key={example.title} type="button" variant="outline" size="sm" className="h-auto min-h-8 max-w-full py-1 text-left whitespace-normal" onClick={() => load(example.product, `The example "${example.title}"`)} disabled={busy}>
                  <Sparkles aria-hidden />
                  Load example: {example.title}
                </Button>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()} disabled={busy}>
                <FileUp aria-hidden />
                Load a document from a file
              </Button>
              <input ref={fileInput} type="file" accept=".json,.jsonld,application/json,application/ld+json" className="hidden" onChange={loadFile} tabIndex={-1} aria-hidden />
            </div>
            <p className="text-[0.8125rem] leading-5 text-muted-foreground" aria-live="polite">
              {loadNote ?? 'The form starts empty. An example fills it with invented data, to show what goes where.'}
            </p>
            {codes.error == null ? null : <p className="text-sm text-muted-foreground">The profile's code lists could not be loaded ({codes.error.message}). A coded value can still be typed, exactly as the profile's vocabulary spells it.</p>}
          </div>
        </>
      }
      summary={
        shown.length === 0 && apiError == null ? null : (
          <ErrorSummary
            ref={summaryRef}
            title={attempted && errors.length > 0 ? `${errors.length} ${errors.length === 1 ? 'thing needs' : 'things need'} fixing before this can be written` : 'The API refused it'}
            errors={shown}
            onGo={(failure) => unfold([failure])}
          >
            {apiError == null ? null : (
              <p className="[overflow-wrap:anywhere]">
                {attempted && errors.length > 0 ? 'The API refused the last attempt: ' : null}
                {apiError.message}
                {apiError instanceof ApiError ? <span className="ml-2 font-mono text-xs whitespace-nowrap opacity-80">{apiError.code}</span> : null}
              </p>
            )}
          </ErrorSummary>
        )
      }
      actions={
        <>
          <Button type="submit" disabled={busy || engineDown}>
            {busy ? 'Working' : submitLabel}
          </Button>
          {cancel}
          <span className="text-xs text-muted-foreground">
            <span className="text-destructive">*</span> the profile's rules require it
          </span>
        </>
      }
    >
      <FormSection
        id={IDENTIFIER_SECTION}
        title="Identifier"
        description="The passport's web address is made of your GS1 prefix, this product number and this serial. They are entered once, here, and the document's own identifier, GTIN and serial are written from them, so the two cannot disagree. All of them are public."
      >
        <div className="field-grid grid-cols-1 sm:grid-cols-2">
          <Labelled label="Item reference" htmlFor="itemReference" required tags={<TierBadge tier="public" />} error={referenceError} help={`The digits after the GS1 prefix ${policy.prefix}: ${digits} digits.`}>
            <Input id="itemReference" value={itemReference} onChange={(e) => setItemReference(e.target.value)} aria-required inputMode="numeric" placeholder={'0'.repeat(digits)} disabled={busy || passportId != null} {...describedBy('itemReference', { error: referenceError != null, help: true })} />
          </Labelled>
          <Labelled label="Serial" htmlFor="serial" required tags={<TierBadge tier="public" />} error={serialError} help="The item's serial, 1 to 20 characters.">
            <Input id="serial" value={serial} onChange={(e) => setSerial(e.target.value)} aria-required maxLength={20} disabled={busy || passportId != null} spellCheck={false} {...describedBy('serial', { error: serialError != null, help: true })} />
          </Labelled>
        </div>
        {identity.ok ? (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 rounded-lg bg-well px-3.5 py-3 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted-foreground">Passport identifier</dt>
            <dd className="min-w-0">
              <Mono>{identity.passportId}</Mono>
            </dd>
            <dt className="text-muted-foreground">GTIN</dt>
            <dd>
              <Mono>{identity.gtin}</Mono>
            </dd>
            {form == null ? null : (
              <>
                <dt className="text-muted-foreground">Granularity</dt>
                <dd>{state.granularity ? 'Item: one passport for one serialised item, as the identifier says.' : 'Not stated in the loaded document.'}</dd>
              </>
            )}
          </dl>
        ) : itemReference === '' && serial === '' ? null : attempted ? null : (
          <p className="text-sm text-destructive">{identity.problem}</p>
        )}
        <FindingLines findings={placed.get(IDENTITY)} />
      </FormSection>

      {form == null ? (
        <FormSection id={DOCUMENT_SECTION} title="Product document">
          <JsonDocument profile={profile} identity={identity.ok ? identity.passportId : undefined} text={documentText} onChange={(text) => (setDocumentText(text), setConfirmed(false))} problem={documentText === '' ? errorAt(DOCUMENT_INPUT) : jsonProblem} disabled={busy} />
        </FormSection>
      ) : (
        <>
          {form.sections.map((section, at) => {
            const view = (field: Field) => <FieldView key={field.key} field={field} value={state.values[field.key]} onChange={(value) => setValue(field.key, value)} pointer={`/${escapePointer(field.key)}`} context={context} tier={tierOf(profile.access, field.key)} />
            const main = section.fields.filter((field) => field.required)
            const optional = section.fields.filter((field) => !field.required)
            const toggle = (next: boolean): void =>
              setOpen((current) => {
                const copy = new Set(current)
                if (next) copy.add(at)
                else copy.delete(at)
                return copy
              })
            const filled = optional.filter((field) => hasValue(state.values[field.key])).length
            // Nothing in the section has to be filled: the whole section folds to its heading, so the few that need something stand out.
            if (main.length === 0) {
              return (
                <FormSection key={section.title} id={sectionIdOf(at)} title={section.title} description={section.description} fold={{ open: open.has(at), onOpenChange: toggle, summary: `${optional.length} optional ${optional.length === 1 ? 'field' : 'fields'} · ${filled === 0 ? 'none filled' : `${filled} filled`}` }}>
                  <FieldGrid>{optional.map(view)}</FieldGrid>
                </FormSection>
              )
            }
            return (
              <FormSection key={section.title} id={sectionIdOf(at)} title={section.title} description={section.description}>
                <FieldGrid>{main.map(view)}</FieldGrid>
                <OptionalFields count={optional.length} names={optional.length > 6 ? undefined : optional.map((field) => field.label)} filled={filled} open={open.has(at)} onOpenChange={toggle}>
                  <FieldGrid>{optional.map(view)}</FieldGrid>
                </OptionalFields>
              </FormSection>
            )
          })}
          <FormSection
            id={OTHERS_SECTION}
            title="Other properties"
            description="Properties of the profile this form has no field for, as one JSON object. They are written exactly as they are here. A property the binding does not list as public is restricted."
            fold={{ open: othersOpen || othersText.trim() !== '', onOpenChange: setOthersOpen, summary: othersText.trim() === '' ? 'JSON · empty' : 'JSON · filled' }}
          >
            <Textarea id={OTHERS_INPUT} value={othersText} onChange={(e) => (setOthersText(e.target.value), setConfirmed(false))} className="min-h-24 font-mono text-xs" spellCheck={false} placeholder="{ }" aria-label="Other properties, as JSON" disabled={busy} />
            <FindingLines findings={placed.get(OTHERS)} problems={[...(others.ok ? [] : [others.problem]), ...(problems.get(OTHERS) ?? [])]} />
          </FormSection>
        </>
      )}

      <FormSection id={REVIEW_SECTION} title="Before you write it">
        <PublicDataWarning split={profile.access != null} />
        {preview == null ? (
          <p className="text-sm text-muted-foreground">Enter the identifier{form == null ? ' and the document' : ''} to see what will be public.</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <TierList tier="public" title="On chain for good" names={preview.public} labels={labels} empty="Nothing." />
            <TierList tier="restricted" title="Sealed off chain for the holder" names={preview.restricted} labels={labels} empty={profile.access == null ? 'This profile has no restricted part.' : 'Nothing.'} />
          </div>
        )}
        <div className="space-y-1.5">
          <label className="flex items-start gap-2.5 text-sm touch:min-h-11 touch:items-center">
            <Checkbox id={CONFIRM} className="mt-0.5 touch:mt-0" checked={confirmed} onCheckedChange={(next) => setConfirmed(next === true)} disabled={busy || preview == null} {...describedBy(CONFIRM, { error: errorAt(CONFIRM) != null })} />
            <span>I have read the public list. Nothing in it, and nothing its values repeat or link to, has to stay private.</span>
          </label>
          {errorAt(CONFIRM) == null ? null : (
            <p id={`${CONFIRM}-error`} className="pl-7 text-[0.8125rem] leading-5 font-medium text-destructive">
              {errorAt(CONFIRM)}
            </p>
          )}
        </div>
        {after}
        {whatHappens}
        {validation == null ? null : (
          <ViewPanel title={validation.view === 'public' ? 'The public part on its own' : 'The whole document'} check={validation}>
            {unplaced.length === 0 || form == null ? null : <p className="text-xs text-muted-foreground">Findings that name a field are shown at that field. The ones listed here could not be placed.</p>}
          </ViewPanel>
        )}
      </FormSection>
    </FormFrame>
  )
}

const jsonText = (value: Json): string => (Object.keys(value).length === 0 ? '' : JSON.stringify(value, null, 2))

/** JSON text as one object: nothing for empty text, a problem for anything that is not an object. */
function parseObject(text: string): { ok: true; value?: Json } | { ok: false; problem: string } {
  if (text.trim() === '') return { ok: true }
  try {
    const parsed: unknown = JSON.parse(text)
    return isObject(parsed) ? { ok: true, value: parsed } : { ok: false, problem: 'This must be one JSON object.' }
  } catch (cause) {
    return { ok: false, problem: `This is not valid JSON: ${cause instanceof Error ? cause.message : String(cause)}` }
  }
}

function TierList({ tier, title, names, labels, empty }: { tier: 'public' | 'restricted'; title: string; names: string[]; labels: Map<string, string>; empty: string }) {
  return (
    <div className={tier === 'public' ? 'overflow-hidden rounded-card border bg-card shadow-elevation-1' : 'overflow-hidden rounded-card border bg-muted'}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b px-4 py-3">
        <TierBadge tier={tier} tag />
        <span className="text-sm font-semibold">{title}</span>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {names.length} {names.length === 1 ? 'property' : 'properties'}
        </span>
      </div>
      <div className="px-4 py-3">
        {names.length === 0 ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {names.map((name) => (
              <li key={name} className="flex flex-wrap items-baseline gap-x-2">
                <span>{name === '@context' ? 'Contexts' : name === 'id' || name === '@id' ? 'Identifier' : name === 'type' || name === '@type' ? 'Type' : (labels.get(name) ?? humaniseName(name))}</span>
                <Mono className="text-xs text-muted-foreground">{name}</Mono>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** The whole product document as JSON, for a profile this application has no form for. */
function JsonDocument({ profile, identity, text, onChange, problem, disabled }: { profile: BoundProfile; identity?: string; text: string; onChange: (text: string) => void; problem?: string; disabled?: boolean }) {
  function insertIdentity() {
    if (identity == null) return
    const parsed = parseObject(text)
    const document: Json = parsed.ok ? (parsed.value ?? {}) : {}
    // Only the identifier just entered goes in. Which contexts the document names, and everything else, is the author's.
    onChange(JSON.stringify({ ...document, id: identity }, null, 2))
  }
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        {profile.title} has no form in this application, so its product document is written as JSON, in the profile's own data model. Its identifier must name the same GTIN and serial as the passport identifier above.
      </p>
      <Textarea id={DOCUMENT_INPUT} value={text} onChange={(e) => onChange(e.target.value)} className="min-h-64 font-mono text-xs" spellCheck={false} placeholder="{ }" aria-label="Product document, as JSON" disabled={disabled} {...describedBy(DOCUMENT_INPUT, { error: problem != null })} />
      {problem == null ? null : (
        <p id={`${DOCUMENT_INPUT}-error`} className="text-xs font-medium text-destructive">
          {problem}
        </p>
      )}
      {profile.contexts.length === 0 ? null : (
        <p className="text-xs text-muted-foreground">
          A document may name these contexts and no others:{' '}
          {profile.contexts.map((context) => (
            <Mono key={context.uri} className="mr-2">
              {context.uri}
            </Mono>
          ))}
        </p>
      )}
      <Button type="button" variant="outline" size="sm" onClick={insertIdentity} disabled={disabled || identity == null}>
        Put the passport identifier into the document
      </Button>
    </div>
  )
}
