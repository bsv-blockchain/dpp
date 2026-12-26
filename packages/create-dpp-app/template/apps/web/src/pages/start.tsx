// Start here: the page for someone who has just generated this project. It
// answers four questions in the order they come up: how the parts of a
// passport fit together, what to do first, what each section is for and
// which file it is in, and what is still a stand-in. It is shown in
// development only, and app.tsx answers "Page not found" everywhere else.
import './start.css'
import type { ReactNode } from 'react'
import { ArrowRight, Building2, Check, History, IdCard, Package } from 'lucide-react'
import { Link } from 'react-router'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { ErrorNotice, Loading, Section, linkClass } from '@/components/bits'
import { DevNote, FileChip } from '@/components/developer'
import { CodeChip, RefLink } from '@/components/guide'
import { Page } from '@/components/page'
import { RunsOn } from '@/components/runs-on'
import { useBrands } from '@/lib/brands'
import { publicPathOf } from '@/lib/format'
import { brandPathOf, issuePathOf } from '@/lib/products'
import { useRecentPassports } from '@/lib/recent-passports'
import { REFERENCES, type ReferenceKey } from '@/lib/references'
import { useAccount, useHealth } from '@/lib/session'
import { SITE_NAME } from '@/lib/site'

/** The name the starter comes with. While the app still carries it, renaming is something left to do. */
const STARTER_NAME: string = 'DPP on BSV Blockchain'

const START_DATABASE = 'docker compose -f deploy/compose.yml --env-file .env up -d --wait mongo'

const PARTS = [
  { icon: Building2, name: 'Brand', what: 'The company behind the products.', example: 'Fitzroy Leather Workshop' },
  {
    icon: Package,
    name: 'Product',
    what: 'One model it makes. Every item shares these details.',
    example: 'Harbour weekend satchel',
  },
  {
    icon: IdCard,
    name: 'Passport',
    what: 'One item of that model, with its own serial number.',
    example: 'Serial 0042',
  },
  {
    icon: History,
    name: 'History',
    what: 'Every change to the passport, in order.',
    example: 'Issued, updated, transferred',
  },
]

const READ: ReferenceKey[] = ['customise', 'whatYouHave', 'identifiers', 'api', 'goLive', 'nextSteps']

export function Start() {
  const { health, error } = useHealth()
  const account = useAccount()
  const brands = useBrands()
  const recent = useRecentPassports(brands.data)
  const only = brands.data?.length === 1 ? brands.data[0] : undefined
  const latest = recent.data?.items[0]
  const publicPage = latest == null ? undefined : publicPathOf(latest.passportId, health?.identifiers.host)

  return (
    <Page
      title="Start here"
      description="This project is a starter, and it’s yours to change. Everything on this page is for you as its developer. Your customers never see it."
    >
      {error != null ? (
        <ErrorNotice error={error} title="The API could not be reached" />
      ) : health == null ? (
        <Loading />
      ) : (
        <>
          <Section
            title="How it fits together"
            description="The examples are from the sample passport. You can also issue a passport on its own, without saving a product first."
          >
            <ol className="fits-together">
              {PARTS.map(({ icon: Icon, name, what, example }) => (
                <li key={name}>
                  <h3 className="flex items-center gap-2 type-heading">
                    <Icon className="size-[1.125rem] text-primary" aria-hidden />
                    {name}
                  </h3>
                  <p className="text-sm text-pretty text-muted-foreground">{what}</p>
                  <p className="fits-example">{example}</p>
                </li>
              ))}
            </ol>
          </Section>

          <Section title="Do these first">
            <ol className="divide-y overflow-hidden rounded-card border bg-card shadow-elevation-1">
              <Task
                number={1}
                title="Issue a sample passport"
                done={latest != null}
                action={
                  account.signedIn ? (
                    <Button asChild variant={latest == null ? 'default' : 'outline'}>
                      <Link to={only == null ? '/brands' : issuePathOf(only.id)}>
                        {brands.data?.length === 0 ? 'Create a brand' : 'Issue a passport'}
                        <ArrowRight aria-hidden />
                      </Link>
                    </Button>
                  ) : (
                    <Button asChild>
                      <Link to="/sign-up">
                        Sign up
                        <ArrowRight aria-hidden />
                      </Link>
                    </Button>
                  )
                }
              >
                <p>
                  {account.signedIn ? null : 'Sign up and create a brand. Then choose Issue a passport. '}
                  Choose General, then Load example, and review it.{' '}
                  {health.livePublishing
                    ? 'Live publishing is on, so this one will be permanent.'
                    : 'It stays in this app.'}
                </p>
              </Task>
              <Task number={2} title="Change the name, colours and sample product" done={SITE_NAME !== STARTER_NAME}>
                <p>
                  {import.meta.env.DEV
                    ? 'Press a file to open it in your editor. The page updates when you save.'
                    : 'Edit these files, then build the app again.'}
                </p>
                <dl className="start-files">
                  {(
                    [
                      ['Name', 'apps/web/src/lib/site.ts'],
                      ['Colours and font', 'apps/web/src/brand.css'],
                      ['Logo', 'apps/web/public/icons/'],
                      ['Sample product', 'apps/web/src/lib/examples.ts'],
                    ] as const
                  ).map(([what, path]) => (
                    <div key={path}>
                      <dt>{what}</dt>
                      <dd>
                        <FileChip path={path} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </Task>
              <Task number={3} title="Connect a database" done={health.devSession == null}>
                {health.devSession == null ? (
                  <p>Your records are kept, and sign-in is on.</p>
                ) : (
                  <>
                    <p>
                      This keeps your records when the app stops, and turns sign-in on. With Docker running, start the
                      database from the project folder.
                    </p>
                    <CodeChip>{START_DATABASE}</CodeChip>
                    <p>
                      Then stop the app and run <CodeChip>npm run dev</CodeChip> again. You’ll sign up and create your
                      own brand. Passports you made before this aren’t kept.
                    </p>
                    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                      Have a hosted database? Set its address as <CodeChip>MONGO_URL</CodeChip> in{' '}
                      <FileChip path=".env" />
                    </p>
                  </>
                )}
              </Task>
            </ol>
          </Section>

          <Section
            title="What each section does"
            description={
              import.meta.env.DEV
                ? 'Press a name to go there, or a file to open its code.'
                : 'Press a name to go there, or a file to copy its path.'
            }
          >
            <div className="space-y-6">
              <Sections who="Your brand team">
                <Row name="Brands" to="/brands" file="brands.tsx">
                  Holds each company’s products and passports.
                </Row>
                <Row
                  name="Products"
                  to={only == null ? '/brands' : brandPathOf(only.id, 'products')}
                  file="product.tsx"
                >
                  Keeps the details shared by every item of one product.
                </Row>
                <Row name="Passports" to={only == null ? '/brands' : brandPathOf(only.id)} file="passport.tsx">
                  The record for one item. Issue, update, transfer or retire it.
                </Row>
                <Row name="Events" to="/events" file="events.tsx">
                  Brings in supply chain records from other systems.
                </Row>
              </Sections>
              <Sections who="Anyone">
                <Row name="Verify" to="/verify" file="verify.tsx">
                  Checks a passport and shows the evidence.
                </Row>
                <Row name="Public passport" to={publicPage} file="public-passport.tsx">
                  What a customer sees after scanning a product’s code.
                  {publicPage == null ? ' Issue a passport to open one.' : ''}
                </Row>
              </Sections>
              <Sections who="Whoever runs the app">
                <Row name="Operations" to="/operations" file="operations.tsx">
                  Shows what’s waiting to be sent or proven.
                </Row>
                <Row name="Wallet" to="/wallet" file="wallet.tsx">
                  Pays the fee for each published entry.
                </Row>
              </Sections>
            </div>
          </Section>

          <Section
            title="What it runs on"
            description="You can try everything now. A dashed ring marks a stand-in to replace before customers rely on the app."
          >
            <div className="overflow-hidden rounded-card border bg-card shadow-elevation-1">
              <RunsOn health={health} account={account} explained />
              {health.livePublishing ? null : (
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t bg-well px-4 py-3.5 text-sm sm:px-5">
                  <span>To publish for real, run</span> <CodeChip className="bg-card">npm run go-live</CodeChip>
                  <span className="text-muted-foreground">
                    It names the fix for anything missing, and publishes nothing until every check passes. It doesn’t
                    check the database, so connect that first.
                  </span>
                </p>
              )}
            </div>
          </Section>

          <Section title="Read next">
            <ul className="start-reading">
              {READ.map((key) => (
                <li key={key}>
                  <RefLink to={key} />
                  <p className="text-sm text-muted-foreground">{REFERENCES[key].about}</p>
                </li>
              ))}
            </ul>
            <p className="max-w-reading text-sm text-pretty text-muted-foreground">
              The code is under the <RefLink to="licence" />. You may use, modify and distribute it, including in a
              commercial product, if its licence and notices stay with what you distribute.
            </p>
          </Section>
        </>
      )}
      <DevNote
        page="apps/web/src/pages/start.tsx"
        title="Who sees this page"
        summary="Only a developer does. When you no longer need it, delete this file and start.css. Then remove its route in app.tsx and the links to /start."
        files={[
          ['apps/web/src/app.tsx', 'Every route'],
          ['apps/web/src/components/environment-bar.tsx', 'The bar with Start here and Code'],
          ['apps/web/src/lib/developer.ts', 'Who counts as a developer'],
        ]}
        refs={['customise', 'nextSteps']}
      />
    </Page>
  )
}

/** One thing to do first: its number, or a tick once it is done, what it is and how. */
function Task({
  number,
  title,
  done,
  action,
  children,
}: {
  number: number
  title: string
  done: boolean
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-3 px-4 py-4 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-x-4 sm:px-5 sm:py-5">
      <span
        className={cn(
          'grid size-7 place-content-center rounded-full text-sm font-semibold tabular-nums',
          done ? 'bg-positive-surface text-positive' : 'bg-accent text-primary'
        )}
        aria-hidden
      >
        {done ? <Check className="size-4" /> : number}
      </span>
      <div className="min-w-0 space-y-2.5 text-sm text-pretty text-muted-foreground">
        <h3 className="pt-0.5 type-heading text-foreground">
          {title}
          {done ? <span className="sr-only"> (done)</span> : null}
        </h3>
        {children}
      </div>
      {action == null ? null : <div className="col-start-2 sm:col-start-3">{action}</div>}
    </li>
  )
}

/** The sections one kind of person uses. */
function Sections({ who, children }: { who: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-6 gap-y-2 md:grid-cols-[11rem_minmax(0,1fr)]">
      <h3 className="type-label md:pt-3.5">{who}</h3>
      <ul className="divide-y overflow-hidden rounded-card border bg-card shadow-elevation-1">{children}</ul>
    </div>
  )
}

/** One section of the app: its name, which leads to it, what it does and the file it is in. */
function Row({ name, to, file, children }: { name: string; to?: string; file: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-sm sm:grid-cols-[8.5rem_minmax(0,1fr)_auto] sm:px-5">
      <span>
        {to == null ? (
          <span className="font-medium">{name}</span>
        ) : (
          <Link to={to} className={linkClass}>
            {name}
          </Link>
        )}
      </span>
      <FileChip short path={`apps/web/src/pages/${file}`} className="sm:order-1" />
      <span className="col-span-full text-pretty text-muted-foreground sm:col-span-1">{children}</span>
    </li>
  )
}
