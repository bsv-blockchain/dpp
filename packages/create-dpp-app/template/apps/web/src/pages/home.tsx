// Home. A visitor gets one sentence on what a passport is and the input that
// verifies one. A member, or the developer in the development session, gets
// one thing at a time: before anything is issued, the path a passport takes
// and the button that starts it; after that, the passports issued most
// recently. How far the deployment is set up, and the developer's notes, stay
// folded until asked for.
import './home.css'
import { useState } from 'react'
import { cn } from 'cn'
import { ProductArt } from '@/components/product-art'
import { BookOpen, ScanLine, ArrowRight, ArrowLeftRight, Blocks, Building2, ChevronDown, CircleCheck, CircleDashed, ClipboardCheck, FilePlus2, History, PackageSearch, QrCode } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { DemoTag, EmptyState, ErrorNotice, Loading, Section, StatusBadge, StatusPill, Time, linkClass } from '@/components/bits'
import { DocSheet, DocCover, Guilloche } from '@/components/doc'
import { CodeChip, DevNote, Points, ReadMore, RefLink, useIsDeveloper } from '@/components/guide'
import { Page } from '@/components/page'
import { passportPathOf, passportTitleOf } from '@/components/passport-crumbs'
import { RowLink, RowList } from '@/components/row-list'
import { TermHint } from '@/components/term-hint'
import { VerifyForm } from '@/components/verify-form'
import { api, type Brand, type Health, type PassportView } from '@/lib/api'
import { useBrands } from '@/lib/brands'
import { parseIdentifier } from '@/lib/format'
import { issuePathOf } from '@/lib/products'
import { useAccount, useHealth } from '@/lib/session'
import { useLoad, type Loaded } from '@/lib/use-load'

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
            { icon: History, title: 'What has happened to it', body: 'When it was issued, updated, handed on or retired.' },
          ]}
        />
      </Section>
      {canSignIn ? (
        <p className="type-meta text-muted-foreground">
          Issuing passports for a brand?{' '}
          <Link to="/sign-in" className={linkClass}>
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
          <div className="welcome">
            <div className="welcome-copy">
              <p className="kicker">{only?.name ?? 'Your workspace'}</p>
              <h1>{brands.data?.length === 0 ? 'Start with your brand' : 'Issue your first passport'}</h1>
              <p className="type-lead">Give one item a digital record. Anyone with its link can see who made it, how to care for it and what’s changed.</p>
              <div className="flex flex-wrap items-center gap-2">{issue}{verify}</div>
              <p className="type-meta text-muted-foreground">{sandbox ? 'Review an invented example before saving.' : 'Review what everyone can see before publishing permanently.'}</p>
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
            <div><p className="kicker">{name ?? 'Workspace'}</p><h1 className="mt-2 type-title">Recent passports</h1></div>
            {/* On the right of the page the main action comes last, as it does in every page's heading. */}
            <div className="flex flex-wrap items-center gap-2">{verify}{issue}</div>
          </div>
          {recent.data?.complete === false && <p role="status">Some brands couldn’t be checked. <Button variant="outline" onClick={recent.reload}>Try again</Button></p>}
          <RecentPassports brands={brands.data} loading={brands.loading} error={brands.error} recent={recent} issuePath={issuePath} />
          <div className="flex justify-end"><Button asChild variant="ghost" className="text-primary"><Link to="/brands">All brands <ArrowRight aria-hidden /></Link></Button></div>
        </>
      )}
      <StarterNote />
      <Setup lines={setupLines(health)} sandbox={sandbox} />

      <DevNote
        title="What you have, and where it is"
        summary={
          <>
            <code className="font-mono text-xs">@bsv/create-dpp-app</code> made this project: two programs, with stand-ins for the services a real deployment uses.
          </>
        }
        flow={[['Browser', 'you'], ['Web app', 'apps/web'], ['API', 'apps/api'], ['Index + wallet', 'stand-ins for now']]}
        commands={[
          ['npm run dev', 'Both programs, with reload'],
          ['npm test', 'A whole lifecycle, no services'],
        ]}
        files={[
          ['apps/web/src/pages', 'One file per screen'],
          ['apps/web/src/brand.css', 'Colours, fonts, radius'],
          ['.env', 'All settings'],
        ]}
        refs={['nextSteps', 'goLive', 'licence']}
      />

    </Page>
  )
}

const STARTER_NOTE_SEEN = 'starter-note-seen'

/**
 * What this project is, said once to whoever is developing it: a starter
 * generated for them to change, and the licence that lets them. It is shown
 * in development only, never to a deployed app's users, and it stays away
 * once dismissed, where the browser can remember that. The same is in the
 * README, and the developer's note on this page links the licence.
 */
function StarterNote() {
  const developer = useIsDeveloper()
  const [seen, setSeen] = useState(() => {
    try {
      return window.localStorage.getItem(STARTER_NOTE_SEEN) === '1'
    } catch {
      return false
    }
  })
  if (!developer || seen) return null
  function dismiss() {
    setSeen(true)
    try {
      window.localStorage.setItem(STARTER_NOTE_SEEN, '1')
    } catch {
      // Storage is blocked: it is dismissed for this visit only.
    }
  }
  return (
    <details className="starter-note"><summary><Blocks aria-hidden />Customise this starter and read the licence</summary><aside aria-labelledby="starter-note-title" className="flex flex-col gap-4 rounded-card border border-[color-mix(in_oklab,var(--primary)_28%,var(--border))] bg-accent p-4 sm:flex-row sm:items-start sm:p-5">
      <span className="grid size-9 shrink-0 place-content-center rounded-md bg-card text-primary shadow-elevation-1">
        <Blocks className="size-[1.125rem]" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <h2 id="starter-note-title" className="type-heading">
          This is a starter, and it is yours to change
        </h2>
        <p className="max-w-[46rem] text-sm leading-[1.375rem] text-pretty">
          <code className="font-mono text-[0.8125rem]">@bsv/create-dpp-app</code> generated this project as a working starting point, not a finished product. Rename it, restyle it and reshape the passports around what you make.
        </p>
        <p className="max-w-[46rem] text-sm leading-[1.375rem] text-pretty text-muted-foreground">
          The code is under the Apache License 2.0. You may use, modify and distribute it, including in a commercial product, provided the licence and its notices stay with what you distribute.
        </p>
        <p className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-0.5 text-sm">
          <RefLink to="nextSteps">Where to start</RefLink>
          <RefLink to="licence">Read the licence</RefLink>
        </p>
      </div>
      <Button type="button" variant="outline" size="sm" className="self-start bg-card" onClick={dismiss}>
        Got it
      </Button>
    </aside></details>
  )
}

interface Recent { brands: Brand[] | undefined; items: PassportView[]; complete: boolean }

function useRecentPassports(brands: Brand[] | undefined): Loaded<Recent> {
  return useLoad(async () => {
    const items: PassportView[] = []
    let complete = brands != null
    // Limit concurrent reads while including work from every brand.
    for (let start = 0; brands && start < brands.length; start += 4) {
      const batch = await Promise.allSettled(brands.slice(start, start + 4).map(({ id }) => api.brandPassports(id)))
      for (const result of batch) {
        if (result.status === 'fulfilled') items.push(...result.value)
        else complete = false
      }
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).splice(5)
    }
    return { brands, items, complete }
  }, [brands])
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

interface SetupLine {
  name: string
  /** What this part is for, shown when the name is pressed or pointed at. */
  what: string
  done: boolean
  /** Its state now, in a word or two. */
  state: string
  /** What that state means, in one short line. */
  means: string
  /** What makes it ready: a setting to change, a command, or a few words. */
  fix: { setting?: string; command?: string; words?: string }
}

function setupLines(health: Health): SetupLine[] {
  const persisted = health.devSession == null
  const demonstration = health.identifiers.demonstration
  const goLive = { command: 'npm run go-live' }
  return [
    { name: 'Database', what: 'Where passports, brands and accounts are kept between restarts.', done: persisted, state: persisted ? 'Connected' : 'In memory', means: persisted ? 'Records are kept.' : 'Records are lost when the API stops.', fix: { setting: 'MONGO_URL' } },
    { name: 'Sign-in', what: 'Accounts, so that only a member of a brand can act for it.', done: health.signIn, state: health.signIn ? 'On' : 'Off', means: health.signIn ? 'Members sign in.' : `Everyone is ${health.devSession?.name ?? 'the developer'}.`, fix: { words: 'Comes with the database' } },
    { name: 'Wallet', what: 'Pays the small fee for each entry and publishes it. One wallet serves the whole platform.', done: health.wallet === 'toolbox', state: health.wallet === 'toolbox' ? 'Real' : 'Test wallet', means: health.wallet === 'toolbox' ? `On the ${health.network} network.` : 'Sends nothing and spends nothing.', fix: goLive },
    { name: 'Index', what: 'The service readers ask for a passport and its history.', done: health.index.joined, state: health.index.joined ? 'Joined' : 'In this process', means: health.index.joined ? 'Readers can find your passports.' : 'Only this app can find its passports.', fix: goLive },
    { name: 'Default GS1 prefix', what: 'The prefix used to generate product numbers. A brand may also use its verified allocation.', done: !demonstration, state: demonstration ? `Demo ${health.identifiers.prefix}` : health.identifiers.prefix, means: demonstration ? 'New products default to demonstration numbers.' : `Passports are minted under ${health.identifiers.host}.`, fix: { setting: 'GS1_PREFIX' } },
    { name: 'Live publishing', what: 'The switch between trying things out and writing to the chain for good.', done: health.livePublishing, state: health.livePublishing ? 'On' : 'Off', means: health.livePublishing ? 'Writes go on the chain.' : 'Nothing is being written to the chain.', fix: goLive },
  ]
}

/**
 * How far this deployment is set up. Folded, it is one line with a count, so
 * it stays out of the way of someone only trying the app. Unfolded, each
 * thing a deployment runs on is one row: whether it is ready, what its state
 * means, and what makes it ready.
 */
function Setup({ lines, sandbox }: { lines: SetupLine[]; sandbox: boolean }) {
  const [open, setOpen] = useState(false)
  const done = lines.filter((line) => line.done).length
  const ready = done === lines.length
  return (
    <section aria-labelledby="setup-title" className="overflow-hidden rounded-card border bg-card shadow-elevation-1">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5">
        <div className="min-w-0 flex-[1_1_16rem]">
          <h2 id="setup-title" className="type-heading">
            Setup
          </h2>
          <p className="type-meta text-muted-foreground">{ready ? 'Everything this deployment runs on is ready.' : sandbox ? 'You can try the app now. Finish setup before publishing.' : 'Some parts are not ready yet.'}</p>
        </div>
        <StatusPill kind={ready ? 'positive' : 'open'} icon={ready ? 'check' : 'dashed'}>
          {done} of {lines.length} ready
        </StatusPill>
        <Button type="button" variant="ghost" size="sm" aria-expanded={open} aria-controls="setup-lines" onClick={() => setOpen(!open)}>
          {open ? 'Hide' : 'Show'}
          <ChevronDown className={cn('transition-transform', open ? 'rotate-180' : undefined)} aria-hidden />
        </Button>
      </div>
      {!open ? null : (
        <div id="setup-lines">
          <ul className="divide-y border-t">
            {lines.map((line) => (
              <li key={line.name} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-4 py-2.5 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:px-5">
                {line.done ? <CircleCheck className="size-4 text-positive" aria-hidden /> : <CircleDashed className="size-4 text-neutral-status" aria-hidden />}
                <p className="min-w-0 text-sm">
                  <TermHint term={line.name} className="type-label" inline>
                    {line.what}
                  </TermHint>
                  <span className="text-muted-foreground">
                    {' '}
                    · {line.state}. {line.means}
                  </span>
                </p>
                {line.done ? null : (
                  <span className="col-start-2 justify-self-start type-meta text-muted-foreground sm:col-start-auto sm:justify-self-end">
                    {line.fix.command != null ? <CodeChip>{line.fix.command}</CodeChip> : line.fix.setting != null ? <CodeChip>{line.fix.setting}</CodeChip> : line.fix.words}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {sandbox ? (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t bg-well px-4 py-3 type-meta text-muted-foreground sm:px-5">
              One command checks every line and switches live publishing on <CodeChip className="bg-card">npm run go-live</CodeChip>
            </p>
          ) : null}
        </div>
      )}
    </section>
  )
}
