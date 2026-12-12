import { describe, expect, it, vi } from 'vitest'
import { WhatsOnChain, type ChainTracker } from '@bsv/sdk'
import { headerTracker, pacedChainTracker, withProofDeadline } from '../src/headerSource.js'

/** A clock and a sleep that move together, so pacing is asserted without waiting. */
function clock(): { now: () => number; sleep: (ms: number) => Promise<void>; slept: number[] } {
  let t = 1_000_000
  const slept: number[] = []
  return { now: () => t, sleep: async (ms) => { slept.push(ms); t += ms }, slept }
}

function inner(behaviour: { fail?: number; answer?: boolean } = {}): ChainTracker & { asked: Array<[string, number]> } {
  let failures = behaviour.fail ?? 0
  const asked: Array<[string, number]> = []
  return {
    asked,
    async isValidRootForHeight(root, height) {
      asked.push([root, height])
      if (failures > 0) { failures--; throw new Error('Failed to verify merkleroot for height 1 because of an error: {"status":429}') }
      return behaviour.answer ?? true
    },
    async currentHeight() { return 800_000 },
  }
}

describe('the paced header source', () => {
  it('asks the inner source once per question and remembers the answer', async () => {
    const c = clock()
    const source = inner()
    const paced = pacedChainTracker(source, { minIntervalMs: 350, now: c.now, sleep: c.sleep })
    expect(await paced.isValidRootForHeight('ab', 1)).toBe(true)
    expect(await paced.isValidRootForHeight('ab', 1)).toBe(true)
    expect(await paced.isValidRootForHeight('cd', 1)).toBe(true)
    expect(source.asked).toEqual([['ab', 1], ['cd', 1]])
    expect(paced.remembered).toBe(2)
  })

  it('spaces questions by the interval, however fast they are asked', async () => {
    const c = clock()
    const source = inner()
    const paced = pacedChainTracker(source, { minIntervalMs: 350, now: c.now, sleep: c.sleep })
    await Promise.all([paced.isValidRootForHeight('a', 1), paced.isValidRootForHeight('b', 2), paced.currentHeight()])
    expect(source.asked).toHaveLength(2)
    expect(c.slept).toEqual([350, 350])
  })

  it('skips a backoff beyond this caller’s deadline and keeps the queue usable', async () => {
    const c = clock()
    const source = inner({ fail: 1 })
    const paced = pacedChainTracker(source, { minIntervalMs: 0, now: c.now, sleep: c.sleep })
    await expect(withProofDeadline(900, () => paced.isValidRootForHeight('ab', 1))).rejects.toThrow()
    expect(c.slept).toEqual([])
    expect(paced.remembered).toBe(0)
    expect(await paced.isValidRootForHeight('ab', 1)).toBe(true)
    expect(source.asked).toHaveLength(2)
  })

  it('frees the queue when a timed-out provider ignores cancellation', async () => {
    const source = inner()
    const ask = vi.spyOn(source, 'isValidRootForHeight')
    ask.mockImplementationOnce(() => new Promise<boolean>(() => {}))
    const paced = pacedChainTracker(source, { minIntervalMs: 0 })
    await expect(withProofDeadline(20, () => paced.isValidRootForHeight('ab', 1))).rejects.toThrow()
    await expect(withProofDeadline(250, () => paced.isValidRootForHeight('ab', 1))).resolves.toBe(true)
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('retries a rate-limited answer after a growing pause, and gives up after the retries', async () => {
    const c = clock()
    const twice = inner({ fail: 2 })
    const paced = pacedChainTracker(twice, { minIntervalMs: 0, retries: 3, backoffMs: 100, now: c.now, sleep: c.sleep })
    expect(await paced.isValidRootForHeight('ab', 1)).toBe(true)
    expect(twice.asked).toHaveLength(3)
    expect(c.slept).toEqual([100, 200])

    const always = inner({ fail: 10 })
    const strict = pacedChainTracker(always, { minIntervalMs: 0, retries: 2, backoffMs: 100, now: c.now, sleep: c.sleep })
    await expect(strict.isValidRootForHeight('ab', 1)).rejects.toThrow(/429/)
    expect(always.asked).toHaveLength(3)
  })

  it("retries the SDK client's own report of a rate-limit answer, which names no status", async () => {
    // The real client, over a stubbed HTTP layer: it reports a 429, a 5xx and a
    // dropped connection in the same words, so the status never reaches the pacer.
    const root = 'ab'.repeat(32)
    const statuses = [429, 429, 200]
    let requests = 0
    const httpClient = {
      async request() {
        const status = statuses[Math.min(requests++, statuses.length - 1)]
        return status === 200
          ? { ok: true as const, status, statusText: 'OK', data: { merkleroot: root } }
          : { ok: false as const, status, statusText: 'Too Many Requests', data: {} }
      },
    }
    const c = clock()
    const paced = pacedChainTracker(new WhatsOnChain('main', { httpClient }), { minIntervalMs: 0, retries: 3, backoffMs: 100, now: c.now, sleep: c.sleep })
    expect(await paced.isValidRootForHeight(root, 968710)).toBe(true)
    expect(requests).toBe(3)
    expect(c.slept).toEqual([100, 200])
  })

  it('reports any other failure at once, and remembers a false answer as it does a true one', async () => {
    const c = clock()
    const broken: ChainTracker = { isValidRootForHeight: async () => { throw new Error('connection refused') }, currentHeight: async () => 1 }
    const paced = pacedChainTracker(broken, { minIntervalMs: 0, now: c.now, sleep: c.sleep })
    await expect(paced.isValidRootForHeight('ab', 1)).rejects.toThrow('connection refused')
    expect(c.slept).toEqual([])
    const no = inner({ answer: false })
    const remembered = pacedChainTracker(no, { minIntervalMs: 0, now: c.now, sleep: c.sleep })
    expect(await remembered.isValidRootForHeight('ab', 1)).toBe(false)
    expect(await remembered.isValidRootForHeight('ab', 1)).toBe(false)
    expect(no.asked).toHaveLength(1)
  })
})

describe('block header availability', () => {
  it.each([404, 'empty', 'malformed', 'wrong height', 'oversized'])('does not remember an unavailable header (%s) as a mismatch', async condition => {
    const root = 'ab'.repeat(32)
    const header = condition === 'empty' ? {}
      : condition === 'wrong height' ? { merkleroot: root, height: 800002 }
        : condition === 'oversized' ? { ...Array(64).fill(0), merkleroot: root }
          : { merkleroot: 'truncated' }
    const replies = [
      condition === 404 ? new Response(null, { status: 404 })
        : Response.json(header),
      Response.json({ merkleroot: root.toUpperCase() }),
      Response.json({ merkleroot: root }),
    ]
    vi.stubGlobal('fetch', async () => replies.shift())
    try {
      const source = pacedChainTracker(headerTracker('test'), { minIntervalMs: 0, retries: 0 })
      await expect(source.isValidRootForHeight(root, 800001)).rejects.toThrow()
      expect(source.remembered).toBe(0)
      expect(await source.isValidRootForHeight(root, 800001)).toBe(true)
      expect(await source.isValidRootForHeight('de'.repeat(32), 800001)).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
