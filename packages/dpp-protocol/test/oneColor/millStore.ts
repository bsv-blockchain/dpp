// Fixture for the independent store. It sees no signing requests, wallet
// results, provider routes, holder file or device. All identities are fictional.
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { replicaProof, type MillReplica } from '../../experimental/oneColor/millReplica.js'
import { identity, issuer, receiver, sign } from './bicycle.js'

const serviceKey = (name: string) => receiver.deriveChild(issuer.toPublicKey(), name)
export const replicaIdentity = (name = 'mill replica') => identity(serviceKey(name))
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export function millStore(name = 'mill replica') {
  const service = serviceKey(name)
  const directory = mkdtempSync(join(tmpdir(), 'mill-replica-'))
  const dispose = () => rmSync(directory, { recursive: true, force: true })
  function path(digest: string) {
    if (!/^[0-9a-f]{64}$/.test(digest)) throw Error('invalid-object-name')
    return join(directory, digest)
  }
  function get(name: string) {
    const file = path(name)
    if (existsSync(file)) return readFileSync(file)
  }
  const replica: MillReplica = {
    signer: identity(service),
    async get(name) { return get(name) },
    async put(name, bytes) {
      if (hash(bytes) !== name) throw Error('invalid-mill-object')
      const existing = get(name)
      if (!existing) writeFileSync(path(name), bytes, { mode: 0o600, flag: 'wx', flush: true })
      else if (!existing.equals(bytes)) throw Error('conflicting-object')
    },
    async confirm(manifest, changes, challenge) {
      for (const name of [manifest, ...changes]) {
        const value = get(name)
        if (!value || hash(value) !== name) throw Error('incomplete-replica')
      }
      return sign(service, replicaProof(manifest, changes, challenge))
    },
  }
  return { directory, replica, dispose, path }
}
