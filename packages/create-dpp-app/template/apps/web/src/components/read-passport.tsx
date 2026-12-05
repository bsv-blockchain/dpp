// Read one passport the way the public page and the verify page do: the
// reader's report from the index, this platform's journal when it has the
// passport, and the claims. A journal 404 is not a failure: the passport may
// be another platform's, and the report still stands on its own.
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { ErrorNotice, Loading, Mono } from '@/components/bits'
import { useDocumentTitle } from '@/components/page'
import { PassportReading, readingTitleOf } from '@/components/reading'
import { api, isNotFound, type PassportView, type Verification } from '@/lib/api'
import type { PassportClaimsReading } from '@/lib/lifecycle'
import { useLoad } from '@/lib/use-load'

interface Read {
  verification?: Verification
  verifyError?: unknown
  journal?: PassportView
  claims?: PassportClaimsReading
}

const unlessNotFound =
  <T,>(fallback: T) =>
  (cause: unknown): T => {
    if (isNotFound(cause)) return fallback
    throw cause
  }

async function read(passportId: string): Promise<Read> {
  const [verification, journal, claims] = await Promise.all([
    api.verify(passportId).then(
      (value): { ok: true; value: Verification } => ({ ok: true, value }),
      (error: unknown): { ok: false; error: unknown } => ({ ok: false, error })
    ),
    api.passport(passportId).catch(unlessNotFound<PassportView | undefined>(undefined)),
    api.passportClaims(passportId).catch(unlessNotFound<PassportClaimsReading | undefined>(undefined)),
  ])
  return {
    verification: verification.ok ? verification.value : undefined,
    verifyError: verification.ok ? undefined : verification.error,
    journal,
    claims,
  }
}

interface ReadPassportProps {
  passportId: string
  manageLink?: boolean
  publicLink?: boolean
  /** `h1` when the reading is the whole page, and then it names the browser tab too. `h2` under a page's own heading. */
  heading?: 'h1' | 'h2'
  /** Where a reader goes when nothing was found. */
  wayBack?: ReactNode
}

export function ReadPassport({ passportId, manageLink, publicLink, heading: Heading = 'h2', wayBack }: ReadPassportProps) {
  const result = useLoad(() => read(passportId), [passportId])
  const found = result.data != null && (result.data.verification != null || result.data.journal != null)
  useDocumentTitle(Heading !== 'h1' ? false : found && result.data != null ? readingTitleOf(passportId, result.data) : 'Passport')

  if (result.loading) return <Loading what="Reading the passport" />
  // A reading that failed still gives the page its heading.
  const headingClass = Heading === 'h1' ? 'type-title' : 'text-xl leading-7 font-semibold tracking-tight'
  if (result.error != null || result.data == null) {
    return (
      <div className="space-y-4">
        <Heading className={headingClass}>The passport could not be read</Heading>
        <ErrorNotice
          error={result.error ?? new Error('nothing was read')}
          title="Reading it failed"
          action={
            <>
              <Button variant="outline" size="sm" onClick={result.reload}>
                Try again
              </Button>
              {wayBack}
            </>
          }
        />
      </div>
    )
  }
  const { verification, verifyError, journal, claims } = result.data
  if (verification == null && journal == null) {
    return (
      <div className="space-y-4">
        <Heading className={headingClass}>No passport was found</Heading>
        <p className="text-muted-foreground">
          Nothing is recorded for <Mono className="text-[0.8125rem]">{passportId}</Mono>. Check the identifier against the one printed on the product: it ends with the item's serial.
        </p>
        <ErrorNotice error={verifyError} title="What the reader said" action={wayBack} />
      </div>
    )
  }
  return <PassportReading passportId={passportId} verification={verification} verifyError={verifyError} journal={journal} claims={claims} manageLink={manageLink} publicLink={publicLink} heading={Heading} />
}
