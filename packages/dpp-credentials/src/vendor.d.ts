declare module 'jsonld-signatures' { const value: any; export default value; }
declare module '@digitalbazaar/data-integrity' { export const DataIntegrityProof: any; }
declare module '@digitalbazaar/credentials-context' { export const contexts: Map<string, any>; }
declare module '@digitalbazaar/data-integrity-context' { export const contexts: Map<string, any>; }
declare module '@digitalbazaar/multikey-context' { export const contexts: Map<string, any>; }
declare module 'did-context' { export const contexts: Map<string, any>; }
declare module '@digitalbazaar/ecdsa-rdfc-2019-cryptosuite' { export const cryptosuite: any; }
declare module '@digitalbazaar/ecdsa-multikey' {
  export const generate: any; export const from: any; export const fromJwk: any; export const fromRaw: any; export const toJwk: any;
}

declare module 'jsonld' { export function expand(value: object, options: object): Promise<Record<string, unknown>[]>; }
