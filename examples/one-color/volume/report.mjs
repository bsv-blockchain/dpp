import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

export const walletDigest = '97ea2b255401aa34ef804b9150906f5c824f1f6fbcb629ac1b044a86b7dc6689'
// Earlier v2 observations used the synchroniser from the preview.1 archive.
const previousProviderFiles = {
  'packages/dpp-overlay/src/index.js': '546ca741714143fa18a830292531779e7d845fdc47223676306007475e5720e3',
  'packages/dpp-overlay/experimental/oneColor/colour.js': 'a17d18c9bd7092b9e33ecdcdd02e54b888ad33088f4954fd2da5cdbf8a55022c',
}
// Fresh trials install the host and its matching synchroniser together.
export const providerFiles = {
  'packages/dpp-overlay/src/index.js': 'c4e1c2706b047afa97e6541d32061291e92b803b5bc237d036fdf66417bacbe1',
  'packages/dpp-overlay/src/sync.js': 'ccb1952994d8a937a5b0802e6fe985506e6adce2069753746357bda853ca4d23',
  'packages/dpp-overlay/experimental/oneColor/colour.js': 'a17d18c9bd7092b9e33ecdcdd02e54b888ad33088f4954fd2da5cdbf8a55022c',
}
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const sum = values => values.reduce((a, b) => a + b, 0)
const round = n => +n.toFixed(6)
export const elapsed = start => round(performance.now() - start)
const duration = n => Number.isFinite(n) && n >= 0
const positive = n => Number.isSafeInteger(n) && n > 0

export function count(raw, max) {
  assert(typeof raw === 'string' && /^[1-9][0-9]*$/.test(raw) && Number(raw) <= max, 'Expected a count from 1 to ' + max)
  return Number(raw)
}

export function distribution(samples) {
  assert(samples.length && samples.every(duration), 'Invalid timings')
  const sorted = [...samples].sort((a, b) => a - b)
  const rank = p => round(sorted[Math.ceil(sorted.length * p) - 1])
  return { count: samples.length, total: round(sum(samples)), p50: rank(0.5), p95: rank(0.95),
    p99: rank(0.99), max: rank(1) }
}

// Recompute totals from observations. Only the live exercise revalidates
// the signatures, BEEFs, provider responses and loss of both listeners.
export function summarise(data) {
  const { assets, routes, cohorts, catalogues } = data
  const preview = data.format === 'dpp-volume@1'
  assert((preview || data.format === 'dpp-volume@2') && data.walletDigest === walletDigest && typeof data.node === 'string')
  const build = isDeepStrictEqual(data.providerFiles, previousProviderFiles) ? previousProviderFiles : providerFiles
  assert.deepEqual(data.providerFiles, preview ? undefined : build)
  assert(positive(assets) && assets <= 1000 && positive(routes) && routes <= 100000)
  assert.equal(cohorts.length, Math.ceil(assets / 64))
  const cases = [], packets = [], fees = [], seen = new Set()
  for (const [i, group] of cohorts.entries()) {
    assert.equal(group.cases.length, Math.min(64, assets - 64 * i))
    assert.equal(group.scope, digest(group.cases.map(c => c.assetId).sort()), 'Changed coverage')
    assert.deepEqual(group.controls, { missingService: 'unavailable', foreignPoint: 'absent',
      mismatchedService: 'rejected', duplicateGenesis: 'still-spent', withdrawnRoot: 'unverified',
      duplicatePull: 'unchanged', originalHosts: 'offline',
      ...(!preview && { duplicateRetirement: 'duplicate', recoveredRetirement: 'duplicate' }) })
    assert(positive(group.retainedBytes) && positive(group.documentBytes))
    assert(Number.isSafeInteger(group.repaired) && group.repaired >= 0 && group.repaired <= group.cases.length + 4)
    assert(group.rebuildMs + 0.001 >= group.readyMs + group.passportPullMs + group.colourPullMs, 'Invalid rebuild time')
    for (const [j, sample] of group.cases.entries()) {
      const { records, assetId, recovered } = sample
      const retired = j === 0
      assert.equal(records.length, retired ? 5 : 1)
      assert.equal(assetId, records[0].txid + '_0')
      assert.equal(recovered.assetId, assetId)
      assert.deepEqual(recovered.records, records.map(r => r.txid))
      assert.deepEqual(recovered.heights, records.map(r => r.height))
      const points = records.map(r => r.txid + ':0')
      assert.deepEqual(recovered.admitted, retired ? points.slice(0, -1) : points)
      assert.deepEqual(recovered.spendable, retired ? [] : points)
      assert.equal(recovered.fees.length, records.length)
      for (const [k, row] of records.entries()) {
        assert(/^[0-9a-f]{64}$/.test(row.txid) && !seen.has(row.txid), 'Invalid or repeated transaction')
        seen.add(row.txid)
        assert.equal(row.height, 890000 + 5 * cases.length + k)
        assert.equal(row.header, preview && k === 4 ? 'none' : 'admitted')
        assert(positive(row.signedBytes) && positive(row.proofBytes) && positive(row.beefBytes) &&
          row.beefBytes >= row.signedBytes + row.proofBytes)
        const fee = recovered.fees[k]
        assert(positive(fee) && fee <= 100 && fee >= Math.ceil(row.signedBytes / 1000))
        fees.push(fee)
      }
      cases.push(sample)
      packets.push(...records)
    }
  }
  assert.deepEqual(catalogues.map(c => c.syntheticIds), [...new Set([Math.min(1000, routes), routes])])
  for (const c of catalogues) {
    assert.equal(c.documents, Math.ceil(c.syntheticIds / 64))
    assert.equal(c.conflictingBatch, 'rolled-back')
    assert.deepEqual(Object.keys(c).sort(), ['buildMs', 'conflictingBatch', 'databaseBytes', 'documentBytes',
      'documents', 'largestBytes', 'queriesMs', 'reopenMs', 'scanMs', 'syntheticIds'])
    assert.deepEqual(Object.keys(c.queriesMs).sort(), ['count', 'max', 'p50', 'p95', 'p99', 'total'])
    assert(positive(c.databaseBytes) && positive(c.largestBytes) && positive(c.documentBytes) &&
      c.documentBytes >= c.largestBytes && c.documentBytes <= c.largestBytes * c.documents)
    assert([c.buildMs, c.reopenMs, c.scanMs].every(duration))
    const { count: n, total, p50, p95, p99, max } = c.queriesMs
    assert(n === c.syntheticIds && [total, p50, p95, p99, max].every(duration) &&
      p50 <= p95 && p95 <= p99 && p99 <= max && max <= total && total <= c.scanMs)
  }
  const grouped = key => sum(cohorts.map(c => c[key]))
  const byRecord = key => sum(packets.map(r => r[key]))
  const perGroup = ['signingMs', 'retentionMs', 'startupMs', 'coldMs', 'discoveryMs', 'readyMs',
    'passportPullMs', 'colourPullMs', 'rebuildMs', 'repeatPassportMs', 'repeatColourMs', 'independentReadMs']
  const timings = Object.fromEntries(perGroup.map(key => [key, distribution(cohorts.map(c => c[key]))]))
  const submission = distribution(packets.map(r => r.passportMs + r.colourMs))
  assert(submission.total > 0)
  return { format: preview ? 'dpp-volume-report@1' : 'dpp-volume-report@2',
    status: 'local-rehearsal', node: data.node, walletDigest, ...(!preview && { providerFiles: build }),
    observationsDigest: digest(data), transactionDigest: digest([...seen]),
    signed: { assets, cohorts: cohorts.length, transactions: packets.length,
      retired: cohorts.length, localUnspent: assets - cohorts.length, controlsPerGroup: cohorts[0].controls,
      terminalHeadersReportingNone: packets.filter(r => r.header === 'none').length,
      recoveredHistories: cases.length, repairedRecords: grouped('repaired'),
      signedBytes: byRecord('signedBytes'), beefBytes: byRecord('beefBytes'), proofBytes: byRecord('proofBytes'),
      retainedBytes: grouped('retainedBytes'), capabilityBytes: grouped('documentBytes'), fixtureFeeSatoshis: sum(fees),
      pairedSubmissionsPerSecond: round(1000 * packets.length / submission.total),
      pairedSubmissionMs: submission, colourDeploymentMs: distribution(cases.map(c => c.records[0].colourMs)),
      verifiedReadMs: distribution(cases.map(c => c.readMs)), perGroup: timings },
    syntheticRoutingOnly: catalogues, broadcasts: 0, publicDiscovery: 'unmeasured', operatorCost: 'unmeasured',
    liveFees: 'unmeasured', settlement: 'unknown', globalSpendability: 'unknown' }
}
