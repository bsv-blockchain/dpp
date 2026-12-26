// Home. A visitor gets one sentence on what a passport is and the input that
// verifies one. A member, or the developer in the development session, gets
// one thing at a time: before anything is issued, the path a passport takes
// and the button that starts it; after that, the passports issued most
// recently.
import './home.css'
import { ProductArt } from '@/components/product-art'
import { BookOpen, ScanLine, ArrowRight, ArrowLeftRight, Blocks, Building2, ChevronDown, ClipboardCheck, FilePlus2, History, PackageSearch, QrCode } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { DemoTag, EmptyState, ErrorNotice, Loading, Section, StatusBadge, Time } from '@/components/bits'
import { DocSheet, DocCover, Guilloche } from '@/components/doc'
import { DevNote } from '@/components/developer'
import { CodeChip, Points, ReadMore } from '@/components/guide'
import { Page } from '@/components/page'
import { passportPathOf, passportTitleOf } from '@/components/passport-crumbs'
import { RowLink, RowList } from '@/components/row-list'
import { VerifyForm } from '@/components/verify-form'
import type { Brand, Health } from '@/lib/api'
import { useBrands } from '@/lib/brands'
import { useIsDeveloper } from '@/lib/developer'
import { parseIdentifier } from '@/lib/format'
import { brandPathOf, issuePathOf } from '@/lib/products'
import { useRecentPassports, type Recent } from '@/lib/recent-passports'
import { useAccount, useHealth } from '@/lib/session'
import type { Loaded } from '@/lib/use-load'

export function Home() {
  const { health, error, loading, reload } = useHealth()
  const account = useAccount()

  if (loading || account.pending) {
    return (
      <Page width="reading" documentTitle="Home">
        <Loading />
      </Page>
    )
  }
  if (error != null || health == null) {
    return (
      <Page width="reading" title="The application is not answering" documentTitle="Home">
        <ErrorNotice
          error={error ?? new Error('no answer')}
          title="The API could not be reached"
          action={
            <Button variant="outline" size="sm" onClick={reload}>
              Try again
            </Button>
          }
        />
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          Running it yourself? Start both programs from the project folder with <CodeChip>npm run dev</CodeChip>
        </p>
      </Page>
    )
  }
  return account.signedIn ? <Workspace health={health} name={account.name} /> : <Visitor canSignIn={account.canSignIn} />
}

function Visitor({ canSignIn }: { canSignIn: boolean }) {
  return (
    <Page
      width="reading"
      hero
      overlap
      eyebrow="Digital product passports"
      title="Check a product's passport"
      documentTitle="Home"
      description="A digital product passport describes one item, who made it and what happened to it. Paste the address from its label to see public details and check the evidence."
      art={<Guilloche className="top-1/2 right-14 hidden size-[16.5rem] -translate-y-[58%] opacity-10 lg:block sm:top-1/2 sm:right-14 sm:size-[16.5rem]" />}
    >
      <div className="rounded-card border bg-card p-4 shadow-elevation-2 sm:p-6">
        <VerifyForm />
      </div>
      <Section title="What a passport tells you">
        <Points
          className="sm:grid-cols-1"
          points={[
            { icon: PackageSearch, title: 'What the product is', body: 'What it is made of, where it was made, and how to care for it.' },
            { icon: ClipboardCheck, title: 'Whether the record holds together', body: 'Checks on the record itself, each answered on its own.' },
            { icon: History, title: 'What has happened to it', body: 'When it was issued, updated, transferred or retired.' },
          ]}
        />
      </Section>
      {canSignIn ? (
        <p className="text-sm text-muted-foreground">
          Issuing passports for a brand?{' '}
          <Link to="/sign-in" className="link">
            Sign in
          </Link>
        </p>
      ) : null}
      <ReadMore refs={['standard']} />
    </Page>
  )
}

function Workspace({ health, name }: { health: Health; name?: string }) {
  const brands = useBrands()
  const only = brands.data?.length === 1 ? brands.data[0] : undefined
  // With one brand the action goes straight to its form, with several it asks which, and with none it leads to making one.
  const issuePath = only == null ? '/brands' : issuePathOf(only.id)
  const recent = useRecentPassports(brands.data)
  const firstRun = brands.data != null && recent.data?.brands === brands.data && recent.data.complete && !recent.loading && recent.data.items.length === 0
  const sandbox = !health.livePublishing
  const developer = useIsDeveloper()
  const issue = brands.data && brands.data.length > 1 ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* A menu names its trigger's slot, and a button's look hangs on that name, so it is given back. */}
        <Button size="lg" data-slot="button">Issue a passport<ChevronDown aria-hidden /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={firstRun ? 'start' : 'end'} className="max-w-[min(20rem,calc(100vw-2rem))]">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Issue for which brand?</DropdownMenuLabel>
        {brands.data.map(brand => (
          <DropdownMenuItem key={brand.id} asChild>
            <Link to={issuePathOf(brand.id)}><Building2 aria-hidden /><span className="min-w-0 [overflow-wrap:anywhere]">{brand.name}</span></Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : (
    <Button asChild size="lg">
      <Link to={issuePath} state={brands.data?.length === 0 ? { create: true } : undefined}>
        {brands.data?.length === 0 ? 'Create a brand' : 'Issue a passport'}
        <ArrowRight aria-hidden />
      </Link>
    </Button>
  )
  const verify = <Button asChild variant="outline" size="lg"><Link to="/verify"><ScanLine aria-hidden />Verify</Link></Button>
  return (
    <Page documentTitle="Workspace" className="space-y-6 sm:space-y-8">
      {brands.loading || (brands.data && !recent.error && recent.data?.brands !== brands.data) ? <Loading what="Finding your passports" /> : firstRun ? (
        <>
          {developer ? <StartHere /> : null}
          <div className="welcome">
            <div className="welcome-copy">
              <p className="type-eyebrow text-primary">{only?.name ?? 'Your workspace'}</p>
              <h1>{brands.data?.length === 0 ? 'Start with your brand' : 'Issue your first passport'}</h1>
              <p className="type-lead">Give one item a digital record. Anyone with its link can see who made it, how to care for it and what’s changed.</p>
              <div className="flex flex-wrap items-center gap-2">{issue}{verify}</div>
              <p className="text-sm text-muted-foreground">{sandbox ? 'Review an invented example before saving.' : 'Review what everyone can see before publishing permanently.'}</p>
            </div>
            <div className="specimen-stage">
              <div className="book-cover" aria-hidden><Guilloche /></div>
              <DocSheet className="specimen">
                <DocCover art={<Guilloche />}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="document-label"><BookOpen aria-hidden />Digital product passport</p>
                    <span className="specimen-label">Example</span>
                  </div>
                  <div className="specimen-item">
                    <ProductArt kind="satchel" />
                    <div>
                      <h2>Harbour weekend satchel</h2>
                      <p>Fitzroy Leather Workshop</p>
                    </div>
                  </div>
                  <dl className="specimen-facts">
                    <dt>Serial</dt><dd className="font-mono">0042</dd>
                    <dt>Material</dt><dd>Vegetable-tanned leather</dd>
                    <dt>Care</dt><dd>Wipe with a damp cloth.</dd>
                  </dl>
                </DocCover>
              </DocSheet>
            </div>
          </div>
          <ol className="work-steps">
            {([
              [FilePlus2, 'Describe the item', 'Choose a product type and enter the details from its label.'],
              [QrCode, 'Review and share', 'Check public and restricted details separately. Share the public link when it’s ready.'],
              [ArrowLeftRight, 'Keep a history', 'Update a fact, transfer the passport or retire it when the item reaches the end of its life.'],
            ] as const).map(([Icon, title, body]) => <li key={title}><span className="step-symbol"><Icon aria-hidden /></span><div><h2 className="type-label">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{body}</p></div></li>)}
          </ol>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div><p className="type-eyebrow text-primary">{name ?? 'Workspace'}</p><h1 className="mt-1 type-title">Recent passports</h1></div>
            {/* On the right of the page the main action comes last, as it does in every page's heading. */}
            <div className="flex flex-wrap items-center gap-2">{verify}{issue}</div>
          </div>
          {recent.data?.complete === false && <p role="status">Some brands couldn’t be checked. <Button variant="outline" onClick={recent.reload}>Try again</Button></p>}
          <RecentPassports brands={brands.data} loading={brands.loading} error={brands.error} recent={recent} issuePath={issuePath} />
          <div className="flex justify-end"><Button asChild variant="ghost" className="text-primary"><Link to={only == null ? '/brands' : brandPathOf(only.id)}>{only == null ? 'All brands' : 'All passports'} <ArrowRight aria-hidden /></Link></Button></div>
        </>
      )}
      <DevNote
        page="apps/web/src/pages/home.tsx"
        title="What Home shows"
        flow={[['Visitor', 'sees the box that checks a passport'], ['No passport yet', 'shows the welcome'], ['After the first', 'lists the five newest, across every brand']]}
        files={[
          ['apps/web/src/pages/home.css', 'The look of the welcome'],
          ['apps/web/src/lib/recent-passports.ts', 'Which passports are listed'],
        ]}
        routes={['GET /api/brands', 'GET /api/brands/:brandId/passports']}
        refs={['api']}
      />
    </Page>
  )
}

/** For someone who has just generated this project, before anything is issued. The bar at the top leads to the same page from everywhere. */
function StartHere() {
  return (
    <Link to="/start" className="flex items-center gap-3 rounded-card border border-[color-mix(in_oklab,var(--primary)_28%,var(--border))] bg-accent px-4 py-3 text-sm transition-colors hover:border-primary sm:px-5">
      <Blocks className="size-[1.125rem] shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1 text-pretty">
        <span className="font-semibold">New to this project?</span> See how it fits together, what each section does and what to change first.
      </span>
      <ArrowRight className="size-4 shrink-0 text-primary" aria-hidden />
    </Link>
  )
}

function RecentPassports({ brands, loading, error, recent, issuePath }: { brands: Brand[] | undefined; loading: boolean; error: Error | undefined; recent: Loaded<Recent>; issuePath: string }) {
  if (loading || ((brands?.length ?? 0) > 0 && recent.loading)) return <Loading what="Loading the recent passports" />
  if (error != null) return <ErrorNotice error={error} title="Your brands could not be loaded" />
  if (recent.error != null) {
    return (
      <ErrorNotice
        error={recent.error}
        title="The recent passports could not be loaded"
        action={
          <Button variant="outline" size="sm" onClick={recent.reload}>
            Try again
          </Button>
        }
      />
    )
  }
  if (!recent.data?.complete && !recent.data?.items.length) return null
  if (brands == null || brands.length === 0) {
    return (
      <EmptyState
        icon={FilePlus2}
        title="No brand yet"
        action={
          <Button asChild variant="outline" size="sm">
            <Link to="/brands">Create a brand</Link>
          </Button>
        }
      >
        Passports are issued in a brand's name. Create one to start.
      </EmptyState>
    )
  }
  if (recent.data == null || recent.data.items.length === 0) {
    return (
      <EmptyState
        icon={FilePlus2}
        title="No passports yet"
        action={
          <Button asChild variant="outline" size="sm">
            <Link to={issuePath}>Issue a passport</Link>
          </Button>
        }
      >
        The ones you issue appear here, newest first.
      </EmptyState>
    )
  }
  const nameOf = (brandId: string) => brands.find((brand) => brand.id === brandId)?.name ?? brandId
  return (
    <RowList>
      {recent.data.items.map((passport) => {
        const ident = parseIdentifier(passport.passportId)
        return (
          <RowLink
            key={passport.passportId}
            profile={passport.profile}
            to={passportPathOf(passport.passportId)}
            title={passportTitleOf(passport.passportId, passport)}
            sub={
              <>
                {ident && <span className="block sm:inline">Serial {ident.serial}<span className="hidden sm:inline"> · </span></span>}
                {nameOf(passport.brandId)} · <span className="font-mono text-xs">{passport.profile}</span>
              </>
            }
            tags={
              <>
                <StatusBadge status={passport.status} />
                {passport.demonstration ? <DemoTag /> : null}
              </>
            }
            aside={<Time iso={passport.createdAt} />}
          />
        )
      })}
    </RowList>
  )
}
