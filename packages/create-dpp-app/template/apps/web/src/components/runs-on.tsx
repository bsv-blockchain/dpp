// What the app is running on, a line each: a tick for what is ready for real
// use, a dashed ring for a stand-in. The bar at the top of a draft
// deployment and the Start here page both show it, in the same words.
import type { ReactNode } from 'react'
import { cn } from 'cn'
import { CircleCheck, CircleDashed } from 'lucide-react'
import { DemoTag } from '@/components/bits'
import type { Health } from '@/lib/api'
import type { Account } from '@/lib/session'

interface Part {
  name: string
  /** What this part is for. */
  what: string
  /** It is the real thing, not a stand-in. */
  ready: boolean
  /** What it is now, in a word or two. */
  value: ReactNode
  /** What that means, in a short line. */
  note?: string
}

/** A web address without its scheme, for a line that only has to be recognised. */
const hostOf = (url: string): string => url.replace(/^https?:\/\//, '').replace(/\/$/, '')

function partsOf(health: Health, account: Account): Part[] {
  const { index, identifiers, devSession } = health
  const real = health.network === 'main'
  return [
    {
      name: 'Database',
      what: 'Keeps brands, passports and accounts.',
      ready: devSession == null,
      value: devSession == null ? 'Connected' : 'In memory',
      note: devSession == null ? undefined : 'Records are lost when the app stops.',
    },
    {
      name: 'Sign-in',
      what: 'Lets only a brand’s members act for it.',
      ready: health.signIn,
      value: health.signIn ? 'On' : 'Off',
      note: health.signIn
        ? account.signedIn
          ? `Signed in as ${account.name ?? account.email ?? 'a member'}.`
          : 'Nobody is signed in.'
        : devSession != null
          ? 'Everyone shares one account. Comes on with the database.'
          : 'No sign-in is set up.',
    },
    {
      name: 'Wallet',
      what: 'Pays the fee for each published entry.',
      ready: health.wallet === 'toolbox',
      value: health.wallet === 'toolbox' ? 'Real' : 'Test wallet',
      note: health.wallet === 'toolbox' ? undefined : 'Sends nothing and spends nothing.',
    },
    {
      name: 'Index',
      what: 'Where readers look up a passport.',
      ready: index.joined,
      value: index.inProcess ? 'Built in' : index.joined ? 'Joined' : 'Not joined',
      note: index.inProcess
        ? index.configured == null
          ? 'Only this app can find its passports.'
          : `${hostOf(index.configured)} is set up, not joined yet.`
        : hostOf(index.url),
    },
    {
      name: 'Network',
      what: 'The blockchain that entries are written to.',
      ready: real,
      value: real ? 'Main' : 'Test',
      note: real ? undefined : 'A practice network. Nothing on it has value.',
    },
    {
      name: 'Default GS1 prefix',
      what: 'Starts each new product number.',
      ready: !identifiers.demonstration,
      value: (
        <span className="inline-flex flex-wrap items-center justify-end gap-2">
          <span className="font-mono">{identifiers.prefix}</span>
          {identifiers.demonstration ? <DemoTag /> : null}
        </span>
      ),
      note: identifiers.demonstration
        ? 'Products use demonstration numbers unless the brand selects a verified GTIN.'
        : undefined,
    },
  ]
}

/** The parts, a line each. `explained` also says what each one is for. */
export function RunsOn({
  health,
  account,
  explained = false,
  className,
}: {
  health: Health
  account: Account
  explained?: boolean
  className?: string
}) {
  return (
    <dl className={cn('divide-y', className)}>
      {partsOf(health, account).map((part) => (
        <div
          key={part.name}
          className={cn(
            'grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2.5 text-sm',
            explained
              ? 'px-4 py-3 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,11rem)] sm:gap-x-4 sm:px-5'
              : 'py-2'
          )}
        >
          {part.ready ? (
            <CircleCheck className="mt-0.5 size-4 text-positive" aria-hidden />
          ) : (
            <CircleDashed className="mt-0.5 size-4 text-neutral-status" aria-hidden />
          )}
          <dt className="min-w-0">
            <span className="font-medium">{part.name}</span>
            <span className="sr-only">{part.ready ? ' (ready)' : ' (a stand-in)'}</span>
            {explained ? (
              <span className="block text-[0.8125rem] leading-5 text-pretty text-muted-foreground">{part.what}</span>
            ) : null}
            {part.note == null ? null : (
              <span
                className={cn(
                  'block text-[0.8125rem] leading-5 text-pretty text-muted-foreground [overflow-wrap:anywhere]',
                  explained && 'sm:hidden'
                )}
              >
                {part.note}
              </span>
            )}
          </dt>
          {explained ? (
            <dd className="hidden text-[0.8125rem] leading-5 text-pretty text-muted-foreground [overflow-wrap:anywhere] sm:block">
              {part.note}
            </dd>
          ) : null}
          <dd className="text-right font-medium">{part.value}</dd>
        </div>
      ))}
    </dl>
  )
}
