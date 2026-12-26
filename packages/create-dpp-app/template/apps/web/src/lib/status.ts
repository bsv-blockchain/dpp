// One map from every answer the app shows to how it is drawn: the kind of
// pill, its icon and its word. Every status in the app goes through it, so a
// pass looks the same on a check, a journal entry and a list.
//
// The kinds follow the product's rules. `positive` and `negative` are the
// only two with a hue, for an answer that is settled one way or the other.
// `neutral` is an answer that says nothing either way: unknown means the
// evidence was not available, which is not a failure. `open` is an answer
// still to come, drawn as an empty outline, so "not checked" can never be
// read as passed.
import { humanise } from './format'

export type StatusKind = 'positive' | 'negative' | 'neutral' | 'open'
export type StatusIcon = 'check' | 'cross' | 'help' | 'minus' | 'dashed' | 'clock' | 'dot' | 'flask' | 'archive' | 'send'

export interface StatusLook {
  kind: StatusKind
  icon: StatusIcon
  word: string
}

/** What is being described: a verification check, a passport, the index's or the network's answer for a journal entry, a transfer offer, a brand's product, or a plain yes or no. */
export type StatusFamily = 'check' | 'passport' | 'index' | 'network' | 'offer' | 'product' | 'yes-no'

const look = (kind: StatusKind, icon: StatusIcon, word: string): StatusLook => ({ kind, icon, word })

const LOOKS: Record<StatusFamily, Record<string, StatusLook>> = {
  check: {
    pass: look('positive', 'check', 'Pass'),
    fail: look('negative', 'cross', 'Fail'),
    unknown: look('neutral', 'help', 'Unknown'),
    'not-applicable': look('neutral', 'minus', 'Not applicable'),
    'not-checked': look('open', 'dashed', 'Not checked'),
  },
  passport: {
    active: look('neutral', 'dot', 'Active'),
    retired: look('neutral', 'archive', 'Retired'),
    'awaiting-send': look('open', 'send', 'Awaiting send'),
    'not-issued': look('open', 'dashed', 'Not issued'),
  },
  index: {
    admitted: look('positive', 'check', 'Admitted'),
    duplicate: look('positive', 'check', 'Duplicate'),
    refused: look('negative', 'cross', 'Refused'),
    unauthorised: look('negative', 'cross', 'Unauthorised'),
    pending: look('open', 'clock', 'Pending'),
    unreachable: look('open', 'clock', 'Unreachable'),
    'not-asked': look('open', 'dashed', 'Not asked'),
  },
  network: {
    accepted: look('positive', 'check', 'Accepted'),
    refused: look('negative', 'cross', 'Refused'),
    'dry-run': look('neutral', 'flask', 'Dry run'),
    'not-sent': look('neutral', 'minus', 'Not sent'),
    pending: look('open', 'clock', 'Pending'),
    unanswered: look('open', 'clock', 'Unanswered'),
  },
  offer: {
    open: look('open', 'clock', 'Open'),
    accepted: look('positive', 'check', 'Accepted'),
    transferred: look('positive', 'check', 'Transferred'),
    declined: look('neutral', 'minus', 'Declined'),
    withdrawn: look('neutral', 'minus', 'Withdrawn'),
    superseded: look('neutral', 'minus', 'Superseded'),
    expired: look('neutral', 'minus', 'Expired'),
  },
  product: {
    published: look('positive', 'check', 'Published'),
    changed: look('open', 'dashed', 'Unpublished changes'),
    draft: look('open', 'dashed', 'Draft'),
  },
  'yes-no': {
    yes: look('positive', 'check', 'Yes'),
    no: look('neutral', 'minus', 'No'),
  },
}

/** How an answer is drawn. One this map does not know is shown in its own words, as an answer that says nothing either way. */
export function statusLook(family: StatusFamily, value: string): StatusLook {
  return LOOKS[family][value] ?? look('neutral', 'minus', humanise(value))
}

/** The order counts are written in. */
const TALLY_ORDER = ['pass', 'fail', 'unknown', 'not-applicable', 'not-checked']

/** How many answers there are of each kind, in a fixed order, with nothing for a count of zero. Counts per answer: never one answer for the lot. */
export function tally(answers: Array<{ status: string }>): Array<{ status: string; count: number }> {
  const counts = new Map<string, number>()
  for (const answer of answers) counts.set(answer.status, (counts.get(answer.status) ?? 0) + 1)
  return [...counts.entries()].map(([status, count]) => ({ status, count })).sort((a, b) => (TALLY_ORDER.indexOf(a.status) + 1 || 99) - (TALLY_ORDER.indexOf(b.status) + 1 || 99))
}
