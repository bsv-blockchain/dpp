import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { sealMillArchive } from '../../../dpp-protocol/experimental/oneColor/millArchive.js'
import { millBackup } from '../../../dpp-protocol/test/oneColor/millBackup.js'
import { millSettings, millWallet } from '../../../dpp-protocol/test/oneColor/millWallet.js'
import { id } from '../../../dpp-protocol/test/oneColor/rice.js'
import { capture, interrupted } from './allocationTrial.js'
import { checkCompletion, replace } from './millProcess.js'
import type { Start } from './millReplacement.js'

it('moves the split twice between empty hosts and finishes only with the separately recovered wallet reply', async () => {
  const store = millBackup(true)
  const f = await interrupted(false, store)
  const { mill, network, a, b } = f
  const { slot, checkpoint } = store.files.protection!
  const work = mkdtempSync(join(tmpdir(), 'portable-mill-'))
  const save = (name: string, bytes: string | Uint8Array) => {
    const file = join(work, name)
    writeFileSync(file, bytes, { flag: 'wx', mode: 0o600, flush: true })
    return file
  }
  try {
    const through = store.separate()
    const { draft, release } = await mill.build('X2', f.split.child('X2', 13))
    const { key } = mill.writer.reserve(draft)
    let walletFile = ''
    await expect(mill.writer.sign(key, async layout => {
      walletFile = save('wallet-result', await release(layout))
      throw Error('wallet-reply-lost')
    })).rejects.toThrow('wallet-reply-lost')
    const settings = millSettings(mill, slot)
    const missing = settings.pins.filter(p => p.passportId !== id('D'))
    await expect(sealMillArchive(millWallet(), mill.writer, { ...settings, pins: missing }))
      .rejects.toThrow('wrong-mill-settings')
    const trustFile = save('settings.json', JSON.stringify(settings))
    const sealed = await sealMillArchive(millWallet(), mill.writer, settings)
    const packet = save('portable.bin', sealed.packet)
    const receiptFile = save('latest.json', JSON.stringify(sealed.receipt))
    const saved = { through, later: store.changes().length - through }
    const before = [...network.sent.keys()]
    mill.dispose()
    store.loseArchive()
    for (const path of [mill.file, store.files.archive, store.files.backup, store.files.witness, store.files.protection!.index]) {
      expect(existsSync(path)).toBe(false)
    }
    // Trusted services stay live. Neither host receives the old writer,
    // its catalogue, an in-memory plan, or the expected transactions.
    const start = (): Start => ({
      packet, checkpoint, settings: JSON.parse(readFileSync(trustFile, 'utf8')),
      receipt: JSON.parse(readFileSync(receiptFile, 'utf8')), roots: f.headers.roots,
      a: { passport: a.p.writer, colour: a.c.writer }, b: { passport: b.p.public, colour: b.c.public },
    })
    const first = mkdtempSync(join(work, 'first-'))
    const waiting = await replace(f, first, start())
    expect(waiting.report.split).toBe(f.split.digest)
    expect(waiting.report.status).toBe('incomplete')
    expect(waiting.complete).toBeUndefined()
    expect(waiting.receipt!.root).not.toBe(sealed.receipt.root)
    expect([...network.sent.keys()]).toEqual(before)
    renameSync(join(first, 'onward.bin'), packet)
    renameSync(save('new-receipt.json', JSON.stringify(waiting.receipt)), receiptFile)
    rmSync(first, { recursive: true, force: true })

    const second = mkdtempSync(join(work, 'second-'))
    const restored = await replace(f, second, start(), walletFile)
    expect(restored.report).toEqual(waiting.report)
    const complete = checkCompletion(f, restored)
    expect(waiting.report.checked).toEqual(complete.actions.slice(0, 9).map(a => a.request))
    expect(waiting.queries).toEqual([before[0], ...before])
    expect(restored.queries).toEqual([before[0], ...network.sent.keys()])
    capture('portable', {
      saved, first: waiting.report, second: restored.report, firstQueries: waiting.queries, secondQueries: restored.queries,
      beforeWalletReply: before.length, complete,
    })
  } finally { rmSync(work, { recursive: true, force: true }) }
}, 60000)
