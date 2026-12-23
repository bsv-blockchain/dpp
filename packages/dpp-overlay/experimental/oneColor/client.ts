import { readPeerJSON } from '@bsv/overlay/RemoteSecurity.ts'
import { colorTopic, type ColorOverlayProvider } from '@bsv/color-permission-module'
import { Transaction, type ChainTracker, type LookupAnswer, type MerklePath, type STEAK } from '@bsv/sdk'
import { check } from '../../../dpp-protocol/oneColor/record.js'
import { readHistory } from '../../../dpp-protocol/oneColor/reader.js'
import { DPP_SERVICE, MAX_LOOKUP_RESULTS } from '../../src/lsDpp.js'
import { MAX_EXPORT_PART_BYTES } from '../../src/limits.js'
import type { HistoryItem, HistoryPage } from '../../src/history.js'
import type { Enrolment } from './directory.js'
import { verifiedOutputs } from './verify.js'
import {
  type Capabilities, type Endpoint, serviceFor, validCapabilities, validColourHistory, validPassportExport, wireVersion,
} from './wire.js'

export class Offline extends Error {}

/** Endpoints, credentials and timeouts are chosen by the host. No URL
 * from a passport, plan, capability response or advertisement is followed. */
export class Provider implements ColorOverlayProvider {
  readonly origin: string
  private readonly endpoint: Endpoint
  constructor(endpoint: Endpoint, private readonly transport: typeof fetch = fetch) {
    const url = new URL(endpoint.url)
    check(url.origin === endpoint.url && (url.protocol === 'https:' ||
      (url.protocol === 'http:' && url.hostname === '127.0.0.1')), 'untrusted-endpoint')
    this.endpoint = { ...endpoint }
    this.origin = url.origin
  }

  private async request<T>(path: string, body?: object, token?: string, topics?: string[]): Promise<T> {
    const headers: Record<string, string> = {}
    if (token) headers.authorization = 'Bearer ' + token
    if (body) headers['content-type'] = topics ? 'application/octet-stream' : 'application/json'
    if (topics) headers['x-topics'] = JSON.stringify(topics)
    let response: Response
    try {
      response = await this.transport(this.origin + path, {
        headers, method: body ? 'POST' : 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
        body: topics ? new Uint8Array(body as number[]) : body && JSON.stringify(body),
      })
    } catch { throw new Offline('provider-unavailable') }
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status >= 500 || response.status === 429) throw new Offline('provider-unavailable')
      throw new Error('provider-status-' + response.status)
    }
    return await readPeerJSON(response, MAX_EXPORT_PART_BYTES) as T
  }

  async capabilities(role: Capabilities['role'], scope?: string) {
    const info = await this.request<Capabilities>('/capabilities')
    check(validCapabilities(info) && info.role === role && (!scope || info.coverage === scope), 'incompatible-provider')
    const services = info.topics.filter(t => t !== 'tm_color').map(t => 'ls_' + t.slice(3))
    check(services.length === info.services.length && services.every(s => info.services.includes(s)), 'unpaired-service')
    return info
  }

  async submit(topics: string[], beef: number[], offChainValues?: number[]) {
    check(this.endpoint.submitToken && offChainValues === undefined, 'unsupported-submission')
    return this.request<STEAK>('/submit', beef, this.endpoint.submitToken, topics)
  }

  async proof(txid: string, path: MerklePath) {
    check(this.endpoint.proofToken, 'proof-token-required')
    const reply = await this.request<{ status: string, txid: string, blockHeight: number }>(
      '/arc-ingest', { txid, merklePath: path.toHex() }, this.endpoint.proofToken)
    check(reply.status === 'applied' && reply.txid === txid && reply.blockHeight === path.blockHeight, 'wrong-proof-result')
  }

  lookup(query: object, service = DPP_SERVICE) {
    return this.request<LookupAnswer>('/lookup', { service, query })
  }

  private membership(type: string, assetId: string, outpoints: string[]) {
    return this.lookup({ type, version: 1, assetId, topic: colorTopic(assetId), outpoints }, serviceFor(assetId))
  }

  admission(asset: string, points: string[]) { return this.membership('color-admission', asset, points) }
  spendability(asset: string, points: string[]) { return this.membership('color-spendability', asset, points) }

  async colourHistory(assetId: string, headers: ChainTracker) {
    const log = await this.request<{ version: string, assetId: string, transactions: number[][] }>(
      '/one-color/history?' + new URLSearchParams({ assetId }))
    check(validColourHistory(log) && log.assetId === assetId, 'invalid-asset-log')
    const txs = new Map<string, Transaction>()
    for (const beef of log.transactions) {
      const tx = Transaction.fromBEEF(beef)
      const txid = tx.id('hex')
      const related = txs.size === 0 ? assetId.startsWith(txid + '_') :
        tx.inputs.some(input => txs.has(input.sourceTXID!))
      check(related && !txs.has(txid) && await tx.verify(headers), 'invalid-asset-record')
      txs.set(txid, tx)
    }
    return txs
  }

  page(passportId: string, limit: number, cursor?: string) {
    return this.request<HistoryPage>('/history?' + new URLSearchParams({
      passportId, limit: String(limit), ...(cursor && { cursor }),
    }))
  }

  // The snapshot supplies an ordered inventory only. Bind it to actual
  // signed BEEFs and replay against local rules before exporting the bytes.
  async exportPassport({ trust, profile }: Enrolment, headers: ChainTracker, limit = 64,
    checkSpends?: (transactions: Iterable<Transaction>) => void) {
    const { passportId } = trust
    const rows: HistoryItem[] = []
    let snapshot: string | undefined
    let after = 0, cursor: string | undefined
    do {
      const page = await this.page(passportId, limit, cursor)
      const { scope, items, snapshotId, nextCursor } = page
      const { from, to } = scope.sequenceRange
      check(page.pageVersion === '1' && page.pageSize === limit && scope.source === DPP_SERVICE &&
        'passportId' in scope.query && Object.keys(scope.query).length === 1 && scope.query.passportId === passportId &&
        typeof snapshotId === 'string' && snapshotId && Number.isSafeInteger(to) && Array.isArray(items) &&
        (!snapshot || snapshotId === snapshot) && items.length <= limit && to >= after &&
        from === Math.min(after + 1, to) && page.truncated === !!nextCursor &&
        page.completeForSnapshot === (nextCursor === null) && (!nextCursor || items.length === limit), 'invalid-snapshot')
      snapshot = snapshotId
      for (const item of items) {
        check(Number.isSafeInteger(item.sequence) && item.sequence > after && item.sequence <= to &&
          rows.length < MAX_LOOKUP_RESULTS, 'bad-history-range')
        after = item.sequence
        rows.push(item)
      }
      check(!nextCursor || after === to, 'history-gap')
      cursor = nextCursor ?? undefined
    } while (cursor)
    const answer = await this.lookup({ passportId })
    const records = await verifiedOutputs(answer, headers)
    // A valid spend can conflict with the expected deployment. Let the
    // writer stop on those bytes before applying the passport's pins.
    checkSpends?.(records.values())
    check(records.size === rows.length, 'history-changed')
    const transactions = rows.map(item => {
      const tx = records.get(item.txid + ':' + item.outputIndex)
      check(tx, 'missing-history-record')
      return tx
    })
    const history = transactions.map(tx => tx.toHex())
    const report = readHistory(history, trust, profile)
    check((!rows.length || !report.refusal) && report.history.length === rows.length, report.refusal ?? 'invalid-history')
    for (const [i, row] of rows.entries()) {
      const { body, recordId } = report.history[i]
      check(body.op === row.op && body.timestamp === row.timestamp && recordId === row.txid + ':' + row.outputIndex &&
        row.previousTxid === (rows[i - 1]?.txid ?? '') && row.spent === (i + 1 < rows.length) &&
        row.spendingTxid === (rows[i + 1]?.txid ?? ''), 'inconsistent-history')
    }
    const result = { version: wireVersion, snapshot, passportId, history, indexes: rows.map(r => r.outputIndex),
      beefs: transactions.map(tx => tx.toBEEF()) }
    check(validPassportExport(result), 'invalid-export')
    return result
  }
}
