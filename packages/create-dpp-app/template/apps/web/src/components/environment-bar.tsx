// The bar across the top of every page. While live publishing is off it is
// the one standing statement that nothing is being written to the chain, in
// one slim line, and the rest is behind its Details button, in the order a
// reader needs it: what draft mode means for what they can do, the one
// command that goes live, and then what the app is running on, a line each.
// For a developer the bar also holds Start here and Code, on every page, and
// it stays when live publishing is on, to say that a press is for real.
import { Check, ChevronDown, FlaskConical, Minus, RadioTower } from 'lucide-react'
import { cn } from 'cn'
import { Link, useLocation } from 'react-router'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { CodePanel } from '@/components/developer'
import { CodeChip, RefLink } from '@/components/guide'
import { RunsOn } from '@/components/runs-on'
import { useIsDeveloper } from '@/lib/developer'
import { useAccount, useHealth } from '@/lib/session'

const GO_LIVE = 'npm run go-live'

const barButton = 'h-7 shrink-0 px-2 text-[0.8125rem] text-environment-foreground hover:bg-white/10 hover:text-environment-foreground'

export function EnvironmentBar() {
  const { health } = useHealth()
  const developer = useIsDeveloper()
  const { pathname } = useLocation()
  // With live publishing on, states are written for real and there is nothing to warn a user about.
  if (health == null || (health.livePublishing && !developer)) return null
  const Icon = health.livePublishing ? RadioTower : FlaskConical
  const [state, meaning] = health.livePublishing ? ['Live publishing is on.', 'What you publish is written to the blockchain.'] : ['Draft mode.', 'This app won’t write changes to the blockchain.']
  return (
    // An ink strip across the top of every page: the statement is the first thing on the screen and is hard to miss.
    <aside aria-label="Environment" className="bg-environment text-environment-foreground">
      <div className="shell flex min-h-9 flex-wrap items-center justify-between gap-x-3 type-meta">
        <p className={cn('flex min-w-0 items-center gap-2 py-1.5', developer ? undefined : 'flex-[1_1_12rem]')}>
          <Icon className="size-3.5 shrink-0" aria-hidden />
          <span>
            <span className="font-semibold">{state}</span> {/* On a narrow screen a developer's buttons need the room, and Details says the rest. */}
            <span className={developer ? 'max-md:sr-only' : undefined}>{meaning}</span>
          </span>
        </p>
        <div className="-mr-2 ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
          {developer ? (
            <>
              <Button asChild variant="ghost" size="xs" className={barButton}>
                <Link to="/start" aria-current={pathname === '/start' ? 'page' : undefined}>
                  Start here
                </Link>
              </Button>
              <CodePanel className={barButton} />
            </>
          ) : null}
          {health.livePublishing ? null : <DraftDetails />}
        </div>
      </div>
    </aside>
  )
}

/** What draft mode means, how to leave it, and what the app is running on. */
function DraftDetails() {
  const { health } = useHealth()
  const account = useAccount()
  if (health == null) return null
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" data-slot="button" className={barButton}>
          Details
          <ChevronDown aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-labelledby="draft-details-title" className="max-h-[calc(100dvh-3.5rem)] w-[min(26rem,calc(100vw-2rem))] space-y-0 overflow-x-hidden overflow-y-auto p-0">
        {/* What this is, first and largest. */}
        <div className="flex items-start gap-3 px-4 pt-4 pb-3.5">
          <span className="grid size-9 shrink-0 place-content-center rounded-lg bg-environment text-environment-foreground">
            <FlaskConical className="size-[1.125rem]" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 id="draft-details-title" className="type-heading">You are working in drafts</h2>
            <p className="text-sm text-muted-foreground">Your changes stay in this app.</p>
          </div>
        </div>

        {/* What that means, as two short lists side by side. */}
        <div className="grid grid-cols-1 gap-px border-y sm:grid-cols-2 bg-border">
          <div className="space-y-1.5 bg-card px-4 py-3">
            <p className="text-[0.6875rem] leading-4 font-semibold tracking-[0.04em] text-positive uppercase">Works now</p>
            <ul className="space-y-1 text-[0.8125rem] leading-5">
              {['Issue, update, transfer, retire', 'Read passports in this app'].map((line) => (
                <li key={line} className="flex items-start gap-1.5">
                  <Check className="mt-[3px] size-3.5 shrink-0 text-positive" aria-hidden />
                  {line}
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-1.5 bg-card px-4 py-3">
            <p className="text-[0.6875rem] leading-4 font-semibold tracking-[0.04em] text-muted-foreground uppercase">Not until you go live</p>
            <ul className="space-y-1 text-[0.8125rem] leading-5 text-muted-foreground">
              {['Anyone else finding them', 'Keeping them for good'].map((line) => (
                <li key={line} className="flex items-start gap-1.5">
                  <Minus className="mt-[3px] size-3.5 shrink-0" aria-hidden />
                  {line}
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* The one thing to do about it. */}
        <div className="space-y-2 bg-environment px-4 py-3.5 text-environment-foreground">
          <p className="text-sm font-semibold">Ready to publish for real?</p>
          <CodeChip dark className="w-full justify-between px-3 py-2 text-[0.8125rem]">
            {GO_LIVE}
          </CodeChip>
          <p className="text-[0.8125rem] leading-5 text-environment-foreground/75">Run it in the project folder. It checks what is missing, then switches publishing on.</p>
        </div>

        <div className="px-4 pt-3.5 pb-1">
          <p className="pb-1.5 text-[0.6875rem] leading-4 font-semibold tracking-[0.04em] text-muted-foreground uppercase">What it runs on</p>
          <RunsOn health={health} account={account} />
        </div>

        <p className="border-t px-4 py-3 type-meta text-muted-foreground">
          <RefLink to="goLive">How going live works</RefLink>
        </p>
      </PopoverContent>
    </Popover>
  )
}
