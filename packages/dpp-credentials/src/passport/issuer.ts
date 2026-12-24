import { MULTIKEY_V1_CONTEXT } from '../exchange.js';
import type { DocumentLoader, JsonObject } from '../types.js';
import { object } from './model.js';

export interface HistoryPolicy {
  /** Resolve an authenticated, current and non-deactivated log, including any required witness proofs. */
  resolveHistory?(did: string): Promise<{ document: JsonObject; versionId: string }>;
  requireHistory?: boolean;
}

// Check the SCID, domain and optional path segments before requesting verified history.
function isWebvhIssuer(issuer: string): boolean {
  const prefix = 'did:webvh:';
  return issuer.startsWith(prefix) && issuer.includes(':', prefix.length)
    && !issuer.includes('::') && !issuer.endsWith(':') && !/[\s#/?]/.test(issuer);
}

/** Use a single verified document for credential and list checks. Never fall back to an unverified DID or fragment. */
export async function resolveIssuer<T extends HistoryPolicy & { issuer: string; documentLoader: DocumentLoader }>(policy: T): Promise<T> {
  const { issuer, documentLoader } = policy;
  if (/^did:web:[^\s#/?]+$/.test(issuer) && !policy.requireHistory) return policy;
  if (!isWebvhIssuer(issuer) || !policy.resolveHistory) throw new Error('Missing issuer history');
  const { document, versionId } = await policy.resolveHistory(issuer);
  if (document.id !== issuer || !versionId?.trim()) throw new Error('Unverified issuer history');
  const load: DocumentLoader = async url => {
    if (url === issuer) return { document };
    if (!url.startsWith(issuer + '#')) return documentLoader(url);
    const keys = Array.isArray(document.verificationMethod) ? document.verificationMethod.filter(k => object(k).id === url) : [];
    if (keys.length !== 1) throw new Error('Missing or ambiguous method in issuer history');
    return { document: { '@context': MULTIKEY_V1_CONTEXT, ...object(keys[0]) } };
  };
  return { ...policy, documentLoader: load };
}
