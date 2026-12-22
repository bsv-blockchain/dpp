// Separate test services. The caller represents an already authorised
// channel. Only the archive has a table for encrypted records and staging.
import { DatabaseSync } from 'node:sqlite'
import type { PrivateKey } from '@bsv/sdk'
import { identity, sign } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import { journalProof, type JournalArchive, type JournalWitness } from '../../experimental/oneColor/deviceJournal.js'
import { fingerprint } from '../../experimental/oneColor/freshness.js'

class Log {
  protected readonly db: DatabaseSync
  readonly identity: string

  constructor(file: string, private readonly key: PrivateKey, private readonly now: () => string) {
    this.identity = identity(key)
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS log (location TEXT, seq INTEGER, digest TEXT, PRIMARY KEY(location, seq));
    `)
  }

  close() { this.db.close() }

  private history(location: string) {
    return this.db.prepare('SELECT digest FROM log WHERE location=? ORDER BY seq').all(location)
      .map(row => row.digest as string)
  }

  async read(location: string, challenge: string) {
    const history = this.history(location)
    const at = this.now()
    const signature = await sign(this.key, journalProof(location, history, challenge, at))
    return { history, at, signature }
  }

  protected record(location: string, previous: string, digest: string, write?: () => void) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const history = this.history(location)
      if ((history.at(-1) ?? '') !== previous) throw new Error('stale-journal-write')
      this.db.prepare('INSERT INTO log VALUES (?, ?, ?)').run(location, history.length + 1, digest)
      write?.()
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}

export class DiskWitness extends Log implements JournalWitness {
  async append(location: string, previous: string, digest: string) {
    this.record(location, previous, digest)
  }
}

export class DiskArchive extends Log implements JournalArchive {
  constructor(file: string, key: PrivateKey, now: () => string) {
    super(file, key, now)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS records (location TEXT, digest TEXT, frame BLOB, PRIMARY KEY(location, digest));
      CREATE TABLE IF NOT EXISTS staging (location TEXT PRIMARY KEY, digest TEXT, packet BLOB);
    `)
  }

  async append(location: string, previous: string, frame: Uint8Array, packet?: Uint8Array) {
    const digest = fingerprint(frame)
    this.record(location, previous, digest, () => {
      this.db.prepare('INSERT INTO records VALUES (?, ?, ?)').run(location, digest, frame)
      this.db.prepare('DELETE FROM staging WHERE location=?').run(location)
      if (packet) this.db.prepare('INSERT INTO staging VALUES (?, ?, ?)').run(location, digest, packet)
    })
  }

  async get(location: string, digest: string) {
    return this.db.prepare('SELECT frame FROM records WHERE location=? AND digest=?')
      .get(location, digest)?.frame as Uint8Array | undefined
  }

  async staged(location: string, digest: string) {
    return this.db.prepare('SELECT packet FROM staging WHERE location=? AND digest=?')
      .get(location, digest)?.packet as Uint8Array | undefined
  }
}
