/**
 * The header source, paced and remembered. The default source is
 * WhatsOnChain, which answers an anonymous caller 429 past a few requests a
 * second; a synchronisation round asks it once per state it admits, and an
 * initial round from a peer with a few hundred states asked faster than that
 * and lost lineages to the answers. So questions are asked one at a time, no
 * closer together than `minIntervalMs`, a question already answered is not
 * asked again (a block's merkle root does not change under a header source
 * that is not reorganising, and a reorganisation is the Engine's to notice),
 * and a rate-limit answer is retried after a pause before it is reported.
 * The SDK's WhatsOnChain client reports every failed request in the same
 * words, without the status, so those words are retried as well: a failure
 * that persists is reported after the last retry, a few seconds later.
 * Nothing here changes what an answer means: the inner source decides, this
 * only decides when to ask.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { setTimeout as pause } from 'node:timers/promises'
import { defaultHttpClient, WhatsOnChain, type ChainTracker, type HttpClient } from '@bsv/sdk'

export interface PacingOptions {
  /** The least time between two questions to the inner source. */
  minIntervalMs: number
  /** Retries of a rate-limited question; default 3. */
  retries?: number
  /** The first pause before a retry, doubled each time; default 1000 ms. */
  backoffMs?: number
  /** Answers remembered; the oldest is forgotten past this; default 10000. */
  memory?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

const RATE_LIMITED = /\b429\b|too many requests|rate limit/i
/**
 * The SDK wraps transport failures in these messages and drops the status.
 * The header adapter also sends an unknown height through this retry path.
 */
const UNEXPLAINED = /^Failed to (verify merkleroot for height \d+|get current height from What's On Chain)\.$/

export interface PacedChainTracker extends ChainTracker {
  /** How many answers are remembered, for tests and the log. */
  readonly remembered: number
}

export function pacedChainTracker(inner: ChainTracker, options: PacingOptions): PacedChainTracker {
  const now = options.now ?? (() => Date.now())
  const sleep = async (ms: number) => {
    const budget = proofBudget.getStore()
    if (budget && performance.now() + ms >= budget.deadline) throw new Error('No time for another header lookup')
    if (options.sleep) await options.sleep(ms)
    else await pause(ms, undefined, { signal: budget?.signal })
  }
  const retries = options.retries ?? 3
  const backoffMs = options.backoffMs ?? 1000
  const memory = options.memory ?? 10_000
  const answers = new Map<string, boolean>()
  let queue: Promise<unknown> = Promise.resolve()
  let last = Number.NEGATIVE_INFINITY

  const paced = <T>(ask: () => Promise<T>): Promise<T> => {
    const next = queue.then(async () => {
      for (let attempt = 0; ; attempt++) {
        const budget = proofBudget.getStore()
        const signal = budget?.signal
        signal?.throwIfAborted()
        const wait = last + options.minIntervalMs - now()
        if (wait > 0) await sleep(wait)
        signal?.throwIfAborted()
        last = now()
        try {
          // A provider that ignores abort must not hold the shared queue.
          const answer = budget ? await Promise.race([ask(), budget.expired]) : await ask()
          signal?.throwIfAborted()
          return answer
        } catch (cause) {
          signal?.throwIfAborted()
          const message = cause instanceof Error ? cause.message : String(cause)
          if (attempt >= retries || !(RATE_LIMITED.test(message) || UNEXPLAINED.test(message))) throw cause
          await sleep(backoffMs * 2 ** attempt)
        }
      }
    })
    queue = next.catch(() => undefined)
    return next
  }

  return {
    get remembered() {
      return answers.size
    },
    async isValidRootForHeight(root: string, height: number): Promise<boolean> {
      const key = `${height}:${root}`
      const known = answers.get(key)
      if (known != null) return known
      const answer = await paced(() => inner.isValidRootForHeight(root, height))
      if (answers.size >= memory) {
        const oldest = answers.keys().next().value
        if (oldest != null) answers.delete(oldest)
      }
      answers.set(key, answer)
      return answer
    },
    async currentHeight(): Promise<number> {
      return await paced(() => inner.currentHeight())
    },
  }
}

// The engine and the HTTP pre-check share a paced tracker with other callers.
// Scope cancellation to this callback, including any time spent in its queue.
const proofBudget = new AsyncLocalStorage<{ deadline: number; signal: AbortSignal; expired: Promise<never> }>()

export async function withProofDeadline<T>(
  timeoutMs: number,
  work: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController()
  const { signal } = controller
  const deadline = performance.now() + timeoutMs
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const expired = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  try {
    return await Promise.race([proofBudget.run({ deadline, signal, expired }, work, signal), expired])
  } finally {
    clearTimeout(timer)
  }
}

/** The SDK otherwise treats an absent or unreadable root as a refutation. */
export function headerTracker(network: 'main' | 'test', apiKey?: string): ChainTracker {
  const transport = defaultHttpClient()
  const httpClient: HttpClient = {
    async request(url, options) {
      const signal = proofBudget.getStore()?.signal
      const response = await transport.request(url, signal == null ? options : { ...options, signal })
      const height = new URL(url).pathname.match(/\/block\/(\d+)\/header$/)?.[1]
      if (height != null) {
        const header = response.data
        // The SDK rejects headers with more than 64 properties as an absent root.
        if (!response.ok || typeof header?.merkleroot !== 'string' || Object.keys(header).length > 64 ||
          !/^[0-9a-f]{64}$/i.test(header.merkleroot) ||
          (header.height != null && header.height !== Number(height))) {
          throw new Error('No usable block header at height ' + height)
        }
      }
      return response
    },
  }
  return new WhatsOnChain(network, { httpClient, ...(apiKey ? { apiKey } : {}) })
}
