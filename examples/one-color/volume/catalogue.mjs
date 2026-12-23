// A local route table for modelling, with no HTTP endpoints or wallet credit.
// One row chooses a configured set of names. It cannot establish membership.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { count, elapsed, distribution } from './report.mjs'

const id = n => createHash('sha256').update('synthetic-discovery-' + n).digest('hex') + '_0'

export function catalogue(size, { validCapabilities, wireVersion, colorTopic, serviceFor, colourScope, discovery }, directory) {
  assert.equal(count(String(size), 100000), size)
  const path = join(directory, 'routes-' + size + '.sqlite')
  assert(!existsSync(path), 'Refusing to reuse a catalogue')
  const begin = performance.now()
  let db = new DatabaseSync(path)
  let documentBytes = 0, largestBytes = 0
  const scopes = []
  try {
    db.exec(`CREATE TABLE coverage (slot INTEGER PRIMARY KEY, scope TEXT UNIQUE NOT NULL);
      CREATE TABLE routes (asset TEXT PRIMARY KEY, slot INTEGER NOT NULL REFERENCES coverage(slot)) WITHOUT ROWID;`)
    const add = db.prepare('INSERT INTO coverage VALUES (?, ?)')
    const register = db.prepare('INSERT INTO routes VALUES (?, ?)')
    db.exec('BEGIN')
    for (let offset = 0; offset < size; offset += 64) {
      const ids = Array.from({ length: Math.min(size - offset, 64) }, (_, i) => id(offset + i)).sort()
      const coverage = colourScope(ids)
      const body = { version: wireVersion, network: 'test', role: 'colour', coverage, profiles: [],
        topics: [discovery, ...ids.map(key => colorTopic(key))], services: ids.map(serviceFor),
        selectors: ['color-admission', 'color-spendability'], history: 'asset-log', sync: 'replay' }
      assert(validCapabilities(body), 'Invalid synthetic capability document')
      const bytes = Buffer.byteLength(JSON.stringify(body))
      documentBytes += bytes
      largestBytes = Math.max(largestBytes, bytes)
      const slot = scopes.length
      scopes.push(coverage)
      add.run(slot, coverage)
      for (const asset of ids) register.run(asset, slot)
    }
    db.exec('COMMIT')
  } finally { db.close() }
  const buildMs = elapsed(begin)
  const databaseBytes = statSync(path).size

  // A partially written batch must leave no new route after a conflict.
  db = new DatabaseSync(path)
  try {
    db.exec('BEGIN')
    const register = db.prepare('INSERT INTO routes VALUES (?, ?)')
    register.run(id(size), 0)
    assert.throws(() => register.run(id(0), 0), /UNIQUE constraint failed/)
    db.exec('ROLLBACK')
  } finally { db.close() }

  const cold = performance.now()
  db = new DatabaseSync(path, { readOnly: true })
  try {
    const lookup = db.prepare('SELECT slot, scope FROM routes JOIN coverage USING (slot) WHERE asset = ?')
    const first = lookup.get(id(0))
    const reopenMs = elapsed(cold)
    assert.equal(first.scope, scopes[0])
    assert.equal(lookup.get(id(size)), undefined)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM routes').get().n, size)
    const samples = []
    const start = performance.now()
    for (let i = size - 1; i >= 0; i--) {
      const asset = id(i)
      const t = performance.now()
      const row = lookup.get(asset)
      samples.push(performance.now() - t)
      assert.equal(row.slot, Math.floor(i / 64))
      assert.equal(row.scope, scopes[row.slot])
    }
    return { syntheticIds: size, documents: scopes.length, documentBytes, largestBytes, databaseBytes,
      buildMs, reopenMs, scanMs: elapsed(start), queriesMs: distribution(samples), conflictingBatch: 'rolled-back' }
  } finally { db.close() }
}
