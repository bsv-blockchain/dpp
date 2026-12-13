import { ECDH } from 'node:crypto';
import { assertPublicDidHost, createDidTransport, type DidTransportOptions } from './did-web-transport.js';
import { parseStrictJsonBytes } from './strict-json.js';
import type { JsonObject } from './types.js';

const contentType = 'application/did+ld+json';

export interface DidBsvResolution {
  didDocument: JsonObject;
  didDocumentMetadata: JsonObject;
  didResolutionMetadata: JsonObject;
  versionId: string;
  /** A document version was explicitly selected. Its key may have since rotated. */
  historical: boolean;
  /** Both status flags describe the current tip, even for a historical version. */
  deactivated: boolean;
  pendingUpdate: boolean;
}

function isDidBsv(value: unknown): value is string {
  return typeof value === 'string' && /^did:bsv:[0-9a-f]{64}$/.test(value);
}

function isTxid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Check a verified claim's compressed signing root against the current assertion grant.
 * The caller still needs evidence of signing time and business authority. */
export function didBsvAuthorisesAssertion(resolution: DidBsvResolution, issuer: string, issuerKey: string): boolean {
  const { didDocument: doc, historical, deactivated } = resolution;
  if (historical !== false || deactivated !== false || !isDidBsv(issuer) || doc.id !== issuer ||
      !Array.isArray(doc.authentication) || !doc.authentication.length || !Array.isArray(doc.assertionMethod) ||
      !/^(02|03)[0-9a-f]{64}$/.test(issuerKey)) return false;

  // Compare both canonical coordinates, including the sign of the point.
  let point: Buffer;
  try {
    point = ECDH.convertKey(issuerKey, 'secp256k1', 'hex');
  } catch {
    return false;
  }
  const x = point.subarray(1, 33).toString('base64url');
  const y = point.subarray(33).toString('base64url');
  const absolute = (id: string) => id.startsWith('#') ? issuer + id : id;
  const definitions = new Map<string, JsonObject>();
  if (doc.verificationMethod !== undefined) {
    if (!Array.isArray(doc.verificationMethod)) return false;
    for (const method of doc.verificationMethod) {
      if (!isObject(method) || typeof method.id !== 'string' || definitions.has(absolute(method.id))) return false;
      definitions.set(absolute(method.id), method);
    }
  }
  // Only top-level definitions are referenceable. Embedded methods apply to their own relationship.
  const ids = new Set(definitions.keys());
  let matches = false;
  for (const entry of doc.assertionMethod) {
    const method = typeof entry === 'string' ? definitions.get(absolute(entry)) : entry;
    if (!isObject(method) || typeof method.id !== 'string' || !URL.canParse(absolute(method.id))) return false;
    if (typeof entry !== 'string') {
      const id = absolute(method.id);
      if (ids.has(id)) return false;
      ids.add(id);
    }
    const jwk = method.publicKeyJwk;
    if (method.type === 'JsonWebKey2020' && typeof method.controller === 'string' && method.controller.startsWith('did:') &&
        isObject(jwk) && jwk.kty === 'EC' && jwk.crv === 'secp256k1' && !('d' in jwk) &&
        jwk.x === x && jwk.y === y) matches = true;
  }
  return matches;
}

/**
 * Read the BSVA default HTTP profile on mainnet. The configured resolver checks
 * the history. Callers must check the status and key relationship before use.
 */
export function createDidBsvResolver({ origin = 'https://did.bsvblockchain.com', ...options }: DidTransportOptions & { origin?: string } = {}) {
  const base = new URL(origin);
  if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash) {
    throw new Error('Expected an HTTPS origin for the did:bsv resolver');
  }
  assertPublicDidHost(base.hostname);
  const retrieve = createDidTransport(options, { accept: contentType, statuses: [200, 410] });
  return async (did: string, selected?: string): Promise<DidBsvResolution> => {
    if (!isDidBsv(did)) throw new Error('Expected a bare did:bsv identifier');
    const url = new URL('/1.0/identifiers/' + did, base);
    const historical = selected !== undefined;
    if (historical) {
      if (!isTxid(selected)) throw new Error('Expected a document transaction ID for versionId');
      url.searchParams.set('versionId', selected);
    }
    const { bytes, status, headers } = await retrieve(url);
    if (headers.get('x-did-bsv-network') !== 'main') throw new Error('Expected a mainnet did:bsv response');
    if (headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== contentType) {
      throw new Error('Expected the default did:bsv response profile');
    }
    const result = parseStrictJsonBytes(bytes);
    if (!isObject(result)) throw new Error('Invalid did:bsv resolution result');
    const { didDocument, didDocumentMetadata, didResolutionMetadata } = result;
    if (!isObject(didDocument) || didDocument.id !== did) throw new Error('DID document does not match the requested identifier');
    if (!isObject(didDocumentMetadata) || !isObject(didResolutionMetadata) || didResolutionMetadata.contentType !== contentType) {
      throw new Error('Invalid did:bsv resolution metadata');
    }
    const { versionId, method, deactivated = false, pendingUpdate = false } = didDocumentMetadata;
    if (!isTxid(versionId) || did === 'did:bsv:' + versionId || (historical && versionId !== selected)) {
      throw new Error('Invalid or mismatched did:bsv versionId');
    }
    if (typeof deactivated !== 'boolean' || typeof pendingUpdate !== 'boolean' || (deactivated && pendingUpdate)) {
      throw new Error('Invalid did:bsv status flags');
    }
    // The default profile returns the revocation on a current 410. A selected
    // document remains available on 200, even after that same revocation.
    const gone = status === 410;
    if (gone !== (deactivated && !historical) || didResolutionMetadata.error !== (gone ? 'deactivated' : undefined)) {
      throw new Error('Inconsistent did:bsv resolution status');
    }
    if (!isObject(method) || !isTxid(method.transaction_id) || did === 'did:bsv:' + method.transaction_id ||
        (gone ? method.transaction_id === versionId : method.transaction_id !== versionId)) {
      throw new Error('Inconsistent did:bsv transaction evidence');
    }
    return { didDocument, didDocumentMetadata, didResolutionMetadata, versionId, historical, deactivated, pendingUpdate };
  };
}
