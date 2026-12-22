import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { MillJournal } from '../../experimental/oneColor/millJournal.js'
import type { riceTrial } from './rice.js'

type Mill = Awaited<ReturnType<typeof riceTrial>>

export function millBackup(protectedCheckpoint = false) {
  const dir = mkdtempSync(join(tmpdir(), 'mill-backup-'))
  const device = protectedCheckpoint ? mkdtempSync(join(tmpdir(), 'mill-device-')) : undefined
  const files = {
    witness: join(dir, 'witness.sqlite'), archive: join(dir, 'changes'), backup: join(dir, 'backup'),
    protection: device ? {
      slot: randomUUID(), checkpoint: join(device, 'checkpoint.sqlite'), index: join(dir, 'index.sqlite'),
    } : undefined,
  }
  mkdirSync(files.archive, { mode: 0o700 })
  const journal = (mode: 'enrol' | 'open' | 'recover' | 'rebuild' = 'open') => new MillJournal(files, mode)
  function changes() {
    const db = new DatabaseSync(files.witness, { readOnly: true })
    try {
      return db.prepare('SELECT digest FROM history WHERE seq > 0 ORDER BY seq').all().map(r => String(r.digest))
    } finally { db.close() }
  }
  function separate() {
    renameSync(files.archive, files.backup)
    mkdirSync(files.archive, { mode: 0o700 })
    return changes().length
  }
  function lose(mill: Mill) {
    mill.close()
    unlinkSync(mill.file)
    if (existsSync(mill.file)) throw Error('Journal still present')
  }
  const loseArchive = () => rmSync(dir, { recursive: true, force: true })
  function dispose() {
    loseArchive()
    if (device) rmSync(device, { recursive: true, force: true })
  }
  return { files, journal, changes, separate, lose, loseArchive, dispose }
}
