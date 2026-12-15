import { afterEach, describe, expect, it } from 'vitest'
import { HTTPSOverlayBroadcastFacilitator, type TaggedBEEF } from '@bsv/sdk'
import { DPP_TOPIC } from '../src/tmDpp.js'
import { startOverlayService, type RunningService, type OverlayEngine } from '../src/index.js'
import { dppSubmitClient } from '../src/submitClient.js'
import { genesisTx, newNode } from './helpers.js'

const origin = 'https://dpp.example.org'
const token = 'operator-test'
let server: RunningService | undefined
afterEach(async () => { await server?.close(); server = undefined })

async function run(engine: OverlayEngine) {
  server = await startOverlayService(engine, { host: '127.0.0.1', port: 0, submitToken: token })
  const requests: string[] = []
  const loopback: typeof fetch = (url, init) => {
    expect(url).toBe(origin + '/submit')
    expect(init?.redirect).toBe('error')
    requests.push(new Headers(init?.headers).get('x-topics')!)
    return fetch('http://127.0.0.1:' + server!.port + '/submit', init)
  }
  const facilitator = (bearer?: string) => new HTTPSOverlayBroadcastFacilitator(
    dppSubmitClient(origin, { bearer, httpClient: loopback })
  )
  return { requests, facilitator }
}

describe('DPP submission using the SDK HTTP hook', () => {
  it('preserves the SDK framing and the server credential check for all rails', async () => {
    const seen: TaggedBEEF[] = []
    const { requests, facilitator } = await run({
      submit: async (entry: TaggedBEEF) => {
        seen.push(entry)
        return Object.fromEntries(entry.topics.map(topic => [topic, { outputsToAdmit: [0], coinsToRetain: [], coinsRemoved: [] }]))
      },
    } as unknown as OverlayEngine)
    const message = { beef: [1, 2, 3], offChainValues: [5, 6], topics: [DPP_TOPIC, 'tm_attestation', 'tm_uora_dpp'] }
    await expect(facilitator().send(origin, message)).rejects.toThrow()
    await expect(facilitator('other').send(origin, message)).rejects.toThrow()
    expect(seen).toHaveLength(0)
    await facilitator(token).send(origin, message)
    expect(requests).toEqual(Array(3).fill(JSON.stringify(message.topics)))
    expect(seen).toEqual([message])
    await expect(facilitator(token).send('https://other.example.org', message)).rejects.toThrow()
    expect(requests).toHaveLength(3)
  })

  it('admits a signed state through the real engine and leaves a retry idempotent', async () => {
    const node = newNode()
    const { requests, facilitator } = await run(node.engine)
    const { tx } = await genesisTx()
    const message = { beef: tx.toBEEF(), topics: [DPP_TOPIC] }
    const first = await facilitator(token).send(origin, message)
    expect(first.tm_dpp.outputsToAdmit).toEqual([0])
    const repeated = await facilitator(token).send(origin, message)
    expect(repeated.tm_dpp.outputsToAdmit).toEqual([])
    expect(requests).toEqual(['["tm_dpp"]', '["tm_dpp"]'])
  })

  it('refuses other destinations and malformed or unsupported topics before sending', async () => {
    let calls = 0
    const httpClient: typeof fetch = async () => { calls++; return new Response() }
    for (const url of ['http://insecure.invalid', origin + '/elsewhere', 'https://name@dpp.example.org', origin + '?secret']) {
      expect(() => dppSubmitClient(url, { httpClient })).toThrow()
    }
    const client = dppSubmitClient(origin, { httpClient, bearer: token })
    const send = (topics: string, url = origin + '/submit') =>
      client(url, { method: 'POST', headers: { 'X-Topics': topics }, body: new Uint8Array([1]) })
    for (const value of ['', 'tm_dpp,', 'tm_other', 'tm_dpp,tm_dpp', '["tm_dpp",2]', '[]', '"tm_dpp"', 'tm_dpp,,tm_attestation']) {
      await expect(send(value)).rejects.toThrow()
    }
    await expect(send('tm_dpp', origin + '/lookup')).rejects.toThrow()
    await expect(send('tm_dpp', origin + '/submit?log')).rejects.toThrow()
    expect(calls).toBe(0)
    await send('["tm_dpp"]')
    expect(calls).toBe(1)
  })
})
