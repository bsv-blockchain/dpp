import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { preview, previewEnabled } from '../src/one-color/route.js'
import { publicBundle, resolveScan, type Passport, type Snapshot } from '../src/one-color/snapshot.js'
import { render } from '../src/one-color/view.js'

const path = '/api/one-color/record/bicycle'
const enabled = { DPP_1COLOR_PREVIEW: '1', DPP_1COLOR_SNAPSHOT: '/unavailable', NODE_ENV: 'test' }

it('keeps sample records off production and requires an explicit test environment', async () => {
  expect(previewEnabled(true, enabled)).toBe(true)
  expect(previewEnabled(true, { DPP_1COLOR_PREVIEW: '1' })).toBe(false)
  expect(previewEnabled(false, enabled)).toBe(false)
  expect(previewEnabled(true, { ...enabled, NODE_ENV: 'production' })).toBe(false)
  expect(previewEnabled(true, { ...enabled, BSV_NETWORK: 'mainnet' })).toBe(false)
  expect((await preview('GET', path, true, {})).status).toBe(404)
  expect((await preview('GET', path, false, enabled)).status).toBe(404)
  expect((await preview('GET', path, true, { ...enabled, NODE_ENV: 'production' })).status).toBe(404)
  expect((await preview('GET', path, true, { ...enabled, BSV_NETWORK: 'mainnet' })).status).toBe(404)
  expect((await preview('POST', path, true, enabled)).status).toBe(405)
})

it('distinguishes a scanned historical step from the last record and limits the offline copy to one sample', () => {
  const record: Passport = {
    id: 'model', scan: 'sample', passportId: 'sample', assetId: 'unit', profile: 'general@2', subject: 'model:CITY-01',
    product: { name: 'Test bicycle', category: 'bicycle', modelIdentifier: 'CITY-01', manufacturer: 'Example Bikes',
      manufacturerContact: 'care@example.test', materials: [{ part: 'Frame', material: 'Steel & paint' }],
      careNote: 'Wipe clean', notice: 'Public sample', internal: 'private note' }, localUnit: null,
    access: 'public-only', continuity: 'incomplete', current: 'unknown', settlement: 'unknown', spendability: 'unknown',
    evidence: { transactions: [], proofs: [] },
    states: [
      { op: 'ISSUE', status: 'active', recordId: 'first:0', recordDigest: 'first', height: 7, timestamp: '2026-12-01', reason: null, holds: 0 },
      { op: 'RETIRE', status: 'archived', recordId: 'last:0', recordDigest: 'last', height: 9, timestamp: '2026-12-02', reason: 'profile:voluntary-closure', holds: 0 },
    ],
  }
  const snapshot: Snapshot = {
    format: 'dpp-1color-demo@1', network: 'test', synthetic: true, checkpoint: 'retired',
    passports: [record], roots: { 7: 'start', 8: 'another root', 9: 'end' },
    handover: { report: { inspection: { outcome: 'verified', recordId: 'another item', disposition: 'test' }, cutoff: 'test' }, files: {} },
  }
  const page = render(snapshot, record, { scan: 'first:0' })
  expect(page).toContain('Scanned record 1 of 2')
  expect(page).toContain('id="step-1" open aria-current="step"')
  expect(page).toContain('The unit was retired')
  expect(publicBundle(snapshot, record).roots).toEqual({ 7: 'start', 9: 'end' })
  const copy = render(snapshot, record, { digest: 'ab'.repeat(32) })
  expect(copy).toContain('ab'.repeat(32))
  expect(copy).toContain('Current ownership is unknown')
  expect(copy).toContain('Frame (Steel &amp; paint)')
  expect(copy).toContain('care@example.test')
  expect(copy).not.toMatch(/<script|<form|\/api\/|another root|another item|private note|Serial number|undefined/)
})

it('refuses a substituted publication without serving any of its bytes', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'one-color-'))
  try {
    const file = join(folder, 'snapshot.json')
    writeFileSync(file, JSON.stringify({ private: 'unapproved document' }))
    const result = await preview('GET', path, true, { ...enabled, DPP_1COLOR_SNAPSHOT: file })
    expect(result.status).toBe(503)
    expect(result.headers['cache-control']).toContain('no-store')
    expect(result.body).not.toContain(folder)
    expect(result.body).not.toContain('unapproved')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

it('matches exact GS1 lot addresses and rejects ambiguity and unrelated hosts', () => {
  const scan = '/01/09529876000101/10/LOT-26A'
  const record: Passport = {
    id: 'rice', scan, states: [], product: { id: 'https://id.example' + scan },
    passportId: 'rice-lot', assetId: 'unit', subject: 'lot', profile: 'rice', localUnit: null,
    access: 'public-only', continuity: 'incomplete', current: 'unknown', settlement: 'unknown',
    spendability: 'unknown', evidence: { transactions: [], proofs: [] },
  }
  expect(resolveScan([record], scan)).toBe(record)
  expect(resolveScan([record], 'https://id.example' + scan)).toBe(record)
  expect(resolveScan([record], 'https://other.example' + scan)).toBeUndefined()
  expect(resolveScan([record, record], scan)).toBeUndefined()
})
