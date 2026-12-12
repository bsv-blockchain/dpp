import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrivateKey } from '@bsv/sdk'
import type { PolicyFile } from './policy.js'
import { sha256 } from './util.js'

// Create an isolated local operator for the public native exercise. No database
// or wallet is opened. Existing directories and secrets are never overwritten.
const args = process.argv.slice(2)
if (args.length !== 1 || !args[0] || args[0].startsWith('-')) {
  console.error('Usage: npm run init -- NEW_DIRECTORY')
  process.exitCode = 1
} else {
  const target = args[0]
  const client = randomBytes(32).toString('base64url')
  const key = PrivateKey.fromRandom()
  const { claim } = JSON.parse(readFileSync(new URL('../../../fixtures/attestation-anchor-v1.json', import.meta.url), 'utf8'))
  const file: PolicyFile = {
    version: 1, database: 'dpp_registry', publicEvidence: true,
    read: 'public', export: 'public', issuerKeys: {},
    submitters: [{
      id: 'local-example', tokenSha256: sha256(client), grants: [{
        issuer: claim.issuer, subjects: [claim.passportId],
      }],
    }],
  }
  mkdirSync(target, { mode: 0o700 })
  mkdirSync(join(target, 'server'), { mode: 0o700 })
  const save = (path: string, contents: string) =>
    writeFileSync(join(target, path), contents + '\n', { mode: 0o600, flag: 'wx' })
  save('submit.token', client)
  save('server/export.key', key.toHex().padStart(64, '0'))
  save('server/cursor.key', randomBytes(32).toString('hex'))
  save('server/mongo.url', 'mongodb://127.0.0.1:27027/?directConnection=true&replicaSet=rs0')
  save('server/policy.json', JSON.stringify(file, null, 2))
  console.info(JSON.stringify({ exporter: key.toPublicKey().toString(), config: join(target, 'server'),
    reminder: 'The example permits a public fixture issuer. Replace the grant and configure the replica set before use.' }))
}
