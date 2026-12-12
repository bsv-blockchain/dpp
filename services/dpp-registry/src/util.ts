import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { parseStrictJcsJson } from '@bsv/dpp-credentials/epcis-lifecycle'

export const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

export function object(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}

export function readObject(bytes: Buffer, maxBytes: number): Record<string, unknown> {
  if (bytes.length > maxBytes) throw new Error('Input too large')
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  const parsed = parseStrictJcsJson(text, { maxBytes, maxDepth: 64 })
  if (!object(parsed)) throw new Error('Expected a JSON object')
  return parsed
}

export function readFile(path: string, limit = 1_048_576): Buffer {
  const stat = statSync(path)
  if (!stat.isFile() || stat.size > limit) throw new Error('Expected a bounded regular file')
  const buf = readFileSync(path)
  if (buf.byteLength !== stat.size) throw new Error('File changed while reading')
  return buf
}

export class Problem extends Error {
  constructor(readonly status: number, readonly code: string, readonly detail?: string) {
    super(code)
  }
}

export const MAX_BODY = 9 * 1024 * 1024
export const MAX_PAGE = 500
export const DEFAULT_PAGE = 100
export const MAX_HISTORY_BYTES = 2 * 1024 * 1024
export const MAX_HISTORY_ITEMS = 128
export const MAX_UNPAGED = 10_000
export const MAX_REQUESTS_PER_MINUTE = 240
export const MAX_ACTIVE = 24
export const MAX_RESULT = 16 * 1024 * 1024
export const MAX_RECORDS = 500
export const MAX_SUBJECTS = 32
export const CURSOR_AGE_MS = 600_000
export const now = () => new Date().toISOString()

export function instant(iso: string): string {
  // Compare fractions as decimal strings. Date alone rounds away sub-millisecond precision.
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,32}))?(Z|[+-]\d\d:\d\d)$/.exec(iso)
  if (!match || !Number.isFinite(Date.parse(iso)) ||
      new Date(match[1] + 'Z').toISOString().slice(0, 19) !== match[1]) throw new Problem(400, 'time-invalid')
  return new Date(iso).toISOString().slice(0, 19) + '.' + (match[2] ?? '').replace(/0+$/, '')
}
