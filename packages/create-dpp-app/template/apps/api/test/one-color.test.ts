import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { preview } from '../src/one-color/route.js'
import { resolveScan, type Passport } from '../src/one-color/snapshot.js'

const path = '/api/one-color/record/bicycle'
const enabled = { DPP_1COLOR_PREVIEW: '1', DPP_1COLOR_SNAPSHOT: '/unavailable', NODE_ENV: 'test' }

it('keeps sample records off production and requires an explicit test environment', async () => {
  expect((await preview('GET', path, true, {})).status).toBe(404)
  expect((await preview('GET', path, false, enabled)).status).toBe(404)
  expect((await preview('GET', path, true, { ...enabled, NODE_ENV: 'production' })).status).toBe(404)
  expect((await preview('GET', path, true, { ...enabled, BSV_NETWORK: 'mainnet' })).status).toBe(404)
  expect((await preview('POST', path, true, enabled)).status).toBe(405)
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
