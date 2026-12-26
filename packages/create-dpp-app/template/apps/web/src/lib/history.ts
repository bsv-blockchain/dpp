// How far one entry of a passport's history has got, in one answer. The
// journal keeps the index's answer, the network's answer and the proof
// apart, and the page can show each; this is the line a person reads first.
import type { StateView } from './api'
import type { StatusIcon, StatusKind } from './status'

export interface Standing {
  kind: StatusKind
  icon: StatusIcon
  word: string
}

/** An app in draft mode answers for the network itself, so nothing it wrote is on the blockchain. */
export const isDraftEntry = (state: Pick<StateView, 'network'>): boolean => state.network === 'dry-run'

/** What stops an entry comes first, then what it still waits for, then that it is done. */
export function standingOf(state: Pick<StateView, 'index' | 'network' | 'proven' | 'proofPushed'>): Standing {
  if (state.network === 'refused') return { kind: 'negative', icon: 'cross', word: 'Refused by the network' }
  if (state.index === 'refused' || state.index === 'unauthorised') return { kind: 'negative', icon: 'cross', word: 'Refused by the index' }
  const draft = isDraftEntry(state)
  if (!draft && state.network !== 'accepted') return { kind: 'open', icon: 'send', word: state.network === 'not-sent' ? 'Not sent' : 'Waiting for the network' }
  if (state.index !== 'admitted' && state.index !== 'duplicate') return { kind: 'open', icon: 'clock', word: 'Waiting for the index' }
  if (!state.proven) return { kind: 'open', icon: 'clock', word: draft ? 'Waiting for a test proof' : 'Waiting for a block' }
  if (!state.proofPushed) return { kind: 'open', icon: 'clock', word: draft ? 'Sending the test proof' : 'Sending the proof' }
  // A test proof is made by this app. It is never drawn like a real one.
  return draft ? { kind: 'neutral', icon: 'flask', word: 'Test proof' } : { kind: 'positive', icon: 'check', word: 'Proven' }
}
