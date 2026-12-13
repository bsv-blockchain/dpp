import { assertPublicDidHost, createDidTransport, type DidTransportOptions } from './did-web-transport.js';
import type { DocumentLoader, JsonObject } from './types.js';
import { parseStrictJsonBytes } from './strict-json.js';

/** Resolve did:web from approved origins. A custom fetcher must honour the supplied dispatcher, signal and redirect policy. */
export function createDidWebResolver({ allowedOrigins, ...options }: DidTransportOptions & { allowedOrigins: readonly string[] }): DocumentLoader {
  const retrieve = createDidTransport(options);
  return async requested => {
    const [did, fragment, ...extra] = requested.split('#');
    if (!did.startsWith('did:web:') || extra.length) throw new Error('Unsupported DID method or DID URL');
    const segments = did.slice('did:web:'.length).split(':').map(s => decodeURIComponent(s));
    const domain = segments.shift();
    if (!domain || /[\\/?#@\s]/.test(domain) || segments.some(s => !s || s === '.' || s === '..' || /[\\/]/.test(s))) throw new Error('Invalid did:web identifier');
    const url = new URL(`https://${domain}/${segments.length ? segments.map(encodeURIComponent).join('/') + '/did.json' : '.well-known/did.json'}`);
    if (!allowedOrigins.includes(url.origin)) throw new Error('DID origin is not permitted by resolver policy');
    assertPublicDidHost(url.hostname);
    const { bytes } = await retrieve(url);
    const parsed = parseStrictJsonBytes(bytes);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || (parsed as JsonObject).id !== did) throw new Error('Resolved DID document does not match the requested identifier');
    const document = parsed as JsonObject;
    if (!fragment) return { document, documentUrl: requested, contextUrl: null };
    const embedded = ['verificationMethod','assertionMethod','authentication','capabilityInvocation','capabilityDelegation','keyAgreement']
      .flatMap(term => Array.isArray(document[term]) ? document[term] as unknown[] : [])
      .find(value => value && typeof value === 'object' && (value as JsonObject).id === requested);
    if (!embedded) throw new Error('Verification method is absent from the DID document');
    return { document: { '@context': document['@context'], ...(embedded as JsonObject) }, documentUrl: requested, contextUrl: null };
  };
}
