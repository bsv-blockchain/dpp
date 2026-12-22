import type { MillReplica } from '../../../dpp-protocol/experimental/oneColor/millReplica.js'

// The test relay forwards opaque objects and confirmation requests only.
export type Request =
  | { op: 'put', name: string, bytes: Uint8Array }
  | { op: 'get', name: string }
  | { op: 'confirm', manifest: string, changes: string[], challenge: string }

export async function serve(store: MillReplica, request: Request) {
  if (request.op === 'confirm') return store.confirm(request.manifest, request.changes, request.challenge)
  if (request.op === 'get') return store.get(request.name)
  await store.put(request.name, request.bytes)
}

export function storePort(signer: string, call: (request: Request) => Promise<Uint8Array | undefined>): MillReplica {
  return {
    signer,
    get: name => call({ op: 'get', name }),
    async put(name, bytes) { await call({ op: 'put', name, bytes }) },
    async confirm(manifest, changes, challenge) {
      const signature = await call({ op: 'confirm', manifest, changes, challenge })
      if (!signature) throw Error('replica-reply-lost')
      return signature
    },
  }
}
