import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { publishMillArchive } from '../../../dpp-protocol/experimental/oneColor/millArchive.js'
import { authoriseMillReplacement, millReplacementStatus } from '../../../dpp-protocol/experimental/oneColor/millReplacement.js'
import { replicaHead } from '../../../dpp-protocol/experimental/oneColor/millReplica.js'
import { MillRetention } from '../../../dpp-protocol/experimental/oneColor/millRetention.js'
import { retainedBackup } from '../../../dpp-protocol/test/oneColor/millRetained.js'
import { replicaIdentity } from '../../../dpp-protocol/test/oneColor/millStore.js'
import { millSettings, millWallet } from '../../../dpp-protocol/test/oneColor/millWallet.js'
import { advance } from '../../experimental/oneColor/delivery.js'
import { capture, interrupted } from './allocationTrial.js'
import { archiveTrial } from './millArchiveTrial.js'
import { restoreClosure } from './millClosureTrial.js'
import { checkCompletion, replace, separateStore, transfer } from './millProcess.js'
import { receiptHandoff } from './millReceiptHandoff.js'
import { receiptTrial } from './millReceiptTrial.js'
import { repairTrial, republish } from './millRepairTrial.js'
import type { Start } from './millReplacement.js'
import { interruptSuspension } from './millSuspensionTrial.js'
import { takeoverTrial } from './millTakeoverTrial.js'
import { millNetwork } from './network.js'

it('withholds the send after a lost replica reply and checks the original ticket before retry', async () => {
  const work = mkdtempSync(join(tmpdir(), 'mill-send-'))
  const service = await separateStore(work)
  const store = await retainedBackup(service.replica)
  const f = await millNetwork(store.journal('enrol'))
  try {
    const { mill, a, network } = f
    const key = await mill.prepare('A', mill.action('A', 0, 'ISSUE'))
    const original = mill.writer.restore(key).signed!
    const confirm = service.replica.confirm
    service.replica.confirm = async (...args) => { await confirm(...args); throw Error('replica-reply-lost') }
    await expect(advance(mill.writer, key, a.services)).rejects.toThrow('replica-reply-lost')
    expect(network.sent.size).toBe(0)
    expect(mill.writer.status(key).deliveries).toMatchObject([{ sequence: 1, answer: 'requested' }])
    service.replica.confirm = confirm
    mill.reopen(store.journal())
    expect((await advance(mill.writer, key, a.services)).network).toBe('missing')
    expect(network.sent.size).toBe(0)
    expect((await advance(mill.writer, key, a.services)).network).toBe('seen')
    expect(mill.writer.restore(key).signed).toEqual(original)
    expect([...network.sent]).toEqual([[original.txid, 1]])
    expect(mill.fundingCalls.get(key.requestId)).toBe(1)
    expect(service.confirmations).toEqual([2, 3, 4, 6])
  } finally {
    await f.dispose()
    store.dispose()
    try { await service.close() } finally { rmSync(work, { recursive: true, force: true }) }
  }
}, 30000)

const cases = ['holder', 'replica', 'replacement', 'archives', 'repair', 'initial', 'receipt', 'handoff',
  'takeover', 'suspension', 'rechecks', 'answers']
  .flatMap(source => [['sign', source], ['send', source]])
it.each(cases)('survives two lost hosts after %s using the %s and an older archive', async (stage, source) => {
  const work = mkdtempSync(join(tmpdir(), 'retained-mill-'))
  const walletFile = join(work, 'wallet-result')
  const trustFile = join(work, 'settings.json')
  const original = source === 'holder' ? undefined : await separateStore(work)
  let successor: typeof original
  let incoming: typeof original
  let archives: Awaited<ReturnType<typeof archiveTrial>> | undefined
  let publication: Awaited<ReturnType<typeof receiptTrial>> | undefined
  try {
    const store = await retainedBackup(original?.replica)
    const f = await interrupted(false, store)
    const { mill, network, a, b } = f
    const { checkpoint, slot, packets, file, remote } = store
    let through = store.separate()
    const old = millSettings(mill, slot)
    if (['archives', 'repair', 'initial'].includes(source) && original) {
      archives = await archiveTrial(work, stage, f, store, original.replica, old, through, source === 'initial')
    }
    const base = archives?.base ?? await publishMillArchive(millWallet(), mill.writer, old, remote)
    if (original) {
      expect(original.confirmations.at(-1)).toBe(0)
      original.confirmations.length = 0
    }
    const { draft, release } = await mill.build('X2', f.split.child('X2', 13))
    const { key } = mill.writer.reserve(draft)
    if (stage === 'sign') {
      await expect(mill.writer.sign(key, async layout => {
        if (original) expect(original.confirmations).toEqual([2])
        writeFileSync(walletFile, await release(layout), { flag: 'wx', mode: 0o600, flush: true })
        throw Error('wallet-reply-lost')
      })).rejects.toThrow('wallet-reply-lost')
    } else {
      await mill.writer.sign(key, release)
      await mill.writer.beginNetwork(key)
      if (original) expect(original.confirmations).toEqual([2, 3, 4])
      await network.send(f.signed(key).raw)
    }
    const settings = millSettings(mill, slot)
    expect(settings.pins).not.toEqual(old.pins)
    writeFileSync(trustFile, JSON.stringify(settings), { flag: 'wx', mode: 0o600, flush: true })
    let later = store.changes().length - through
    expect(later).toBe(stage === 'sign' ? 2 : 4)
    const before = [...network.sent.keys()]
    const releases = original?.confirmations.splice(0)
    if ((source === 'receipt' || source === 'handoff') && original) {
      publication = await receiptTrial(work, stage, f, store, original, settings)
      expect(publication.through).toBe(through + later)
      through = publication.through
      later = 0
    } else if (archives) await archives.losePrimary(settings, later)
    else await expect(publishMillArchive(millWallet(), mill.writer, settings, {
      async put(name, bytes) {
        expect(name).not.toBe(base.ciphertext)
        if (stage === 'sign') throw Error('store-offline')
        await remote.put(name, bytes)
        throw Error('acknowledgement-lost')
      },
      get: remote.get,
    })).rejects.toThrow(stage === 'sign' ? 'store-offline' : 'acknowledgement-lost')
    expect([...network.sent.keys()]).toEqual(before)
    let repair
    if (source === 'repair' && original && archives) {
      incoming = await separateStore(work, 'archive three')
      repair = await repairTrial(work, stage, mill, store, settings, archives, original, incoming)
      expect([...network.sent.keys()]).toEqual(before)
    }
    let handover
    if ((source === 'replacement' || archives) && original) {
      successor = await separateStore(work, 'successor')
      const connected = { ...original.replica }
      const unavailable = async () => { throw Error('store-unavailable') }
      Object.assign(original.replica, { put: unavailable, get: unavailable, confirm: unavailable })
      await expect(mill.writer.replicateMill()).rejects.toThrow('store-unavailable')
      const from = '2026-12-21T10:00:00.000Z'
      const permit = await authoriseMillReplacement(millWallet(), settings, checkpoint, {
        retiring: replicaIdentity(), successor: replicaIdentity('successor'), from, until: '2026-12-21T10:10:00.000Z',
      }, () => from)
      const start = { settings, checkpoint, packets, signer: successor.replica.signer }
      const stop = stage === 'sign' ? 'put' : 'confirm'
      const first = await transfer(work, { ...start, file, permit }, successor.replica, stop)
      expect(first).toEqual({ writes: stop === 'put' ? 1 : later + 1, reads: stop === 'put' ? 0 : later + 1,
        result: undefined })
      expect(millReplacementStatus(checkpoint)).toEqual({ pending: true, permit })
      Object.assign(original.replica, connected)
      await expect(mill.writer.replicateMill()).rejects.toThrow('mill-replacement-pending')
      if (stop === 'confirm') rmSync(store.holder, { recursive: true })
      const retry = await transfer(work, { ...start, file: stop === 'put' ? file : undefined },
        successor.replica, undefined, archives)
      expect(retry).toEqual({ writes: stop === 'put' ? later + 1 : 0, reads: later + 1, result: { through, later } })
      expect(millReplacementStatus(checkpoint)).toEqual({ pending: false, permit })
      expect(replicaHead(checkpoint, start.signer)).toBe(permit.change.manifest)
      expect(() => replicaHead(checkpoint, connected.signer)).toThrow('wrong-mill-replica')
      await expect(mill.writer.replicateMill()).rejects.toThrow(
        stop === 'put' ? 'wrong-mill-replica' : 'missing-mill-retention')
      expect(original.confirmations).toEqual([])
      expect([...network.sent.keys()]).toEqual(before)
      const confirmations = successor.confirmations.splice(0)
      expect(confirmations).toEqual(stop === 'put' ? [later] : [later, later])
      handover = { sequence: permit.change.sequence, stop, first, retry, confirmations }
    }
    const start = (): Start => ({
      checkpoint, retention: file, packets, replica: (successor ?? original)?.replica.signer,
      settings: JSON.parse(readFileSync(trustFile, 'utf8')), roots: f.headers.roots,
      a: { passport: a.p.writer, colour: a.c.writer }, b: { passport: b.p.public, colour: b.c.public },
    })
    const answers = source === 'answers'
    const resume = (source === 'suspension' || source === 'rechecks' || answers) && original
      ? await interruptSuspension(work, stage, start(), mill.writer, original, remote, base.ciphertext, through, later,
        source === 'rechecks' || answers ? network : undefined, answers ? walletFile : undefined)
      : undefined
    mill.dispose()
    store.loseArchive()
    if (original) {
      rmSync(store.holder, { recursive: true, force: true })
      expect(existsSync(file)).toBe(false)
    }
    for (const path of [mill.file, store.files.archive, store.files.backup, store.files.witness, store.files.protection!.index]) {
      expect(existsSync(path)).toBe(false)
    }
    if (source === 'handoff' && publication && original) {
      await original.close()
      successor = await separateStore(work, 'successor')
      handover = await receiptHandoff(work, stage, store, settings, publication, successor)
      expect([...network.sent.keys()]).toEqual(before)
    } else await publication?.rejectPrevious()
    const service = successor ?? original
    const archive = publication ?? archives
    const suspension = await resume?.()
    const takeover = source === 'takeover' && service
      ? await takeoverTrial(work, stage, start(), service, remote, through, later) : undefined
    const repairCopy = suspension ?? takeover
    if (repairCopy) {
      later = repairCopy.later
      expect([...network.sent.keys()]).toEqual(before)
    }
    const first = mkdtempSync(join(work, 'first-'))
    const recovery = repairCopy ? { ...start(), packets: first, mirror: true, priorReplies: suspension?.priorReplies } : start()
    const waiting = await replace(f, first, recovery, undefined, stage === 'send' ? before[9] : undefined,
      service && { replica: repairCopy?.replica ?? successor?.replica ?? publication?.replica ?? service.replica,
        loseConfirmation: 2 }, repairCopy ?? archive)
    const interruptedCopy = service?.confirmations.splice(0)
    expect(waiting.phase).toBe(stage === 'sign' && !answers ? 'signing' : 'signed')
    expect(waiting.recovered).toEqual({ through, later })
    expect(waiting.report.split).toBe(f.split.digest)
    expect(waiting.report.status).toBe('incomplete')
    expect(waiting.complete).toBeUndefined()
    expect(waiting.receipt).toBeUndefined()
    expect(existsSync(join(first, 'onward.bin'))).toBe(false)
    expect(existsSync(join(first, 'holder.sqlite'))).toBe(!!service)
    expect([...network.sent.keys()]).toEqual(before)
    expect(waiting.queries).toEqual([before[0], ...before])
    rmSync(first, { recursive: true, force: true })

    if (successor && original && !publication) {
      const { manifest } = millReplacementStatus(checkpoint)!.permit.change
      expect(await original.replica.get(manifest)).toBeInstanceOf(Uint8Array)
      expect(replicaHead(checkpoint, successor.replica.signer)).not.toBe(manifest)
      const stale = join(work, 'stale.sqlite')
      await expect(MillRetention.recreate(stale, millWallet(), settings, checkpoint, original.replica))
        .rejects.toThrow('wrong-mill-replica')
      expect(existsSync(stale)).toBe(false)
      expect(original.confirmations).toEqual([])
    }

    // The second recovery must include the first replacement's takeover
    // and checks without receiving an updated archive from either host.
    const second = mkdtempSync(join(work, 'second-'))
    const restored = await replace(f, second, answers ? { ...start(), closure: 'stop' } : start(),
      stage === 'sign' && !answers ? walletFile : undefined, undefined, service, archive)
    expect(restored.report).toEqual(waiting.report)
    expect(restored.phase).toBe(waiting.phase)
    expect(restored.recovered?.through).toBe(through)
    expect(restored.recovered!.later).toBeGreaterThan(later)
    const complete = checkCompletion(f, restored)
    if (answers) {
      expect(suspension?.answer?.txid).toBe(complete.actions[9].txid)
      expect(waiting.stored).toEqual(suspension?.answer)
      expect(restored.stored).toEqual(suspension?.answer)
    }
    expect(waiting.report.checked).toEqual(complete.actions.slice(0, 9).map(a => a.request))
    expect(restored.queries).toEqual([before[0], ...network.sent.keys()])
    if (service) {
      expect(interruptedCopy).toEqual([later, restored.recovered!.later])
      expect(service.confirmations[0]).toBe(restored.recovered!.later)
      expect(service.confirmations.at(-1)).toBeGreaterThan(restored.recovered!.later)
    }
    const resumed = service?.confirmations.splice(0)
    let closure
    if (answers) {
      const acknowledged = resumed?.at(-1)
      if (!service || !restored.closing || !acknowledged) throw Error('missing-retirement-copy')
      rmSync(second, { recursive: true })
      closure = await restoreClosure(work, stage, f, start(), service, remote, base.ciphertext, through,
        restored.closing, complete, acknowledged)
    }
    if (source === 'repair') {
      if (!archives || !service || !incoming || !repair) throw Error('missing-archive-repair')
      rmSync(second, { recursive: true })
      const publication = await republish(work, checkpoint, settings, archives, service, incoming,
        [...network.sent.keys()], f.split.digest)
      repair = { ...repair, publication }
      expect(checkCompletion(f, restored)).toEqual(complete)
    }
    capture(stage + '-' + (source === 'holder' ? 'retained' : source), {
      ...(suspension && { [source]: suspension.report(waiting.staleRejected) }),
      ...(answers && { recoveredAnswers: [waiting.stored, restored.stored] }),
      ...(closure && { closure }),
      ...(takeover && { takeover: takeover.report() }),
      ...(publication && { publication: publication.report(!!successor) }),
      ...(repair && { repair }),
      ...(archives?.initial && { initial: archives.initial }),
      ...(archives && { archives: archives.report() }),
      ...(handover && { handover }),
      ...(service && { releases, interruptedCopy, resumed }),
      phase: waiting.phase, saved: waiting.recovered, next: restored.recovered, first: waiting.report, second: restored.report,
      firstQueries: waiting.queries, secondQueries: restored.queries, beforeAnswer: before.length, complete,
    })
  } finally {
    try { await Promise.all([original?.close(), successor?.close(), archives?.close(), incoming?.close(), publication?.close()]) }
    finally { rmSync(work, { recursive: true, force: true }) }
  }
}, 60000)
