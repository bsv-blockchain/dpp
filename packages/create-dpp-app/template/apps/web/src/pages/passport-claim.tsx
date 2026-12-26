// Signing an EPCIS lifecycle claim for one passport, on a page of its own.
import { Link, useParams } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ErrorNotice, Loading, Notice } from '@/components/bits'
import { CLAIM_DESCRIPTION, ClaimForm } from '@/components/claim-form'
import { DevNote } from '@/components/developer'
import { RequireAccount } from '@/components/layout'
import { Page } from '@/components/page'
import { passportPathOf, usePassportCrumbs } from '@/components/passport-crumbs'
import { api } from '@/lib/api'
import { useOpensBrand } from '@/lib/brands'
import { passportIdFromRef } from '@/lib/format'
import { useLoad } from '@/lib/use-load'

const TITLE = 'Sign a claim'

export function PassportClaim() {
  return (
    <RequireAccount>
      <PassportClaimPage />
    </RequireAccount>
  )
}

function PassportClaimPage() {
  const { ref = '' } = useParams()
  const passportId = passportIdFromRef(ref)
  const passport = useLoad(() => api.passport(passportId), [passportId])
  const crumbs = usePassportCrumbs(passportId, passport.data, TITLE)
  useOpensBrand(passport.data?.brandId)
  const back = passportPathOf(passportId, 'claims')
  const backButton = (
    <Button asChild variant="outline" size="sm">
      <Link to={back}>Back to the passport</Link>
    </Button>
  )

  if (passport.loading) {
    return (
      <Page width="form" crumbs={crumbs} title={TITLE}>
        <Loading what="Loading the passport" />
      </Page>
    )
  }
  if (passport.error != null || passport.data == null) {
    return (
      <Page width="form" crumbs={crumbs} title={TITLE}>
        <ErrorNotice error={passport.error ?? new Error('no answer')} title="This passport could not be loaded" action={backButton} />
      </Page>
    )
  }
  if (passport.data.profileRetired != null) {
    return (
      <Page width="form" crumbs={crumbs} title={TITLE}>
        <Notice title="No claim can be signed for this passport" action={backButton}>
          <p>Its profile, {passport.data.profile}, is retired, so no further claim is made for it.</p>
        </Notice>
      </Page>
    )
  }

  return (
    <Page width="form" crumbs={crumbs} title={TITLE} description={CLAIM_DESCRIPTION}>
      <ClaimForm
        passportId={passportId}
        onSigned={() => toast.success('Claim signed')}
        after={
          <Button asChild>
            <Link to={back}>Back to the passport</Link>
          </Button>
        }
        cancel={
          <Button asChild variant="ghost">
            <Link to={back}>Cancel</Link>
          </Button>
        }
      />
      <DevNote
        page="apps/web/src/pages/passport-claim.tsx"
        title="A fresh server refuses every claim"
        flow={[['Grant file', 'is written by the operator'], ['This form', 'describes one EPCIS event'], ['API', 'checks the grant'], ['Claim', 'is signed']]}
        summary="No grant file means authority-unavailable. The README has a script that prints one grant."
        settings={['LIFECYCLE_AUTHORITY_GRANTS_FILE']}
        routes={['POST /api/passports/:ref/claims']}
        refs={['claims', 'epcis']}
      />
    </Page>
  )
}
