// Signing an EPCIS lifecycle claim for a passport, a section at a time and
// with a review before the signature, as a passport is issued: from an event
// the member enters, or from one the EPCIS exchange retained. Members sign
// with their managed identity and may also ask for storage. Readers check
// each passport's anchor separately.
import { useState, type ReactNode } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { ErrorNotice, Field, Loading, Mono, Time, ToneBadge } from '@/components/bits'
import { PublicWarning } from '@/components/bound/pieces'
import { FoldText } from '@/components/fold'
import { ErrorSummary, FieldGrid, FieldGroupHeading, FormFrame, FormSection, FormStatus, useFocusOnRefusal, type FormError, type SectionInfo } from '@/components/form-frame'
import type { ReviewField, ReviewSubject } from '@/components/review'
import { ApiError, api } from '@/lib/api'
import { passportSpellings } from '@/lib/epcis'
import { humanise } from '@/lib/format'
import { EVENT_FIELDS, LIFECYCLE_ACTIONS, LIFECYCLE_EVENT_TYPES, LIFECYCLE_ROLES, SUGGESTED_BUSINESS_STEPS, SUGGESTED_DISPOSITIONS, emptyEventForm, eventFromForm, findingRows, participationLabel, roleWords, type LifecycleClaimView, type LifecycleEventForm, type LifecycleEventType } from '@/lib/lifecycle'
import { useLoad } from '@/lib/use-load'

const SOURCE = 'claim-source'
const WHAT = 'claim-what'
const OBJECTS = 'claim-objects'
const WHERE = 'claim-where'
const WHO = 'claim-who'

const SUBJECT: ReviewSubject = {
  title: 'Review claim',
  identifier: 'Passport',
  lead: 'Nothing is signed yet. The service checks the event and your role when you sign.',
  reach: 'The claim is listed on the passport’s public page, with everything in the event.',
  warning: (
    <PublicWarning title="You can’t take a signature back">
      <p>You can declare the event in error later. The claim you signed stays readable.</p>
    </PublicWarning>
  ),
}

/** What came of a signature: what was signed, what the registry said, and each finding on its own. */
export function Outcome({ claim, footer }: { claim: LifecycleClaimView; footer: ReactNode }) {
  const participation = participationLabel(claim)
  const registry = claim.record?.registry
  return (
    <div role="status" className="space-y-4 text-sm">
      <p>
        Signed. The claim is <Mono>{claim.attestationId}</Mono> <ToneBadge tone={participation.tone}>{participation.label}</ToneBadge>
      </p>
      {registry == null ? (
        <p className="text-muted-foreground">You signed this claim without sending it to the registry.</p>
      ) : registry.accepted ? (
        <p>The registry accepted the claim for storage. Check the anchor status separately.</p>
      ) : (
        <p>
          {registry.status === 0 ? 'No response from the registry. Check for the claim before retrying.' : `The registry returned HTTP ${registry.status}.`}
          {registry.detail && ` ${registry.detail}`}
        </p>
      )}
      {claim.findings == null ? null : (
        <ul className="max-w-xl divide-y overflow-hidden rounded-card border bg-card shadow-elevation-1">
          {findingRows(claim.findings).map((row) => (
            <li key={row.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span>{row.label}</span>
              <ToneBadge tone={row.tone}>{humanise(row.status)}</ToneBadge>
            </li>
          ))}
        </ul>
      )}
      {footer}
    </div>
  )
}

function RoleFields({ role, setRole, party, setParty, imported }: { role: string; setRole: (role: string) => void; party: string; setParty: (party: string) => void; imported: boolean }) {
  const roles = LIFECYCLE_ROLES.filter((r) => !(imported && r === 'observer'))
  return (
    <>
      <Field label="You sign" htmlFor="claim-role" required help={imported ? 'Choose the role in which you report this supplied event. The operator must have granted it for each passport at the event time.' : 'The operator must have granted this role for every passport the event names, at the time the event occurred.'}>
        <Select value={role} onValueChange={setRole}>
          <SelectTrigger id="claim-role" aria-required aria-describedby="claim-role-help" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {roles.map((r) => (
              <SelectItem key={r} value={r}>
                {roleWords(r)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {role === 'owner' || role === 'custodian' ? (
        <Field label="Your party identifier" htmlFor="claim-party" help="The party the event's owning or possessing roles name as you, such as a PGLN.">
          <Input id="claim-party" value={party} onChange={(e) => setParty(e.target.value)} spellCheck={false} />
        </Field>
      ) : null}
    </>
  )
}

const LIST_LABELS: Record<string, string> = { epcList: 'Objects', childEPCs: 'Contents or components', inputEPCList: 'Inputs', outputEPCList: 'Outputs', quantityList: 'Quantities', childQuantityList: 'Content quantities', inputQuantityList: 'Input quantities', outputQuantityList: 'Output quantities' }

/** The event, in the order it is thought of: what happened and when, what it happened to, and then the detail most events leave out. */
function EventFields({ form, setForm, problemOf, source }: { form: LifecycleEventForm; setForm: (form: LifecycleEventForm) => void; problemOf: (id: string) => string | undefined; /** The choice of where the event comes from, above its first field. */ source: ReactNode }) {
  const shape = EVENT_FIELDS[form.type]
  const set = (key: keyof LifecycleEventForm) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value })
  return (
    <>
      <FormSection id={WHAT} title="What happened" description="The event itself, and when it took place.">
        {source}
        <FieldGrid>
          <Field label="Event type" htmlFor="ev-type" required>
            <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v as LifecycleEventType })}>
              <SelectTrigger id="ev-type" aria-required className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LIFECYCLE_EVENT_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {t}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {shape.action ? (
            <Field label="Action" htmlFor="ev-action" required>
              <Select value={form.action} onValueChange={(v) => setForm({ ...form, action: v })}>
                <SelectTrigger id="ev-action" aria-required className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LIFECYCLE_ACTIONS.map((a) => (
                    <SelectItem key={a} value={a}>
                      {a}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : (
            <Field label="Action">
              <p className="flex h-10 items-center text-sm text-muted-foreground">A transformation has no action.</p>
            </Field>
          )}
          <Field label="Event time" htmlFor="ev-time" error={problemOf('ev-time')} required help="Include the date, time and time zone, for example 2026-03-02T08:00:00Z.">
            <Input id="ev-time" value={form.eventTime} onChange={set('eventTime')} spellCheck={false} />
          </Field>
          <Field label="Time zone offset" htmlFor="ev-tz" error={problemOf('ev-tz')} required help="Use the offset where the event happened, such as +10:00.">
            <Input id="ev-tz" value={form.eventTimeZoneOffset} onChange={set('eventTimeZoneOffset')} spellCheck={false} />
          </Field>
          <Field label="Event identifier" htmlFor="ev-id" error={problemOf('ev-id')} required wide help="Keep the original eventID, for example https://maker.example/events/42.">
            <Input id="ev-id" value={form.eventID} onChange={set('eventID')} spellCheck={false} className="font-mono text-sm" />
          </Field>
        </FieldGrid>
        <FieldGroupHeading title="Recommended" />
        <FieldGrid>
          <Field label="Business step" htmlFor="ev-step" hint="A CBV 2.0 business step, or an extension URI." help="What was being done, such as shipping or inspecting.">
            <Input id="ev-step" list="ev-steps" value={form.bizStep} onChange={set('bizStep')} spellCheck={false} />
            <datalist id="ev-steps">
              {SUGGESTED_BUSINESS_STEPS.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </Field>
          <Field label="Disposition" htmlFor="ev-disp" help="The state it was left in, such as in_transit.">
            <Input id="ev-disp" list="ev-disps" value={form.disposition} onChange={set('disposition')} spellCheck={false} />
            <datalist id="ev-disps">
              {SUGGESTED_DISPOSITIONS.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </Field>
        </FieldGrid>
      </FormSection>

      <FormSection id={OBJECTS} title="What it happened to" description="The items the event names. This passport's item is filled in.">
        <FieldGrid>
          {shape.parent ? (
            <Field label="Parent" htmlFor="ev-parent" wide help="The container, assembly or parent object, by its identifier.">
              <Input id="ev-parent" value={form.parentID} onChange={set('parentID')} spellCheck={false} />
            </Field>
          ) : null}
          {shape.lists.map((list) => (
            <Field key={list} label={LIST_LABELS[list]} htmlFor={`ev-${list}`} error={problemOf(`ev-${list}`)} help="One identifier per line, exactly as written.">
              <Textarea id={`ev-${list}`} rows={2} value={form[list]} onChange={set(list)} spellCheck={false} className="font-mono text-sm" />
            </Field>
          ))}
          {shape.quantities.map((list) => (
            <Field key={list} label={LIST_LABELS[list]} htmlFor={`ev-${list}`} error={problemOf(`ev-${list}`)} hint="A class never says which items took part." help="One per line: a class identifier, then a quantity and a unit code.">
              <Textarea id={`ev-${list}`} rows={2} value={form[list]} onChange={set(list)} spellCheck={false} className="font-mono text-sm" />
            </Field>
          ))}
        </FieldGrid>
      </FormSection>

      <FormSection id={WHERE} title="Where, and between whom" description="Everything here is optional. Most events leave it out.">
        <FieldGrid>
          <Field label="Read point" htmlFor="ev-rp" help="Where it was recorded.">
            <Input id="ev-rp" value={form.readPoint} onChange={set('readPoint')} spellCheck={false} />
          </Field>
          <Field label="Business location" htmlFor="ev-bl" help="Where the item is after it.">
            <Input id="ev-bl" value={form.bizLocation} onChange={set('bizLocation')} spellCheck={false} />
          </Field>
          <Field label="Sources" htmlFor="ev-src" error={problemOf('ev-src')} help="One per line: owning_party, possessing_party or location, then the party or place.">
            <Textarea id="ev-src" rows={2} value={form.sourceList} onChange={set('sourceList')} spellCheck={false} />
          </Field>
          <Field label="Destinations" htmlFor="ev-dst" error={problemOf('ev-dst')} help="The same form. Possession and ownership are separate roles.">
            <Textarea id="ev-dst" rows={2} value={form.destinationList} onChange={set('destinationList')} spellCheck={false} />
          </Field>
          <Field label="Business transactions" htmlFor="ev-btx" help="One per line: a type such as po, then its identifier.">
            <Textarea id="ev-btx" rows={2} value={form.bizTransactionList} onChange={set('bizTransactionList')} spellCheck={false} />
          </Field>
          {shape.transformationID ? (
            <Field label="Transformation identifier" htmlFor="ev-tid">
              <Input id="ev-tid" value={form.transformationID} onChange={set('transformationID')} spellCheck={false} />
            </Field>
          ) : null}
          <Field label="Sensor elements" htmlFor="ev-sensors" error={problemOf('ev-sensors')} wide help="EPCIS JSON, a list of sensor elements, exactly as it is to be signed.">
            <Textarea id="ev-sensors" rows={3} value={form.sensorElementList} onChange={set('sensorElementList')} spellCheck={false} className="font-mono text-xs" />
          </Field>
        </FieldGrid>
      </FormSection>
    </>
  )
}

function RetainedEvents({ passportId, chosen, setChosen }: { passportId: string; chosen?: string; setChosen: (chosen: { key: string; label: string; imported: { importId: string; pointer: string } }) => void }) {
  const found = useLoad(async () => (await Promise.all(passportSpellings(passportId).map((identifier) => api.epcisEvents(identifier, 'instance')))).flatMap((answer) => answer.events), [passportId])
  if (found.loading) return <Loading what="Looking for retained events" />
  if (found.error != null || found.data == null) return <ErrorNotice error={found.error ?? new Error('no answer')} title="The retained events could not be looked up" />
  if (found.data.length === 0) return <p className="text-sm text-muted-foreground">The EPCIS exchange retains no event that names this passport. Import one on the Events page.</p>
  return (
    <ul className="divide-y rounded-lg border bg-card text-sm">
      {found.data.map((entry) => {
        const key = `${entry.source.importId} ${entry.association.pointer}`
        return (
          <li key={`${key} ${entry.association.role}`} className="p-2">
            <label className="flex min-h-11 items-start gap-2.5 p-1">
              <input type="radio" name="retained" checked={chosen === key} onChange={() => setChosen({ key, label: `${entry.association.eventType}, from ${entry.source.sourceId}`, imported: { importId: entry.source.importId, pointer: entry.association.pointer } })} />
              <span>
                <span className="font-medium">{entry.association.eventType}</span> <Time iso={entry.association.eventTime} className="text-muted-foreground" />
                <span className="block text-xs text-muted-foreground">
                  From {entry.source.sourceId}, received <Time iso={entry.source.receivedAt} />. {entry.event?.eventId == null ? 'It declares no eventID and cannot be signed.' : entry.event.eventId}
                </span>
              </span>
            </label>
          </li>
        )
      })}
    </ul>
  )
}

/** The words under the page's heading: what a lifecycle claim is and what it is not. */
export const CLAIM_DESCRIPTION = 'Sign a statement about one event, such as an inspection. It uses EPCIS, a format for supply chain events. Your signature covers every item named in the event. It does not transfer a passport.'

/** What is wrong with the event, each with the field it is about. The service checks the event again when it is signed. */
function problemsOf(form: LifecycleEventForm): FormError[] {
  const shape = EVENT_FIELDS[form.type]
  const time = form.eventTime.trim()
  const errors: FormError[] = []
  if (!/^\d{4}-\d{2}-\d{2}T.+(Z|[+-]\d{2}:\d{2})$/.test(time) || Number.isNaN(Date.parse(time))) errors.push({ id: 'ev-time', label: 'Event time', section: WHAT, message: 'Enter a date, a time and a zone, such as 2026-03-02T08:00:00Z.' })
  if (!/^[+-]\d{2}:\d{2}$/.test(form.eventTimeZoneOffset.trim())) errors.push({ id: 'ev-tz', label: 'Time zone offset', section: WHAT, message: 'Enter an offset such as +10:00.' })
  if (form.eventID.trim() === '') errors.push({ id: 'ev-id', label: 'Event identifier', section: WHAT, message: 'Enter the event’s own identifier.' })
  const named = [...shape.lists, ...shape.quantities]
  if (named.every((list) => form[list].trim() === '')) errors.push({ id: `ev-${named[0]}`, label: LIST_LABELS[named[0]], section: OBJECTS, message: 'Name at least one item.' })
  const built = eventFromForm(form)
  for (const problem of 'problems' in built ? built.problems : []) {
    const [, list, rest] = /^(\w+) (line \d+: .+)$/.exec(problem) ?? []
    const at = list === 'sourceList' ? ['ev-src', 'Sources'] : list === 'destinationList' ? ['ev-dst', 'Destinations'] : list == null ? ['ev-sensors', 'Sensor elements'] : [`ev-${list}`, LIST_LABELS[list] ?? list]
    const message = rest ?? problem.replace('the sensor elements are', 'This is')
    errors.push({ id: at[0], label: at[1], section: list != null && LIST_LABELS[list] != null ? OBJECTS : WHERE, message: `${message[0].toUpperCase()}${message.slice(1)}.` })
  }
  return errors
}

/** The event as the review lists it: the names the form uses, only what was filled in, and each value as it will be signed. */
function reviewOf(form: LifecycleEventForm): ReviewField[] {
  const shape = EVENT_FIELDS[form.type]
  const rows: Array<[section: string, label: string, value: string | undefined]> = [
    [WHAT, 'Event type', form.type],
    [WHAT, 'Action', shape.action ? form.action : undefined],
    [WHAT, 'Event time', form.eventTime],
    [WHAT, 'Time zone offset', form.eventTimeZoneOffset],
    [WHAT, 'Event identifier', form.eventID],
    [WHAT, 'Business step', form.bizStep],
    [WHAT, 'Disposition', form.disposition],
    [OBJECTS, 'Parent', shape.parent ? form.parentID : undefined],
    ...[...shape.lists, ...shape.quantities].map((list): [string, string, string] => [OBJECTS, LIST_LABELS[list], form[list]]),
    [WHERE, 'Read point', form.readPoint],
    [WHERE, 'Business location', form.bizLocation],
    [WHERE, 'Sources', form.sourceList],
    [WHERE, 'Destinations', form.destinationList],
    [WHERE, 'Business transactions', shape.transactions ? form.bizTransactionList : undefined],
    [WHERE, 'Transformation identifier', shape.transformationID ? form.transformationID : undefined],
    [WHERE, 'Sensor elements', form.sensorElementList],
  ]
  return rows.flatMap(([section, label, value]) => (value == null || value.trim() === '' ? [] : [{ section, label, value: value.trim(), tier: 'public' as const, asWritten: true }]))
}

/**
 * The form that signs a claim, on a page of its own. `onSigned` is told once
 * the claim is signed; `after` is where the reader goes from the outcome, and
 * `cancel` is the way out before signing.
 */
export function ClaimForm({ passportId, onSigned, after, cancel }: { passportId: string; onSigned?: (claim: LifecycleClaimView) => void; after: ReactNode; cancel?: ReactNode }) {
  const [source, setSource] = useState<'enter' | 'retained'>('enter')
  const [form, setForm] = useState<LifecycleEventForm>(() => emptyEventForm(passportId))
  const [role, setRole] = useState<string>('observer')
  const [party, setParty] = useState('')
  const [chosen, setChosen] = useState<{ key: string; label: string; imported: { importId: string; pointer: string } }>()
  const [submitToRegistry, setSubmitToRegistry] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<LifecycleClaimView>()
  const refusal = useFocusOnRefusal(attempt)

  const retained = source === 'retained'
  const signedRole = retained && role === 'observer' ? 'authorised-reporter' : role
  const errors: FormError[] = retained ? (chosen == null ? [{ id: SOURCE, label: 'Event', section: WHAT, message: 'Choose one of the imported events.' }] : []) : problemsOf(form)
  const shown = attempt > 0 ? errors : []
  const problemOf = (id: string) => shown.find((failure) => failure.id === id)?.message
  const built = eventFromForm(form)

  const filled = (values: string[]) => values.filter((value) => value.trim() !== '').length
  const objects = [...EVENT_FIELDS[form.type].lists, ...EVENT_FIELDS[form.type].quantities]
  const where = filled([form.readPoint, form.bizLocation, form.sourceList, form.destinationList, form.bizTransactionList, form.transformationID, form.sensorElementList])
  const wrongIn = (section: string) => shown.filter((failure) => failure.section === section).length
  const sections: SectionInfo[] = retained
    ? [
        { id: WHAT, title: 'What happened', required: { done: chosen == null ? 0 : 1, total: 1 }, errors: wrongIn(WHAT) },
        { id: WHO, title: 'Who signs' },
      ]
    : [
        { id: WHAT, title: 'What happened', required: { done: filled([form.eventTime, form.eventTimeZoneOffset, form.eventID]), total: 3 }, errors: wrongIn(WHAT) },
        { id: OBJECTS, title: 'What it happened to', required: { done: objects.some((list) => form[list].trim() !== '') ? 1 : 0, total: 1 }, errors: wrongIn(OBJECTS) },
        { id: WHERE, title: 'Where, and between whom', summary: where === 0 ? 'Optional' : `${where} filled`, errors: wrongIn(WHERE) },
        { id: WHO, title: 'Who signs' },
      ]

  function validate(): boolean {
    setError(undefined)
    if (errors.length === 0) return true
    setAttempt(attempt + 1)
    return false
  }

  async function sign() {
    const event = retained ? (chosen == null ? undefined : { imported: chosen.imported }) : 'event' in built ? { event: built.event } : undefined
    if (busy || event == null) return
    setError(undefined)
    setBusy(true)
    try {
      const claim = await api.issueClaim(passportId, { ...event, assertedRole: signedRole, ...(party.trim() === '' ? {} : { issuerParty: party.trim() }), ...(submitToRegistry ? { submit: true } : {}) })
      setResult(claim)
      onSigned?.(claim)
    } catch (cause) {
      setError(cause)
    } finally {
      setBusy(false)
    }
  }

  if (result != null) return <Outcome claim={result} footer={<div className="flex flex-wrap gap-2">{after}</div>} />

  const reviewed: ReviewField[] = [
    ...(retained ? (chosen == null ? [] : [{ section: WHAT, label: 'Event', value: chosen.label, tier: 'public' as const }]) : reviewOf(form)),
    { section: WHO, label: 'You sign', value: roleWords(signedRole), tier: 'public' },
    ...(party.trim() === '' ? [] : [{ section: WHO, label: 'Your party identifier', value: party.trim(), tier: 'public' as const }]),
    { section: WHO, label: 'Sent to the registry for storage', value: submitToRegistry, tier: 'public' },
  ]

  return (
    <FormFrame
      // The two sources have sections of their own, so changing the source starts the frame again.
      key={source}
      sections={sections}
      cancel={cancel}
      status={<FormStatus errors={shown.length} sections={sections} />}
      validate={validate}
      summary={
        <>
          <ErrorSummary ref={refusal} title="Check these before you go on" errors={shown} />
          {error == null ? null : (
            <ErrorNotice
              error={error}
              {...(error instanceof ApiError && error.code.startsWith('authority-')
                ? { title: 'This claim needs permission', help: 'Ask the operator to check your signing role for each item at the time of the event.' }
                : { title: 'The claim was refused' })}
            />
          )}
        </>
      }
      review={{
        subject: SUBJECT,
        identifier: passportId,
        fields: reviewed,
        sections,
        split: false,
        busy,
        submitLabel: 'Sign claim',
        submit: () => void sign(),
        children: retained || !('event' in built) ? undefined : (
          <FoldText title="The event as it will be signed">
            <pre className="overflow-x-auto rounded-lg bg-well p-3 text-xs" tabIndex={0} role="region" aria-label="The event as it will be signed">
              {JSON.stringify(built.event, null, 2)}
            </pre>
          </FoldText>
        ),
      }}
    >
      {retained ? (
        <FormSection id={WHAT} title="What happened" description="The event is signed exactly as it was received, with a link to the import it came from. You report it; you did not observe it.">
          <SourceField source={source} setSource={setSource} />
          <div id={SOURCE} tabIndex={-1}>
            <RetainedEvents passportId={passportId} chosen={chosen?.key} setChosen={setChosen} />
          </div>
        </FormSection>
      ) : (
        <EventFields form={form} setForm={setForm} problemOf={problemOf} source={<SourceField source={source} setSource={setSource} />} />
      )}
      <FormSection id={WHO} title="Who signs" description="You sign with your own identity, in a role the operator has granted you.">
        <div className="field-grid max-w-xl grid-cols-1">
          <RoleFields role={signedRole} setRole={setRole} party={party} setParty={setParty} imported={retained} />
        </div>
        <label className="flex min-h-11 items-start gap-2.5 text-sm">
          <Checkbox className="mt-0.5" checked={submitToRegistry} onCheckedChange={(next) => setSubmitToRegistry(next === true)} />
          <span>
            Send the signed claim to the registry for storage
            <span className="block text-muted-foreground">Optional. Without it, the claim stays in this application’s records.</span>
          </span>
        </label>
        <p className="text-sm text-muted-foreground">A signature says that you made the statement. It does not prove that the event occurred, who owns the item or that it meets a rule. Neither does a link to the blockchain, which a service may add later.</p>
      </FormSection>
    </FormFrame>
  )
}

/** Where the event comes from. An imported one is signed as it stands, so nothing of it is entered here. */
function SourceField({ source, setSource }: { source: 'enter' | 'retained'; setSource: (source: 'enter' | 'retained') => void }) {
  return (
    <Field label="Event" htmlFor="claim-from" className="max-w-md">
      <NativeSelect id="claim-from" value={source} onChange={(event) => setSource(event.target.value === 'retained' ? 'retained' : 'enter')}>
        <option value="enter">Enter it here</option>
        <option value="retained">Use one that was imported</option>
      </NativeSelect>
    </Field>
  )
}
