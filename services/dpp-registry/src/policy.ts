import { randomBytes, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import { PrivateKey } from '@bsv/sdk'
import { jcsString } from '@bsv/dpp-credentials/epcis-lifecycle'
import { assertAnchorKeys } from './anchor.js'
import type { SecuredClaim } from './model.js'
import { object, Problem, readFile, readObject, sha256 } from './util.js'

export interface Grant {
  issuer: string
  subjects: string[]
}

export interface Submitter {
  id: string
  tokenSha256: string
  grants: Grant[]
}

export interface PolicyFile {
  version: 1
  database: string
  publicEvidence: true
  anchorKeys?: string[]
  read: 'public' | string
  export: 'public' | 'disabled' | string
  submitters: Submitter[]
  issuerKeys: Record<string, string>
}

export interface Policy {
  id: string
  cursorKey: Buffer
  signer?: PrivateKey
  anchorKeys: string[]
  issuerKeys: Record<string, string>
  authenticate(action: 'read' | 'submit' | 'export', header?: string): string
  maySubmit(principal: string, claim: SecuredClaim): boolean
}

// Only the published native, commissioning and two-passport association fixtures.
// The disposable demo has no authority to accept arbitrary signed submissions.
const fixtures = new Set([
  'd9c3a9927974733f9abd40af208e332228dd5ad45269cbbd3a551e2a1ad5aa53',
  '2505e6247dd25054799b35c3f63cdeff06c6dfa3b82de7f562295bc702f970a1',
  'b963a584fda9ada922d1215467aa892e4f77101353001e4db3b0d43ea43bc69a',
])

export function demoPolicy(): Policy {
  const signer = PrivateKey.fromRandom()
  return {
    id: 'sha256:' + sha256(jcsString([...fixtures])),
    cursorKey: randomBytes(32),
    signer, anchorKeys: [signer.toPublicKey().toString()],
    issuerKeys: {},
    authenticate: () => 'demo',
    maySubmit: (_, claim) => fixtures.has(claim.digest),
  }
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[\x00-\x1f\x7f]/.test(value)
}

function hex(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
}

function shape(value: unknown, fields: string[]): asserts value is Record<string, unknown> {
  if (!object(value) || Object.keys(value).length !== fields.length || fields.some(f => !Object.hasOwn(value, f)))
    throw new Error('Unexpected or missing policy fields')
}

export function parsePolicy(value: unknown): PolicyFile {
  const optional = object(value) && Object.hasOwn(value, 'anchorKeys') ? ['anchorKeys'] : []
  shape(value, ['version', 'database', 'publicEvidence', 'read', 'export', 'submitters', 'issuerKeys', ...optional])
  if (optional.length) assertAnchorKeys(value.anchorKeys)
  if (value.version !== 1 || value.publicEvidence !== true || !validId(value.database) ||
      (value.read !== 'public' && !hex(value.read)) ||
      (value.export !== 'disabled' && value.export !== 'public' && !hex(value.export)) ||
      (value.read !== 'public' && value.export === 'public') || !object(value.issuerKeys) ||
      !Array.isArray(value.submitters) || !value.submitters.length)
    throw new Error('Invalid policy, public disclosure setting or access rule')
  for (const [name, key] of Object.entries(value.issuerKeys)) {
    if (!validId(name) || name.startsWith('did:key:') || !validId(key) || !/^did:key:z[1-9A-HJ-NP-Za-km-z]+$/.test(key))
      throw new Error('Invalid issuer binding')
  }
  const names = new Set<string>()
  const tokens = new Set<string>()
  for (const digest of [value.read, value.export]) {
    if (hex(digest)) {
      if (tokens.has(digest)) throw new Error('Use different read and export credentials')
      tokens.add(digest)
    }
  }
  for (const writer of value.submitters) {
    shape(writer, ['id', 'tokenSha256', 'grants'])
    if (!validId(writer.id) || names.has(writer.id) || !hex(writer.tokenSha256) || tokens.has(writer.tokenSha256) ||
        !Array.isArray(writer.grants) || !writer.grants.length)
      throw new Error('Invalid submitter, duplicate credential or missing grants')
    for (const grant of writer.grants) {
      shape(grant, ['issuer', 'subjects'])
      if (!validId(grant.issuer) || !Array.isArray(grant.subjects) || !grant.subjects.length ||
          !grant.subjects.every(validId)) throw new Error('Each grant needs one issuer and explicit passport identifiers')
    }
    tokens.add(writer.tokenSha256)
    names.add(writer.id)
  }
  return value as unknown as PolicyFile
}

export function accessPolicy(file: PolicyFile, cursorKey: Buffer, signer?: PrivateKey): Policy {
  parsePolicy(file)
  if (cursorKey.byteLength !== 32 || cursorKey.every(v => v === 0)) throw new Error('Invalid cursor key')
  if ((file.export === 'disabled') !== (signer == null)) throw new Error('Signing key and export policy disagree')
  return {
    id: 'sha256:' + sha256(jcsString(file)),
    anchorKeys: [...new Set([...(signer ? [signer.toPublicKey().toString()] : []), ...(file.anchorKeys ?? [])])],
    cursorKey, signer, issuerKeys: Object.assign(Object.create(null), file.issuerKeys),
    authenticate(action, header) {
      if (action !== 'submit' && file[action] === 'public') return 'public'
      if (action === 'export' && file.export === 'disabled') throw new Problem(503, 'export-disabled')
      const token = /^Bearer ([A-Za-z0-9._~-]{32,256})$/i.exec(header ?? '')?.[1]
      if (token) {
        const actual = Buffer.from(sha256(token), 'hex')
        const matches = (digest: string) => timingSafeEqual(actual, Buffer.from(digest, 'hex'))
        if (action === 'submit') {
          const principal = file.submitters.find(p => matches(p.tokenSha256))
          if (principal) return principal.id
        } else if (matches(file[action])) return action
      }
      throw new Problem(401, 'unauthorised')
    },
    maySubmit(id, claim) {
      const grants = file.submitters.find(p => p.id === id)?.grants ?? []
      return claim.subjects.length > 0 && claim.subjects.every(subject =>
        grants.some(g => g.issuer === claim.issuer && g.subjects.includes(subject)))
    },
  }
}

export function operatorPolicy(dir: string) {
  const file = parsePolicy(readObject(readFile(join(dir, 'policy.json')), 1_048_576))
  const secret = (name: string) => readFile(join(dir, name), 4096).toString('utf8').trim()
  const cursor = secret('cursor.key')
  if (!hex(cursor)) throw new Error('Invalid cursor key')
  let signer: PrivateKey | undefined
  if (file.export !== 'disabled') {
    const key = secret('export.key')
    if (!hex(key) || key === cursor || /^0+$/.test(key)) throw new Error('Invalid or reused signing key')
    signer = PrivateKey.fromHex(key)
    if (!signer.isValid() || signer.toHex().padStart(64, '0') !== key) throw new Error('Invalid signing key')
  }
  return { policy: accessPolicy(file, Buffer.from(cursor, 'hex'), signer), database: file.database, uri: secret('mongo.url') }
}
