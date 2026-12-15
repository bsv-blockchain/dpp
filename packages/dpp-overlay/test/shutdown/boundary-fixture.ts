import { readFileSync } from 'node:fs'
import { expect } from 'vitest'
import { Ajv2020 } from 'ajv/dist/2020.js'
import formats from 'ajv-formats'
import { MerklePath, PrivateKey, type Transaction } from '@bsv/sdk'
import type { EvidenceExportPart } from '../../src/evidenceExport.js'
import { bodyOf, eventTx, genesisTx, type TestNode } from '../helpers.js'

const root = new URL('../../../../', import.meta.url)
const packageSchema = JSON.parse(readFileSync(new URL('contracts/evidence-package.schema.json', root), 'utf8'))
const exportSchema = JSON.parse(readFileSync(new URL('../../schemas/evidence-export.schema.json', import.meta.url), 'utf8'))
const ajv = new Ajv2020({ strict: true, allowUnionTypes: true, allErrors: true })
formats.default(ajv)
ajv.addSchema(packageSchema)
export const validatePart = ajv.compile(exportSchema)

export const HOST = '127.0.0.1'
export const EXPORT_KEY = PrivateKey.fromHex('77'.repeat(32))
export const IDENTITY = EXPORT_KEY.toPublicKey().toString()
export const NOW = new Date('2026-09-06T12:00:00Z')
export const LONG_PASSPORT = 'https://dpp.example.org/01/09521000000018/21/LONG-EXPORT-1'
const LONG_UID = 'LONG-EXPORT-UID'

/** Each state receives a synthetic proof before the next spends it, keeping every BEEF compact. */
export async function longHistory(length: number): Promise<{ txs: Transaction[]; beefs: number[][] }> {
  const txs: Transaction[] = []
  const beefs: number[][] = []
  const stamp = (i: number): string => new Date(Date.UTC(2026, 6, 26, 9, 0, i)).toISOString().replace(/\.000Z$/, 'Z')
  const payloadPublic = JSON.stringify({ name: 'Long lineage', dataCarrier: LONG_UID })
  let { tx } = await genesisTx({ passportId: LONG_PASSPORT, payloadPublic, timestamp: stamp(0) })
  tx.merklePath = MerklePath.fromCoinbaseTxidAndHeight(tx.id('hex'), 800_200)
  txs.push(tx)
  beefs.push(tx.toBEEF())
  for (let i = 1; i < length; i++) {
    const next = (await eventTx(tx, { passportId: LONG_PASSPORT, payloadPublic, op: i % 2 === 0 ? 'REPAIRED' : 'SOLD', timestamp: stamp(i) })).tx
    next.merklePath = MerklePath.fromCoinbaseTxidAndHeight(next.id('hex'), 800_200 + i)
    txs.push(next)
    beefs.push(next.toBEEF())
    tx = next
  }
  return { txs, beefs }
}

/** Admit a lineage straight into the engine, the way a backfill or a restore does. */
export async function admit(node: TestNode, beefs: number[][]): Promise<void> {
  for (const beef of beefs) {
    const steak = await node.engine.submit({ beef, topics: ['tm_dpp'] })
    expect(steak.tm_dpp.outputsToAdmit).toHaveLength(1)
  }
}

export async function fetchPart(base: string, passportId: string, cursor?: string | null, headers: Record<string, string> = {}): Promise<{ status: number; body: Record<string, any> }> {
  const query = `passportId=${encodeURIComponent(passportId)}${cursor == null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`
  const response = await fetch(`${base}/evidence-export?${query}`, { headers })
  return { status: response.status, body: await bodyOf(response) }
}

/** Walk every part of one export over HTTP, asserting each validates. */
export async function walk(base: string, passportId: string, headers: Record<string, string> = {}): Promise<EvidenceExportPart[]> {
  const parts: EvidenceExportPart[] = []
  let cursor: string | null | undefined
  for (;;) {
    const { status, body } = await fetchPart(base, passportId, cursor, headers)
    expect(status).toBe(200)
    expect(validatePart(body), JSON.stringify(validatePart.errors)).toBe(true)
    parts.push(body as EvidenceExportPart)
    cursor = body.nextCursor
    if (cursor == null) return parts
  }
}
