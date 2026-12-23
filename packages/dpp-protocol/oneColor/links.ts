import {
  ALLOCATION, check, FORMAT, REPLACEMENT, RESULT, sameMap, supportsFindings, type Body, type Endpoint, type EventData, type Format, type PlanReference,
} from './record.js'

export type AllocationLink =
  | { role: 'reserve', digest: string }
  | { role: 'produce', digest: string, sources: Endpoint[] }
  | { role: 'consume' | 'retain', digest: string, result: string, outputs: Endpoint[], target: string }
export type Link = ReplacementLink | AllocationLink
type ReplacementLink =
  | { role: 'reservation', digest: string }
  | { role: 'successor', digest: string, source: Endpoint }
  | { role: 'closure', digest: string, successor: Endpoint, target: string }

/** One signed plan, one position. The source points forward only once the
 * replacement has a real deployment outpoint. */
export function replacementEvent(link: ReplacementLink, format: Format = FORMAT): EventData {
  const approval: PlanReference = { purpose: 'approval', representation: REPLACEMENT, digest: link.digest }
  const eventFormat = 'dpp-event@1'
  switch (link.role) {
    case 'reservation':
      return {
        eventFormat, changeReason: 'hold', ...(!supportsFindings(format) && { scope: 'replacement' }),
        references: [approval],
      }
    case 'successor':
      return { eventFormat, changeReason: 'succession', references: [approval, { purpose: 'source', ...link.source }] }
    case 'closure':
      return {
        eventFormat, changeReason: 'succession',
        references: [approval, { purpose: 'successor', ...link.successor }, { purpose: 'target', recordId: link.target }],
      }
  }
}

const outpoint = /^[0-9a-f]{64}:(0|[1-9][0-9]{0,9})$/
export function allocationEvent(link: AllocationLink): EventData {
  const references: NonNullable<EventData['references']> = [
    { purpose: 'approval', representation: ALLOCATION, digest: link.digest },
  ]
  if (link.role === 'produce') {
    for (const source of link.sources) references.push({ purpose: 'source', ...source })
  } else if (link.role !== 'reserve') {
    references.push({ purpose: 'detail', representation: RESULT, digest: link.result })
    for (const output of link.outputs) references.push({ purpose: 'successor', ...output })
    references.push({ purpose: 'target', recordId: link.target })
  }
  return { eventFormat: 'dpp-event@1', references,
    changeReason: link.role === 'reserve' ? 'hold' : link.role === 'retain' ? 'profile:allocation' : 'succession' }
}

function allocationLink(body: Body, digest: string): AllocationLink {
  const event = body.event!
  const refs = event.references!
  const ends = (purpose: 'source' | 'successor', start: number, end: number) => {
    check(end > start && end - start <= 16, 'bad-participant-count')
    const ids = new Set<string>()
    return refs.slice(start, end).map(ref => {
      check(ref.purpose === purpose, 'bad-relationship')
      const { passportId, genesis, recordId } = ref
      check(typeof passportId === 'string' && passportId.length && passportId !== body.passportId &&
        !ids.has(passportId), 'cyclic-relationship')
      ids.add(passportId)
      check([genesis, recordId].every(p => typeof p === 'string' && /^[a-f0-9]{64}:0$/.test(p)) &&
        (purpose === 'source' ? recordId !== genesis : recordId === genesis), 'bad-endpoint')
      return { passportId, genesis, recordId }
    })
  }
  let link: AllocationLink
  if (body.op === 'UPDATE' && event.changeReason === 'hold') link = { role: 'reserve', digest }
  else if (body.op === 'ISSUE') link = { role: 'produce', digest, sources: ends('source', 1, refs.length) }
  else {
    const detail = refs[1], target = refs.at(-1)
    check((body.op === 'RETIRE' || body.op === 'UPDATE') && target?.purpose === 'target' &&
      target.recordId === body.previous && detail?.purpose === 'detail' && typeof detail.digest === 'string' &&
      /^[a-f0-9]{64}$/.test(detail.digest), 'bad-relationship')
    link = { role: body.op === 'RETIRE' ? 'consume' : 'retain', digest, result: detail.digest,
      outputs: ends('successor', 2, refs.length - 1), target: target.recordId }
  }
  check(sameMap(event, allocationEvent(link)), 'bad-relationship')
  return link
}

export function readLink(body: Body, allocation = false): Link | undefined {
  const event = body.event
  if (!event) return
  const reserved = supportsFindings(body.format)
    ? event.changeReason === 'hold' && event.references?.[0]?.purpose === 'approval'
    : event.scope === 'replacement'
  if (body.op !== 'ISSUE' && !reserved && event.changeReason !== 'succession' &&
    event.changeReason !== 'profile:allocation') return
  check(Array.isArray(event.references), 'bad-relationship')
  const [approval, peer, target] = event.references
  check(approval?.purpose === 'approval' && typeof approval.digest === 'string' &&
    /^[a-f0-9]{64}$/.test(approval.digest), 'bad-relationship')
  const { digest } = approval
  if (allocation) {
    check(approval.representation === ALLOCATION, 'bad-relationship')
    return allocationLink(body, digest)
  }
  let link: Link
  if (body.op === 'UPDATE') {
    link = { role: 'reservation', digest }
  } else {
    check(peer?.purpose === 'source' || peer?.purpose === 'successor', 'bad-relationship')
    const { passportId, genesis, recordId } = peer
    check(typeof passportId === 'string' && passportId.length > 0 && passportId !== body.passportId, 'cyclic-relationship')
    check(typeof genesis === 'string' && /^[a-f0-9]{64}:0$/.test(genesis) &&
      typeof recordId === 'string' && outpoint.test(recordId) &&
      Number(recordId.split(':')[1]) <= 0xffffffff, 'bad-relationship')
    if (body.op === 'ISSUE') {
      link = { role: 'successor', digest, source: { passportId, genesis, recordId } }
    } else {
      check(body.op === 'RETIRE' && target?.purpose === 'target' && target.recordId === body.previous &&
        recordId === genesis, 'bad-relationship')
      link = { role: 'closure', digest, successor: { passportId, genesis, recordId }, target: target.recordId }
    }
  }
  // Reconstruct the closed map, including reference order and purpose.
  check(sameMap(event, replacementEvent(link, body.format)), 'bad-relationship')
  return link
}
