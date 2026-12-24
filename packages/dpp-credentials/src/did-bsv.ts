import { ECDH } from 'node:crypto';
import { assertPublicDidHost, createDidTransport, type DidTransportOptions } from './did-web-transport.js';
import { checkTransaction, type TransactionReader } from './did-bsv-transaction.js';
import { parseStrictJsonBytes } from './strict-json.js';
import type { JsonObject } from './types.js';

const contentType = 'application/did+ld+json';
const mainnetResolver = new URL('https://did.bsvblockchain.com');
type DidBsvNetwork = 'main' | 'test';

interface DidBsvDocument {
  didDocument: JsonObject;
  didDocumentMetadata: JsonObject;
  didResolutionMetadata: JsonObject;
  versionId: string;
  /** Both status flags describe the current tip, even for a historical version. */
  deactivated: boolean;
  pendingUpdate: boolean;
}

// Beta.9 treats historical === false as a current mainnet result without checking
// its network. Use a distinct selector on testnet, including after JSON transport.
export type DidBsvResolution<Network extends DidBsvNetwork = 'main'> = DidBsvDocument & (
  Network extends 'main' ? { readonly network: 'main'; historical: boolean }
    : { readonly network: 'test'; selection: 'current' | 'historical' }
);

type ResolverOptions = DidTransportOptions & {
  /** Require and check the raw transaction attached to the selected response. */
  requireTransaction?: { sdk: TransactionReader };
};

function isDidBsv(value: unknown): value is string {
  return typeof value === 'string' && /^did:bsv:[0-9a-f]{64}$/.test(value);
}

function isTxid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Check a verified claim's compressed signing root against the current mainnet assertion grant.
 * The caller still needs evidence of signing time and business authority. */
export function didBsvAuthorisesAssertion(resolution: DidBsvResolution, issuer: string, issuerKey: string): boolean {
  return resolution?.network === 'main' && !('selection' in resolution) && resolution.historical === false && authorisesAssertion(resolution, issuer, issuerKey);
}

/** Check an isolated testnet assertion. Never use this result to authorise a live issuer. */
export function testnetDidBsvAuthorisesAssertion(resolution: DidBsvResolution<'test'>, issuer: string, issuerKey: string): boolean {
  return resolution?.network === 'test' && !('historical' in resolution) && resolution.selection === 'current' && authorisesAssertion(resolution, issuer, issuerKey);
}

function authorisesAssertion(resolution: DidBsvDocument, issuer: string, issuerKey: string): boolean {
  const { didDocument: doc, deactivated } = resolution;
  if (deactivated !== false || !isObject(doc) || !isDidBsv(issuer) || doc.id !== issuer ||
      !Array.isArray(doc.authentication) || !doc.authentication.length || !Array.isArray(doc.assertionMethod) ||
      !/^(02|03)[0-9a-f]{64}$/.test(issuerKey)) return false;

  return relationshipKeys(doc)?.assertion.includes(issuerKey) ?? false;
}

function methodKey(method: JsonObject): string | undefined {
  const jwk = method.publicKeyJwk;
  if (method.type !== 'JsonWebKey2020' || typeof method.controller !== 'string' || !method.controller.startsWith('did:') ||
      !isObject(jwk) || jwk.kty !== 'EC' || jwk.crv !== 'secp256k1' || 'd' in jwk ||
      typeof jwk.x !== 'string' || typeof jwk.y !== 'string') return;
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  if (x.length !== 32 || y.length !== 32 || x.toString('base64url') !== jwk.x || y.toString('base64url') !== jwk.y) return;
  try {
    return ECDH.convertKey(Buffer.concat([Buffer.of(4), x, y]), 'secp256k1', undefined, 'hex', 'compressed');
  } catch {
    return;
  }
}

// Only top-level methods can be referenced. An embedded method grants its own purpose alone.
function relationshipKeys(doc: JsonObject) {
  const definitions = new Map<string, JsonObject>();
  const absolute = (id: string) => id.startsWith('#') ? String(doc.id) + id : id;
  if (doc.verificationMethod !== undefined) {
    if (!Array.isArray(doc.verificationMethod)) return;
    for (const method of doc.verificationMethod) {
      if (!isObject(method) || typeof method.id !== 'string' || definitions.has(absolute(method.id))) return;
      definitions.set(absolute(method.id), method);
    }
  }
  const ids = new Set(definitions.keys());
  function keys(entries: unknown) {
    if (!Array.isArray(entries)) return;
    const result: string[] = [];
    for (const entry of entries) {
      const method = typeof entry === 'string' ? definitions.get(absolute(entry)) : entry;
      if (!isObject(method) || typeof method.id !== 'string' || !URL.canParse(absolute(method.id))) return;
      if (typeof entry !== 'string') {
        const id = absolute(method.id);
        if (ids.has(id)) return;
        ids.add(id);
      }
      const point = methodKey(method);
      if (!point) return;
      result.push(point);
    }
    return result;
  }
  const authentication = keys(doc.authentication);
  const assertion = doc.assertionMethod === undefined ? [] : keys(doc.assertionMethod);
  if (authentication?.length && assertion) return { authentication, assertion };
}

/**
 * Read the BSVA default HTTP profile on mainnet. The configured resolver checks
 * the history. Callers must check the status and key relationship before use.
 */
export function createDidBsvResolver({ origin = mainnetResolver.origin, ...options }: ResolverOptions & { origin?: string } = {}) {
  const read = createResolver('main', origin, options);
  return async (did: string, selected?: string): Promise<DidBsvResolution> => ({
    ...await read(did, selected), network: 'main', historical: selected !== undefined,
  });
}

/** Resolve test identities only. The caller must pin a trusted testnet resolver. */
export function createTestnetDidBsvResolver({ origin, ...options }: ResolverOptions & { origin: string }) {
  const read = createResolver('test', origin, options);
  return async (did: string, selected?: string): Promise<DidBsvResolution<'test'>> => ({
    ...await read(did, selected), network: 'test', selection: selected === undefined ? 'current' : 'historical',
  });
}

function createResolver(network: DidBsvNetwork, origin: string, options: ResolverOptions) {
  // JavaScript callers can pass extra options. Never silently ignore a different network.
  if ('network' in options && options.network !== network) throw new Error('Conflicting did:bsv resolver network');
  const sdk = options.requireTransaction?.sdk;
  if (options.requireTransaction !== undefined && (!sdk?.Transaction || !sdk.LockingScript || !sdk.OP)) {
    throw new Error('Expected requireTransaction to supply the BSV SDK');
  }
  const base = typeof origin === 'string' ? URL.parse(origin) : null;
  if (!base || base.protocol !== 'https:' || base.href !== base.origin + '/') {
    throw new Error('Expected an HTTPS origin for the did:bsv resolver');
  }
  if (network === 'test' && base.hostname.replace(/\.$/, '') === mainnetResolver.hostname) {
    throw new Error('Expected a dedicated testnet did:bsv resolver');
  }
  assertPublicDidHost(base.hostname);
  const retrieve = createDidTransport(options, { accept: contentType, statuses: [200, 410] });
  return async (did: string, selected?: string): Promise<DidBsvDocument> => {
    if (!isDidBsv(did)) throw new Error('Expected a bare did:bsv identifier');
    const url = new URL('/1.0/identifiers/' + did, base);
    const historical = selected !== undefined;
    if (historical) {
      if (!isTxid(selected)) throw new Error('Expected a document transaction ID for versionId');
      url.searchParams.set('versionId', selected);
    }
    const { bytes, status, headers } = await retrieve(url);
    if (headers.get('x-did-bsv-network') !== network) throw new Error(`Expected a ${network}net did:bsv response`);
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
    if (sdk) {
      const subject = checkTransaction(sdk, method.transaction_raw, method.transaction_id, didDocument, gone ? versionId : undefined);
      if (subject && !relationshipKeys(didDocument)?.authentication.includes(subject)) {
        throw new Error('Invalid did:bsv subject or key relationships');
      }
    }
    return { didDocument, didDocumentMetadata, didResolutionMetadata, versionId, deactivated, pendingUpdate };
  };
}
