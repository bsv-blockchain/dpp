import { LookupResolver, StorageDownloader } from '@bsv/sdk'
import { afterEach, expect, it, vi } from 'vitest'
import { comparePhotos, fromEmbedded, photo } from './photos.js'

afterEach(() => vi.restoreAllMocks())

it('recovers the same photo from independent transaction and file copies and detects replacement', async () => {
  const first = photo('bicycle')
  const next = photo('randonneur')
  const original = await comparePhotos(first, 1)
  const updated = await comparePhotos(next, 2)
  const copy = original.embedded.tx.toHex()
  expect(Buffer.from(fromEmbedded(original.locator, copy, original.id))).toEqual(first)
  expect(() => fromEmbedded(updated.locator, copy, original.id)).toThrow('Wrong transaction or image')
  expect(() => fromEmbedded(original.locator, copy, updated.id)).toThrow('Wrong transaction or image')
  expect(original.embedded.cost.feeSatoshis).toBe(58)
  expect(updated.embedded.cost.feeSatoshis).toBe(103)

  // Simulate only the transport and lookup. SDK resolution validates the
  // signed BEEF advertisements and SDK download checks the content hash.
  const limit = 2208988800
  const { advertise } = original
  const expired = await advertise('expired', 1609459200)
  const gone = await advertise('gone', limit)
  const changed = await advertise('changed', limit)
  const replica = await advertise('copy', limit)
  expect(replica.cost.feeSatoshis).toBe(1)
  const lookup = vi.spyOn(LookupResolver.prototype, 'query').mockResolvedValue({
    type: 'output-list', outputs: [expired.output, gone.output, changed.output, replica.output],
  })
  const attempts: string[] = []
  const reader = new StorageDownloader({
    networkPreset: 'testnet', maxDownloadBytes: 256 * 1024,
    fetchClient: async url => {
      const host = new URL(String(url)).hostname
      attempts.push(host)
      if (host === 'gone.example') throw new Error('Host unavailable')
      return new Response(new Uint8Array(host === 'copy.example' ? first : next), { headers: { 'content-type': 'image/webp' } })
    },
  })
  const saved = await reader.download(original.id)
  expect(saved.mimeType).toBe('image/webp')
  expect(Buffer.from(saved.data)).toEqual(first)
  expect(attempts).toEqual(['gone.example', 'changed.example', 'copy.example'])
  expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ service: 'ls_uhrp' }))
  await expect(reader.download(updated.id)).rejects.toThrow()
  lookup.mockResolvedValue({ type: 'output-list', outputs: [expired.output, gone.output] })
  await expect(reader.download(original.id)).rejects.toThrow()
})
