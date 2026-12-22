// One test provider per file. Only encrypted entries, encrypted copies and
// opaque identifiers persist here. The service's signing key is supplied
// independently on restart. No wallet object is available to this service.
import { DatabaseSync } from 'node:sqlite'
import type { PrivateKey } from '@bsv/sdk'
import { identity, sign } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import { fingerprint, indexProof } from '../../experimental/oneColor/freshness.js'
import type { Replica } from '../../experimental/oneColor/backupContinuity.js'

export class DiskReplica implements Replica {
  private readonly db: DatabaseSync
  readonly identity: string

  constructor(file: string, private readonly key: PrivateKey, private readonly now: () => string) {
    this.identity = identity(key)
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS entries (slot TEXT, pos INTEGER, item BLOB, PRIMARY KEY(slot, pos));
      CREATE TABLE IF NOT EXISTS files (slot TEXT, digest TEXT, packet BLOB, PRIMARY KEY(slot, digest));
    `)
  }

  close() { this.db.close() }

  entries(slot: string) {
    return this.db.prepare('SELECT item FROM entries WHERE slot=? ORDER BY pos').all(slot)
      .map(row => row.item as Uint8Array)
  }

  async read(slot: string, challenge: string) {
    const index = this.entries(slot)
    const at = this.now()
    const signature = await sign(this.key, indexProof(slot, index.map(fingerprint), challenge, at))
    return { index, at, signature }
  }

  async get(slot: string, digest: string) {
    const row = this.db.prepare('SELECT packet FROM files WHERE slot=? AND digest=?').get(slot, digest)
    return row?.packet as Uint8Array | undefined
  }

  append(slot: string, previous: string, entry: Uint8Array, bytes: Uint8Array) {
    return this.install(slot, previous, [entry], bytes)
  }

  async install(slot: string, previous: string, suffix: Uint8Array[], file: Uint8Array) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const prefix = this.entries(slot)
      const head = prefix.at(-1)
      if (previous !== (head ? fingerprint(head) : '')) throw new Error('stale-write')
      const put = this.db.prepare('INSERT INTO entries VALUES (?, ?, ?)')
      suffix.forEach((entry, i) => put.run(slot, prefix.length + i, entry))
      this.db.prepare('INSERT OR REPLACE INTO files VALUES (?, ?, ?)').run(slot, fingerprint(file), file)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
