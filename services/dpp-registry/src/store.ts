import { MongoClient, type ClientSession, type Collection, type Filter } from 'mongodb'
import type { Anchoring, RecordInput, StoredRecord } from './model.js'
import { Problem, sha256, instant } from './util.js'

export interface FilterBy {
  subject?: string
  issuer?: string
  type?: string
  representation?: string
  from?: string
  to?: string
}

export interface Store {
  head(): Promise<number>
  find(id: string): Promise<StoredRecord | undefined>
  scan(query: FilterBy, snapshot: number, after?: number): AsyncIterable<StoredRecord>
  insert(value: RecordInput): Promise<StoredRecord>
  attach(id: string, proof: Anchoring): Promise<void>
  close(): Promise<void>
}

interface Entry {
  _id: string
  sequence: number
  issuer: string
  representation: string
  subjects: string[]
  type: string
  time: string
  // One immutable JSON document preserves the admission without BSON key conversions.
  data: string
  checksum: string
  publication?: { sequence: number, anchoredBy: string, data: string, checksum: string }
}

function entry(row: RecordInput, sequence: number): Entry {
  const data = JSON.stringify(row)
  if (Buffer.byteLength(data) > 8 * 1024 * 1024) throw new Problem(413, 'record-too-large')
  return {
    _id: row.attestationId, sequence, issuer: row.issuer, representation: row.representation,
    subjects: [...row.subjects], type: row.attestationType, time: instant(row.timestamp), data,
    checksum: sha256(data),
  }
}

function project(doc: Entry, snapshot = Number.MAX_SAFE_INTEGER): StoredRecord {
  const row: RecordInput = JSON.parse(doc.data)
  if (doc.checksum !== sha256(doc.data) || row.digest !== sha256(row.securedBytes) ||
      row.attestationId !== 'urn:sha256:' + row.digest || doc._id !== row.attestationId ||
      row.issuer !== doc.issuer || row.representation !== doc.representation || doc.type !== row.attestationType ||
      instant(row.timestamp) !== doc.time || JSON.stringify(row.subjects) !== JSON.stringify(doc.subjects)) {
    throw new Error('Stored record failed integrity checks')
  }
  const result: StoredRecord = { ...row, sequence: doc.sequence }
  if (doc.publication && doc.publication.sequence <= snapshot) {
    if (sha256(doc.publication.data) !== doc.publication.checksum) throw new Error('Stored proof failed integrity checks')
    const anchor: Anchoring = JSON.parse(doc.publication.data)
    if (anchor.anchoredBy !== doc.publication.anchoredBy) throw new Error('Stored anchor identity differs')
    result.anchor = anchor
  }
  return result
}

function duplicate(held: Entry, proposed: RecordInput): never {
  throw new Problem(409, project(held).securedBytes === proposed.securedBytes
    ? 'duplicate_attestation' : 'credential_id_collision')
}

function publication(proof: Anchoring, sequence: number) {
  const data = JSON.stringify(proof)
  if (Buffer.byteLength(data) > 6 * 1024 * 1024) throw new Problem(413, 'anchor-too-large')
  return { sequence, anchoredBy: proof.anchoredBy, data, checksum: sha256(data) }
}

export class MemoryStore implements Store {
  private readonly rows = new Map<string, Entry>()
  private sequence = 0
  async head() { return this.sequence }
  async find(id: string) {
    const held = this.rows.get(id)
    return held && project(held)
  }
  async *scan(q: FilterBy, snapshot: number, after = 0) {
    for (const doc of this.rows.values()) {
      if (doc.sequence > snapshot) break
      if (doc.sequence <= after ||
        (q.subject && !doc.subjects.includes(q.subject)) ||
        (q.issuer && q.issuer !== doc.issuer) || (q.type && q.type !== doc.type) ||
        (q.representation && q.representation !== doc.representation) ||
        (q.from && doc.time < q.from) || (q.to && doc.time > q.to)) continue
      yield project(doc, snapshot)
    }
  }
  async insert(value: RecordInput) {
    const held = this.rows.get(value.attestationId)
    if (held) duplicate(held, value)
    const doc = entry(value, this.sequence + 1)
    const row = project(doc)
    this.rows.set(doc._id, doc)
    this.sequence++
    return row
  }
  async attach(id: string, proof: Anchoring) {
    const doc = this.rows.get(id)
    if (!doc) throw new Problem(404, 'not-found')
    if (doc.publication) throw new Problem(409, 'anchor-exists')
    doc.publication = publication(proof, this.sequence + 1)
    this.sequence++
  }
  async close() {}
}

// Sequence allocation, admission and the sole optional proof attachment share one
// transaction boundary. A later committed sequence cannot overtake an earlier one.
// Rows never move or disappear, so a page can be resumed on another process.
export class MongoStore implements Store {
  private readonly rows: Collection<Entry>
  private readonly counters: Collection<{ _id: string, value: number, storeVersion: number }>
  private constructor(private readonly client: MongoClient, database: string) {
    const db = client.db(database)
    this.rows = db.collection('attestations')
    this.counters = db.collection('registry')
  }

  static async open(uri: string, database: string, anchorKeys?: readonly string[]): Promise<MongoStore> {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,60}$/.test(database) || /^(admin|local|config|test)$/i.test(database))
      throw new Error('Select a dedicated registry database')
    const client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5000, maxPoolSize: 20, connectTimeoutMS: 5000,
      readConcern: { level: 'majority' }, writeConcern: { w: 'majority', j: true },
      readPreference: 'primary', retryWrites: true,
    })
    try {
      await client.connect()
      const hello = await client.db(database).command({ hello: 1 })
      if (!hello.setName) throw new Error('MongoDB replica set required for atomic admission')
      const store = new MongoStore(client, database)
      await store.rows.createIndex({ sequence: 1 }, { unique: true })
      await store.rows.createIndex({ 'publication.sequence': 1 }, { sparse: true, unique: true })
      await store.rows.createIndex({ subjects: 1, sequence: 1 })
      await store.rows.createIndex({ issuer: 1, sequence: 1 })
      await store.counters.updateOne({ _id: 'head' }, { $setOnInsert: { value: 0, storeVersion: 1 } }, { upsert: true })
      // Count each immutable admission and optional publication once, from
      // the same database snapshot. A partial restore must never resume the
      // sequence at a number that does not match the retained history.
      await client.withSession({ snapshot: true }, async session => {
        const high = await store.readHead(session)
        const rows = await store.rows.countDocuments({}, { session, hint: { sequence: 1 } })
        const proofs = await store.rows.countDocuments({ 'publication.sequence': { $exists: true } },
          { session, hint: { 'publication.sequence': 1 } })
        const outside = await store.rows.findOne({ $or: [
          { sequence: { $gt: high } }, { 'publication.sequence': { $gt: high } },
        ] }, { session, projection: { _id: 1 } })
        if (rows + proofs !== high || outside) throw new Error('Registry counter is inconsistent')
        if (proofs && anchorKeys && await store.rows.findOne({
          'publication.sequence': { $exists: true }, 'publication.anchoredBy': { $nin: [...anchorKeys] },
        }, { session, projection: { _id: 1 } })) throw new Error('An earlier anchor key is missing from policy')
      })
      return store
    } catch (error) {
      await client.close()
      throw error
    }
  }

  async head() { return this.readHead() }
  private async readHead(session?: ClientSession) {
    const counter = await this.counters.findOne({ _id: 'head', storeVersion: 1 }, { session })
    if (!counter || !Number.isSafeInteger(counter.value) || counter.value < 0) throw new Error('Unknown store version or counter')
    return counter.value
  }
  async find(id: string) {
    const held = await this.rows.findOne({ _id: id })
    return held ? project(held) : undefined
  }
  async *scan(q: FilterBy, snapshot: number, after = 0) {
    const filter: Filter<Entry> = { sequence: { $gt: after, $lte: snapshot } }
    if (q.subject) filter.subjects = q.subject
    if (q.issuer) filter.issuer = q.issuer
    if (q.type) filter.type = q.type
    if (q.representation) filter.representation = q.representation
    if (q.from || q.to) filter.time = { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: q.to }) }
    const cursor = this.rows.find(filter, { sort: { sequence: 1 }, batchSize: 32, maxTimeMS: 15000 })
    try {
      for await (const doc of cursor) yield project(doc, snapshot)
    } finally {
      await cursor.close()
    }
  }

  private async transaction<T>(write: (sequence: number, session: ClientSession) => Promise<T>): Promise<T> {
    return await this.client.withSession(session => session.withTransaction(async () => {
      const counter = await this.counters.findOneAndUpdate(
        { _id: 'head', storeVersion: 1 }, { $inc: { value: 1 } }, { session, returnDocument: 'after' })
      if (!counter || !Number.isSafeInteger(counter.value)) throw new Error('Registry counter unavailable')
      return await write(counter.value, session)
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority', j: true }, timeoutMS: 15000 }))
  }

  async insert(value: RecordInput) {
    return this.transaction(async (sequence, session) => {
      const held = await this.rows.findOne({ _id: value.attestationId }, { session })
      if (held) duplicate(held, value)
      const doc = entry(value, sequence)
      const row = project(doc)
      await this.rows.insertOne(doc, { session })
      return row
    })
  }
  async attach(id: string, proof: Anchoring) {
    await this.transaction(async (sequence, session) => {
      const held = await this.rows.findOne({ _id: id }, { session })
      if (!held) throw new Problem(404, 'not-found')
      if (held.publication) throw new Problem(409, 'anchor-exists')
      await this.rows.updateOne({ _id: id }, { $set: { publication: publication(proof, sequence) } }, { session })
    })
  }
  async close() { await this.client.close() }
}
