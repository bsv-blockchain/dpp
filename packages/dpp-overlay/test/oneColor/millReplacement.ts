// Runs only in the replacement process. The original writer, provider
// implementations, signature counters and expected transaction list stay out.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import {
  importMillArchive, restoreRetainedMill, sealMillArchive, type MillReceipt, type MillSettings,
} from '../../../dpp-protocol/experimental/oneColor/millArchive.js'
import { MillJournal } from '../../../dpp-protocol/experimental/oneColor/millJournal.js'
import { millArchiveSources } from '../../../dpp-protocol/experimental/oneColor/millArchiveCopies.js'
import { MillRetention } from '../../../dpp-protocol/experimental/oneColor/millRetention.js'
import { checkLotReady } from '../../../dpp-protocol/experimental/oneColor/walletReview.js'
import type { Writer } from '../../../dpp-protocol/experimental/oneColor/writer.js'
import { TestHeaders } from '../../../dpp-protocol/test/oneColor/inspection.js'
import { packetStore } from '../../../dpp-protocol/test/oneColor/millRetained.js'
import { millWallet } from '../../../dpp-protocol/test/oneColor/millWallet.js'
import { id, riceTrial } from '../../../dpp-protocol/test/oneColor/rice.js'
import { Provider } from '../../experimental/oneColor/client.js'
import { advance, refresh, type Network } from '../../experimental/oneColor/delivery.js'
import { reconcilePair } from '../../experimental/oneColor/reconcile.js'
import type { Endpoint } from '../../experimental/oneColor/wire.js'
import { storePort } from './millStorePort.js'

type Site = { passport: Endpoint, colour: Endpoint }
type Finish = Parameters<Writer['finishReconciliation']>
export type Reply = { request: string, read: Finish[1], answer: Finish[3] }
export type Answer = { txid: string, walletDigest: string, network: string, sequence: number | null }
export type Start = {
  checkpoint: string, settings: MillSettings,
  priorReplies?: Reply[],
  closure?: 'stop' | 'restore',
  roots: Record<number, string>, a: Site, b: Site
} & ({ packet: string, receipt: MillReceipt } | { retention: string, packets: string, replica?: string, mirror?: boolean })

// The parent retains the test network and wallet. Use the providers' HTTP
// interfaces directly. Only one request to the parent is pending at a time.
async function ask(op: string, value?: unknown) {
  const reply = once(process, 'message')
  process.send!({ op, value })
  return (await reply)[0]
}

async function restore(start: Start, wallet: ReturnType<typeof millWallet>) {
  const { checkpoint, settings } = start
  if ('retention' in start) {
    const local = packetStore(start.packets)
    const archive = start.mirror
      ? millArchiveSources(local, { get: async name => await ask('archive', name) || undefined })
      : local
    const retained = start.replica
      ? await MillRetention.recreate('holder.sqlite', wallet, settings, checkpoint,
        storePort(start.replica, async request => await ask('replica', request) || undefined), archive)
      : await MillRetention.open(start.retention, wallet, settings)
    const restored = await restoreRetainedMill(wallet, settings, checkpoint, retained, archive, 'storage')
    return { ...restored, retained, recovered: { through: restored.through, later: restored.later } }
  }
  const restored = await importMillArchive(wallet, settings, start.receipt, checkpoint, readFileSync(start.packet), 'storage')
  return { ...restored, retained: undefined, recovered: undefined }
}

async function replace(start: Start) {
  const { roots, a, b } = start
  const wallet = millWallet()
  const restored = await restore(start, wallet)
  const { files, retained, recovered } = restored
  const headers = new TestHeaders()
  Object.assign(headers.roots, roots)
  const pair = (site: Site) => ({ passport: new Provider(site.passport), colour: new Provider(site.colour) })
  const routes = [pair(a), pair(b)] as const
  let funding: string | undefined
  const network: Network = {
    status: txid => ask('status', txid),
    async send(raw) {
      if (funding) await ask('fund', funding)
      funding = undefined
      await ask('send', raw)
    },
  }
  const services = { ...routes[0], headers, network }
  const enrol = (passportId: string) => ({
    trust: mill.view().pins.find(pin => pin.passportId === passportId)!, profile: mill.reader.profile,
  })
  const mill = await riceTrial({
    fund(tx) {
      funding = tx.toHex()
      headers.include(tx, Math.max(...Object.keys(headers.roots).map(Number)) + 1)
    },
    async observe(writer, key, point, now) {
      await ask('sync')
      await refresh(writer, key, point, [...routes], enrol(key.passportId), headers, now)
    },
    async publish(writer, key) {
      for (let i = 0; i < 4 && !writer.status(key).admitted; i++) await advance(writer, key, services)
      assert(writer.status(key).admitted)
    },
  }, new MillJournal(files, 'rebuild', retained), restored.settings)

  try {
    const closed = start.closure === 'restore'
    mill.tick(closed ? 16 : 13)
    const { writer } = mill
    const { approvals } = writer.lotEvidence()
    const split = mill.transformation(approvals.find(a => a.plan.processId === 'split')!)
    const keys = writer.requests().map(row => ({ ...row }))
    assert.equal(keys.length, closed ? 12 : 10)
    assert.deepEqual(writer.resumeAllocation(split.digest), { step: 'reconcile', pending: keys })
    if (closed) {
      const paused = mill.reader.review(mill.view())
      assert.equal(paused.availableGrams, undefined)
      assert.equal(paused.lossGrams, undefined)
    }
    if (process.argv[2] === 'takeover') {
      // The relay either stops here or allows only the suspension copy.
      assert.equal(keys.at(-1)!.requestId, 'x2-13')
      assert.equal(mill.reader.review(mill.view()).availableGrams, undefined)
      assert.throws(() => checkLotReady(writer.lotEvidence(), id('D')), /reconciliation-required/)
      assert.equal(await ask('takeover', writer.status(keys.at(-1)!).phase), 'copy')
      await writer.replicateMill()
      throw Error('unexpected-takeover-copy')
    }
    // Replay the earlier worker's actual replies before starting any fresh
    // reads. They must leave all ten requests suspended.
    const staleRejected: string[] = []
    if (start.priorReplies) {
      assert.equal(start.priorReplies.length, keys.length - 1)
      for (const [i, reply] of start.priorReplies.entries()) {
        const key = keys[i]
        assert.equal(reply.request, key.requestId)
        assert.equal(reply.read.txid, writer.status(key).txid)
        await assert.rejects(writer.finishReconciliation(key, reply.read, headers, reply.answer), /stale-reconciliation/)
        staleRejected.push(key.requestId)
      }
      assert.deepEqual(writer.resumeAllocation(split.digest), { step: 'reconcile', pending: keys })
    }
    const replies: Reply[] = []
    const stop = process.argv[2]
    if (stop === 'rechecks' || stop === 'answers') {
      const finish = writer.finishReconciliation.bind(writer)
      writer.finishReconciliation = async (key, read, headers, answer) => {
        const { txid, revision, generation, at } = read
        const accepted = await finish(key, read, headers, answer)
        if (accepted) replies.push({ request: key.requestId, read: { txid, revision, generation, at }, answer })
        return accepted
      }
    }
    const checked: string[] = []
    for (const key of closed ? keys : keys.slice(0, -1)) {
      const check = () => reconcilePair(writer, key, [...routes], enrol(key.passportId), headers, network)
      if (!checked.length) assert.equal((await check()).decision, 'network-pending')
      const present = { passport: 'present', colour: 'present' }
      assert.deepEqual(await check(), { decision: 'clear', a: present, b: present })
      checked.push(key.requestId)
    }
    function summary() {
      assert.equal(mill.writer.resumeAllocation(split.digest).step, 'complete')
      const final = mill.reader.review(mill.view())
      assert.equal(final.status, 'verified')
      const actions = mill.writer.requests().map(key => ({
        request: key.requestId, txid: mill.writer.restore(key).signed!.txid,
        signatures: mill.signatures.get(key.requestId) ?? 0, fundingCalls: mill.fundingCalls.get(key.requestId) ?? 0,
      }))
      const live = mill.writer.requests().filter(k => mill.writer.status(k).currentUnit).map(k => k.passportId)
      return { actions, live, availableGrams: final.availableGrams, lossGrams: final.lossGrams }
    }
    if (closed) {
      assert.equal(writer.lotEvidence().receipts.length, 2)
      assert.deepEqual([mill.signatures.size, mill.fundingCalls.size], [0, 0])
      const complete = summary()
      await writer.replicateMill()
      const report = { checked, pending: undefined, split: split.digest, status: 'verified' }
      return { report, phase: 'signed', recovered, complete }
    }
    const pending = keys.at(-1)!
    assert.equal(pending.passportId, id('X2'))
    const { phase, deliveries } = writer.status(pending)
    assert(phase === 'signing' || phase === 'signed')
    assert.deepEqual(writer.resumeAllocation(split.digest), { step: 'reconcile', pending: [pending] })
    const paused = mill.reader.review(mill.view())
    assert.equal(paused.availableGrams, undefined)
    assert.equal(paused.lossGrams, undefined)
    function recordedAnswer(): Answer {
      const { txid, atomicBeef } = writer.restore(pending).signed!
      const { network, deliveries } = writer.status(pending)
      const walletDigest = createHash('sha256').update(atomicBeef).digest('hex')
      return { txid, walletDigest, network, sequence: deliveries.at(-1)?.sequence ?? null }
    }
    const stored = phase === 'signed' ? recordedAnswer() : undefined
    const unsent = stored?.network === 'unsent'
    if (!unsent) {
      // Do not select new fee terms for D while its sibling is unresolved.
      assert.throws(() => checkLotReady(writer.lotEvidence(), id('D')), /reconciliation-required/)
      await assert.rejects(mill.authorise('X2', split.child('X2', 13)), /reconciliation-required/)
    } else {
      assert.deepEqual(deliveries, [])
      assert.throws(() => writer.recover(pending, '00'), /different-wallet-result/)
      await assert.rejects(writer.sign(pending, async () => { throw Error('second-signature') }), /signing-unavailable/)
    }
    assert.equal(mill.signatures.size, 0)
    const report = { checked, pending: pending.requestId, split: split.digest, status: paused.status }
    if (stop === 'rechecks' || stop === 'answers') {
      assert.deepEqual(replies.map(r => r.request), checked)
      let answer: Answer | undefined
      if (stop === 'answers') {
        if (phase === 'signing') {
          const original = await ask('wallet', pending.requestId)
          writer.recover(pending, original)
          assert.equal(writer.restore(pending).signed!.atomicBeef, original)
          assert.deepEqual(writer.status(pending).deliveries, [])
        } else {
          assert.equal((await advance(writer, pending, services)).network, 'unavailable')
          assert.deepEqual(writer.status(pending).deliveries.map(d => [d.target, d.sequence, d.answer]),
            [['network', 1, 'requested'], ['network', 1, 'unavailable']])
          assert.throws(() => checkLotReady(writer.lotEvidence(), id('D')), /reconciliation-required/)
        }
        answer = recordedAnswer()
        assert.deepEqual(writer.resumeAllocation(split.digest), { step: 'reconcile', pending: [pending] })
        assert.equal(mill.reader.review(mill.view()).availableGrams, undefined)
        assert.deepEqual([mill.signatures.size, mill.fundingCalls.size], [0, 0])
      }
      assert.equal(await ask('takeover', { phase, replies, answer }), 'copy')
      await writer.replicateMill()
      throw Error('unexpected-recheck-copy')
    }
    async function interruptCopy() {
      // Lose the acknowledgement after the separate process saved the
      // checks. This process can neither claim success nor release X2.
      if (retained?.replicated) await assert.rejects(writer.replicateMill(), /replica-reply-lost/)
    }
    if (unsent) {
      // Lose this worker before the first send. A further replacement
      // must use the retained signed bytes without consulting the wallet.
      if (start.priorReplies) {
        await interruptCopy()
        return { report, phase, recovered, staleRejected, stored }
      }
    } else if (phase === 'signing') {
      const response = await ask('wallet', pending.requestId)
      if (!response) {
        assert.throws(() => writer.cancel(pending), /cannot-cancel/)
        await assert.rejects(writer.sign(pending, async () => { throw Error('second-signature') }), /signing-unavailable/)
        if (retained) {
          await interruptCopy()
          return { report, phase, recovered, staleRejected }
        }
        const saved = await sealMillArchive(wallet, writer, restored.settings)
        writeFileSync('onward.bin', saved.packet, { mode: 0o600, flag: 'wx', flush: true })
        return { report, phase, recovered, receipt: saved.receipt }
      }
      const txid = writer.recover(pending, response)
      assert.equal(writer.recover(pending, response), txid)
    } else {
      assert(retained)
      const ticket = (rows: typeof deliveries) => rows.map(r => [r.target, r.sequence, r.answer])
      const requested = ['network', 1, 'requested']
      const uncertain = ['network', 1, 'unavailable']
      assert.deepEqual(ticket(deliveries), deliveries.length === 1 ? [requested] : [requested, uncertain])
      const answer = (await advance(writer, pending, services)).network
      if (answer === 'unavailable') {
        assert.deepEqual(writer.resumeAllocation(split.digest), { step: 'reconcile', pending: [pending] })
        assert.deepEqual(ticket(writer.status(pending).deliveries), [requested, uncertain])
        await interruptCopy()
        return { report, phase, recovered, staleRejected, stored }
      }
      assert.equal(answer, 'seen')
      assert.deepEqual(ticket(writer.status(pending).deliveries), [requested, uncertain, ['network', 1, 'seen']])
    }
    await mill.send('X2', pending)
    assert.deepEqual(writer.resumeAllocation(split.digest), { step: 'issue', passports: [id('D')] })
    await split.produce('D', 14)
    const receipt = await split.confirm(11, 15)
    await mill.send('M', await split.close('M', 16, receipt))
    await ask('sync')
    mill.reopen(new MillJournal(files, 'open', retained))
    const view = mill.view()
    assert.equal(view.evidence.receipts.length, 2)
    for (const pin of view.pins) {
      const entry = enrol(pin.passportId)
      for (const site of routes) {
        const { history } = await site.passport.exportPassport(entry, headers, 2)
        assert.deepEqual(history, view.evidence.branches.find(b => b.passportId === pin.passportId)!.transactions)
      }
    }
    for (const key of mill.writer.requests()) {
      const point = mill.writer.status(key).point
      if ([id('X1'), id('X2'), id('D')].includes(key.passportId)) {
        await refresh(mill.writer, key, point, [...routes], enrol(key.passportId), headers, mill.now)
      }
    }
    const complete = summary()
    if (start.closure === 'stop') {
      assert.equal(await ask('closing', { report, phase, recovered, stored, complete }), 'copy')
    }
    if (retained?.replicated) await mill.writer.replicateMill()
    assert.notEqual(start.closure, 'stop')
    return { report, phase, recovered, stored, complete }
  } finally { mill.dispose() }
}

export type Result = Awaited<ReturnType<typeof replace>>
const result = await replace(await ask('start'))
process.send!({ op: 'result', value: result })
process.disconnect!()
