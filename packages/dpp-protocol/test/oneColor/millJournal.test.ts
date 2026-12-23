import { copyFileSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { Writer } from '../../experimental/oneColor/writer.js'
import { millBackup } from './millBackup.js'
import { riceTrial } from './rice.js'

const cleanup: (() => void)[] = []
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close() })

async function trial() {
  const backup = millBackup()
  cleanup.push(backup.dispose)
  const mill = await riceTrial(undefined, backup.journal('enrol'))
  cleanup.push(mill.dispose)
  const open = (file: string, owner = 'mill', required: 1 | 2 = 2) =>
    new Writer(file, owner, mill.reader.profile, { required, maxAgeMs: 60000 }, mill.now,
      undefined, undefined, mill.view, backup.journal('recover'))
  return { ...backup, mill, open }
}

it('keeps a signing call across loss even when neither provider has seen it', async () => {
  const { mill, separate, lose, journal } = await trial()
  separate()
  const action = mill.action('A', 0, 'ISSUE')
  const { draft, release } = await mill.build('A', action)
  const { key } = mill.writer.reserve(draft)
  let result = ''
  await expect(mill.writer.sign(key, async unsigned => {
    result = await release(unsigned)
    throw Error('lost-wallet-reply')
  })).rejects.toThrow('lost-wallet-reply')
  lose(mill)
  mill.reopen(journal('recover'))
  expect(mill.writer.requests()).toEqual([key])
  expect(() => mill.writer.cancel(key)).toThrow('cannot-cancel')
  await expect(mill.writer.sign(key, release)).rejects.toThrow('signing-unavailable')
  await expect(mill.authorise('A', action)).rejects.toThrow('reconciliation-required')
  expect(() => mill.writer.recover(key, '00')).toThrow('bad-wallet-result')
  const txid = mill.writer.recover(key, result)
  mill.reopen(journal())
  expect(mill.writer.recover(key, result)).toBe(txid)
  await expect(mill.authorise('A', action)).rejects.toThrow('reconciliation-required')
  mill.deliver('A', key)
  expect(mill.signatures.get(key.requestId)).toBe(1)
  expect(mill.fundingCalls.get(key.requestId)).toBe(1)
})

it('refuses a gap, a changed record, a missing witness and a substituted owner or policy', async () => {
  const { mill, files, separate, lose, changes, journal, open } = await trial()
  await mill.issue('A', 0)
  const count = separate()
  const key = await mill.prepare('B', mill.action('B', 1, 'ISSUE'))
  const original = mill.writer.restore(key)
  lose(mill)
  expect(() => mill.reopen(journal())).toThrow('wrong-mill-open-mode')
  expect(() => open(mill.file, 'another')).toThrow('wrong-mill-owner')
  expect(() => open(mill.file + '.wrong-policy', 'mill', 1)).toThrow('wrong-mill-policy')
  renameSync(files.witness, files.witness + '.away')
  expect(() => mill.reopen(journal('recover'))).toThrow('missing-mill-witness')
  renameSync(files.witness + '.away', files.witness)
  const entries = changes()
  for (const path of [join(files.backup, entries[0]), join(files.archive, entries[count])]) {
    const data = readFileSync(path)
    unlinkSync(path)
    expect(() => mill.reopen(journal('recover'))).toThrow('missing-mill-change')
    writeFileSync(path, Buffer.from('changed'))
    expect(() => mill.reopen(journal('recover'))).toThrow('corrupt-mill-change')
    writeFileSync(path, data)
  }
  expect(changes()).toEqual(entries)
  mill.reopen(journal('recover'))
  expect(mill.writer.restore(key)).toEqual(original)
  expect(mill.writer.status(mill.writer.requests()[0]).blocked).toBe(true)
})

it('prevents an older worker or a plain writer from using a copied working database', async () => {
  const { mill, open, journal } = await trial()
  const { draft, release } = await mill.build('A', mill.action('A', 0, 'ISSUE'))
  const { key } = mill.writer.reserve(draft)
  const copy = mill.file + '.old'
  copyFileSync(mill.file, copy)
  const restored = open(mill.file + '.replacement')
  cleanup.push(() => restored.close())
  expect(() => mill.view()).toThrow('stale-mill-journal')
  await expect(mill.writer.sign(key, release)).rejects.toThrow('stale-mill-journal')
  expect(mill.fundingCalls.size).toBe(0)
  mill.close()
  copyFileSync(copy, mill.file)
  expect(() => mill.reopen()).toThrow('mill-journal-required')
  expect(() => mill.reopen(journal())).toThrow('stale-mill-journal')
  expect(() => mill.reopen(journal('recover'))).toThrow('wrong-mill-open-mode')
  expect(restored.requests()).toEqual([key])
})

it('rolls back a failed archive write before calling the wallet or returning a network packet', async () => {
  const { mill, files, changes, journal } = await trial()
  const { draft, release } = await mill.build('A', mill.action('A', 0, 'ISSUE'))
  const { key } = mill.writer.reserve(draft)
  const initial = changes()
  renameSync(files.archive, files.backup)
  await expect(mill.writer.sign(key, release)).rejects.toThrow()
  expect(mill.writer.status(key).phase).toBe('reserved')
  expect(mill.fundingCalls.size).toBe(0)
  expect(changes()).toEqual(initial)
  renameSync(files.backup, files.archive)
  await mill.writer.sign(key, release)
  renameSync(files.archive, files.backup)
  expect(() => mill.writer.begin(key, 'network')).toThrow()
  expect(mill.writer.status(key).deliveries).toEqual([])
  renameSync(files.backup, files.archive)
  mill.reopen(journal())
  mill.deliver('A', key)
  expect(mill.fundingCalls.get(key.requestId)).toBe(1)
})

it('checks the actual working rows on restart and rejects a changed reservation', async () => {
  const { mill, journal } = await trial()
  await mill.prepare('A', mill.action('A', 0, 'ISSUE'))
  mill.close()
  const db = new DatabaseSync(mill.file)
  try { db.exec('UPDATE attempts SET cancelled = 1') } finally { db.close() }
  expect(() => mill.reopen(journal())).toThrow('mill-state-mismatch')
})

it('does not accept a truncated witness as an earlier end of the archive', async () => {
  const { mill, journal, files, lose } = await trial()
  await mill.prepare('A', mill.action('A', 0, 'ISSUE'))
  lose(mill)
  const db = new DatabaseSync(files.witness)
  try { db.exec('DELETE FROM history WHERE seq = (SELECT MAX(seq) FROM history)') } finally { db.close() }
  expect(() => mill.reopen(journal('recover'))).toThrow('missing-mill-checkpoint')
  expect(mill.fundingCalls.get('a-0')).toBe(1)
})
