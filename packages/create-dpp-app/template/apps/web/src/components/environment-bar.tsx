// The one standing statement that nothing is being written to the chain. It
// is on every page while live publishing is off, in one slim line, and the
// rest is behind its Details button, in the order a reader needs it: what
// draft mode means for what they can do, the one command that goes live, and
// then what the app is running on, a line each.
import type { ReactNode } from 'react'
import { Check, ChevronDown, CircleCheck, CircleDashed, FlaskConical, Minus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { DemoTag } from '@/components/bits'
import { CodeChip, RefLink } from '@/components/guide'
import type { Health } from '@/lib/api'
import { useAccount, useHealth, type Account } from '@/lib/session'

const GO_LIVE = 'npm run go-live'

/** One thing the app runs on: whether it is the real thing yet, what it is now in a word or two, and a short line on what that means. */
interface Part {
  name: string
  ready: boolean
  value: ReactNode
  note?: string
}

/** A web address without its scheme, for a line that only has to be recognised. */
const hostOf = (url: string): string => url.replace(/^https?:\/\//, '').replace(/\/$/, '')

function partsOf(health: Health, account: Account): Part[] {
  const { index } = health
  return [
    { name: 'Network', ready: health.network === 'main', value: health.network === 'main' ? 'Main' : 'Test', note: health.network === 'main' ? undefined : 'A practice network. Nothing on it has value.' },
    {
      name: 'Index',
      ready: index.joined,
      value: index.inProcess ? 'Built in' : index.joined ? 'Joined' : 'Not joined',
      note: index.inProcess ? (index.configured == null ? 'Only this app can find its passports.' : `${hostOf(index.configured)} is set up, not joined yet.`) : hostOf(index.url),
    },
    { name: 'Wallet', ready: health.wallet === 'toolbox', value: health.wallet === 'toolbox' ? 'Real' : 'Test wallet', note: health.wallet === 'toolbox' ? undefined : 'Sends nothing and spends nothing.' },
    {
      name: 'Default GS1 prefix',
      ready: !health.identifiers.demonstration,
      value: (
        <span className="inline-flex flex-wrap items-center justify-end gap-2">
          <span className="font-mono">{health.identifiers.prefix}</span>
          {health.identifiers.demonstration ? <DemoTag /> : null}
        </span>
      ),
      note: health.identifiers.demonstration ? 'Products use demonstration numbers unless the brand selects a verified GTIN.' : undefined,
    },
    {
      name: 'Sign-in',
      ready: health.signIn,
      value: health.signIn ? 'On' : 'Off',
      note: health.signIn ? (account.signedIn ? `Signed in as ${account.name ?? account.email ?? 'a member'}.` : 'Nobody is signed in.') : health.devSession != null ? `Everyone is ${health.devSession.name}, in Sample brand. Needs a database.` : 'No sign-in is set up.',
    },
  ]
}

export function EnvironmentBar() {
  const { health } = useHealth()
  const account = useAccount()
  // With live publishing on, states are written for real and there is nothing to warn about.
  if (health == null || health.livePublishing) return null
  const parts = partsOf(health, account)
  const ready = parts.filter((part) => part.ready).length
  return (
    // An ink strip across the top of every page: the statement is the first thing on the screen and is hard to miss.
    <aside aria-label="Environment" className="bg-environment text-environment-foreground">
      <div className="shell flex min-h-9 flex-wrap items-center justify-between gap-x-3 type-meta">
        <p className="flex min-w-0 flex-[1_1_12rem] items-center gap-2 py-1.5">
          <FlaskConical className="size-3.5 shrink-0" aria-hidden />
          <span>
            <span className="font-semibold">Draft mode.</span> This app won’t write changes to the blockchain.
          </span>
        </p>
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="xs" className="-mr-2 h-7 shrink-0 px-2 text-[0.8125rem] text-environment-foreground hover:bg-white/10 hover:text-environment-foreground">
              Details
              <ChevronDown aria-hidden />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="max-h-[calc(100dvh-3.5rem)] w-[min(26rem,calc(100vw-2rem))] space-y-0 overflow-x-hidden overflow-y-auto p-0">
            {/* What this is, first and largest. */}
            <div className="flex items-start gap-3 px-4 pt-4 pb-3.5">
              <span className="grid size-9 shrink-0 place-content-center rounded-lg bg-environment text-environment-foreground">
                <FlaskConical className="size-[1.125rem]" aria-hidden />
              </span>
              <div className="min-w-0">
                <h2 className="type-heading">You are working in drafts</h2>
                <p className="text-sm text-muted-foreground">Your changes stay in this app.</p>
              </div>
            </div>

            {/* What that means, as two short lists side by side. */}
            <div className="grid grid-cols-1 gap-px border-y sm:grid-cols-2 bg-border">
              <div className="space-y-1.5 bg-card px-4 py-3">
                <p className="text-[0.6875rem] leading-4 font-semibold tracking-[0.04em] text-positive uppercase">Works now</p>
                <ul className="space-y-1 text-[0.8125rem] leading-5">
                  {['Issue, update, hand on, retire', 'Read passports in this app'].map((line) => (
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

            {/* What the app is running on, a line each: a tick for what is ready for real use, a dashed ring for what is still a stand-in. */}
            <div className="px-4 pt-3.5 pb-1">
              <p className="flex items-baseline justify-between gap-2 pb-1.5">
                <span className="text-[0.6875rem] leading-4 font-semibold tracking-[0.04em] text-muted-foreground uppercase">What it runs on</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {ready} of {parts.length} ready
                </span>
              </p>
              <dl className="divide-y">
                {parts.map((part) => (
                  <div key={part.name} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2.5 py-2 text-sm">
                    {part.ready ? <CircleCheck className="mt-0.5 size-4 text-positive" aria-hidden /> : <CircleDashed className="mt-0.5 size-4 text-neutral-status" aria-hidden />}
                    <dt className="min-w-0">
                      <span className="font-medium">{part.name}</span>
                      {part.note == null ? null : <span className="block text-[0.8125rem] leading-5 text-pretty text-muted-foreground [overflow-wrap:anywhere]">{part.note}</span>}
                    </dt>
                    <dd className="text-right font-medium">{part.value}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <p className="border-t px-4 py-3 type-meta text-muted-foreground">
              <RefLink to="goLive">How going live works</RefLink>
            </p>
          </PopoverContent>
        </Popover>
      </div>
    </aside>
  )
}
