import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MerklePath, Utils, type ChainTracker } from '@bsv/sdk'
import { generalItem } from '../../experimental/oneColor/general.js'
import { Writer, type Draft, type Key } from '../../experimental/oneColor/writer.js'
import type { Policy, Route, Target } from '../../experimental/oneColor/publication.js'
import { issueFixture, journey } from './walletJourney.js'
import { local } from './walletHarness.js'

export const policy: Policy = { required: 1, maxAgeMs: 60_000 }
export const start = '2026-12-19T09:05:00.000Z'
export const reply = (point: string, at = start): Route => ({ at, passport: point, spendable: point })

export function sandbox(rule = policy, profile = generalItem) {
  const dir = mkdtempSync(join(tmpdir(), 'general-writer-'))
  const file = join(dir, 'journal.sqlite')
  const opened = new Set<Writer>()
  const clock = { time: start }
  function open(owner = 'desktop', delegation?: ConstructorParameters<typeof Writer>[5],
    recoveryAuthority?: ConstructorParameters<typeof Writer>[6]) {
    const writer = new Writer(file, owner, profile, rule, () => clock.time, delegation, recoveryAuthority)
    opened.add(writer)
    return writer
  }
  function stop(writer: Writer) {
    writer.close()
    opened.delete(writer)
  }
  function dispose() {
    for (const writer of opened) stop(writer)
    rmSync(dir, { recursive: true, force: true })
  }
  return { file, clock, open, stop, dispose }
}

// A second application may select new funding for the same logical issue.
export const secondIssue = { fundingSatoshis: 599, requestId: 'another-issue', nonce: 'ef'.repeat(32) }

export async function issueAttempt(options?: Parameters<typeof issueFixture>[0]) {
  const fixture = await issueFixture(options)
  const draft: Draft = {
    trust: fixture.trust, history: [], acceptances: [], unsigned: fixture.unsigned, custody: fixture.first.custody,
  }
  let calls = 0
  const release = async () => {
    calls++
    await fixture.fund()
    return Utils.toHex(fixture.tx.toAtomicBEEF())
  }
  return { draft, fixture, release, calls: () => calls }
}

export async function handover(alternative = false) {
  const flow = await journey(local)
  const plan = await flow.transferOffer()
  const selected = alternative ? await flow.prepare(1, { requestId: 'other-transfer', nonce: 'ec'.repeat(32) }) : plan
  const offer = await selected.create()
  await offer.accept()
  const draft: Draft = {
    trust: flow.pins, history: [...flow.history], acceptances: [...flow.receipts],
    unsigned: offer.unsigned, custody: flow.next.custody,
  }
  return {
    flow, draft, calls: () => flow.senderWallet.counts.signatures,
    release: async () => Utils.toHex((await offer.release()).toAtomicBEEF()),
  }
}

export function admit(writer: Writer, key: Key, target: Target) {
  const { ticket } = writer.begin(key, target)
  writer.answer(key, ticket, target === 'network' ? 'seen' : 'admitted')
  return ticket
}

export function publish(writer: Writer, key: Key) {
  admit(writer, key, 'network')
  if (writer.status(key).op === 'ISSUE') admit(writer, key, 'discovery')
  admit(writer, key, 'colour')
  admit(writer, key, 'passport')
}

export function inclusion(txid: string, height = 900_000) {
  const path = new MerklePath(height, [[
    { offset: 0, hash: 'ab'.repeat(32) }, { offset: 1, txid: true, hash: txid },
  ]])
  const roots = new Map([[height, path.computeRoot(txid)]])
  const tracker: ChainTracker = {
    currentHeight: async () => height + 5,
    isValidRootForHeight: async (root, block) => roots.get(block) === root,
  }
  return { path: path.toHex(), roots, tracker }
}
