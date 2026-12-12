import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import { createArchive } from './archive.js'
import type { VerificationContext } from './model.js'
import { page, parameters } from './pages.js'
import type { Policy } from './policy.js'
import type { Store } from './store.js'
import {
  MAX_ACTIVE, MAX_BODY, MAX_RECORDS, MAX_REQUESTS_PER_MINUTE, MAX_RESULT, MAX_SUBJECTS, Problem, readObject,
} from './util.js'
import { BadInput, verify } from './verify.js'
import { capabilities, chainRecord, proof, summary } from './views.js'

export interface RegistryOptions {
  store: Store
  policy: Policy
  schemaCheck?: VerificationContext['schemaCheck']
  clock?: () => number
}

async function bodyOf(request: IncomingMessage) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers['content-type'] ?? '') ||
    request.headers['content-encoding']) throw new Problem(415, 'json-required')
  if (Number(request.headers['content-length']) > MAX_BODY) throw new Problem(413, 'body-too-large')
  let size = 0
  const chunks: Buffer[] = []
  for await (const bytes of request.iterator({ destroyOnReturn: false })) {
    size += bytes.length
    if (size > MAX_BODY) throw new Problem(413, 'body-too-large')
    chunks.push(bytes)
  }
  try {
    return readObject(Buffer.concat(chunks, size), MAX_BODY)
  } catch {
    throw new Problem(400, 'invalid-json', 'Expected one UTF-8 JSON object without duplicate keys.')
  }
}

function segment(encoded: string) {
  try {
    const id = decodeURIComponent(encoded)
    if (id && Buffer.byteLength(id) <= 512 && !/[\u0000-\u001f\u007f]/u.test(id)) return id
  } catch { /* Report a stable error below. */ }
  throw new Problem(400, 'identifier-invalid')
}

function result(status: number, data: unknown) {
  return { status, data }
}

async function dispatch(request: IncomingMessage, options: RegistryOptions, at: number) {
  const { policy, store, schemaCheck } = options
  const target = request.url ?? ''
  if (!target.startsWith('/') || target.startsWith('//') || target.includes('#') || /%(?![0-9a-f]{2})/i.test(target))
    throw new Problem(400, 'url-invalid')
  const [path, ...search] = target.split('?')
  const params = new URLSearchParams(search.join('?'))
  const method = request.method
  const header = request.headers.authorization
  const context = { now: new Date(at).toISOString(), policyId: policy.id, issuerKeys: policy.issuerKeys, schemaCheck }

  if (method === 'GET' && path === '/health') {
    await store.head()
    return result(200, { status: 'ready' })
  }
  if (method === 'GET' && path === '/capabilities') {
    parameters(params, [])
    return result(200, capabilities(policy, !!schemaCheck))
  }
  if (method === 'POST' && (path === '/validate' || path === '/attestations')) {
    const intake = path === '/attestations'
    const principal = intake ? policy.authenticate('submit', header) : undefined
    const { subject } = parameters(params, intake ? [] : ['subject'])
    const body = await bodyOf(request)
    if (intake && Object.hasOwn(body, 'tokenHistory')) throw new Problem(400, 'history-validation-only')
    const { result: validation, claim } = await verify(body, { ...context, subject })
    if (!intake) return result(200, validation)
    if (validation.outcome !== 'verified' || !claim) return result(422, { accepted: false, ...validation })
    if (!claim.subjects.length || claim.subjects.length > MAX_SUBJECTS) throw new Problem(422, 'subject-limit')
    if (!principal || !policy.maySubmit(principal, claim)) throw new Problem(403, 'filing-forbidden')

    // The previously configured grant or exact demo digest independently scopes
    // each report. An optional filing subject never changes the signed claim.
    const reports = []
    for (const passport of claim.subjects) {
      const scoped = claim.representation === 'dpp-lifecycle-json-v1'
        ? body : { representation: claim.representation, claim: claim.securedBytes }
      const checked = await verify(scoped, { ...context, subject: passport, subjectSource: 'established-binding' })
      if (checked.claim?.digest !== claim.digest || !checked.result.report || checked.result.outcome !== 'verified')
        return result(422, { accepted: false, ...checked.result })
      reports.push(checked.result.report)
    }
    await store.insert({
      ...claim,
      admission: { receivedAt: context.now, submitter: principal, policyId: policy.id, reports, checks: validation.checks },
    })
    return result(202, {
      accepted: true, attestationId: claim.attestationId, representation: claim.representation,
      mediaType: claim.mediaType, digest: claim.digest, verdict: 'valid',
      verification: { outcome: validation.outcome, checks: validation.checks, policyId: policy.id },
      anchored: false, anchorStatus: 'unanchored', inclusion: 'not-evaluated',
      note: 'Stored. Publication requires a separate operator action.',
    })
  }

  if (method === 'GET' && (path === '/attestations' || path === '/chain')) {
    const actor = policy.authenticate('read', header)
    const chain = path === '/chain'
    return result(200, await page(params, chain ? 'chain' : 'attestations', store, policy, actor, at,
      (row, subject) => chain ? chainRecord(row, policy, subject) : summary(row, policy, subject)))
  }
  const evidence = /^\/passports\/([^/]+)\/evidence-package$/.exec(path!)
  if (method === 'GET' && evidence) {
    policy.authenticate('export', header)
    if (!policy.signer) throw new Problem(503, 'export-disabled')
    parameters(params, [])
    const subject = segment(evidence[1]!)
    const snapshot = await store.head()
    const rows = []
    let size = 0
    for await (const row of store.scan({ subject }, snapshot)) {
      size += Buffer.byteLength(JSON.stringify(row))
      if (rows.length >= MAX_RECORDS || size > MAX_RESULT) throw new Problem(413, 'archive-too-large')
      rows.push(row)
    }
    if (!rows.length) throw new Problem(404, 'not-found')
    return result(200, await createArchive(rows, 'seq-' + snapshot, { ...context, subject, anchorKeys: policy.anchorKeys }, policy.signer))
  }
  const record = /^\/attestations\/([^/]+)\/proof$/.exec(path!)
  if (method === 'GET' && record) {
    policy.authenticate('read', header)
    parameters(params, [])
    const held = await store.find(segment(record[1]!))
    if (!held) throw new Problem(404, 'not-found')
    return result(200, await proof(held, store, policy, context))
  }
  throw new Problem(404, 'not-found')
}

// Fixed bounds also apply on direct connections. Put forwarded clients behind
// a gateway which knows their identities. Forwarded address headers are ignored.
export function createRegistry(options: RegistryOptions) {
  let active = 0
  const windows = new Map<string, { at: number, count: number }>()
  const server = createServer({ maxHeaderSize: 16_384, headersTimeout: 10_000, requestTimeout: 30_000 },
    async (request, response) => {
      const id = randomUUID()
      const reply = (status: number, json: string) => {
        if (response.destroyed) return
        // Discard a bounded unfinished upload without buffering. Closing its
        // socket immediately can hide a useful 4xx response behind a reset.
        const drain = !request.complete && Number(request.headers['content-length']) <= MAX_BODY * 2
        if (drain) request.resume()
        response.writeHead(status, {
          'Content-Length': Buffer.byteLength(json),
          'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff', 'X-Request-ID': id,
          ...(!request.complete && !drain && { Connection: 'close' }),
          ...(status === 401 && { 'WWW-Authenticate': 'Bearer' }),
        })
        response.end(json)
      }
      active++
      try {
        const at = (options.clock ?? Date.now)()
        const address = request.socket.remoteAddress ?? ''
        const previous = windows.get(address)
        if (active > MAX_ACTIVE) throw new Problem(503, 'busy')
        if (previous && previous.at + 60_000 > at) {
          if (++previous.count > MAX_REQUESTS_PER_MINUTE) throw new Problem(429, 'rate-limited')
        } else {
          if (windows.size >= 4096) {
            for (const [key, budget] of windows) if (budget.at + 60_000 <= at) windows.delete(key)
            if (windows.size >= 4096) throw new Problem(429, 'rate-limited')
          }
          windows.set(address, { at, count: 1 })
        }
        const outcome = await dispatch(request, options, at)
        const data = JSON.stringify(outcome.data)
        if (Buffer.byteLength(data) > MAX_RESULT) throw new Problem(413, 'result-too-large')
        reply(outcome.status, data)
      } catch (error) {
        const issue = error instanceof Problem ? error : error instanceof BadInput
          ? new Problem(400, 'invalid-request') : new Problem(503, 'service-unavailable')
        if (!(error instanceof Problem || error instanceof BadInput))
          console.error(JSON.stringify({ requestId: id, event: 'request-failed', type: error instanceof Error ? error.name : 'unknown' }))
        reply(issue.status, JSON.stringify({ error: issue.code, detail: issue.detail, requestId: id }))
      } finally {
        active--
      }
    })
  server.maxConnections = 96
  return server
}
