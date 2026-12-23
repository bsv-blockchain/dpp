// The one input a reader needs to verify a passport: its identifier. It is
// used on the Verify page, on Home for a visitor and on a product's page, and
// always leads to the Verify page's report.
import { useId, useState, type FormEvent } from 'react'
import { cn } from 'cn'
import { ScanLine } from 'lucide-react'
import { useNavigate } from 'react-router'
import { linkClass } from '@/components/bits'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useHealth } from '@/lib/session'

/** Where the Verify page shows the report for an identifier. */
export const verifyPathOf = (passportId: string): string => `/verify?passportId=${encodeURIComponent(passportId)}`

export function VerifyForm({ initial = '', onVerify, className }: { initial?: string; /** Called with the identifier; without it the form goes to the Verify page. */ onVerify?: (passportId: string) => void; className?: string }) {
  const [input, setInput] = useState(initial)
  const { health } = useHealth()
  const navigate = useNavigate()
  const id = useId()

  function submit(event: FormEvent) {
    event.preventDefault()
    const passportId = input.trim()
    if (passportId === '') return
    if (onVerify != null) onVerify(passportId)
    else void navigate(verifyPathOf(passportId))
  }

  return (
    <form onSubmit={submit} className={cn('space-y-1.5', className)}>
      <Label htmlFor={id} className="text-sm leading-5 font-semibold">
        Passport identifier
      </Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input id={id} className="font-mono md:text-[0.875rem]" value={input} onChange={(e) => setInput(e.target.value)} placeholder="https://" aria-describedby={`${id}-help`} pattern=".*\S.*" required spellCheck={false} autoCapitalize="none" autoCorrect="off" inputMode="url" />
        <Button type="submit" className="h-10 shrink-0">
          <ScanLine aria-hidden />
          Verify
        </Button>
      </div>
      <p id={`${id}-help`} className="pt-1 type-meta text-muted-foreground">
        Paste the full web address from the label or QR code, including the item’s serial number.
      </p>
      {health?.oneColorPreview ? (
        <p className="type-meta pt-2 text-muted-foreground">
          <a href="/api/one-color" className={linkClass}>Explore 1Color sample passports</a> to follow a test transfer and save an offline copy. No wallet required.
        </p>
      ) : null}
    </form>
  )
}
