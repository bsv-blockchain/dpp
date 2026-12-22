// Test wallet only. Each opaque handle represents a separately retained
// synthetic factor. No share or signing key is written to the recovery slot.
import { DatabaseSync } from 'node:sqlite'
import { PrivateKey } from '@bsv/sdk'
import { check, Refusal } from '../../../dpp-protocol/experimental/oneColor/record.js'
import { fingerprint } from '../../experimental/oneColor/freshness.js'
import type { RecoverySlot } from '../../experimental/oneColor/holderRecovery.js'
import { install, type Installation } from './toolbox.js'

type Setup = Parameters<typeof install> extends [PrivateKey, ...infer Rest] ? Rest : never

export class TestFactor {
  readonly #share: string

  private constructor(share: string) { this.#share = share }

  static async enrol(...setup: Setup): Promise<{ original: Installation, factors: TestFactor[], identity: string }> {
    const key = PrivateKey.fromRandom()
    const factors = key.toBackupShares(2, 3).map(share => new TestFactor(share))
    const original = await install(key, ...setup)
    const { publicKey } = await original.wallet.getPublicKey({ identityKey: true })
    return { original, factors, identity: publicKey }
  }

  static async recover(expected: string, available: readonly TestFactor[], ...setup: Setup): Promise<Installation> {
    check(available.length >= 2 && new Set(available).size === available.length, 'missing-wallet-factors')
    let key: PrivateKey
    try {
      key = PrivateKey.fromBackupShares(available.map(factor => factor.#share))
    } catch {
      // Keep the wallet's factor diagnostics out of the application.
      throw new Refusal('invalid-wallet-factors')
    }
    check(key.toPublicKey().toString() === expected, 'wrong-recovery-identity')
    return install(key, ...setup)
  }
}

// A separate holder-controlled device with a single authorised slot.
// This fixture assumes exclusive access to the device and durable storage.
export class HolderDevice implements RecoverySlot {
  private readonly db: DatabaseSync
  readonly id: string

  constructor(file: string, create = false) {
    this.db = new DatabaseSync(file)
    try {
      this.db.exec('PRAGMA synchronous = FULL; PRAGMA busy_timeout = 2000;')
      if (create) {
        this.db.exec('CREATE TABLE holder (slot TEXT PRIMARY KEY, record BLOB)')
        this.db.prepare('INSERT INTO holder (slot) VALUES (?)').run(crypto.randomUUID().replaceAll('-', ''))
      }
      const row = this.db.prepare('SELECT slot FROM holder').get()
      check(row && typeof row.slot === 'string', 'missing-recovery-slot')
      this.id = row.slot
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  close() { this.db.close() }

  private current() {
    const row = this.db.prepare('SELECT record FROM holder WHERE slot=?').get(this.id)
    check(row, 'missing-recovery-slot')
    check(row.record === null || row.record instanceof Uint8Array, 'invalid-holder-record')
    return row.record ?? undefined
  }

  async read() { return this.current() }

  async replace(previous: string | undefined, ciphertext: Uint8Array) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const prior = this.current()
      check((prior && fingerprint(prior)) === previous, 'holder-record-changed')
      this.db.prepare('UPDATE holder SET record=? WHERE slot=?').run(ciphertext, this.id)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
