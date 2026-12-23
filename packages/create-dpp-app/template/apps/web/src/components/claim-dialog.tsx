// Signing an EPCIS lifecycle claim for a passport: from an event the member
// enters, or from an event the EPCIS exchange retained, on a page of its own,
// and declaring one of this application's claims in error, in a dialog.
// Members sign with their managed identity and may also request storage.
// Readers check each passport's anchor separately.
import { useState, type FormEvent, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { ErrorNotice, Field, Loading, Mono, Time, ToneBadge } from '@/components/bits'
import { FieldGrid, FieldGroupHeading, FormSection } from '@/components/form-frame'
import { ApiError, api, type IssueClaimRequest } from '@/lib/api'
import { passportSpellings } from '@/lib/epcis'
import { humanise } from '@/lib/format'
import { EVENT_FIELDS, LIFECYCLE_ACTIONS, LIFECYCLE_EVENT_TYPES, LIFECYCLE_ROLES, SUGGESTED_BUSINESS_STEPS, SUGGESTED_DISPOSITIONS, emptyEventForm, eventFromForm, findingRows, participationLabel, roleWords, type LifecycleClaimView, type LifecycleEventForm, type LifecycleEventType } from '@/lib/lifecycle'
import { useLoad } from '@/lib/use-load'

function Outcome({ claim, footer }: { claim: LifecycleClaimView; footer: ReactNode }) {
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

/**
 * The event, in the order it is thought of: what happened and when, what it
 * happened to, and then the detail most events leave out, folded until it is
 * wanted. The first card is the only one with fields that must be filled.
 */
function EventFields({ form, setForm }: { form: LifecycleEventForm; setForm: (form: LifecycleEventForm) => void }) {
  const shape = EVENT_FIELDS[form.type]
  const set = (key: keyof LifecycleEventForm) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value })
  const detail = [form.readPoint, form.bizLocation, form.sourceList, form.destinationList, form.bizTransactionList, form.transformationID, form.sensorElementList]
  const detailCount = shape.transformationID ? 7 : 6
  const detailFilled = detail.filter((value) => value.trim() !== '').length
  const [more, setMore] = useState(detailFilled > 0)
  return (
    <div className="space-y-6">
      <FormSection id="claim-what" number={1} title="What happened" description="The event itself. Every field with a star is needed before it can be signed.">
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
          <Field label="Event time" htmlFor="ev-time" required help="Include the date, time and time zone, for example 2026-03-02T08:00:00Z.">
            <Input id="ev-time" value={form.eventTime} onChange={set('eventTime')} spellCheck={false} />
          </Field>
          <Field label="Timezone offset" htmlFor="ev-tz" required help="Use the offset where the event happened, such as +10:00.">
            <Input id="ev-tz" value={form.eventTimeZoneOffset} onChange={set('eventTimeZoneOffset')} spellCheck={false} />
          </Field>
          <Field label="Event identifier" htmlFor="ev-id" required wide help="Keep the original eventID, for example https://maker.example/events/42.">
            <Input id="ev-id" value={form.eventID} onChange={set('eventID')} spellCheck={false} className="font-mono text-[0.8125rem]" />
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

      <FormSection id="claim-objects" number={2} title="What it happened to" description="The items the event names. This passport's item is filled in.">
        <FieldGrid>
          {shape.parent ? (
            <Field label="Parent" htmlFor="ev-parent" wide help="The container, assembly or parent object, by its identifier.">
              <Input id="ev-parent" value={form.parentID} onChange={set('parentID')} spellCheck={false} />
            </Field>
          ) : null}
          {shape.lists.map((list) => (
            <Field key={list} label={LIST_LABELS[list]} htmlFor={`ev-${list}`} help="One identifier per line, exactly as written.">
              <Textarea id={`ev-${list}`} rows={2} value={form[list]} onChange={set(list)} spellCheck={false} className="font-mono text-[0.8125rem]" />
            </Field>
          ))}
          {shape.quantities.map((list) => (
            <Field key={list} label={LIST_LABELS[list]} htmlFor={`ev-${list}`} hint="A class never says which items took part." help="One per line: a class identifier, then a quantity and a unit code.">
              <Textarea id={`ev-${list}`} rows={2} value={form[list]} onChange={set(list)} spellCheck={false} className="font-mono text-[0.8125rem]" />
            </Field>
          ))}
        </FieldGrid>
      </FormSection>

      <FormSection id="claim-more" number={3} title="Where, and between whom" fold={{ open: more, onOpenChange: setMore, summary: `${detailCount} optional fields · ${detailFilled === 0 ? 'none filled' : `${detailFilled} filled`}` }}>
        <FieldGrid>
          <Field label="Read point" htmlFor="ev-rp" help="Where it was recorded.">
            <Input id="ev-rp" value={form.readPoint} onChange={set('readPoint')} spellCheck={false} />
          </Field>
          <Field label="Business location" htmlFor="ev-bl" help="Where the item is after it.">
            <Input id="ev-bl" value={form.bizLocation} onChange={set('bizLocation')} spellCheck={false} />
          </Field>
          <Field label="Sources" htmlFor="ev-src" help="One per line: owning_party, possessing_party or location, then the party or place.">
            <Textarea id="ev-src" rows={2} value={form.sourceList} onChange={set('sourceList')} spellCheck={false} />
          </Field>
          <Field label="Destinations" htmlFor="ev-dst" help="The same form. Possession and ownership are separate roles.">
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
          <Field label="Sensor elements" htmlFor="ev-sensors" wide help="EPCIS JSON, a list of sensor elements, exactly as it is to be signed.">
            <Textarea id="ev-sensors" rows={3} value={form.sensorElementList} onChange={set('sensorElementList')} spellCheck={false} className="font-mono text-xs" />
          </Field>
        </FieldGrid>
      </FormSection>
    </div>
  )
}

function RetainedEvents({ passportId, chosen, setChosen }: { passportId: string; chosen?: string; setChosen: (key: string, imported: { importId: string; pointer: string }) => void }) {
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
            <label className="flex items-start gap-2">
              <input type="radio" name="retained" checked={chosen === key} onChange={() => setChosen(key, { importId: entry.source.importId, pointer: entry.association.pointer })} />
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

/**
 * The form that signs a claim, on a page of its own. `onSigned` is told once
 * the claim is signed; `after` is where the reader goes from the outcome, and
 * `cancel` is the way out before signing.
 */
export function ClaimForm({ passportId, onSigned, after, cancel }: { passportId: string; onSigned?: (claim: LifecycleClaimView) => void; after: ReactNode; cancel?: ReactNode }) {
  const [tab, setTab] = useState<'enter' | 'retained'>('enter')
  const [form, setForm] = useState<LifecycleEventForm>(() => emptyEventForm(passportId))
  const [role, setRole] = useState<string>('observer')
  const [party, setParty] = useState('')
  const [chosen, setChosen] = useState<{ key: string; imported: { importId: string; pointer: string } }>()
  const [submitToRegistry, setSubmitToRegistry] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const [result, setResult] = useState<LifecycleClaimView>()
  const built = eventFromForm(form)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setError(undefined)
    let body: IssueClaimRequest
    if (tab === 'retained') {
      if (chosen == null) return setError(new Error('choose a retained event'))
      body = { imported: chosen.imported }
    } else {
      if ('problems' in built) return setError(new Error(built.problems.join('; ')))
      body = { event: built.event }
    }
    const signedRole = tab === 'retained' && role === 'observer' ? 'authorised-reporter' : role
    setBusy(true)
    try {
      const claim = await api.issueClaim(passportId, { ...body, assertedRole: signedRole, ...(party.trim() === '' ? {} : { issuerParty: party.trim() }), ...(submitToRegistry ? { submit: true } : {}) })
      setResult(claim)
      onSigned?.(claim)
    } catch (cause) {
      setError(cause)
    } finally {
      setBusy(false)
    }
  }

  if (result != null) return <Outcome claim={result} footer={<div className="flex flex-wrap gap-2">{after}</div>} />

  return (
    <form onSubmit={submit} className="space-y-6">
      <Tabs value={tab} onValueChange={(v) => setTab(v as 'enter' | 'retained')}>
        <TabsList>
          <TabsTrigger value="enter">Enter the event</TabsTrigger>
          <TabsTrigger value="retained">A retained event</TabsTrigger>
        </TabsList>
        <TabsContent value="enter" className="space-y-6 pt-5">
          <EventFields form={form} setForm={setForm} />
        </TabsContent>
        <TabsContent value="retained" className="pt-5">
          <FormSection id="claim-retained" number={1} title="Choose the event" description="The event is signed exactly as it was received, with a link to the import it came from. You report it; you did not observe it.">
            <RetainedEvents passportId={passportId} chosen={chosen?.key} setChosen={(key, imported) => setChosen({ key, imported })} />
          </FormSection>
        </TabsContent>
      </Tabs>
      <FormSection id="claim-who" number={tab === 'retained' ? 2 : 4} title="Who signs" description="You sign with your own identity, in a role the operator has granted you.">
        <div className="field-grid max-w-xl grid-cols-1">
          <RoleFields role={tab === 'retained' && role === 'observer' ? 'authorised-reporter' : role} setRole={setRole} party={party} setParty={setParty} imported={tab === 'retained'} />
        </div>
        <p className="text-sm">Signing adds a statement in your name to the local record. Sending it for storage is optional. Check separately whether a service linked it to the blockchain and whether the transaction is in a block. None of these steps proves the event occurred, ownership or compliance.</p>
        <label className="flex min-h-11 items-start gap-2.5 text-sm touch:items-center">
          <Checkbox className="mt-0.5 touch:mt-0" checked={submitToRegistry} onCheckedChange={(next) => setSubmitToRegistry(next === true)} />
          <span>Send the signed claim to the registry for storage</span>
        </label>
        {tab === 'retained' ? null : (
          <details className="group rounded-lg bg-well text-sm">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3.5 py-2.5 font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
              <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
              The event as it will be signed
            </summary>
            <pre className="overflow-x-auto px-3.5 pb-3 text-xs">{'event' in built ? JSON.stringify(built.event, null, 2) : built.problems.join('\n')}</pre>
          </details>
        )}
      </FormSection>
      {error == null ? null : (
        <ErrorNotice
          error={error}
          title={error instanceof ApiError && error.code.startsWith('authority-')
            ? 'This claim needs permission. Ask the operator to check your signing role for each item at the time of the event.'
            : 'The claim was refused'}
        />
      )}
      <div className="sticky bottom-0 z-10 flex min-h-16 flex-wrap items-center gap-3 py-2.5 before:absolute before:inset-y-0 before:left-1/2 before:-z-10 before:w-[200vw] before:-translate-x-1/2 before:border-t before:bg-[color-mix(in_oklab,var(--card)_92%,transparent)] before:shadow-[0_-6px_20px_rgb(10_15_30/0.06)] before:backdrop-blur-md">
        <Button type="submit" disabled={busy}>
          {busy ? 'Working' : 'Sign the claim'}
        </Button>
        {cancel}
      </div>
    </form>
  )
}

export function DeclareErrorDialog({ passportId, claim, onClose, onDone }: { passportId: string; claim: LifecycleClaimView; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState<'incorrect_data' | 'did_not_occur'>('incorrect_data')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const [result, setResult] = useState<LifecycleClaimView>()

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      setResult(await api.issueClaim(passportId, { correctionOf: claim.attestationId, reason }))
      onDone()
    } catch (cause) {
      setError(cause)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Declare the event in error</DialogTitle>
          <DialogDescription>A signed declaration records the correction and preserves the original event. Your role grant must cover every bound passport at the original event time. Correcting another issuer’s original also requires permission to declare its error.</DialogDescription>
        </DialogHeader>
        {result != null ? (
          <Outcome
            claim={result}
            footer={
              <DialogFooter>
                <Button onClick={onClose}>Done</Button>
              </DialogFooter>
            }
          />
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <p className="text-sm">
              Event <Mono>{claim.eventId}</Mono>
            </p>
            <Field label="Reason" htmlFor="declare-reason">
              <Select value={reason} onValueChange={(v) => setReason(v as 'incorrect_data' | 'did_not_occur')}>
                <SelectTrigger id="declare-reason" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="incorrect_data">The event's data is incorrect</SelectItem>
                  <SelectItem value="did_not_occur">The event did not occur</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {error == null ? null : <ErrorNotice error={error} title="The declaration was refused" />}
            <DialogFooter>
              <Button type="submit" disabled={busy}>
                {busy ? 'Working' : 'Sign the declaration'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
