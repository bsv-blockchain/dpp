// The routes. A label's QR code carries the identifier, whose own path,
// /01/<gtin>/21/<serial>, the API answers as a resolver: it redirects a
// browser to the public passport page under /passport, at the same path.
import { lazy, type ReactNode } from 'react'
import { Link, Route, Routes } from 'react-router'
import { Button } from '@/components/ui/button'
import { Loading } from '@/components/bits'
import { OpenBrand } from '@/components/brand-switcher'
import { Layout } from '@/components/layout'
import { Page } from '@/components/page'
import { useIsDeveloper } from '@/lib/developer'
import { useHealth } from '@/lib/session'
import { PublicPassport, PublicProduct, PublicLot } from '@/pages/public-passport'

const Accept = lazy(() => import('@/pages/accept').then(module => ({ default: module.Accept })))
const Brands = lazy(() => import('@/pages/brands').then(module => ({ default: module.Brands })))
const Events = lazy(() => import('@/pages/events').then(module => ({ default: module.Events })))
const Home = lazy(() => import('@/pages/home').then(module => ({ default: module.Home })))
const NewPassport = lazy(() => import('@/pages/new-passport').then(module => ({ default: module.NewPassport })))
const Operations = lazy(() => import('@/pages/operations').then(module => ({ default: module.Operations })))
const Passport = lazy(() => import('@/pages/passport').then(module => ({ default: module.Passport })))
const PassportClaim = lazy(() => import('@/pages/passport-claim').then(module => ({ default: module.PassportClaim })))
const PassportUpdate = lazy(() => import('@/pages/passport-update').then(module => ({ default: module.PassportUpdate })))
const Passports = lazy(() => import('@/pages/passports').then(module => ({ default: module.Passports })))
const Product = lazy(() => import('@/pages/product').then(module => ({ default: module.Product })))
const Products = lazy(() => import('@/pages/products').then(module => ({ default: module.Products })))
const ProductNew = lazy(() => import('@/pages/product-form').then(module => ({ default: module.ProductNew })))
const ProductEdit = lazy(() => import('@/pages/product-form').then(module => ({ default: module.ProductEdit })))
const LotNew = lazy(() => import('@/pages/product-form').then(module => ({ default: module.LotNew })))
const SignIn = lazy(() => import('@/pages/sign-in').then(module => ({ default: module.SignIn })))
const Start = lazy(() => import('@/pages/start').then(module => ({ default: module.Start })))
const Verify = lazy(() => import('@/pages/verify').then(module => ({ default: module.Verify })))
const Wallet = lazy(() => import('@/pages/wallet').then(module => ({ default: module.Wallet })))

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

/** A page for whoever is developing the app. To anyone else there is nothing at its address. */
function DeveloperOnly({ children }: { children: ReactNode }) {
  const developer = useIsDeveloper()
  const { loading } = useHealth()
  if (developer) return <>{children}</>
  return loading ? <Page><Loading /></Page> : <NotFound />
}

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="start" element={<DeveloperOnly><Start /></DeveloperOnly>} />
        <Route path="sign-in" element={<SignIn mode="sign-in" />} />
        <Route path="sign-up" element={<SignIn mode="sign-up" />} />
        <Route path="brands" element={<Brands />} />
        <Route path="passports" element={<OpenBrand section="passports" />} />
        <Route path="products" element={<OpenBrand section="products" />} />
        <Route path="brands/:brandId" element={<Passports />} />
        <Route path="brands/:brandId/new" element={<NewPassport />} />
        <Route path="brands/:brandId/products" element={<Products />} />
        <Route path="brands/:brandId/products/new" element={<ProductNew />} />
        <Route path="brands/:brandId/products/:gtin" element={<Product />} />
        <Route path="brands/:brandId/products/:gtin/edit" element={<ProductEdit />} />
        <Route path="brands/:brandId/products/:gtin/lots/new" element={<LotNew />} />
        <Route path="passports/:ref" element={<Passport />} />
        <Route path="passports/:ref/update" element={<PassportUpdate />} />
        <Route path="passports/:ref/claim" element={<PassportClaim />} />
        <Route path="passport/01/:gtin/21/:serial" element={<PublicPassport />} />
        <Route path="passport/01/:gtin/10/:lot" element={<PublicLot />} />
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
