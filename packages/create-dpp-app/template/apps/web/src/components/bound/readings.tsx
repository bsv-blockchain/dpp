// A passport under a profile held by a binding, as a reader sees it. Two
// checks are shown and they are kept apart. The public view is made by any
// reader from the public payload, and is a statement about that payload
// only. The authorised view is made for the holder, who can open the
// restricted part: the two parts are rejoined and checked whole. Whether
// the restricted part is the one the record commits to is a third thing,
// the protocol's owner-tier check, and has a line of its own.
import { useMemo, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ErrorNotice, Loading, Mono, Section } from '@/components/bits'
import { ViewBadge, ViewPanel } from '@/components/bound/pieces'
import { DocSection } from '@/components/doc'
import { ProductView } from '@/components/bound/structured-value'
import { api, type AuthorisedReading, type ProductReading, type Verification } from '@/lib/api'
import { describeProduct } from '@/lib/bound/display'
import { labelsOf } from '@/lib/bound/form-model'
import { sectorFormFor } from '@/lib/bound/forms'
import { isRecord, shortTxid } from '@/lib/format'
import { useLoad } from '@/lib/use-load'

/** The envelope of a payload under a binding, when the payload is one. */
export function boundPayload(payload: unknown): { profile: string; bindingDigest: string; notice?: string; product: Record<string, unknown> } | undefined {
  if (!isRecord(payload) || typeof payload.profile !== 'string' || typeof payload.profile_binding_sha256 !== 'string' || !isRecord(payload.product)) return undefined
  return { profile: `${payload.profile}@${String(payload.profile_version)}`, bindingDigest: payload.profile_binding_sha256, ...(typeof payload.notice === 'string' ? { notice: payload.notice } : {}), product: payload.product }
}

const labelsFor = (profile: string): Map<string, string> => {
  const form = sectorFormFor(profile)
  return form == null ? new Map() : labelsOf(form)
}

/** The check of the newest state's public payload, among the checks of every state. */
function PublicViewPanel({ verification }: { verification?: Verification }) {
  const tip = verification?.lineage.at(-1)?.txid
  const states = verification?.payloadChecks ?? []
  const check = states.find(state => state.txid === tip)?.publicView
  const earlier = states.filter(state => state.txid !== tip)
  const previous = earlier.length === 0 ? null : (
    <ul className="space-y-1 text-xs text-muted-foreground">
      {earlier.map(state => (
        <li key={state.txid} className="flex flex-wrap items-center gap-2">
          Earlier version <Mono>{shortTxid(state.txid)}</Mono> <ViewBadge status={state.publicView.status} />
        </li>
      ))}
    </ul>
  )
  if (check == null) {
    return (
      <div className="space-y-2 py-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Public view</h3>
          <ViewBadge status="not-checked" />
        </div>
        <p className="text-sm text-muted-foreground">No report was available for this version. You can still read the public details.</p>
        {previous}
      </div>
    )
  }
  return (
    <ViewPanel title="Public view of the latest version" check={check}>
      {previous}
    </ViewPanel>
  )
}

/** What any reader has: the public part of the document and the check of it. Nothing here speaks for the restricted part. */
export function PublicReading({ product, verification, as = 'h2', sheet = false }: { product: ProductReading; verification?: Verification; as?: 'h2' | 'h3'; /** Drawn as sections of a passport's document sheet. */ sheet?: boolean }) {
  const Frame = sheet ? DocSection : Section
  const labels = useMemo(() => labelsFor(product.profile), [product.profile])
  const properties = useMemo(() => describeProduct({ publicProduct: product.publicProduct, access: product.access }, labels), [product, labels])
  return (
    <>
      <Frame
        title="Public details"
        as={as}
        description="Only the public part of the product document is shown here."
      >
        <details>
          <summary>All public fields</summary>
          <ProductView properties={properties.filter(p => !['@context','@type','type','id','@id'].includes(p.key))} />
        </details>
        <details>
          <summary>Technical details</summary>
          <p className="text-sm">Profile <Mono>{product.profile}</Mono></p>
          <p className="text-sm">Binding digest <Mono>{product.bindingDigest}</Mono></p>
          <ProductView properties={properties.filter(p => ['@context','@type','type','id','@id'].includes(p.key))} />
        </details>
      </Frame>
      <Frame title="Product data checks" as={as}>
        <PublicViewPanel verification={verification} />
        <div className="space-y-2 py-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Authorised view of public and restricted details</h3>
            <ViewBadge status="not-checked" />
          </div>
          <p className="text-sm text-muted-foreground">This page checks public details only. It can’t tell you whether restricted details exist. The holder can request a separate check.</p>
        </div>
      </Frame>
    </>
  )
}

/**
 * What the holder has: the same public view, then the authorised view once
 * the restricted part is opened. A recipient opens it with the claim code
 * they accepted with.
 */
export function HolderReading({ passportId, payload, needsClaimCode }: { passportId: string; payload: NonNullable<ReturnType<typeof boundPayload>>; needsClaimCode: boolean }) {
  const verification = useLoad(() => api.verify(passportId), [passportId, payload.bindingDigest, JSON.stringify(payload.product)])
  const [claimCode, setClaimCode] = useState('')
  const [asked, setAsked] = useState(!needsClaimCode)
  const authorised = useLoad<AuthorisedReading | undefined>(() => (asked ? api.authorisedView(passportId, needsClaimCode ? claimCode : undefined) : Promise.resolve(undefined)), [passportId, asked, JSON.stringify(payload.product)])
  const labels = useMemo(() => labelsFor(payload.profile), [payload.profile])
  const access = authorised.data?.access ?? verification.data?.product?.access
  const properties = useMemo(() => describeProduct({ publicProduct: payload.product, restrictedProduct: authorised.data?.restrictedProduct, access }, labels), [payload.product, authorised.data, access, labels])

  function open(event: FormEvent) {
    event.preventDefault()
    if (asked) authorised.reload()
    else setAsked(true)
  }

  return (
    <>
      <Section title="Product">
        <p className="text-sm text-muted-foreground">
          The product document under <Mono>{payload.profile}</Mono>. Anyone can read the public details. Restricted information is encrypted{authorised.data?.restrictedProduct == null ? ' and is shown once it is opened below' : ' and was opened for you'}.
        </p>
        <ProductView properties={properties} />
      </Section>
      <Section title="Product data checks">
        {verification.loading ? <Loading what="Reading the public view" /> : verification.error != null ? <ErrorNotice error={verification.error} title="The public view could not be read" /> : <PublicViewPanel verification={verification.data} />}
        {needsClaimCode ? (
          <form onSubmit={open} className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input type="password" value={claimCode} onChange={(e) => setClaimCode(e.target.value)} placeholder="Claim code" aria-label="Claim code" required autoComplete="off" spellCheck={false} className="sm:w-64" />
            <Button type="submit" variant="outline">
              Open the restricted part
            </Button>
          </form>
        ) : null}
        {!asked ? (
          <p className="text-sm text-muted-foreground">The authorised view is not checked until the restricted part is opened with the claim code.</p>
        ) : authorised.loading ? (
          <Loading what="Opening the restricted part" />
        ) : authorised.error != null || authorised.data == null ? (
          <ErrorNotice error={authorised.error ?? new Error('no answer')} title="The authorised view could not be read" />
        ) : (
          <>
            <div className="space-y-2 py-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Owner-tier check against the stored record</h3>
                <ViewBadge status={authorised.data.ownerTier.status} />
              </div>
              <p className="text-sm text-muted-foreground">{authorised.data.ownerTier.detail}</p>
            </div>
            <ViewPanel title="Authorised view of public and restricted details" check={authorised.data.authorisedView} />
          </>
        )}
      </Section>
    </>
  )
}
