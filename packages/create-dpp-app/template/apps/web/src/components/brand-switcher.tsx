// Which brand the workspace is open at. Passports and Products are lists of
// one brand, so with several brands the header says which one, and changes it
// in two presses. With one brand there is nothing to choose, and no switcher.
import { cn } from 'cn'
import { Building2, Check, ChevronsUpDown, Plus } from 'lucide-react'
import { Link, Navigate, useLocation } from 'react-router'
import { Loading } from '@/components/bits'
import { RequireAccount } from '@/components/layout'
import { Page } from '@/components/page'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { useBrandName, useOpenBrand } from '@/lib/brands'
import { brandPathOf, switchPathOf } from '@/lib/products'

export function BrandSwitcher() {
  const { brands, open } = useOpenBrand()
  const { pathname } = useLocation()
  if (open == null || brands.data == null || brands.data.length < 2) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* A menu names its trigger's slot, and a button's look hangs on that name, so it is given back. */}
        <Button variant="outline" size="sm" data-slot="button" className="min-w-0 self-center" aria-label={`Brand: ${open.name}. Change brand`}>
          <Building2 aria-hidden />
          <span className="truncate">{open.name}</span>
          <ChevronsUpDown className="text-muted-foreground" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-sm font-normal text-muted-foreground">Choose a brand</DropdownMenuLabel>
        {brands.data.map((brand) => (
          <DropdownMenuItem key={brand.id} asChild>
            <Link to={switchPathOf(brand.id, pathname)} aria-current={brand.id === open.id ? 'true' : undefined}>
              {/* The tick stands where the other entries have their icon, so every name starts at one line. */}
              <Check className={cn('text-primary', brand.id !== open.id && 'invisible')} aria-hidden />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{brand.name}</span>
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/brands">
            <Building2 aria-hidden />
            All brands
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/brands" state={{ create: true }}>
            <Plus aria-hidden />
            New brand
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A brand's name inside a sentence. */
export function BrandName({ brandId }: { brandId: string }) {
  const { name } = useBrandName(brandId)
  return name == null ? <Skeleton className="inline-block h-[1em] w-28 align-middle" /> : <span className="font-medium text-foreground [overflow-wrap:anywhere]">{name}</span>
}

/** `/passports` and `/products`: the list of the open brand. With no brand yet, the page that makes one. */
export function OpenBrand({ section }: { section: 'passports' | 'products' }) {
  return (
    <RequireAccount>
      <ToOpenBrand section={section} />
    </RequireAccount>
  )
}

function ToOpenBrand({ section }: { section: 'passports' | 'products' }) {
  const { brands, open } = useOpenBrand()
  if (brands.data == null && brands.loading) {
    return (
      <Page title={section === 'passports' ? 'Passports' : 'Products'}>
        <Loading what="Finding your brand" shape="table" />
      </Page>
    )
  }
  return <Navigate replace to={open == null ? '/brands' : brandPathOf(open.id, section)} />
}
