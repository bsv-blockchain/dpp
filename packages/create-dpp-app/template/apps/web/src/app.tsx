// The routes. A label's QR code carries the identifier, whose own path,
// /01/<gtin>/21/<serial>, the API answers as a resolver: it redirects a
// browser to the public passport page under /passport, at the same path.
import { Link, Route, Routes } from 'react-router'
import { Button } from '@/components/ui/button'
import { Layout } from '@/components/layout'
import { Page } from '@/components/page'
import { Accept } from '@/pages/accept'
import { Brand } from '@/pages/brand'
import { Brands } from '@/pages/brands'
import { Events } from '@/pages/events'
import { Home } from '@/pages/home'
import { NewPassport } from '@/pages/new-passport'
import { Operations } from '@/pages/operations'
import { Passport } from '@/pages/passport'
import { PassportClaim } from '@/pages/passport-claim'
import { PassportUpdate } from '@/pages/passport-update'
import { PublicPassport, PublicProduct } from '@/pages/public-passport'
import { SignIn } from '@/pages/sign-in'
import { Verify } from '@/pages/verify'
import { Wallet } from '@/pages/wallet'

function NotFound() {
  return (
    <Page width="reading" title="Page not found" description="There is no page at this address. It may have been typed wrong, or the link may be out of date.">
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link to="/">Go to the home page</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/verify">Verify a passport</Link>
        </Button>
      </div>
    </Page>
  )
}

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="sign-in" element={<SignIn mode="sign-in" />} />
        <Route path="sign-up" element={<SignIn mode="sign-up" />} />
        <Route path="brands" element={<Brands />} />
        <Route path="brands/:brandId" element={<Brand />} />
        <Route path="brands/:brandId/new" element={<NewPassport />} />
        <Route path="passports/:ref" element={<Passport />} />
        <Route path="passports/:ref/update" element={<PassportUpdate />} />
        <Route path="passports/:ref/claim" element={<PassportClaim />} />
        <Route path="passport/01/:gtin/21/:serial" element={<PublicPassport />} />
        <Route path="passport/01/:gtin" element={<PublicProduct />} />
        <Route path="verify" element={<Verify />} />
        <Route path="accept/:requestId" element={<Accept />} />
        <Route path="events" element={<Events />} />
        <Route path="operations" element={<Operations />} />
        <Route path="wallet" element={<Wallet />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}
