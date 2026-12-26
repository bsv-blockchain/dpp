// Small presentation helpers shared by the pages.

export const shortTxid = (txid: string): string => (txid.length <= 20 ? txid : `${txid.slice(0, 10)}...${txid.slice(-6)}`)

export const shortKey = (key: string): string => (key.length <= 16 ? key : `${key.slice(0, 8)}...${key.slice(-6)}`)

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const two = (n: number): string => String(n).padStart(2, '0')

/** A date and time as the pages write it, in the reader's own time zone: `28 Nov 2026, 05:10`. The same on every machine, whatever its locale. Text that is not a date is returned as it is. */
export function formatTime(iso: string | undefined): string {
  if (iso == null || iso === '') return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ${two(date.getHours())}:${two(date.getMinutes())}`
}

/** A calendar date with no time: `28 Nov 2026`. A date written as `YYYY-MM-DD` is not moved by the time zone. */
export function formatDate(iso: string | undefined): string {
  if (iso == null || iso === '') return ''
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (plain != null) return `${Number(plain[3])} ${MONTHS[Number(plain[2]) - 1] ?? plain[2]} ${plain[1]}`
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`
}

/** `endOfLife` becomes `End of life`; `profile_version` becomes `Profile version`. */
export const humanise = (key: string): string =>
  key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase())

/** A number with the unit its field is entered in: `820 g`, `25%`, `1 year`. Anything that is not a number is returned as it is. */
export function withUnit(value: unknown, unit: string | undefined): unknown {
  if (unit == null || (typeof value !== 'number' && !(typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value)))) return value
  if (unit === '%') return `${value}%`
  return `${value} ${Number(value) === 1 && /^(day|week|month|year|hour)s$/.test(unit) ? unit.slice(0, -1) : unit}`
}

/** The identifier's own path, `/01/<gtin>/21/<serial>`: a short form of the identifier to show. The API answers this path as the identifier's resolver. */
export function identifierPathOf(passportId: string): string | undefined {
  try {
    return new URL(passportId).pathname
  } catch {
    return undefined
  }
}

/** Where the public pages live: each at its identifier's own path after this prefix, where the resolver redirects a browser that asked for the identifier (apps/api/src/resolver.ts). */
export const PAGE_PREFIX = '/passport'

/** The passport's public page in this app, `/passport/01/<gtin>/21/<serial>`. A link inside the app goes straight to it; what is printed or copied stays the identifier. */
export function publicPathOf(passportId: string, host?: string): string | undefined {
  const path = identifierPathOf(passportId)
  if (!path || !/^\/01\/\d+\/21\/[^/]+$/.test(path)) return undefined
  // The server can format an already resolved path without supplying the host.
  // In the app, wait for the configured issuer and require the exact address.
  if ((host != null || typeof window !== 'undefined') && (!host || passportId !== `https://${host}${path}`)) return undefined
  return `${PAGE_PREFIX}${path}`
}

/** The GTIN and serial an identifier names, when it is a GS1 Digital Link of the form this app serves. */
export function parseIdentifier(passportId: string): { gtin: string; serial: string } | undefined {
  const match = identifierPathOf(passportId)?.match(/^\/01\/(\d+)\/21\/([^/]+)$/)
  if (match == null) return undefined
  let serial = match[2]
  try {
    serial = decodeURIComponent(serial)
  } catch {
    // Left as written.
  }
  return { gtin: match[1], serial }
}

/** The route parameter back to an identifier: React Router decodes it once; a still-encoded value is decoded here. */
export function passportIdFromRef(ref: string): string {
  if (ref.includes('://')) return ref
  try {
    return decodeURIComponent(ref)
  } catch {
    return ref
  }
}

/** Decode the original accept-link segment once so an ID can contain either a slash or the literal characters %2F. */
export function offerIdFromPath(pathname: string): string | undefined {
  const segment = /\/accept\/([^/]+)\/*$/i.exec(pathname)?.[1]
  if (segment == null) return undefined
  try {
    return decodeURIComponent(segment)
  } catch {
    return undefined
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Payload keys that are stamps or the demonstration marker, not product data. */
export const STAMP_KEYS = new Set(['notice', 'profile', 'profile_version'])

export const holderLabel = (party: string): string => {
  const separator = party.indexOf(':')
  if (separator < 0) return party
  const scope = party.slice(0, separator)
  const id = party.slice(separator + 1)
  if (scope === 'brand') return `Brand ${id}`
  if (scope === 'recipient') return `Recipient of offer ${id}`
  if (scope === 'member') return `Member ${id}`
  return party
}
