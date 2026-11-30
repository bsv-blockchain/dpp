import { Link, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Section } from '@/components/bits'
import { DevNote, ReadMore } from '@/components/guide'
import { Page } from '@/components/page'
import { ReadPassport } from '@/components/read-passport'
import { VerifyForm } from '@/components/verify-form'

export function Verify() {
  const [params, setParams] = useSearchParams()
  const current = params.get('passportId') ?? ''

  return (
    <Page width="form" overlap title="Verify a passport" description="Enter a passport's identifier to read it and check it. The report is one answer per check; there is no overall score.">
      {/* The page's one input, lifted off the band and the canvas alike. */}
      <div className="max-w-reading rounded-card border bg-card p-4 shadow-elevation-2 sm:p-6">
        <VerifyForm key={current} initial={current} onVerify={(passportId) => setParams({ passportId })} />
      </div>
      {current === '' ? (
        <div className="max-w-reading space-y-6">
          <Section title="Where to find the identifier" description="It is the web address inside the QR code, often printed beside it.">
            <div className="overflow-x-auto rounded-card border bg-card p-4 shadow-elevation-1">
              <p className="flex min-w-max items-end gap-1 font-mono text-[0.8125rem]">
                {[
                  ['https://brand.example', 'the brand'],
                  ['/01/09520000000011', 'the product'],
                  ['/21/SERIAL-001', 'this item'],
                ].map(([part, what]) => (
                  <span key={part} className="flex flex-col gap-1">
                    <span className="rounded-md bg-well px-2 py-1">{part}</span>
                    <span className="px-2 font-sans text-[0.6875rem] text-muted-foreground">{what}</span>
                  </span>
                ))}
              </p>
            </div>
          </Section>
        </div>
      ) : (
        <ReadPassport
          key={current}
          passportId={current}
          manageLink
          publicLink
          wayBack={
            <Button asChild variant="outline" size="sm">
              <Link to="/verify">Verify another identifier</Link>
            </Button>
          }
        />
      )}
      <ReadMore refs={['standard', 'digitalLink']} className="max-w-reading" />
      <DevNote
        title="What Verify does"
        flow={[['Identifier', 'you paste it'], ['Index', 'has the history'], ['Reader', 'runs the checks'], ['Report', 'one answer each']]}
        summary="The reader trusts nothing this platform says about itself. It works for another platform's passports too."
        routes={['GET /api/verify?passportId=']}
        files={[['apps/api/src/reader.ts', 'The reader']]}
        refs={['api', 'identifiers']}
        className="max-w-reading"
      />
    </Page>
  )
}
