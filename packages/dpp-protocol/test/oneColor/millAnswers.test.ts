import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { restoreRetainedMill } from '../../experimental/oneColor/millArchive.js'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import type { MillReplica } from '../../experimental/oneColor/millReplica.js'
import { cleanup, sql, trial } from './millReceipt.js'
import { millSettings, millWallet } from './millWallet.js'
import { riceTrial } from './rice.js'

type Trial = Awaited<ReturnType<typeof trial>>

// The store has accepted all change bytes. Stop before the writer sends
// the index, then lose both the writer and its separately held copy.
async function interrupt(f: Trial, writer = f.mill.writer) {
  const manifest = f.head()
  const expected = f.saved()
  const copied: string[] = []
  f.replica.put = async (name, bytes) => {
    if (name === manifest) throw Error('copy-interrupted')
    await f.service.replica.put(name, bytes)
    copied.push(name)
  }
  try { await expect(writer.replicateMill()).rejects.toThrow('copy-interrupted') }
  finally { f.replica.put = f.service.replica.put }
  expect(copied.length).toBe(expected.recent.length)
  expect(await f.replica.get(manifest)).toBeUndefined()
  return { manifest, expected, copied }
}

async function reopen(f: Trial, retention = f.retained, path = 'next') {
  const { files } = await restoreRetainedMill(millWallet(), f.settings, f.checkpoint, retention, f.archive,
    join(f.service.directory, path))
  const next = await riceTrial(undefined, new MillJournal(files, 'rebuild', retention), f.settings)
  cleanup.push(next.dispose)
  next.tick(0)
  return next
}

async function answer(kind: string, archived = true) {
  const f = await trial()
  const { mill, key, release } = f
  if (archived) await f.publish()
  let response = ''
  const sign = mill.writer.sign(key, async layout => {
    response = await release(layout)
    if (kind === 'wallet') throw Error('wallet-reply-lost')
    return response
  })
  if (kind === 'wallet') await expect(sign).rejects.toThrow('wallet-reply-lost')
  else {
    await sign
    await mill.writer.beginNetwork(key)
  }
  const previous = f.head()
  const prior = f.saved()
  const host = await reopen(f)
  const { writer } = host
  if (kind === 'wallet') writer.recover(key, response)
  else writer.answer(key, writer.status(key).deliveries[0], 'unavailable')
  const signed = writer.restore(key).signed!
  expect(signed.atomicBeef).toBe(response)
  const copy = await interrupt(f, writer)
  expect(copy.expected.head.seq).toBe(prior.head.seq + (kind === 'wallet' ? 2 : 1))
  return { ...f, ...copy, previous, signed, host, discard() { host.dispose(); f.lose() } }
}

it.each(['wallet', 'network'].flatMap(kind => [true, false].map(archived => ({ kind, archived }))))(
  'recovers the exact $kind answer before its manifest with archive $archived', async ({ kind, archived }) => {
    const f = await answer(kind, archived)
    const { key, replica, manifest, previous, copied, expected, archive, signed } = f
    f.discard()
    const events: string[] = []
    const restored = await f.recover({
      ...replica,
      async get(name) { events.push(name); return replica.get(name) },
      async put(name, bytes) { events.push('write'); expect(name).toBe(manifest); await replica.put(name, bytes) },
      async confirm(name, changes, challenge) {
        expect([name, changes]).toEqual([manifest, copied])
        events.push('confirm')
        return replica.confirm(name, changes, challenge)
      },
    }, { async get(name) { events.push('archive'); return archive.get(name) } })
    expect(events).toEqual([manifest, previous, ...copied, ...archived ? ['archive'] : [], 'write', manifest, 'confirm'])
    expect(restored.read(f.checkpoint, f.settings)).toEqual(expected)
    const next = await reopen(f, restored, 'fresh')
    expect(next.writer.restore(key).signed).toEqual(signed)
    await expect(next.writer.sign(key, f.release)).rejects.toThrow('signing-unavailable')
    expect(() => next.writer.recover(key, '00')).toThrow('different-wallet-result')
    if (kind === 'wallet') {
      expect(next.writer.status(key).deliveries).toEqual([])
      expect(next.writer.recover(key, signed.atomicBeef)).toBe(signed.txid)
    } else {
      expect(next.writer.status(key).deliveries).toMatchObject([
        { target: 'network', txid: signed.txid, sequence: 1, answer: 'requested' },
        { target: 'network', txid: signed.txid, sequence: 1, answer: 'unavailable' },
      ])
      await expect(next.writer.beginNetwork(key)).rejects.toThrow('already-requested')
    }
    expect([next.signatures.size, next.fundingCalls.size]).toEqual([0, 0])
  })

it('proves every change from enrolment when the first index never reached the replica', async () => {
  const f = await trial()
  const { expected, copied, manifest } = await interrupt(f)
  f.lose()
  const reads: string[] = []
  const holder = await f.recover({
    ...f.replica,
    async get(name) { reads.push(name); return f.replica.get(name) },
  })
  expect(reads).toEqual([manifest, ...copied, manifest])
  expect(holder.read(f.checkpoint, f.settings)).toEqual(expected)
})

it('preserves a complete publication from the last confirmed send ticket through both overlay admissions', async () => {
  const f = await trial()
  await f.publish()
  const { writer } = f.mill
  await writer.sign(f.key, f.release)
  const { ticket } = await writer.beginNetwork(f.key)
  const previous = f.head()
  writer.answer(f.key, ticket, 'seen')
  for (const target of ['discovery', 'colour', 'passport'] as const) {
    writer.answer(f.key, writer.begin(f.key, target).ticket, 'admitted')
  }
  const { expected } = await interrupt(f)
  expect(writer.status(f.key).admitted).toBe(true)
  f.lose()
  const reads: string[] = []
  const holder = await f.recover({
    ...f.replica,
    async get(name) { reads.push(name); return f.replica.get(name) },
  })
  expect(reads[1]).toBe(previous)
  expect(holder.read(f.checkpoint, f.settings)).toEqual(expected)
  const next = await reopen(f, holder)
  expect(next.writer.status(f.key)).toMatchObject({ admitted: false, blocked: true })
  expect(next.writer.restore(f.key).signed!.txid).toBe(ticket.txid)
})

it.each(['wallet', 'network'].flatMap(kind =>
  ['missing', 'substitution', 'truncated'].map(fault => ({ kind, fault }))))(
  'refuses a $fault $kind answer even if the earlier request survives', async ({ kind, fault }) => {
    const f = await answer(kind)
    f.discard()
    const last = f.copied.at(-1)!
    const port: MillReplica = {
      ...f.replica,
      async get(name) {
        if (name !== last) return f.replica.get(name)
        if (fault === 'substitution') return f.replica.get(f.copied.at(-2)!)
        if (fault === 'truncated') return (await f.replica.get(name))!.slice(1)
      },
      async put() { throw Error('unexpected-repair') },
      async confirm() { throw Error('unexpected-confirmation') },
    }
    await expect(f.recover(port)).rejects.toThrow('missing-mill-replica-object')
    expect(existsSync(f.target)).toBe(false)
    expect(await f.replica.get(f.manifest)).toBeUndefined()
    expect((await f.recover()).read(f.checkpoint, f.settings)).toEqual(f.expected)
  })

it.each(['predecessor', 'enrolment', 'short', 'long', 'fraction', 'oversize', 'pins', 'other record',
  'archive', 'settings', 'root', 'generation', 'index', 'conflict', 'offline'])(
  'stops before publishing an answer with invalid evidence for %s', async fault => {
    const f = await answer('wallet')
    f.discard()
    sql(f.checkpoint, db => {
      if (fault === 'enrolment') db.exec('UPDATE change_sync SET previous = NULL')
      if (fault === 'short') db.exec('UPDATE change_sync SET appended = 1')
      if (fault === 'long') db.exec('UPDATE change_sync SET appended = 3')
      if (fault === 'fraction') db.exec('UPDATE change_sync SET appended = 1.25')
      if (fault === 'oversize') db.exec('UPDATE change_sync SET packet = zeroblob(65537)')
      if (fault === 'pins') db.prepare('UPDATE change_sync SET previousPins = ?').run('0'.repeat(64))
      if (fault === 'other record') db.exec('INSERT INTO suspension_sync SELECT id, manifest, previous, packet FROM change_sync')
      if (fault === 'root') db.exec("UPDATE checkpoint SET root = 'other'")
      if (fault === 'generation') db.exec("UPDATE checkpoint SET generation = 'old'")
      if (fault === 'index') db.exec('DELETE FROM change_sync')
    })
    const events: string[] = []
    const port: MillReplica = {
      ...f.replica,
      async get(name) {
        if (name === f.previous && fault === 'predecessor') return
        if (name === f.manifest && fault === 'conflict') return f.replica.get(f.previous)
        if (name === f.manifest && fault === 'offline') throw Error('offline')
        return f.replica.get(name)
      },
      async put() { events.push('put') },
      async confirm() { events.push('confirm'); throw Error('unexpected-confirmation') },
    }
    const trust = fault === 'settings' ? { ...f.settings, pins: [] } : f.settings
    const archive = fault === 'archive' ? { async get() { return undefined } } : f.archive
    await expect(f.recover(port, archive, trust)).rejects.toThrow()
    expect(events).toEqual([])
    expect(existsSync(f.target)).toBe(false)
    expect(await f.replica.get(f.manifest)).toBeUndefined()
  })

it('binds a later lot reservation to its independently supplied pins and the earlier receipt', async () => {
  const f = await trial()
  await f.publish()
  const previous = f.head()
  const { draft } = await f.mill.build('B', f.mill.action('B', 1, 'ISSUE'))
  const { key } = f.mill.writer.reserve(draft)
  const trust = millSettings(f.mill, f.store.slot)
  const manifest = f.head()
  f.replica.put = async (name, bytes) => {
    if (name === manifest) throw Error('copy-interrupted')
    await f.service.replica.put(name, bytes)
  }
  await expect(f.mill.writer.replicateMill()).rejects.toThrow('copy-interrupted')
  f.replica.put = f.service.replica.put
  expect(await f.replica.get(previous)).toBeInstanceOf(Uint8Array)
  f.lose()
  await expect(f.recover()).rejects.toThrow('wrong-mill-settings')
  expect(await f.replica.get(manifest)).toBeUndefined()
  const holder = await f.recover(f.replica, f.archive, trust)
  const next = await reopen({ ...f, settings: trust }, holder)
  expect(next.writer.status(key).phase).toBe('reserved')
  expect(next.writer.status(f.key).phase).toBe('reserved')
})

it.each(['write', 'read-back', 'challenge', 'lost confirmation', 'cleanup'])(
  'proves the stored answer again after failure at %s without rewriting it', async fault => {
    const f = await answer('network')
    f.discard()
    const { manifest, checkpoint, replica, previous, copied, archive } = f
    let retry = false
    const events: string[] = []
    const challenges = new Set<string>()
    const port: MillReplica = {
      ...replica,
      async get(name) {
        events.push(name)
        const bytes = await replica.get(name)
        return !retry && name === manifest && fault === 'read-back' ? bytes?.slice(1) : bytes
      },
      async put(name, bytes) {
        events.push('write')
        await replica.put(name, bytes)
        if (fault === 'write') throw Error('write-reply-lost')
      },
      async confirm(name, changes, challenge) {
        expect([name, changes]).toEqual([manifest, copied])
        expect(challenges.has(challenge)).toBe(false)
        challenges.add(challenge)
        if (!retry && fault === 'challenge') return replica.confirm(name, changes, '0'.repeat(64))
        const proof = await replica.confirm(name, changes, challenge)
        if (!retry && fault === 'lost confirmation') throw Error('reply-lost')
        return proof
      },
    }
    const source = { async get(name: string) { events.push('archive'); return archive.get(name) } }
    if (fault === 'cleanup') sql(checkpoint, db => db.exec(`CREATE TRIGGER deny BEFORE DELETE ON change_sync
      BEGIN SELECT RAISE(ABORT, 'cleanup-failed'); END`))
    await expect(f.recover(port, source)).rejects.toThrow(
      /reply-lost|missing-mill-replica-object|invalid-mill-acknowledgement|cleanup-failed/)
    if (fault === 'cleanup') sql(checkpoint, db => db.exec('DROP TRIGGER deny'))
    expect(existsSync(f.target)).toBe(false)
    expect(events.splice(0)).toEqual([manifest, previous, ...copied, 'archive', 'write', ...fault === 'write' ? [] : [manifest]])
    retry = true
    expect((await f.recover(port, source)).read(checkpoint, f.settings)).toEqual(f.expected)
    expect(events).toEqual([manifest, ...copied, 'archive'])
  })

it.each(['read', 'write', 'confirmation'])('keeps a newer answer when a recovery overlaps its %s', async step => {
  const f = await answer('network')
  const { host, key, replica, copied } = f
  const change = () => host.writer.answer(key, host.writer.status(key).deliveries[0], 'queued')
  await expect(f.recover({
    ...replica,
    async get(name) {
      if (step === 'read' && name === copied.at(-1)) change()
      return replica.get(name)
    },
    async put(name, bytes) {
      await replica.put(name, bytes)
      if (step === 'write') change()
    },
    async confirm(...args) {
      const proof = await replica.confirm(...args)
      if (step === 'confirmation') change()
      return proof
    },
  })).rejects.toThrow(/stale-mill-replica|stale-mill-retention/)
  expect(existsSync(f.target)).toBe(false)
  const current = await interrupt(f, host.writer)
  expect(current.manifest).not.toBe(f.manifest)
  f.discard()
  const holder = await f.recover()
  const next = await reopen(f, holder, 'fresh')
  expect(next.writer.status(key).network).toBe('queued')
  expect(next.writer.restore(key).signed).toEqual(f.signed)
})

it('retires the temporary answer after acknowledgement and cannot regenerate missing bytes', async () => {
  const f = await answer('wallet')
  await f.host.writer.replicateMill()
  unlinkSync(f.service.path(f.manifest))
  f.discard()
  await expect(f.recover()).rejects.toThrow('missing-mill-replica-object')
  expect(existsSync(f.target)).toBe(false)
})
