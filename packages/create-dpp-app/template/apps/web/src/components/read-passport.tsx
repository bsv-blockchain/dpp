import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { IdentifierCode } from '@/components/identifier-code'
import { Button } from '@/components/ui/button'
import { Loading } from '@/components/bits'
import { useDocumentTitle } from '@/components/page'
import { PassportReading, readingTitleOf } from '@/components/reading'
import { api, isNotFound } from '@/lib/api'
import { useAccount } from '@/lib/session'
import { useLoad } from '@/lib/use-load'

interface ReadPassportProps {
  passportId: string
  showCode?: boolean
  manageLink?: boolean
  publicLink?: boolean
  heading?: 'h1' | 'h2'
  wayBack?: ReactNode
  /** The page about the product this item is one of. */
  productPath?: string
}

// Remount all three independent reads together on navigation, even before
// effects run. A retry keeps the other two results on screen.
export function ReadPassport(props: ReadPassportProps) {
  return <Reading key={props.passportId} {...props} />
}

function Reading({ passportId, showCode, manageLink, publicLink, heading = 'h2', wayBack, productPath }: ReadPassportProps) {
  const account = useAccount()
  const matching = <T extends { passportId: string }>(result: T) => {
    if (result.passportId !== passportId) throw new Error('The service returned a different identifier.')
    return result
  }
  const verification = useLoad(() => api.verify(passportId).then(matching), [passportId])
  const journal = useLoad(() => api.passport(passportId).then(matching), [passportId])
  const claims = useLoad(() => api.passportClaims(passportId).then(matching), [passportId])
  const brandId = journal.data?.brandId
  const eligible = Boolean(manageLink && account.signedIn && brandId)
  const membership = useLoad(async () => eligible && (await api.brands()).some((brand) => brand.id === brandId), [eligible, brandId, account.email])
  const read = { verification: verification.data, journal: journal.data }
  useDocumentTitle(heading === 'h1' ? readingTitleOf(passportId, read) : false)

  if (!journal.data && !verification.data && journal.loading && verification.loading) return <Loading what="Reading the passport" />
  const incomplete = claims.data && (claims.data.discovery.index !== 'asked' || claims.data.discovery.relatedClaims === 'incomplete')
  const sources = [
    {
      name: 'checks',
      result: verification,
      problem: 'Checks unavailable. Check the address against the item label or try again. This does not tell us whether the passport exists.',
    },
    {
      name: 'journal',
      result: journal,
      problem: isNotFound(journal.error) ? 'This service has no local journal entry for that identifier.' : 'The local history couldn’t be read.',
    },
    { name: 'claims', result: claims, problem: incomplete ? 'Some signed claims may be missing.' : 'The list of signed claims is unavailable.', incomplete },
  ]
  const notices = (
    <div role="status" className="space-y-2 text-sm empty:hidden">
      {sources.map(({ name, result, problem, incomplete }) =>
        result.loading ? (
          <p key={name}>Reading {name}…</p>
        ) : result.error || incomplete ? (
          <div key={name} className="flex flex-wrap items-center justify-between gap-2 border-l-2 border-caution-border bg-caution-surface px-3 py-1">
            <p className="min-w-[min(100%,14rem)] flex-1">{problem}</p>
            <Button variant="outline" size="sm" onClick={result.reload}>
              Retry {name}
            </Button>
          </div>
        ) : null
      )}
      {!journal.data && !verification.data && (wayBack || productPath) && (
        <div className="flex flex-wrap gap-2 pt-2">
          {wayBack}
          {productPath && <Button asChild variant="outline" size="sm"><Link to={productPath}>View product</Link></Button>}
        </div>
      )}
    </div>
  )
  if (!journal.data && !verification.data?.lineage.length && !journal.loading && !verification.loading) {
    const Heading = heading
    return <section className="space-y-4"><Heading className={heading === 'h1' ? 'type-title' : 'type-section'}>Passport unavailable</Heading>{notices}</section>
  }
  return (
    <PassportReading
      {...read}
      passportId={passportId}
      heading={heading}
      claims={claims.data}
      notices={notices}
      code={showCode && journal.data?.states.some(state => state.op === 'ISSUE' && (state.network === 'accepted' || state.network === 'dry-run')) ? <IdentifierCode identifier={passportId} /> : undefined}
      verifyError={verification.error}
      manageLink={eligible && !membership.loading && !membership.error && membership.data}
      publicLink={publicLink}
      productPath={productPath}
    />
  )
}
