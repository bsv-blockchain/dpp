import { copyFileSync, existsSync, renameSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import { Writer } from '../../experimental/oneColor/writer.js'
import { millBackup } from './millBackup.js'
import { riceTrial } from './rice.js'

const cleanup: (() => void)[] = []
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close() })

async function trial() {
  const store = millBackup(true)
  cleanup.push(store.dispose)
  const mill = await riceTrial(undefined, store.journal('enrol'))
  cleanup.push(mill.dispose)
  const { witness, protection } = store.files
  const { checkpoint, index } = protection!
  const { draft, release } = await mill.build('A', mill.action('A', 0, 'ISSUE'))
  const { key } = mill.writer.reserve(draft)
  mill.close()
  for (const path of [witness, checkpoint, index]) copyFileSync(path, path + '.old')
  mill.reopen(store.journal())
  async function loseReply() {
    let result = ''
    await expect(mill.writer.sign(key, async unsigned => {
      result = await release(unsigned)
      throw Error('lost-wallet-reply')
    })).rejects.toThrow('lost-wallet-reply')
    store.lose(mill)
    unlinkSync(witness)
    return result
  }
  return { ...store, witness, checkpoint, index, mill, key, release, loseReply }
}

function edit(file: string, sql: string) {
  const db = new DatabaseSync(file)
  try { db.exec(sql) } finally { db.close() }
}

it('detects the older witness and restores a wallet-only result without another signature', async () => {
  const { mill, journal, witness, key, release, loseReply } = await trial()
  const result = await loseReply()
  copyFileSync(witness + '.old', witness)
  expect(() => mill.reopen(journal('recover'))).toThrow('stale-mill-witness')
  mill.reopen(journal('rebuild'))
  expect(mill.writer.status(key).phase).toBe('signing')
  await expect(mill.writer.sign(key, release)).rejects.toThrow('signing-unavailable')
  expect(() => mill.writer.cancel(key)).toThrow('cannot-cancel')
  expect(() => mill.writer.recover(key, '00')).toThrow('bad-wallet-result')
  const txid = mill.writer.recover(key, result)
  mill.reopen(journal())
  expect(mill.writer.recover(key, result)).toBe(txid)
  mill.deliver('A', key)
  expect(mill.fundingCalls.get(key.requestId)).toBe(1)
})

it('refuses old checkpoints, a missing device and an incomplete archive even when the witness is gone', async () => {
  const { mill, files, journal, witness, checkpoint, index, loseReply, key, release } = await trial()
  await loseReply()
  expect(() => mill.reopen(journal('recover'))).toThrow('missing-mill-witness')
  for (const path of [checkpoint, index]) {
    renameSync(path, path + '.latest')
    expect(() => mill.reopen(journal('rebuild'))).toThrow('missing-mill-protection')
    copyFileSync(path + '.old', path)
    expect(() => mill.reopen(journal('rebuild'))).toThrow('mill-checkpoint-mismatch')
    renameSync(path + '.latest', path)
  }
  const catalogue = new DatabaseSync(index, { readOnly: true })
  const digest = String(catalogue.prepare('SELECT digest FROM changes ORDER BY seq DESC LIMIT 1').get()!.digest)
  catalogue.close()
  const path = join(files.archive, digest)
  renameSync(path, path + '.missing')
  expect(() => mill.reopen(journal('rebuild'))).toThrow('missing-mill-change')
  renameSync(path + '.missing', path)
  mill.reopen(journal('rebuild'))
  expect(existsSync(witness)).toBe(true)
  await expect(mill.writer.sign(key, release)).rejects.toThrow('signing-unavailable')
  expect(mill.fundingCalls.get(key.requestId)).toBe(1)
})

it('rejects a substituted catalogue entry and a conflicting witness prefix', async () => {
  const { mill, journal, witness, index, loseReply } = await trial()
  await loseReply()
  copyFileSync(index, index + '.good')
  edit(index, 'UPDATE changes SET digest = (SELECT digest FROM changes WHERE seq = 1) WHERE seq = 2')
  expect(() => mill.reopen(journal('rebuild'))).toThrow('mill-checkpoint-mismatch')
  copyFileSync(index + '.good', index)
  copyFileSync(witness + '.old', witness)
  edit(witness, "UPDATE history SET state = 'different' WHERE seq = 1")
  expect(() => mill.reopen(journal('rebuild'))).toThrow('conflicting-mill-witness')
})

it('will not drop protection, change the pinned slot or adopt a new owner or policy', async () => {
  const { mill, files, journal, loseReply } = await trial()
  const { protection } = files
  expect(() => mill.reopen(new MillJournal({ ...files, protection: undefined }))).toThrow('mill-protection-required')
  mill.reopen(journal())
  await loseReply()
  const wrong = new MillJournal({ ...files, protection: { ...protection!, slot: 'another-mill' } }, 'rebuild')
  expect(() => mill.reopen(wrong)).toThrow('wrong-mill-slot')
  const substitute = (owner: string, required: 1 | 2) => new Writer(mill.file + owner, owner, mill.reader.profile,
    { required, maxAgeMs: 60000 }, mill.now, undefined, undefined, mill.view, journal('rebuild'))
  expect(() => substitute('other', 2)).toThrow('wrong-mill-owner')
  expect(() => substitute('mill', 1)).toThrow('wrong-mill-policy')
  mill.reopen(journal('rebuild'))
})

it('keeps the original worker fenced after takeover at an unchanged sequence', async () => {
  const { mill, files, key, release, checkpoint } = await trial()
  const replacement = new Writer(mill.file + '.new', 'mill', mill.reader.profile,
    { required: 2, maxAgeMs: 60000 }, mill.now, undefined, undefined, mill.view,
    new MillJournal({ ...files, witness: files.witness + '.new' }, 'rebuild'))
  cleanup.push(() => replacement.close())
  expect(replacement.requests()).toEqual([key])
  await expect(mill.writer.sign(key, release)).rejects.toThrow('stale-mill-witness')
  expect(mill.fundingCalls.size).toBe(0)
  mill.close()
  const old = new MillJournal({ ...files, protection: { ...files.protection!, checkpoint: checkpoint + '.old' } })
  expect(() => mill.reopen(old)).toThrow('mill-checkpoint-mismatch')
})

it('does not replace an inconsistent checkpoint while a signing worker is open', async () => {
  const { mill, checkpoint, key, release } = await trial()
  edit(checkpoint, "UPDATE checkpoint SET root = 'changed'")
  await expect(mill.writer.sign(key, release)).rejects.toThrow('mill-checkpoint-mismatch')
  expect(mill.fundingCalls.size).toBe(0)
})

it('rolls back the index, witness and writer when the device refuses a checkpoint', async () => {
  const { mill, journal, checkpoint, changes, key, release } = await trial()
  const before = changes()
  edit(checkpoint, `CREATE TRIGGER unavailable BEFORE INSERT ON checkpoint
    BEGIN SELECT RAISE(ABORT, 'device-unavailable'); END`)
  await expect(mill.writer.sign(key, release)).rejects.toThrow('device-unavailable')
  expect(mill.fundingCalls.size).toBe(0)
  expect(changes()).toEqual(before)
  edit(checkpoint, 'DROP TRIGGER unavailable')
  mill.reopen(journal())
  expect(mill.writer.status(key).phase).toBe('reserved')
  await mill.writer.sign(key, release)
  expect(mill.fundingCalls.get(key.requestId)).toBe(1)
})

it('checks a same-length witness against the retained order before accepting a restart', async () => {
  const { mill, journal, witness, key, release } = await trial()
  await mill.writer.sign(key, release)
  mill.close()
  edit(witness, 'UPDATE history SET digest = (SELECT digest FROM history WHERE seq = 1) WHERE seq = 2')
  expect(() => mill.reopen(journal())).toThrow('conflicting-mill-witness')
})

it('rejects a late signing reply at the old writer and lets the replacement recover it once', async () => {
  const { mill, files, key, release } = await trial()
  let replacement!: Writer
  let walletResult = ''
  await expect(mill.writer.sign(key, async layout => {
    walletResult = await release(layout)
    replacement = new Writer(mill.file + '.new', 'mill', mill.reader.profile,
      { required: 2, maxAgeMs: 60000 }, mill.now, undefined, undefined, mill.view,
      new MillJournal({ ...files, witness: files.witness + '.new' }, 'rebuild'))
    cleanup.push(() => replacement.close())
    return walletResult
  })).rejects.toThrow('stale-mill-witness')
  expect(replacement.status(key).phase).toBe('signing')
  await expect(replacement.sign(key, release)).rejects.toThrow('signing-unavailable')
  const txid = replacement.recover(key, walletResult)
  expect(replacement.restore(key).signed?.txid).toBe(txid)
  expect(mill.fundingCalls.get(key.requestId)).toBe(1)
})

it('does not trust a rolled back signing row under a current sequence number', async () => {
  const { mill, key, release } = await trial()
  const reserved = mill.writer.restore(key)
  await mill.writer.sign(key, release)
  const db = new DatabaseSync(mill.file)
  try {
    db.prepare('UPDATE attempts SET data = ? WHERE request = ?').run(JSON.stringify(reserved), key.requestId)
  } finally { db.close() }
  await expect(mill.writer.sign(key, release)).rejects.toThrow('mill-state-mismatch')
  expect(mill.fundingCalls.get(key.requestId)).toBe(1)
})
