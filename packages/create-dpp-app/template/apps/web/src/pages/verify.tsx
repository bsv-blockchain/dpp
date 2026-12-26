import { Link, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Building2, Barcode, Tag } from 'lucide-react'
import { ProductArt } from '@/components/product-art'
import { Notice } from '@/components/bits'
import { DevNote } from '@/components/developer'
import { ReadMore } from '@/components/guide'
import { Page } from '@/components/page'
import { ReadPassport } from '@/components/read-passport'
import { VerifyForm } from '@/components/verify-form'

export function Verify() {
  const [params, setParams] = useSearchParams()
  const current = params.get('passportId') ?? ''

  return (
    <Page
      width={current ? 'form' : 'reading'}
      overlap
      title="Verify a passport"
      description={<span className="block max-w-[28rem]">Read the item’s public details and check the evidence behind them. This won’t change the passport.</span>}
      art={!current && (
        <div aria-hidden className="absolute top-5 right-6 hidden w-40 md:block">
          <ProductArt kind="general" />
          <svg viewBox="0 0 160 124" className="absolute inset-0 text-primary" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M6 26V12Q6 6 12 6H26M134 6H148Q154 6 154 12V26M154 98V112Q154 118 148 118H134M26 118H12Q6 118 6 112V98" />
          </svg>
        </div>
      )}
    >
      {/* The page's one input, lifted off the band and the canvas alike. */}
      <div className="rounded-sheet border bg-card p-5 shadow-elevation-2 sm:p-7">
        <VerifyForm key={current} initial={current} onVerify={(passportId) => setParams({ passportId })} />
      </div>
      {current === '' ? (
        <section className="space-y-4">
          <h2 className="type-section">What to look for on the label</h2>
          <p className="text-sm text-muted-foreground">An item’s address has three parts. This example shows how they fit together.</p>
          <dl className="divide-y border-y">
            {([
              [Building2, 'Issuer’s website', 'https://brand.example'],
              [Barcode, 'Global Trade Item Number (GTIN)', '/01/09520000000011'],
              [Tag, 'Item serial number', '/21/SERIAL-001'],
            ] as const).map(([Icon, label, part]) => (
              <div key={part} className="grid items-center gap-x-4 gap-y-1 py-3.5 sm:grid-cols-2">
                <dt className="flex items-center gap-3 text-sm font-medium">
                  <Icon className="size-5 shrink-0 text-primary" aria-hidden /> {label}
                </dt>
                <dd className="pl-8 font-mono text-sm text-muted-foreground sm:pl-0">{part}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : /^https?:\/\/[^/]+\/01\/\d{14}\/?$/.test(current) ? (
        <Notice title="This address identifies a product type">
          <p>To check one item, paste its full address, including /21/ and the serial from its label.</p>
        </Notice>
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
        page="apps/web/src/pages/verify.tsx"
        title="What Verify does"
        flow={[['Identifier', 'is pasted here'], ['Index', 'has the history'], ['Reader', 'runs the checks'], ['Report', 'gives one answer for each']]}
        summary="The reader trusts nothing this platform says about itself. It works for another platform's passports too."
        routes={['GET /api/verify?passportId=']}
        files={[['apps/api/src/reader.ts', 'The reader']]}
        refs={['api', 'identifiers']}
      />
    </Page>
  )
}
