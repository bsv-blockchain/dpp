// Declaring one of this application's lifecycle claims in error, in a dialog.
// The claim it corrects stays as it was signed. Signing one is claim-form.tsx.
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ErrorNotice, Field, Mono } from '@/components/bits'
import { Outcome } from '@/components/claim-form'
import { api } from '@/lib/api'
import type { LifecycleClaimView } from '@/lib/lifecycle'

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
              <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                Sign the declaration
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
