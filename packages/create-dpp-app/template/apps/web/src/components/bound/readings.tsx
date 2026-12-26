// A passport under a profile held by a binding, as a reader sees it. Two
// checks are shown and they are kept apart. The public view is made by any
// reader from the public payload, and is a statement about that payload
// only. The authorised view is made for the holder, who can open the
// restricted part: the two parts are rejoined and checked whole. Whether
// the restricted part is the one the record commits to is a third thing,
// the protocol's owner-tier check, and has a line of its own.
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Copyable, ErrorNotice, Loading, Mono, Section } from '@/components/bits'
import { ViewBadge, ViewFindings } from '@/components/bound/pieces'
import { StructuredValue } from '@/components/bound/structured-value'
import { DocSection } from '@/components/doc'
import { Fold, FoldList, useFolds } from '@/components/fold'
import { FieldSections, TechnicalDetails, type RecordField } from '@/components/record-details'
import { api, type AuthorisedReading, type ProductReading, type Verification, type ViewStatus } from '@/lib/api'
import { describeProduct, type ShownProperty } from '@/lib/bound/display'
import { isRecord, shortKey, shortTxid } from '@/lib/format'
import { TECHNICAL_KEYS, isWide, sectorGroups, sectorLabels } from '@/lib/record'
import { useLoad } from '@/lib/use-load'

/** The envelope of a payload under a binding, when the payload is one. */
export function boundPayload(payload: unknown): { profile: string; bindingDigest: string; notice?: string; product: Record<string, unknown> } | undefined {
  if (!isRecord(payload) || typeof payload.profile !== 'string' || typeof payload.profile_binding_sha256 !== 'string' || !isRecord(payload.product)) return undefined
  return { profile: `${payload.profile}@${String(payload.profile_version)}`, bindingDigest: payload.profile_binding_sha256, ...(typeof payload.notice === 'string' ? { notice: payload.notice } : {}), product: payload.product }
}

/** The properties a person reads, without the ones that only identify the document to a machine. */
const readable = (properties: ShownProperty[], tier: ShownProperty['tier'], document: Record<string, unknown>): RecordField[] =>
  properties.filter((property) => property.tier === tier && !TECHNICAL_KEYS.has(property.key)).map((property) => ({ key: property.key, label: property.label, disclosed: property.disclosed, wide: isWide(document[property.key]), value: <StructuredValue shown={property.value} /> }))

/** The facts about a document that only its contexts, types and digests give. */
const documentFacts = (properties: ShownProperty[], bindingDigest: string): Array<[ReactNode, ReactNode]> => [
  ['Binding digest', <Copyable key="binding" text={bindingDigest} label="Copy the binding digest">{shortKey(bindingDigest)}</Copyable>],
  ...properties
    .filter((property) => ['@context', 'type', '@type', 'oec:granularityLevel'].includes(property.key))
    .map((property): [ReactNode, ReactNode] => [
      property.label,
      <Mono key={property.key} className="whitespace-pre-line">
        {(property.value.kind === 'list' ? property.value.items : [property.value]).map((item) => (item.kind === 'link' ? item.href : item.kind === 'text' ? item.text : JSON.stringify(item))).join('\n')}
      </Mono>,
    ]),
]

interface CheckRow {
  id: string
  title: string
  status: ViewStatus
  cause?: string
  body: ReactNode
}

/** Each check on a row of its own with its answer. One that failed is always open. */
function CheckRows({ rows, flat, as }: { rows: CheckRow[]; flat?: boolean; as: 'h3' | 'h4' }) {
  const folds = useFolds(rows.map((row) => row.id))
  return (
    <FoldList flat={flat}>
      {rows.map((row) => (
        <Fold
          key={row.id}
          as={as}
          title={row.title}
          locked={row.status === 'fail'}
          open={folds.isOpen(row.id)}
          onOpenChange={(open) => folds.set(row.id, open)}
          aside={
            <span className="flex items-center gap-2">
              <ViewBadge status={row.status} />
              {row.cause == null ? null : <Mono className="text-muted-foreground">{row.cause}</Mono>}
            </span>
          }
        >
          <div className="space-y-3 text-sm">{row.body}</div>
        </Fold>
      ))}
    </FoldList>
  )
}

/** The check of the newest state's public payload, among the checks of every state. */
function publicRow(verification?: Verification): CheckRow {
  const tip = verification?.lineage.at(-1)?.txid
  const states = verification?.payloadChecks ?? []
  const check = states.find((state) => state.txid === tip)?.publicView
  const earlier = states.filter((state) => state.txid !== tip)
  const previous =
    earlier.length === 0 ? null : (
      <ul className="space-y-1 text-xs text-muted-foreground">
        {earlier.map((state) => (
          <li key={state.txid} className="flex flex-wrap items-center gap-2">
            Earlier version <Mono>{shortTxid(state.txid)}</Mono> <ViewBadge status={state.publicView.status} />
          </li>
        ))}
      </ul>
    )
  return {
    id: 'public',
    title: 'Public details of the latest version',
    status: check?.status ?? 'not-checked',
    cause: check?.cause,
    body: (
      <>
        <p className="text-muted-foreground">{check?.summary ?? 'No report was available for this version. You can still read the public details.'}</p>
        {previous}
        {check == null ? null : <ViewFindings check={check} />}
      </>
    ),
  }
}

/** What any reader has: the public part of the document and the check of it. Nothing here speaks for the restricted part. */
export function PublicReading({ product, verification, as = 'h2' }: { product: ProductReading; verification?: Verification; as?: 'h2' | 'h3' }) {
  const labels = useMemo(() => sectorLabels(product.profile), [product.profile])
  const properties = useMemo(() => describeProduct({ publicProduct: product.publicProduct, access: product.access }, labels), [product, labels])
  const sub = as === 'h2' ? 'h3' : 'h4'
  return (
    <>
      <FieldSections sheet as={as} title="Public details" description="Only the public part of the product data is shown here." fields={readable(properties, 'public', product.publicProduct)} groups={sectorGroups(product.profile)} />
      <DocSection title="Product data checks" as={as}>
        <CheckRows
          flat
          as={sub}
          rows={[
            publicRow(verification),
            {
              id: 'authorised',
              title: 'Public and restricted details together',
              status: 'not-checked',
              body: <p className="text-muted-foreground">This page checks public details only. It can’t tell you whether restricted details exist. The holder can request a separate check.</p>,
            },
          ]}
        />
      </DocSection>
      <DocSection title="About the record" as={as}>
        <TechnicalDetails
          flat
          as={sub}
          summary="Profile, contexts, field codes and exact values"
          facts={[['Profile', <Mono key="profile">{product.profile}</Mono>], ...documentFacts(properties, product.bindingDigest)]}
          codes={properties}
          exact={[{ title: 'Exact public values', value: product.publicProduct }]}
        />
      </DocSection>
    </>
  )
}

/**
 * What the holder has: the public details, the restricted ones once they
 * are opened, and the check of each. A recipient opens them with the claim
 * code they accepted with. `facts` are the page's own about the passport.
 */
export function HolderReading({ passportId, payload, needsClaimCode, facts }: { passportId: string; payload: NonNullable<ReturnType<typeof boundPayload>>; needsClaimCode: boolean; facts: Array<[ReactNode, ReactNode]> }) {
  const verification = useLoad(() => api.verify(passportId), [passportId, payload.bindingDigest, JSON.stringify(payload.product)])
  const [claimCode, setClaimCode] = useState('')
  const [asked, setAsked] = useState(!needsClaimCode)
  const authorised = useLoad<AuthorisedReading | undefined>(() => (asked ? api.authorisedView(passportId, needsClaimCode ? claimCode : undefined) : Promise.resolve(undefined)), [passportId, asked, JSON.stringify(payload.product)])
  const labels = useMemo(() => sectorLabels(payload.profile), [payload.profile])
  const groups = useMemo(() => sectorGroups(payload.profile), [payload.profile])
  const access = authorised.data?.access ?? verification.data?.product?.access
  const opened = authorised.data?.restrictedProduct
  const properties = useMemo(() => describeProduct({ publicProduct: payload.product, restrictedProduct: opened, access }, labels), [payload.product, opened, access, labels])
  const restricted = readable(properties, 'restricted', opened ?? {})

  function open(event: FormEvent) {
    event.preventDefault()
    if (asked) authorised.reload()
    else setAsked(true)
  }

  return (
    <>
      <FieldSections openFirst title="Public details" description="Anyone with the passport link can read these." fields={readable(properties, 'public', payload.product)} groups={groups} />
      {restricted.length > 0 ? (
        <FieldSections title="Restricted details" description="Encrypted for the holder and opened here for you. They are not on the public page." fields={restricted} groups={groups} />
      ) : (
        <Section title="Restricted details">
          {!asked || (needsClaimCode && authorised.error != null) ? (
            <form onSubmit={open} className="space-y-3 rounded-card border bg-card p-4 shadow-elevation-1 sm:p-5">
              <p className="text-sm text-muted-foreground">These are encrypted for the holder. Enter the claim code they accepted with to read them.</p>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Input type="password" value={claimCode} onChange={(e) => setClaimCode(e.target.value)} placeholder="Claim code" aria-label="Claim code" required autoComplete="off" spellCheck={false} className="sm:w-64" />
                <Button type="submit" variant="outline">
                  Open restricted details
                </Button>
              </div>
              {authorised.error == null ? null : <ErrorNotice error={authorised.error} title="The restricted details could not be opened" />}
            </form>
          ) : authorised.loading ? (
            <Loading what="Opening the restricted details" />
          ) : authorised.error != null ? (
            <ErrorNotice
              error={authorised.error}
              title="The restricted details could not be opened"
              action={
                <Button variant="outline" size="sm" onClick={authorised.reload}>
                  Try again
                </Button>
              }
            />
          ) : (
            <p className="text-sm text-muted-foreground">{authorised.data?.ownerTier.status === 'pass' ? 'This version has none.' : 'None could be read for this version. The checks below say why.'}</p>
          )}
        </Section>
      )}
      <Section title="Product data checks">
        {verification.loading ? (
          <Loading what="Reading the checks" />
        ) : (
          <>
            {verification.error == null ? null : <ErrorNotice error={verification.error} title="The public details could not be checked" />}
            <CheckRows
              as="h3"
              rows={[
                ...(verification.error == null ? [publicRow(verification.data)] : []),
                {
                  id: 'owner',
                  title: 'Restricted details match the record',
                  status: authorised.data?.ownerTier.status ?? 'not-checked',
                  body: <p className="text-muted-foreground">{authorised.data?.ownerTier.detail ?? 'Not checked until the restricted details are opened.'}</p>,
                },
                {
                  id: 'authorised',
                  title: 'Public and restricted details together',
                  status: authorised.data?.authorisedView.status ?? 'not-checked',
                  cause: authorised.data?.authorisedView.cause,
                  body: (
                    <>
                      <p className="text-muted-foreground">{authorised.data?.authorisedView.summary ?? 'Not checked until the restricted details are opened.'}</p>
                      {authorised.data == null ? null : <ViewFindings check={authorised.data.authorisedView} />}
                    </>
                  ),
                },
              ]}
            />
          </>
        )}
      </Section>
      <TechnicalDetails
        summary="Passport link, profile, holder’s key, contexts, field codes and exact values"
        facts={[...facts, ...documentFacts(properties, payload.bindingDigest)]}
        codes={properties}
        exact={[{ title: 'Exact public values', value: payload.product }, ...(opened == null ? [] : [{ title: 'Exact restricted values', value: opened }])]}
      />
    </>
  )
}
