// The history of one passport on the brand's page: one entry per thing
// written, oldest first, with who wrote it, when, and how far it has got. The
// journal's own answers, one per column of the record, are behind a toggle:
// they matter when something is stuck, and to whoever runs the platform.
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Copyable, Section, Status, StatusPill, YesNo } from '@/components/bits'
import { TermHint } from '@/components/term-hint'
import { Timeline } from '@/components/timeline'
import type { StateView } from '@/lib/api'
import { shortTxid } from '@/lib/format'
import { isDraftEntry, standingOf } from '@/lib/history'
import { opLabel } from '@/lib/reading'

/** What each of the journal's answers means. */
const TERMS = {
  index: 'What the index said when this entry was announced to it. Readers ask the index for a passport, so an entry it has not admitted is one they cannot see yet.',
  network: 'What the BSV network said when the transaction was sent. Dry run means the test wallet stood in for the network and nothing was sent.',
  proof: 'Whether this platform holds a proof that the transaction is in a block.',
  testProof: 'A proof this app made for itself, so you can try what follows one. Nothing was sent to the blockchain.',
  pushed: 'Has the index received that proof?',
}

function JournalAnswers({ state }: { state: StateView }) {
  const draft = isDraftEntry(state)
  const answers: Array<[ReactNode, ReactNode]> = [
    [<TermHint key="t" term="Index">{TERMS.index}</TermHint>, <Status key="v" family="index" value={state.index} />],
    [<TermHint key="t" term="Network">{TERMS.network}</TermHint>, <Status key="v" family="network" value={state.network} />],
    [<TermHint key="t" term={draft ? 'Test proof' : 'Proof held'}>{draft ? TERMS.testProof : TERMS.proof}</TermHint>, <YesNo key="v" value={state.proven} />],
    [<TermHint key="t" term="Proof with the index">{TERMS.pushed}</TermHint>, <YesNo key="v" value={state.proofPushed} />],
    // A test proof names a block that does not exist, so a draft shows none.
    ...(draft ? [] : [['Block', state.blockHeight ?? <span className="text-muted-foreground">None yet</span>] as [ReactNode, ReactNode]]),
    [
      'Transaction ID',
      <Copyable key="v" text={state.txid} label="Copy the transaction ID">
        {shortTxid(state.txid)}
      </Copyable>,
    ],
  ]
  return (
    <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 rounded-lg bg-well px-4 py-2.5 min-[26rem]:grid-cols-2 lg:grid-cols-3">
      {answers.map(([term, answer], at) => (
        <div key={at} className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-3">
          <dt className="text-sm text-muted-foreground">{term}</dt>
          <dd className="min-w-0 text-sm">{answer}</dd>
        </div>
      ))}
    </dl>
  )
}

export function PassportHistory({ states, party }: { states: StateView[]; party: (party: string) => ReactNode }) {
  const [technical, setTechnical] = useState(false)
  const waiting = states.filter((state) => standingOf(state).kind === 'open').length
  const draft = states.length > 0 && states.every(isDraftEntry)
  return (
    <Section
      title="History"
      description={
        <>
          Oldest first.{' '}
          {draft ? 'These are drafts, so any proof is a test one made by this app.' : waiting === 0 ? null : `${waiting} ${waiting === 1 ? 'entry is' : 'entries are'} still on the way to being proven.`}{' '}
          {waiting === 0 ? null : (
            <>
              <Link to="/operations" className="link">
                Operations
              </Link>{' '}
              shows what is left to do.
            </>
          )}
        </>
      }
      action={
        <Button type="button" variant="ghost" size="sm" className="-mx-2.5 text-primary" aria-pressed={technical} onClick={() => setTechnical(!technical)}>
          {technical ? 'Hide technical details' : 'Show technical details'}
        </Button>
      }
    >
      <div className="rounded-card border bg-card p-4 shadow-elevation-1 sm:p-6">
        <Timeline
          entries={states.map((state) => {
            const standing = standingOf(state)
            return {
              key: state.txid,
              title: opLabel(state.op),
              code: technical ? state.op : undefined,
              time: state.timestamp,
              open: standing.kind === 'open',
              tag: (
                <StatusPill kind={standing.kind} icon={standing.icon}>
                  {standing.word}
                </StatusPill>
              ),
              detail: (
                <>
                  <p>By {party(state.actor)}</p>
                  {state.refusal == null ? null : <p>{state.refusal}</p>}
                </>
              ),
              aside: technical ? <JournalAnswers state={state} /> : undefined,
            }
          })}
        />
      </div>
    </Section>
  )
}
