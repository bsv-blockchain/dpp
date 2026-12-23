// Fictional rice exercise. All keys derive from public test fixtures.
// Delivery uses either the local journal exercise or injected test providers.
import { readFileSync } from 'node:fs'
import { CachedKeyDeriver, P2PKH, ProtoWallet, Transaction, Utils, type PrivateKey } from '@bsv/sdk'
import { COLOR_KEY_ID, colorProtocolID, ISSUE } from '@bsv/color-permission-module'
import { OneColor } from '@bsv/templates'
import { canonicalJson } from '../../src/canonicalJson.js'
import { openAllocationProfile, type AllocationView } from '../../oneColor/allocation.js'
import {
  commitment, endpoint, mandates, outputFor, type AllocationPin, type AllocationPlan, type Approval,
  type Confirmation, type Receipt,
} from '../../oneColor/allocationPlan.js'
import { allocationEvent } from '../../oneColor/links.js'
import { evidenceDigest, readHistory, type State } from '../../oneColor/reader.js'
import {
  actorProof, ALLOCATION, check, digest, FUNDED_FORMAT, PROCESSOR, processors, publisherProof, RESULT, type Body, type EventData,
} from '../../oneColor/record.js'
import { signLotAction } from '../../experimental/oneColor/allocation.js'
import { fundLayout } from '../../experimental/oneColor/funding.js'
import type { LotApproval } from '../../oneColor/lotProfile.js'
import type { Policy } from '../../experimental/oneColor/publication.js'
import { confirmOnce, fundIssue, reviewWalletAction, unsignedLayout } from '../../experimental/oneColor/walletReview.js'
import { Writer, type AllocationJournal, type Key } from '../../experimental/oneColor/writer.js'
import { identity, issuer, publisher, recordScript, sign, sourceOf } from './bicycle.js'
import { folder, lotFiles } from './lot.js'
import { sandbox, publish } from './recovery.js'
import { TestHost, web } from './walletHarness.js'

const edition = 'profiles/example-rice-lot@2/'
const sample = (path: string) => readFileSync(new URL('./allocation/' + path, import.meta.url))
export const authority = JSON.parse(sample('approval.json').toString())
export function allocationFiles() {
  const files = new Map<string, Uint8Array>()
  for (const [path, bytes] of lotFiles()) {
    const name = path.replace(folder, edition)
    files.set(name, name.endsWith('/binding.json') || name.endsWith('/profile-bundle.json') ? sample(name) : bytes)
  }
  return files
}
export const at = (minute: number) => new Date(Date.UTC(2026, 11, 19, 8, minute)).toISOString()
const keyFor = (id: string) => issuer.deriveChild(publisher.toPublicKey(), 'rice ' + id)
const lock = (key: PrivateKey) => new P2PKH().lock(key.toPublicKey().toHash())
const gtin = '09529876000101'
export const id = (name: string) => 'https://passports.example/01/' + gtin + '/10/' + name
const hash = (s: string) => digest(Utils.toArray(s, 'utf8'))
export const quantities = { A: 1000000, B: 2000000, M: 3000000, X1: 1200000, X2: 600000, D: 900000, P: 350000, Q: 250000 }
export type Name = keyof typeof quantities

function address(name: Name, assetId: string) {
  const key = keyFor(name)
  const custody = { assetId, senderIdentityKey: identity(key), derivationPrefix: 'rice', derivationSuffix: name }
  const spend = new CachedKeyDeriver(key).derivePrivateKey(
    colorProtocolID(assetId, 'rice', name), COLOR_KEY_ID, custody.senderIdentityKey)
  return { custody, spend, script: lock(spend).toHex() }
}

const funding = (name: Name) => new Transaction(1, [], [{ lockingScript: lock(keyFor('fund ' + name)), satoshis: 1000 }])
const change = (request: string) => keyFor('change ' + request)
function product(name: Name) {
  return {
    publicJSON: canonicalJson({
      id: 'https://id.example/01/' + gtin + '/10/' + name, gtin, lotNumber: name,
      commodity: 'rice', netMassGrams: quantities[name],
    }),
    protectedDigest: hash('unavailable demonstration evidence ' + name),
  }
}

export async function riceTrial(services?: {
  fund: (coin: Transaction, name: Name) => void
  observe: (writer: Writer, key: Key, point: string, now: () => string) => Promise<void>
  publish: (writer: Writer, key: Key) => Promise<void>
}, journal?: AllocationJournal, restored?: { owner: string, policy: Policy, approval: LotApproval, pins: AllocationPin[] }) {
  const reader = await openAllocationProfile(restored ? restored.approval : authority, allocationFiles())
  check(reader.edition.status === 'verified', reader.edition.reason ?? 'missing-edition')
  const { profile } = reader
  const pins = new Map<string, AllocationPin>()
  const keys = new Map<string, PrivateKey>()
  // A replacement only knows the independently retained expectations.
  // Reconnect the scripted wallets to those roles before accepting work.
  if (restored) {
    for (const pin of structuredClone(restored.pins)) {
      const name = pin.passportId.split('/').at(-1)!
      const actor = keyFor(name)
      check(id(name) === pin.passportId && identity(actor) === pin.issuer && !pins.has(pin.passportId), 'wrong-mill-pin')
      pins.set(pin.passportId, pin)
      keys.set(pin.issuer, actor)
    }
  }
  const box = sandbox(undefined, profile)
  const signatures = new Map<string, number>()
  const fundingCalls = new Map<string, number>()
  const now = () => box.clock.time
  const tick = (n: number) => { box.clock.time = at(n) }
  function pin(name: Name) {
    let result = pins.get(id(name))
    if (!result) {
      check(!restored, 'missing-mill-pin')
      const actor = keyFor(name)
      const owner = identity(actor)
      keys.set(owner, actor)
      const first = address(name, ISSUE).script
      result = {
        passportId: id(name), subject: 'lot:01:' + gtin + '|10:' + name, assetId: '',
        issuer: owner, publisher: identity(publisher), feeLimitSatoshis: 100,
        funding: sourceOf({ tx: funding(name), index: 0 }), feeTerms: {},
        issueDestination: first, destinations: { [owner]: first },
      }
      pins.set(id(name), result)
    }
    return result
  }

  function open(journal?: AllocationJournal) {
    return new Writer(box.file, restored ? restored.owner : 'mill', profile,
      restored ? restored.policy : { required: 2, maxAgeMs: 60000 }, now, undefined, undefined, view, journal)
  }
  let writer: Writer
  try { writer = open(journal) } catch (error) { box.dispose(); throw error }
  let closed = false
  function close() { if (!closed) writer.close(); closed = true }
  function reopen(journal?: AllocationJournal) { close(); writer = open(journal); closed = false }
  function dispose() { close(); box.dispose() }
  // Rebuild the accepted set from durable signed bytes and per-route answers.
  // No second signature follows an unresolved network observation.
  function view(): AllocationView {
    return { pins: structuredClone([...pins.values()]), evidence: writer.lotEvidence() }
  }
  const history = (name: Name) => view().evidence.branches.find(b => b.passportId === id(name))?.transactions ?? []
  const tip = (name: Name): State => readHistory(history(name), pin(name), profile).history.at(-1)!
  async function endorse(plan: AllocationPlan, result?: Confirmation) {
    return Promise.all(mandates(plan, pins, result).map(async ({ key, proof }) =>
      Utils.toHex(Array.from(await sign(keys.get(key)!, proof)))))
  }
  async function plan(processId: string, minute: number, inputs: Name[], outputs: Name[], lossGrams = 0, remainder = 0) {
    tick(minute)
    const plan: AllocationPlan = {
      format: ALLOCATION, network: 'test', processId, approvedAt: now(), expiresAt: at(minute + 60),
      profile: profile.edition, profileDigest: profile.manifestDigest,
      unit: 'GRM', basis: 'net', toleranceGrams: 0, lossGrams, lossReason: lossGrams ? 'milling' : 'none',
      sources: inputs.map(name => {
        const s = tip(name)
        return { ...endpoint(s), recordDigest: s.recordDigest, controller: s.body.controller,
          grams: quantities[name] - remainder, remainingGrams: remainder }
      }),
      outputs: outputs.map(name => outputFor(pin(name), quantities[name], evidenceDigest(product(name)))),
    }
    const approval = { plan, signatures: await endorse(plan) }
    writer.retainAllocation(approval)
    return approval
  }

  function action(name: Name, minute: number, op: Body['op'], event?: EventData): Body {
    tick(minute)
    const trust = pin(name)
    const requestId = name.toLowerCase() + '-' + minute
    const prior = op === 'ISSUE' ? undefined : tip(name)
    const closing = op === 'RETIRE'
    const owner = trust.issuer
    const body: Body = {
      format: FUNDED_FORMAT, network: 'test', profileUri: PROCESSOR, req: processors[FUNDED_FORMAT],
      passportId: id(name), subject: trust.subject, ...product(name),
      profile: profile.edition, profileDigest: profile.manifestDigest, issuer: owner,
      publisher: trust.publisher, controller: owner, actor: owner, op, ...(event && { event }),
      status: closing ? 'archived' : op === 'UPDATE' && event?.changeReason !== 'release' ? 'inactive' : 'active',
      outputIndex: 0, units: closing ? 0 : 1, carrierSatoshis: closing ? 0 : 1,
      destinationScript: closing ? '' : trust.destinations[owner],
      requestId, nonce: hash(requestId), feeLimitSatoshis: trust.feeLimitSatoshis,
      timestamp: at(minute), expiresAt: at(minute + 10),
      ...(prior && { previous: prior.recordId, previousDigest: prior.recordDigest, assetId: trust.assetId }),
    }
    trust.feeTerms = { ...trust.feeTerms,
      [requestId]: { miningFee: { satoshis: 1, bytes: 1000 }, changeScript: lock(change(requestId)).toHex() } }
    return body
  }

  async function authorise(name: Name, body: Body, current = view) {
    const actor = new ProtoWallet(keyFor(name))
    return signLotAction(profile, pin(name), history(name), body, current, now, {
      getNetwork: async () => ({ network: 'testnet' }),
      getPublicKey: args => actor.getPublicKey(args),
      createSignature: args => {
        signatures.set(body.requestId, (signatures.get(body.requestId) ?? 0) + 1)
        return actor.createSignature(args)
      },
    })
  }

  async function build(name: Name, body: Body, unchecked = false) {
    const trust = structuredClone(pin(name))
    const previous = history(name)
    const owner = keyFor(name)
    const issued = body.op === 'ISSUE'
    const { actorSignature } = unchecked ? { actorSignature: await sign(owner, actorProof(body)) } :
      await authorise(name, body)
    const record = { body, actorSignature, publisherSignature: await sign(publisher, publisherProof(body, actorSignature)) }
    const last = writer.requests().filter(k => k.passportId === id(name)).at(-1)
    const parent = issued ? undefined : Transaction.fromAtomicBEEF(Utils.toArray(writer.restore(last!).signed!.atomicBeef, 'hex'))
    const feeParent = parent ?? funding(name)
    if (!parent) services?.fund(feeParent, name)
    const { tx } = fundLayout({ lockingScript: recordScript(record), satoshis: body.units },
      parent && { tx: parent, index: 0, assetId: trust.assetId },
      [{ tx: feeParent, index: parent ? 1 : 0 }],
      trust.feeTerms![body.requestId], trust.feeLimitSatoshis)
    const unsigned = unsignedLayout(tx)
    const custody = address(name, issued ? ISSUE : trust.assetId).custody
    const draft = { trust, history: previous, unsigned, acceptances: [], custody: body.units ? custody : null }
    const host = new TestHost({ trust, history: previous, acceptances: new Map(), reservedLayout: unsigned }, now(), web, profile)
    host.evidence = async () => ({ ...host.facts, allocations: view() })
    const request = { assetId: trust.assetId, requestId: body.requestId, originator: web }
    async function fund() {
      fundingCalls.set(body.requestId, (fundingCalls.get(body.requestId) ?? 0) + 1)
      if (parent) {
        const spend = address(name, previous.length === 1 ? ISSUE : trust.assetId).spend
        tx.inputs[0].unlockingScriptTemplate = new OneColor().unlock(spend, 'all', false)
      }
      const coin = issued ? keyFor('fund ' + name) : change(last!.requestId)
      tx.inputs.at(-1)!.unlockingScriptTemplate = new P2PKH().unlock(coin, 'all', false)
      await tx.sign()
      return tx.toHex()
    }
    async function release(layout: string) {
      check(layout === unsigned, 'review-changed')
      if (issued) await fundIssue(host, new ProtoWallet(owner), request, unsigned, custody, fund)
      else {
        await confirmOnce(host, () => reviewWalletAction(host, request, identity(owner), 'spend', layout))
        await fund()
      }
      return Utils.toHex(tx.toAtomicBEEF())
    }
    return { draft, host, release, fund }
  }
  function observe(key: Key, point: string) {
    const r = { at: now(), passport: point, spendable: point }
    writer.observe(key, point, { a: r, b: r })
  }
  async function prepare(name: Name, body: Body) {
    const { draft, release } = await build(name, body)
    const { key } = writer.reserve(draft)
    if (body.previous) {
      if (services) await services.observe(writer, key, body.previous, now)
      else observe(key, body.previous)
    }
    await writer.sign(key, release)
    return key
  }
  function recognise(name: Name, key: Key) {
    const entry = writer.restore(key)
    check(writer.status(key).admitted, 'unobserved-deployment')
    if (entry.op === 'ISSUE') {
      const trust = pin(name)
      trust.assetId = entry.signed!.assetId
      trust.destinations = { [trust.issuer]: address(name, trust.assetId).script }
    }
  }
  function deliver(name: Name, key: Key) {
    check(!services, 'use-configured-providers')
    publish(writer, key)
    recognise(name, key)
  }
  async function send(name: Name, key: Key) {
    if (!services) return deliver(name, key)
    await services.publish(writer, key)
    recognise(name, key)
  }
  async function issue(name: Name, minute: number) {
    await send(name, await prepare(name, action(name, minute, 'ISSUE')))
  }
  function transformation(approval: Approval) {
    const { plan } = approval
    const digest = commitment(approval)
    const names = (entries: { passportId: string }[]) => entries.map(s => s.passportId.split('/').at(-1) as Name)
    const inputs = names(plan.sources), outputs = names(plan.outputs)
    const holds = () => inputs.map(n => endpoint(tip(n)))
    async function hold(name: Name, minute: number) {
      const event = allocationEvent({ role: 'reserve', digest })
      await send(name, await prepare(name, action(name, minute, 'UPDATE', event)))
    }
    const child = (name: Name, minute: number) =>
      action(name, minute, 'ISSUE', allocationEvent({ role: 'produce', digest, sources: holds() }))
    async function produce(name: Name, minute: number) {
      const key = await prepare(name, child(name, minute))
      await send(name, key)
      return key
    }
    async function confirm(measured: number, minute: number) {
      tick(minute)
      const result: Confirmation = { format: RESULT, approval: digest, measuredAt: at(measured), confirmedAt: now(),
        holds: holds(), issues: outputs.map(n => endpoint(tip(n))) }
      const receipt = { result, signatures: await endorse(plan, result) }
      writer.retainAllocation(receipt)
      return receipt
    }
    async function close(name: Name, minute: number, receipt: Receipt) {
      const retain = plan.sources.find(s => s.passportId === id(name))!.remainingGrams > 0
      const event = allocationEvent({
        role: retain ? 'retain' : 'consume', digest, target: tip(name).recordId, result: commitment(receipt),
        outputs: receipt.result.issues,
      })
      return prepare(name, action(name, minute, retain ? 'UPDATE' : 'RETIRE', event))
    }
    return { hold, produce, child, confirm, close, digest }
  }
  return { reader, get writer() { return writer }, view, history, pin, tip, plan, authorise, build, action, prepare, deliver, recognise,
    observe, issue, transformation, signatures, fundingCalls, file: box.file, close, reopen, dispose, tick, endorse, send, now }
}
