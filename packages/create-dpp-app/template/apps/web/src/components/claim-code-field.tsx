// The claim code a recipient acts with. A passport that was handed on is held
// by a recipient, and every action on it needs the code they accepted with.
import { Input } from '@/components/ui/input'
import { Field } from '@/components/bits'

export function ClaimCodeField({ value, onChange, disabled = false }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  return (
    <Field label="Claim code" htmlFor="claimCode" required help="Enter the private code used to accept the transfer. It authorises the operator to act.">
      <Input id="claimCode" type="password" aria-describedby="claimCode-help" disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} required autoComplete="off" autoCapitalize="none" spellCheck={false} />
    </Field>
  )
}
