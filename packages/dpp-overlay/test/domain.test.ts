import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DPP_EVIDENCE_PACKAGE_LINK_TYPE as rel } from '@bsv/dpp-profiles'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EvidencePackageEnvelope } from '../src/evidenceExport.js'
import { collect } from './shutdown/collection.js'
import { probeDomain, selectEvidence } from './shutdown/domain.js'
import { passportId } from './shutdown/lifecycle.js'

const href = 'https://source.example/evidence-package?passportId=' + encodeURIComponent(passportId)
const defaultLink = { href, title: 'Evidence', type: 'application/json' }
const forbidden = vi.fn(() => { throw new Error('No global fetch during the URL probe') })
let envelope: EvidencePackageEnvelope

describe('original product URL and linked evidence transport', () => {
  beforeAll(async () => {
    const folder = await mkdtemp(join(tmpdir(), 'url-probe-'))
    const loopback = globalThis.fetch.bind(globalThis)
    vi.stubGlobal('fetch', forbidden)
    try {
      // Use the signed envelope returned by the real local overlay endpoint and GASP fixture.
      envelope = (await collect(loopback, folder, async () => {})).envelope
    } finally {
      vi.unstubAllGlobals()
      await rm(folder, { recursive: true, force: true })
    }
    expect(forbidden).not.toHaveBeenCalled()
  }, 120_000)

  beforeEach(() => { vi.stubGlobal('fetch', forbidden) })
  afterEach(() => {
    vi.unstubAllGlobals()
    expect(forbidden).not.toHaveBeenCalled()
  })

  it('follows the public relation and returns an independent copy of the exact envelope', async () => {
    const report = await probeDomain(passportId, true, true, envelope)
    expect(report).toEqual({ linkResolved: true, downloaded: true, domain: 200, index: 200, href, response: envelope })
    expect(report.response).not.toBe(envelope)
    expect(report.response?.files).not.toBe(envelope.files)
    expect(report.response?.manifest.signature?.signer).toBeTruthy()
  })

  it.each([true, false])('stops at the closed original URL when index availability is %s', async available => {
    expect(await probeDomain(passportId, false, available, envelope)).toEqual({
      linkResolved: false, downloaded: false, domain: 'ECONNREFUSED', index: 'not-requested',
    })
  })

  it('distinguishes a resolved link from an obtainable package', async () => {
    expect(await probeDomain(passportId, true, false, envelope)).toEqual({
      linkResolved: true, downloaded: false, domain: 200, index: 'ECONNREFUSED', href,
    })
  })

  it('rejects an envelope for a different serial after download', async () => {
    const changed = { ...envelope, manifest: { ...envelope.manifest, passportId: passportId + 'X' } }
    await expect(probeDomain(passportId, true, true, changed)).rejects.toThrow('another passport')
  })

  it.each([
    passportId.replace('id.gs1.org', 'unmapped.example'), passportId.replace('https:', 'http:'),
    passportId.replace('BAT-0001', 'BAT-0002'), passportId + '?extra', passportId + '#more',
    passportId.replace('BAT-0001', 'junk/../BAT-0001'),
  ])('rejects any other raw product identifier %s', async id => {
    await expect(probeDomain(id, true, true, envelope)).rejects.toThrow('exact product URL')
  })

  it('rejects a different anchor, relation, target, query, type, visibility or competing link', () => {
    const base = { anchor: passportId, [rel]: [defaultLink] }
    const entries = [
      { ...base, anchor: passportId + 'X' }, { anchor: passportId, other: [defaultLink] },
      ...[{ href: href.replace('source.example', 'unmapped.example') }, { href: href + 'X' },
        { href: href.replace('evidence-package', 'different') }, { type: 'text/plain' }, { public: false }]
        .map(change => ({ ...base, [rel]: [{ ...defaultLink, ...change }] })),
      { ...base, [rel]: [defaultLink, defaultLink] },
    ]
    for (const entry of entries) expect(() => selectEvidence({ linkset: [entry] })).toThrow('one public evidence link')
  })
})
