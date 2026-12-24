// The default host uses GS1 demonstration prefix 952. An operator may also
// verify exact numbers or company prefixes for individual brands. Check
// the actual identifier on each write, including updates to existing items.
import { GS1_DEMONSTRATION_PREFIX, GS1_EXAMPLE_GTIN_14, isDemonstrationGtin, isValidGtin, buildGs1DigitalLink, gs1CheckDigit, gtin14, parseGs1DigitalLink } from '@bsv/dpp-profiles'

export interface IdentifierPolicy {
  host: string
  prefix: string
  allocations?: ReadonlyMap<string, BrandAllocation>
}

export type BrandAllocation = { companyPrefix: string; gtins?: never } | { gtins: string[]; companyPrefix?: never }

export function licensedGtin(raw: unknown): string {
  if (typeof raw !== 'string' || !isValidGtin(raw.trim())) throw new Error('Enter an 8, 12, 13 or 14 digit GTIN with a valid check digit.')
  const gtin = gtin14(raw.trim())
  if (isDemonstrationGtin(gtin) || gtin === GS1_EXAMPLE_GTIN_14 || /^000000952\d{5}$/.test(gtin) || /^0+$/.test(gtin)) {
    throw new Error('Use a licensed GTIN. Demonstration and documentation numbers cannot be assigned.')
  }
  return gtin
}

/** Operators configure grants after checking GS1 licence evidence outside the application. */
export function brandAllocations(json: string | undefined, prefix: string): ReadonlyMap<string, BrandAllocation> {
  const grants = new Map<string, BrandAllocation>()
  if (!json) return grants
  if (prefix !== '952') throw new Error('Use GS1_PREFIX=952 with GS1_BRAND_ALLOCATIONS to isolate brand licences.')
  const entries: unknown = JSON.parse(json)
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new Error('Expected a GS1 allocation map by brand ID.')
  const prefixes: string[] = []
  const assigned = new Set<string>()
  for (const [id, entry] of Object.entries(entries)) {
    if (!id.trim() || !entry || typeof entry !== 'object' || Object.keys(entry).length !== 1) throw new Error('Supply a brand ID and either companyPrefix or gtins.')
    const code = entry.companyPrefix
    if (typeof code === 'string') {
      if (!/^\d{6,12}$/.test(code) || code.startsWith('952') || GS1_EXAMPLE_GTIN_14.slice(1).startsWith(code)) throw new Error('Invalid GS1 company prefix.')
      if (prefixes.some(p => p.startsWith(code) || code.startsWith(p)) || [...assigned].some(n => n.slice(1).startsWith(code))) throw new Error('Overlapping GS1 allocations.')
      prefixes.push(code)
      grants.set(id, { companyPrefix: code })
    } else {
      if (!Array.isArray(entry.gtins) || !entry.gtins.length) throw new Error('Expected a non-empty list of licensed GTINs.')
      const gtins = entry.gtins.map(licensedGtin)
      for (const gtin of gtins) {
        if (assigned.has(gtin) || prefixes.some(p => gtin.slice(1).startsWith(p))) throw new Error('Overlapping GS1 allocations.')
        assigned.add(gtin)
      }
      grants.set(id, { gtins })
    }
  }
  return grants
}

export function authorisedGtin(policy: IdentifierPolicy, brandId: string, raw: unknown): string {
  const gtin = licensedGtin(raw)
  const grant = policy.allocations?.get(brandId)
  const prefix = grant?.companyPrefix ?? (!isDemonstrationPolicy(policy) ? policy.prefix : undefined)
  if (grant?.gtins?.includes(gtin) || (prefix && gtin.slice(1).startsWith(prefix))) return gtin
  throw new Error('This GTIN is outside the brand’s verified allocation.')
}

export function passportIsDemo(passportId: string): boolean {
  return parseGs1DigitalLink(passportId).demonstration
}

export const isDemonstrationPolicy = (policy: IdentifierPolicy): boolean => policy.prefix.startsWith(GS1_DEMONSTRATION_PREFIX)

/** The item reference digits that, with the prefix and the check digit, make a GTIN-13 for the host's prefix. */
export function mintGtin(prefix: string, itemReference: string): string {
  if (!/^\d+$/.test(prefix) || !/^\d+$/.test(itemReference)) throw new Error('a GTIN is digits only')
  const body = `${prefix}${itemReference}`
  if (body.length !== 12) throw new Error(`prefix and item reference must total 12 digits, not ${body.length}`)
  const data = `0${body}`
  return data + gs1CheckDigit(data)
}

export function validQualifier(value: string): boolean {
  return value !== '.' && value !== '..' && /^[A-Za-z0-9!"%&'()*+,\-./:;<=>?_]{1,20}$/.test(value)
}

/** A saved reference is either prefix-relative digits or a canonical licensed GTIN. */
export function productGtin(policy: IdentifierPolicy, brandId: string, itemReference: string): string {
  if (itemReference.length === 14) {
    if (!/^\d{14}$/.test(itemReference)) throw new Error('Use the saved fourteen-digit GTIN.')
    return authorisedGtin(policy, brandId, itemReference)
  }
  const gtin = mintGtin(policy.prefix, itemReference)
  return isDemonstrationPolicy(policy) ? gtin : authorisedGtin(policy, brandId, gtin)
}

/** A fresh identifier for a serialised item under the policy's host and prefix. */
export function mintPassportId(policy: IdentifierPolicy, itemReference: string, serial: string, brandId = ''): string {
  if (!validQualifier(serial)) throw new Error('a serial is 1 to 20 characters of the GS1 encodable set')
  return buildGs1DigitalLink(policy.host, productGtin(policy, brandId, itemReference), serial)
}

/** Why a write under this identifier is refused; empty when it may be written. */
export function identifierProblems(passportId: string, policy: IdentifierPolicy, brandId = ''): string[] {
  let url: URL
  let link: ReturnType<typeof parseGs1DigitalLink>
  try {
    url = new URL(passportId)
    link = parseGs1DigitalLink(passportId)
  } catch (cause) {
    return [`it is not a GS1 Digital Link (${cause instanceof Error ? cause.message : String(cause)})`]
  }
  const problems: string[] = []
  if (url.search !== '' || url.hash !== '') problems.push('it carries a query or a fragment')
  if (!link.checkDigitValid) problems.push('its GTIN check digit does not hold')
  if (link.serial == null) problems.push('it has no serial under application identifier 21')
  if (link.host === 'id.gs1.org') problems.push("its host is GS1's own resolver, not a host you control")
  if (link.host !== policy.host) problems.push(`its host is ${link.host}, not this platform's ${policy.host}`)
  const digits = gtin14(link.gtin)
  if (!link.demonstration && policy.allocations?.has(brandId)) {
    try { authorisedGtin(policy, brandId, digits) } catch { problems.push('the GTIN is outside the brand’s verified allocation') }
  } else if (digits === GS1_EXAMPLE_GTIN_14 || !digits.slice(1).startsWith(policy.prefix)) {
    problems.push(
      isDemonstrationPolicy(policy)
        ? `its GTIN is not under the GS1 demonstration prefix ${GS1_DEMONSTRATION_PREFIX}, so it would name a product someone else may own`
        : `its GTIN is not under this platform's licensed prefix ${policy.prefix}`
    )
  }
  return problems
}
