import { createHash } from 'node:crypto'
import { MongoClient } from 'mongodb'
import type { CapabilityDocument } from './capabilities.js'
import { ComparisonHistory } from './comparisonHistory.js'
import { compareHoldings, monitor } from './comparison.js'

function endpoint(value: string) {
  const url = new URL(value)
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
  if (url.search || url.hash || url.username || url.password ||
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) throw new Error('Invalid index URL')
  return url.href.replace(/\/+$/, '')
}

/** Use separate, read-only credentials. No startup migrations or local database writes. */
function target(env: NodeJS.ProcessEnv, prefix: '' | 'REPLICA_') {
  const uri = env[prefix + 'MONGO_URL']
  const db = env[prefix + 'MONGO_DB']
  const base = env[prefix ? 'REPLICA_URL' : 'PUBLIC_URL']
  if (!uri || !db || !base) throw new Error('Both indexes require explicit URLs, MongoDB addresses and database names')
  try {
    const url = endpoint(base)
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000, socketTimeoutMS: 60_000, appName: 'dpp-index-compare' })
    const hosts = client.options.srvHost ?? client.options.hosts.map(host => host.toString()).sort().join(',')
    return {
      url, client, hosts, db,
      async read() {
        const response = await fetch(url + '/capabilities', { redirect: 'error', signal: AbortSignal.timeout(10_000) })
        if (!response.ok) throw new Error('Capabilities unavailable')
        return { url, db: client.db(db), capabilities: await response.json() as CapabilityDocument }
      },
    }
  } catch {
    throw new Error('Invalid index or MongoDB configuration')
  }
}

type Report = Parameters<Parameters<typeof monitor>[2]>[0]
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const storeScope = (peers: ReturnType<typeof target>[]) => peers.map(({ url, hosts, db }) => [url, hosts, db])

// One private summary for a comparison started by the same supervised job.
// Include the ordered store endpoints in the scope without exposing connection strings.
function receipt(report: Report, peers: ReturnType<typeof target>[], startedAt: string) {
  const data = {
    format: 'dpp-index-comparison@1',
    scope: hash(storeScope(peers)),
    bases: peers.map(peer => peer.url),
    startedAt, at: report.at, event: report.event,
    ok: report.result?.ok === true,
    implementations: report.result?.implementations ?? [],
    topics: report.result?.topics.map(t => ({
      topic: t.topic, ...t.inventory,
      drift: !t.history.equal || !t.current.equal,
      invalid: !!(t.invalidLeft.length || t.invalidRight.length),
      loss: !t.retention.ok,
    })) ?? [],
  }
  return { ...data, checksum: hash(data) }
}

export async function runComparison(env: NodeJS.ProcessEnv,
  emit: (report: Report & { receipt?: ReturnType<typeof receipt> }) => void | Promise<void> =
    report => console.log(JSON.stringify(report.receipt ?? report)), signal?: AbortSignal) {
  const interval = env.COMPARE_INTERVAL_MS?.trim() || '0'
  const ms = Number(interval)
  if (!/^\d+$/.test(interval) || (ms !== 0 && (ms < 1000 || ms > 2_147_483_647))) {
    throw new Error('COMPARE_INTERVAL_MS must be 0 or between 1000 and 2147483647 milliseconds')
  }
  const a = target(env, '')
  const b = target(env, 'REPLICA_')
  try {
    if (a.url === b.url || (a.hosts === b.hosts && a.db === b.db)) throw new Error('Two distinct indexes are required')
    const initialise = env.COMPARE_INITIALISE?.trim() || '0'
    if (!['0', '1'].includes(initialise) || (initialise === '1' && ms !== 0)) {
      throw new Error('COMPARE_INITIALISE must be 0 or 1 and initialisation requires a single comparison')
    }
    const scope = JSON.stringify(storeScope([a, b]))
    const retraction = env.COMPARE_RETRACTION?.trim() || undefined
    if (retraction && ms) throw new Error('COMPARE_RETRACTION requires a single comparison')
    const stateFile = env.COMPARE_STATE_FILE?.trim()
    const compact = env.COMPARE_RECEIPT?.trim() || '0'
    if (!['0', '1'].includes(compact) || (compact === '1' && (!stateFile || ms || initialise === '1' || retraction))) {
      throw new Error('COMPARE_RECEIPT=1 requires a single scan with an existing checkpoint and no retraction')
    }
    const retained = new ComparisonHistory(stateFile, scope, initialise === '1', retraction)
    const startedAt = new Date().toISOString()
    return await monitor(async history => {
      const [left, right] = await Promise.allSettled([a.read(), b.read()])
      if (left.status === 'rejected' || right.status === 'rejected') throw new Error('Cannot read both capability documents')
      return compareHoldings(left.value, right.value, history, compact === '1')
    }, ms, report => emit(compact === '1' ? { ...report, receipt: receipt(report, [a, b], startedAt) } : report),
    signal, retained)
  } finally {
    await Promise.allSettled([a.client.close(), b.client.close()])
  }
}
