/** Reference adapter for one local database. Importing the other credential entry points never opens SQLite. */
import type { DatabaseSync } from 'node:sqlite';
import { digest, type Download, type ListScope, type PassportStore, type PassportTransaction, type StoredPassport } from './passport/model.js';

export class SqlitePassportStore implements PassportStore {
  private tail: Promise<void> = Promise.resolve();

  constructor(private readonly db: DatabaseSync) {
    this.db.exec(`
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS passport_lists (
        url TEXT PRIMARY KEY, issuer TEXT NOT NULL, network TEXT NOT NULL, original BLOB, sha256 TEXT,
        UNIQUE (issuer, network)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS passport_credentials (
        id TEXT PRIMARY KEY, url TEXT NOT NULL REFERENCES passport_lists(url),
        slot INTEGER NOT NULL, original BLOB NOT NULL, metadata TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
        UNIQUE (url, slot)
      ) STRICT;
    `);
  }

  close(): void { this.db.close(); }

  async transaction<T>(scope: ListScope, work: (tx: PassportTransaction) => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try {
      // Never block the event loop while a second connection is awaiting an asynchronous signer.
      const deadline = Date.now() + 30_000;
      for (;;) {
        try { this.db.exec('BEGIN IMMEDIATE'); break; }
        catch (error) {
          if ((error as { errcode?: number }).errcode !== 5 || Date.now() >= deadline) throw error;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
      }
      try {
        const result = await work(this.forList(scope));
        this.db.exec('COMMIT');
        return result;
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    } finally { release(); }
  }

  private forList({ statusListUrl: url, issuer, network }: ListScope): PassportTransaction {
    const db = this.db;
    const match = db.prepare('SELECT * FROM passport_lists WHERE url = ? OR (issuer = ? AND network = ?)').all(url, issuer, network);
    if (match.some(row => row.url !== url || row.issuer !== issuer || row.network !== network)) throw new Error('Status list scope conflict');
    // A lookup of a missing public download must never reserve a URL or issuer.
    const ensureList = () => db.prepare('INSERT INTO passport_lists (url, issuer, network) VALUES (?, ?, ?) ON CONFLICT(url) DO NOTHING')
      .run(url, issuer, network);
    return {
      async get(id) {
        const row = db.prepare('SELECT metadata, original FROM passport_credentials WHERE url = ? AND id = ?').get(url, id);
        if (!row) return undefined;
        const record: StoredPassport = { ...JSON.parse(String(row.metadata)), bytes: row.original };
        if (record.credentialId !== id || record.issuer !== issuer || record.statusListUrl !== url ||
            digest(record.bytes) !== record.sha256) throw new Error('Damaged passport original');
        return record;
      },
      async entries() {
        return db.prepare('SELECT slot, revoked FROM passport_credentials WHERE url = ?').all(url)
          .map(row => ({ index: Number(row.slot), revoked: row.revoked === 1 }));
      },
      async insert({ bytes, ...metadata }) {
        ensureList();
        db.prepare('INSERT INTO passport_credentials (id, url, slot, original, metadata) VALUES (?, ?, ?, ?, ?)')
          .run(metadata.credentialId, url, Number(metadata.statusListIndex), bytes, JSON.stringify(metadata));
      },
      async revoke(id) {
        if (db.prepare('UPDATE passport_credentials SET revoked = 1 WHERE url = ? AND id = ?').run(url, id).changes !== 1) {
          throw new Error('Unknown revocation target');
        }
      },
      async getList(): Promise<Download | undefined> {
        const row = db.prepare('SELECT original, sha256 FROM passport_lists WHERE url = ?').get(url);
        if (!row?.original) return undefined;
        const bytes = row.original as Uint8Array;
        const sha256 = digest(bytes);
        if (sha256 !== row.sha256) throw new Error('Damaged status list');
        return { bytes, sha256, mediaType: 'application/vc+ld+json', credentialId: url, issuer };
      },
      async putList(list) {
        ensureList();
        db.prepare('UPDATE passport_lists SET original = ?, sha256 = ? WHERE url = ?').run(list.bytes, list.sha256, url);
      },
    };
  }
}
