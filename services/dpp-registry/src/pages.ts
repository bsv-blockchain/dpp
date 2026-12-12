import { createHmac, timingSafeEqual } from 'node:crypto'
import { jcsString } from '@bsv/dpp-credentials/epcis-lifecycle'
import type { Policy } from './policy.js'
import { type FilterBy, type Store } from './store.js'
import { instant, CURSOR_AGE_MS, DEFAULT_PAGE, MAX_PAGE, MAX_RESULT, MAX_UNPAGED, Problem, sha256 } from './util.js'
import type { StoredRecord } from './model.js'

type Params = Record<string, string>
type Position = { snapshot: number, after: number, expires: number, scope: string, limit: number }

export function parameters(params: URLSearchParams, allowed: string[]): Params {
  const query: Params = Object.create(null)
  for (const [name, value] of params) {
    if (!allowed.includes(name) || Object.hasOwn(query, name)) throw new Problem(400, 'query-invalid')
    if (!value || value.length > (name === 'cursor' ? 2048 : 512) || /[\u0000-\u001f\u007f\ufffd]/u.test(value))
      throw new Problem(400, name === 'cursor' ? 'cursor-invalid' : name === 'limit' ? 'limit-invalid' : 'query-invalid')
    query[name] = value
  }
  return query
}

function filterFor(q: Params): FilterBy {
  const filter: FilterBy = { ...q }
  for (const name of ['from', 'to'] as const) {
    if (q[name]) {
      if (!/(Z|[+]00:00)$/.test(q[name])) throw new Problem(400, 'time-invalid')
      filter[name] = instant(q[name])
    }
  }
  if (filter.from && filter.to && filter.to < filter.from) throw new Problem(400, 'time-invalid')
  if (q.representation && !['dpp-lifecycle-json-v1', 'dpp-epcis-lifecycle-json@1',
    'vc-di-ecdsa-rdfc-2019@1', 'vsc-seal-json-v1', 'epcis-event-vc@1', 'legacy-uora-json']
    .includes(q.representation)) throw new Problem(400, 'representation-invalid')
  return filter
}

function sign(key: Buffer, payload: string) {
  return createHmac('sha256', key).update('dpp-registry/cursor/1\0' + payload).digest('base64url')
}

function encode(key: Buffer, position: Position) {
  const payload = Buffer.from(JSON.stringify(position)).toString('base64url')
  return payload + '.' + sign(key, payload)
}

function decode(key: Buffer, value: string, scope: string, limit: number | undefined, at: number): Position {
  const [payload, signature, ...extra] = value.split('.')
  const invalid = new Problem(400, 'cursor-invalid')
  if (!payload || !signature || extra.length || !/^[A-Za-z0-9_-]{43}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(sign(key, payload)), Buffer.from(signature))) throw invalid
  const position: Position = JSON.parse(Buffer.from(payload, 'base64url').toString())
  if (position.scope !== scope || (limit && position.limit !== limit)) throw invalid
  if (position.expires <= at) throw new Problem(410, 'snapshot-expired', 'Restart without a cursor.')
  return position
}

export async function page(
  params: URLSearchParams, operation: 'chain' | 'attestations', store: Store, policy: Policy,
  principal: string, at: number, present: (record: StoredRecord, subject?: string) => object,
) {
  const chain = operation === 'chain'
  const { limit, cursor, ...query } = parameters(params, ['limit', 'cursor', ...(chain
    ? ['passportId'] : ['subject', 'issuer', 'type', 'representation', 'from', 'to'])])
  if (chain && !query.passportId) throw new Problem(400, 'passport-required')
  const filters = chain ? { subject: query.passportId } : filterFor(query)
  const unpaged = chain && limit == null && cursor == null
  if (limit != null && (!/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > MAX_PAGE))
    throw new Problem(400, 'limit-invalid')
  const scope = sha256(jcsString({ operation, principal, policy: policy.id, query }))
  const current = await store.head()
  const position = cursor ? decode(policy.cursorKey, cursor, scope, limit ? Number(limit) : undefined, at)
    : { snapshot: current, after: 0, scope, expires: at + CURSOR_AGE_MS, limit: limit ? Number(limit) : DEFAULT_PAGE }
  if (position.snapshot > current) throw new Problem(410, 'snapshot-expired', 'Restart without a cursor.')

  const items: object[] = []
  let truncated = false
  let size = 0
  for await (const row of store.scan(filters, position.snapshot, position.after)) {
    if (!unpaged && items.length === position.limit) {
      truncated = true
      break
    }
    const item = present(row, filters.subject)
    size += Buffer.byteLength(JSON.stringify(item))
    if (size > MAX_RESULT || items.length >= MAX_UNPAGED)
      throw new Problem(413, 'result-too-large', 'Request a smaller page using limit.')
    items.push(item)
    position.after = row.sequence
  }
  if (chain && !items.length) throw new Problem(404, 'not-found')
  if (unpaged) return { passportId: query.passportId, records: items }
  return {
    pageVersion: '1', ...(chain && { passportId: query.passportId }), items,
    nextCursor: truncated ? encode(policy.cursorKey, position) : null,
    snapshotId: 'seq-' + position.snapshot,
    scope: { source: 'registry/' + operation, query, sequenceRange: { from: 0, to: position.snapshot } },
    truncated, completeForSnapshot: !truncated, pageSize: position.limit,
  }
}
