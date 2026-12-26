// The frame every page sits in. There are two levels of it, for two kinds of
// reader. A member of the public gets the name, Verify and Sign in, and
// nothing else. A brand member gets the workspace's navigation, Passports,
// Products, Events and Verify, with a switcher between brands for someone who
// has several. The platform operator's pages, Operations and Wallet, are set
// apart in a menu beside the account. On a narrow screen the member's
// navigation is a sheet behind a menu button.
import { Component, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from 'cn'
import { CalendarDays, Database, ScanLine, BookOpen, Boxes, Building2, Activity, ArrowUpRight, Check, ChevronDown, BriefcaseBusiness, CircleUser, LogOut, Menu, Wallet } from 'lucide-react'
import { Link, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { EmptyState, ErrorNotice, Loading, ToneBadge } from '@/components/bits'
import { Wordmark } from '@/components/brand-mark'
import { BrandSwitcher } from '@/components/brand-switcher'
import { EnvironmentBar } from '@/components/environment-bar'
import { Page } from '@/components/page'
import { forgetBrands, useBrands, useOpenBrand, useOpensBrand } from '@/lib/brands'
import { brandPathOf, switchPathOf } from '@/lib/products'
import type { Brand } from '@/lib/api'
import { useAccount, useHealth, type Account } from '@/lib/session'
import { SITE_NAME, isPublicPage, sectionOf } from '@/lib/site'

interface NavItem {
  to: string
  label: string
  /** The pages it is the current item for, by `sectionOf` in lib/site.ts. */
  section: string
  icon?: typeof Activity
  /** What it is for, where the menu has room to say so. */
  what?: string
}

const VERIFY: NavItem = { to: '/verify', icon: ScanLine, label: 'Verify', section: 'verify' }

/** The main menu. Passports and Products are the open brand's; until it is known, their own addresses find it. */
function useWorkspaceNav(): NavItem[] {
  const { open } = useOpenBrand()
  return [
    { to: open == null ? '/passports' : brandPathOf(open.id), icon: BookOpen, label: 'Passports', section: 'passports' },
    { to: open == null ? '/products' : brandPathOf(open.id, 'products'), icon: Boxes, label: 'Products', section: 'products' },
    { to: '/events', icon: CalendarDays, label: 'Events', section: 'events' },
    VERIFY,
  ]
}

const PLATFORM: NavItem[] = [
  { to: '/operations', label: 'Operations', section: 'operations', icon: Activity, what: 'Shows what’s waiting to be sent or proven' },
  { to: '/wallet', label: 'Wallet', section: 'wallet', icon: Wallet, what: 'Pays the fee for each published entry' },
]

/** Where the footer leads: the standard this app is built on, and its source. */
const FOOTER_LINKS = [
  { label: 'bsvblockchain.com/dpp', href: 'https://bsvblockchain.com/dpp' },
  { label: 'bsv-blockchain/dpp on GitHub', href: 'https://github.com/bsv-blockchain/dpp' },
]

const isCurrent = (item: NavItem, pathname: string): boolean => sectionOf(pathname) === item.section

/** A page for a signed-in member: with sign-in on and nobody signed in, say so instead of letting every call answer 401. */
export function RequireAccount({ children }: { children: ReactNode }) {
  const account = useAccount()
  if (account.pending) {
    return (
      <div className="shell py-10">
        <Loading />
      </div>
    )
  }
  if (!account.signedIn && account.canSignIn) {
    return (
      <Page width="reading" title="Sign in to continue">
        <EmptyState
          icon={CircleUser}
          title="This page is for a member of a brand"
          action={
            <>
              <Button asChild>
                <Link to="/sign-in">Sign in</Link>
              </Button>
              <Button asChild variant="outline">
                <Link to="/sign-up">Sign up</Link>
              </Button>
            </>
          }
        >
          Sign in to issue passports and keep them current. Anyone can verify a passport without an account.
        </EmptyState>
      </Page>
    )
  }
  if (!account.signedIn) {
    return (
      <Page width="reading" title="The app cannot reach its API">
        <ErrorNotice
          title="No session"
          error={new Error('The API did not answer, so there is nobody to act as. Check that the API is running.')}
          action={
            <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
              Try again
            </Button>
          }
        />
      </Page>
    )
  }
  return <>{children}</>
}

const headerLink = 'relative inline-flex shrink-0 items-center gap-2 self-stretch rounded-sm px-2 whitespace-nowrap lg:px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground'
const headerLinkCurrent = 'text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-primary'

function HeaderLink({ item, pathname, roomy = true }: { item: NavItem; pathname: string; /** The header has no switcher in it, so the icons fit sooner. */ roomy?: boolean }) {
  const current = isCurrent(item, pathname)
  return (
    <Link to={item.to} aria-current={current ? 'page' : undefined} className={cn(headerLink, current && headerLinkCurrent)}>
      {item.icon && <item.icon className={cn('size-4', roomy ? 'max-lg:hidden' : 'max-xl:hidden')} aria-hidden />}
      {item.label}
    </Link>
  )
}

function PlatformMenu({ pathname }: { pathname: string }) {
  const current = PLATFORM.some((item) => isCurrent(item, pathname))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className={cn('text-sm', current ? 'text-foreground' : 'text-muted-foreground')}>
          Platform
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-sm font-normal text-muted-foreground">For whoever runs this platform</DropdownMenuLabel>
        {PLATFORM.map((item) => (
          <DropdownMenuItem key={item.to} asChild className="items-start">
            <Link to={item.to} aria-current={isCurrent(item, pathname) ? 'page' : undefined}>
              {item.icon == null ? null : <item.icon className="mt-0.5" aria-hidden />}
              <span className="min-w-0">
                {item.label}
                <span className="block text-sm text-pretty text-muted-foreground">{item.what}</span>
              </span>
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The brands someone can act for, as a line: by name while they are few. */
const canActFor = (brands: Brand[] | undefined): string => (brands == null ? 'The brands you can act for' : brands.length === 0 ? 'No brand yet' : brands.length < 3 ? `You can act for ${brands.map((brand) => brand.name).join(' and ')}` : `You can act for ${brands.length} brands`)

const accountName = (account: Account): string => account.name ?? account.email ?? 'Account'

/**
 * Who is using the app, and what that lets them do. There are no roles here:
 * someone can act for the brands they are a member of, so the menu names
 * those and leads to them. In the development session the name is a stand-in for a signed-in
 * user, and the menu says so and how sign-in is turned on.
 */
function AccountMenu({ account, onSignOut }: { account: Account; onSignOut: () => void }) {
  const brands = useBrands()
  const standIn = account.signOut == null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="text-sm text-muted-foreground">
          <span className="user-monogram" aria-hidden>{accountName(account).slice(0, 1).toUpperCase()}</span>
          <span className="max-w-40 truncate max-xl:sr-only">{accountName(account)}</span>
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel className="space-y-0.5">
          <div className="flex items-center gap-2">
            <span className="truncate">{accountName(account)}</span>
            {standIn ? <span className="shrink-0 rounded-sm border border-dashed border-input px-1.5 py-px text-xs font-medium text-muted-foreground">Stand-in user</span> : null}
          </div>
          {standIn ? (
            <div className="text-sm font-normal text-pretty text-muted-foreground">Sign-in is off. Everyone who opens this app shares this account.</div>
          ) : account.email == null || account.email === accountName(account) ? null : (
            <div className="truncate text-sm font-normal text-muted-foreground">{account.email}</div>
          )}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className="items-start">
          <Link to="/brands">
            <Building2 className="mt-0.5" aria-hidden />
            <span className="min-w-0">
              Brands
              <span className="block text-sm text-pretty text-muted-foreground [overflow-wrap:anywhere]">{canActFor(brands.data)}</span>
            </span>
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {standIn ? (
          <DropdownMenuItem asChild>
            <Link to="/start">
              <Database aria-hidden />
              Connect a database for sign-in
            </Link>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={onSignOut}>
            <LogOut aria-hidden />
            Sign out
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const sheetLink = 'flex min-h-11 items-center gap-3 rounded-md px-3 text-base font-medium hover:bg-accent'

/** The member's navigation on a narrow screen: everything the header holds on a wide one, in a sheet. */
function MobileNav({ account, pathname, onSignOut }: { account: Account; pathname: string; onSignOut: () => void }) {
  const [open, setOpen] = useState(false)
  const items = useWorkspaceNav()
  const { brands, open: brandOpen } = useOpenBrand()
  const several = (brands.data?.length ?? 0) > 1
  // Following a link closes the sheet.
  useEffect(() => setOpen(false), [pathname])
  const link = (item: NavItem) => {
    const current = isCurrent(item, pathname)
    return (
      <li key={item.to}>
        <Link to={item.to} aria-current={current ? 'page' : undefined} onClick={() => setOpen(false)} className={cn(sheetLink, current && 'bg-accent font-semibold shadow-[inset_2px_0_0_var(--primary)]')}>
          {item.icon == null ? null : <item.icon className="size-4" aria-hidden />}
          {item.label}
        </Link>
      </li>
    )
  }
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="-mr-2" aria-label="Open the menu">
          <Menu aria-hidden />
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="w-[85vw] max-w-xs gap-0 overflow-y-auto">
        <SheetHeader className="border-b">
          <SheetTitle>Menu</SheetTitle>
          <SheetDescription className="sr-only">The pages of this application.</SheetDescription>
        </SheetHeader>
        <nav aria-label="Main" className="space-y-5 p-3">
          <ul className="space-y-1">{items.map(link)}</ul>
          <div className="space-y-1">
            <p className="px-3 text-sm text-muted-foreground">Brand</p>
            <ul className="space-y-1">
              {/* A long list of brands is on its own page. The open one is always among those named here. */}
              {several && brandOpen != null
                ? [brandOpen, ...(brands.data ?? []).filter((brand) => brand.id !== brandOpen.id)].slice(0, 4).map((brand) => (
                    <li key={brand.id}>
                      <Link to={switchPathOf(brand.id, pathname)} aria-current={brand.id === brandOpen.id ? 'true' : undefined} onClick={() => setOpen(false)} className={sheetLink}>
                        {/* The tick stands where the other entries have their icon, so every name starts at one line. */}
                        <Check className={cn('size-4 text-primary', brand.id !== brandOpen.id && 'invisible')} aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{brand.name}</span>
                      </Link>
                    </li>
                  ))
                : null}
              {link({ to: '/brands', icon: Building2, label: several ? 'All brands' : 'Brands', section: 'brands' })}
            </ul>
          </div>
          <div className="space-y-1">
            <p className="px-3 text-sm text-muted-foreground">Platform</p>
            <ul className="space-y-1">{PLATFORM.map(link)}</ul>
          </div>
        </nav>
        <div className="mt-auto space-y-2 border-t p-3">
          <p className="flex items-center gap-2 px-3 py-1 text-sm text-muted-foreground">
            <span className="user-monogram shrink-0" aria-hidden>{accountName(account).slice(0, 1).toUpperCase()}</span>
            <span className="truncate">{accountName(account)}</span>
            {account.signOut == null ? <span className="shrink-0 rounded-sm border border-dashed border-input px-1.5 py-px text-xs font-medium">Stand-in user</span> : null}
          </p>
          {account.signOut == null ? <p className="px-3 text-sm text-pretty text-muted-foreground">Sign-in is off. Everyone who opens this app shares this account.</p> : null}
          {account.signOut == null ? null : (
            <Button variant="outline" className="w-full" onClick={onSignOut}>
              <LogOut aria-hidden />
              Sign out
            </Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** Everything beside the name for a brand member: the brand, the main menu, and what belongs to the platform and the account. */
function WorkspaceNav({ account, pathname, onSignOut }: { account: Account; pathname: string; onSignOut: () => void }) {
  const items = useWorkspaceNav()
  const { brands } = useOpenBrand()
  const several = (brands.data?.length ?? 0) > 1
  // A page under a brand's address opens that brand. A passport's own pages do the same once they know whose it is.
  const [first, brandId] = pathname.split('/').filter((part) => part !== '')
  useOpensBrand(first === 'brands' && brandId != null ? decodeURIComponent(brandId) : undefined)
  return (
    <>
      {several ? (
        <div data-switcher className="hidden max-w-40 shrink-0 md:flex xl:max-w-48">
          <BrandSwitcher />
        </div>
      ) : null}
      <nav aria-label="Main" className="hidden shrink-0 items-stretch gap-1 md:flex">
        {items.map((item) => (
          <HeaderLink key={item.label} item={item} pathname={pathname} roomy={!several} />
        ))}
      </nav>
      <div className="-mr-2.5 ml-auto hidden shrink-0 items-center gap-1 md:flex">
        <PlatformMenu pathname={pathname} />
        <AccountMenu account={account} onSignOut={onSignOut} />
      </div>
      <div className="ml-auto flex items-center md:hidden">
        <MobileNav account={account} pathname={pathname} onSignOut={onSignOut} />
      </div>
    </>
  )
}

function Header() {
  const account = useAccount()
  const { error } = useHealth()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  // A member sees the workspace, except on the public reader's own pages, which look the same to everyone.
  const workspace = account.signedIn && !isPublicPage(pathname)

  async function signOut() {
    await account.signOut?.()
    forgetBrands()
    navigate('/')
  }

  return (
    <header className="site-header group/header relative z-[2] border-b bg-card">
      <div className="shell flex min-h-14 items-stretch gap-3 md:min-h-17 md:gap-4 lg:gap-8">
        <Link to="/" className="flex min-w-0 items-center self-center rounded-md touch:min-h-11" aria-label={`${SITE_NAME}, home`}>
          {/* On a tablet the switcher takes the room of the name, and the mark stands for it. */}
          <Wordmark className="md:max-lg:group-has-data-switcher/header:[&>span]:hidden" />
        </Link>
        {workspace ? (
          <WorkspaceNav account={account} pathname={pathname} onSignOut={signOut} />
        ) : (
          <nav aria-label="Main" className="-mr-2 ml-auto flex shrink-0 items-stretch sm:-mr-3">
            <HeaderLink item={VERIFY} pathname={pathname} />
            {account.pending ? null : account.signedIn ? (
              // On a phone the name would not fit beside the wordmark, so the link is its icon there.
              <Link to="/passports" className={headerLink}>
                <BriefcaseBusiness className="size-4 sm:hidden" aria-hidden />
                <span className="sr-only sm:not-sr-only">Workspace</span>
              </Link>
            ) : account.canSignIn ? (
              <Link to="/sign-in" aria-current={pathname === '/sign-in' ? 'page' : undefined} className={cn(headerLink, pathname === '/sign-in' && headerLinkCurrent)}>
                Sign in
              </Link>
            ) : error == null ? null : (
              <ToneBadge tone="fail" className="ml-2 self-center">
                API unreachable
              </ToneBadge>
            )}
          </nav>
        )}
      </div>
    </header>
  )
}

/** After a move to another page: start at its top, and put focus on its content, so a keyboard or a screen reader is not left where the old page was. */
function useRouteArrival(): void {
  const { pathname } = useLocation()
  const how = useNavigationType()
  // The path the reader is already on. Arriving is a change from it, so the first page, and an effect that runs twice, do nothing.
  const at = useRef(pathname)
  useEffect(() => {
    if (at.current === pathname) return
    at.current = pathname
    // Back and forward keep the place the reader was at.
    if (how !== 'POP') window.scrollTo(0, 0)
    document.getElementById('main')?.focus({ preventScroll: true })
    // Only the path matters: a change of tab or filter in the query string is the same page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])
}

class RouteBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="shell space-y-4 py-10" role="alert">
        <h1 className="type-title">This page couldn’t load</h1>
        <p>Check your connection and reload. If you just saved, check the record before trying again.</p>
        <Button onClick={() => window.location.reload()}>Reload page</Button>
      </div>
    )
  }
}

export function Layout() {
  const { pathname } = useLocation()
  useRouteArrival()
  return (
    <TooltipProvider>
      {/* Clipped sideways, so a bar that draws its surface across the window never widens the page. */}
      <div className="flex min-h-screen flex-col overflow-x-clip">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:shadow-elevation-2">
          Skip to the content
        </a>
        <EnvironmentBar />
        <Header />
        {/* Each page draws its own band and its own content inside the shell: see components/page.tsx. */}
        <main id="main" tabIndex={-1} className="flex flex-1 flex-col">
          <RouteBoundary key={pathname}>
            <Suspense fallback={<div className="shell py-8" role="status">Loading page…</div>}>
              <Outlet />
            </Suspense>
          </RouteBoundary>
        </main>
        <footer className="border-t">
          <div className="shell flex flex-col gap-x-6 gap-y-1 py-5 text-sm text-muted-foreground sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <p>Built on the open DPP standard on BSV</p>
            <ul className="flex flex-col gap-x-6 sm:flex-row sm:flex-wrap">
              {FOOTER_LINKS.map((link) => (
                <li key={link.href}>
                  <a href={link.href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-7 items-center gap-1 link touch:min-h-11">
                    {link.label}
                    <ArrowUpRight className="size-3 text-muted-foreground" aria-hidden />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </footer>
      </div>
      <Toaster position="bottom-right" closeButton />
    </TooltipProvider>
  )
}
