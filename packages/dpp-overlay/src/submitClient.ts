import { UORA_TOPIC } from './lsUoraDpp.js'
import { ATTESTATION_TOPIC } from './tmAttestation.js'
import { DPP_TOPIC } from './tmDpp.js'

const supported = new Set<string>([DPP_TOPIC, ATTESTATION_TOPIC, UORA_TOPIC])

/**
 * HTTP hook for the SDK's HTTPSOverlayBroadcastFacilitator. Bind one writer
 * credential to one selected DPP origin. Keep SDK framing, abort and STEAK
 * handling while sending the JSON array required by the DPP overlay contract.
 */
export function dppSubmitClient(
  origin: string, { bearer, httpClient = fetch }: { bearer?: string; httpClient?: typeof fetch } = {}
): typeof fetch {
  const host = new URL(origin)
  if (host.protocol !== 'https:' || (origin !== host.origin && origin !== host.origin + '/')) {
    throw new TypeError('Select one credential-free HTTPS origin for DPP submission.')
  }
  if (bearer !== undefined && !/^[!-~]+$/.test(bearer)) throw new TypeError('Invalid DPP bearer token.')
  const endpoint = host.origin + '/submit'
  return async (input, init) => {
    if (typeof input !== 'string' || input !== endpoint || init?.method !== 'POST') {
      throw new TypeError('The SDK must POST to the selected DPP index.')
    }
    const headers = new Headers(init.headers)
    if (headers.has('authorization')) throw new TypeError('Supply the DPP bearer only at client creation.')
    const raw = headers.get('x-topics') ?? ''
    const topics: unknown = raw.startsWith('[') ? JSON.parse(raw) : raw.split(',').map(name => name.trim())
    if (!Array.isArray(topics) || !topics.length || topics.length > supported.size ||
        topics.some(name => typeof name !== 'string' || !supported.has(name)) || new Set(topics).size !== topics.length) {
      throw new TypeError('Expected one or more distinct DPP topics.')
    }
    headers.set('X-Topics', JSON.stringify(topics))
    if (bearer !== undefined) headers.set('Authorization', 'Bearer ' + bearer)
    return httpClient(endpoint, { ...init, headers, redirect: 'error', credentials: 'omit' })
  }
}
