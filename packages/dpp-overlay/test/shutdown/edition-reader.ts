// Run once in a fresh process. stdin contains a single role's delivery, never the collector's expected history.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrivateKey, ProtoWallet, Transaction } from '@bsv/sdk'
import { findDppOutputs, ownerKeyFor, publisherKeysAt, verifyPolicyChain, type LatestStateObserver } from '@bsv/dpp-protocol'
import { profileContinuityRoute } from '@bsv/dpp-profiles'
import type { EvidencePackageEnvelope } from '../../src/evidenceExport.js'
import { newNode } from '../helpers.js'
import { byWallet, discover, fromBareKey } from './collection.js'
import { checkedAt, headers, holderWallet, installEditionTrust, passportId, trust, useFixtureHolder } from './lifecycle.js'
import { unpack, continueHistory, verify, type Materials } from './recovery.js'
import { ArchiveCheckError, profileDocuments, restore } from './retained.js'
import { requireArchive } from './held-edition.js'
import { editionDocuments, validateDeclared, validateEdition } from './edition-policy.js'

type Copy = { identifier: string; states?: string[]; anchor?: string; response?: EvidencePackageEnvelope; notes?: number[]; body?: string }
type Retention = Parameters<typeof restore>[0]
type Held = { classes: Record<string, string>; manifest: Omit<Retention, 'successor' | 'checkpoints'>; offeredReplica: string }
type Mandate = { checkpoints: Retention['checkpoints']; publisher?: string; identifier: string }
type Packet = {
  mode: 'wallet' | 'publicPackage' | 'replica' | 'identifier' | 'archive' | 'replacement'
  input: Copy | Held | { envelope: EvidencePackageEnvelope } | Record<string, never>
  roots?: Record<number, string>
  disposable?: string
  indexAvailable?: boolean
  migration?: string
  pins?: typeof trust
  mandate?: Mandate
  publisher?: string
  observedSpend?: string
  proposedHistory?: string[]
}
const chunks: Buffer[] = []
for await (const chunk of process.stdin) chunks.push(chunk)
const packet: Packet = JSON.parse(Buffer.concat(chunks).toString())
const { mode, input, roots = {} } = packet
const fields = Object.keys(input).sort()
const held = mode === 'archive' || mode === 'replacement'
const method = { sign: 0, decrypt: 0, fetch: 0 }
assert.equal(!!packet.disposable, held || mode === 'wallet')
if (packet.disposable) useFixtureHolder(PrivateKey.fromHex(packet.disposable))
const decrypt = ProtoWallet.prototype.decrypt
const sign = ProtoWallet.prototype.createSignature
let permitted = false
ProtoWallet.prototype.decrypt = async function (...args) {
  method.decrypt++
  assert(held)
  return decrypt.apply(this, args)
}
ProtoWallet.prototype.createSignature = async function (...args) {
  method.sign++
  assert(mode === 'replacement' && permitted)
  return sign.apply(this, args)
}
globalThis.fetch = async () => { method.fetch++; throw new Error('Network unavailable') }

const ids = (states: Transaction[]) => states.map(t => t.id('hex'))
const tracker = headers(roots)
const detail: Record<string, unknown> = {}
async function indexed(copy: Copy): Promise<Materials> {
  const { identifier, states, anchor, response, body, notes } = copy
  const index = states ? newNode(trust.publisherKeys[0], { managedAcceptance: true }, {
    quiet: true, anchorServices: trust.authority.anchoringServices,
  }) : undefined
  if (index) {
    index.engine.chainTracker = tracker
    for (const [topic, items] of [['tm_dpp', states!], ['tm_attestation', [anchor!]]] as const) {
      for (const item of items) {
        const result = await index.engine.submit({ beef: [...Buffer.from(item, 'base64')], topics: [topic] })
        assert.equal(result[topic].outputsToAdmit.length, 1)
      }
    }
  }
  const found = await discover(index, identifier)
  const fallback = await fromBareKey(index, new URL(identifier).pathname.slice(1))
  assert.deepEqual(ids(fallback.states), ids(found.states))
  if (response) {
    assert.equal(response.manifest.passportId, identifier)
    assert.deepEqual(ids(unpack(response).states), ids(found.states))
  }
  Object.assign(detail, found.discovery, { fallbackIds: ids(fallback.states), verifiedDownload: !!response })
  return { states: found.states, anchor: found.anchor, body, notes }
}

function authorisedPolicy(mandate: Mandate, offeredReplica: string) {
  if (mandate.identifier !== passportId) throw new Error('Conflicting origin')
  if (offeredReplica !== mandate.checkpoints.at(-1)?.policy.replica) throw new Error('Unapproved replica')
  const { chain, operatorIdentityKeys } = trust.publisherPolicy
  const next = [...chain, trust.extension]
  const verified = verifyPolicyChain(next, operatorIdentityKeys)
  if (!verified.ok || verified.failure || !publisherKeysAt(next, checkedAt, 'state-publisher').includes(trust.successor) ||
    publisherKeysAt(chain, checkedAt, 'state-publisher').includes(trust.successor)) throw new Error('Invalid publisher extension')
  if (mode === 'replacement' && (!packet.publisher || mandate.publisher !== trust.successor ||
      PrivateKey.fromHex(packet.publisher).toPublicKey().toString() !== trust.successor)) throw new Error('Missing publisher mandate')
}

async function authorised({ classes, manifest, offeredReplica }: Held): Promise<Materials> {
  const mandate = packet.mandate!
  authorisedPolicy(mandate, offeredReplica)
  const successor = mkdtempSync(join(tmpdir(), 'dpp-reopen-'))
  try {
    const { inventory } = manifest
    assert.equal(inventory.passportId, passportId)
    assert.equal(inventory.purpose, 'holder')
    assert.equal(Object.keys(inventory.required).length, 12)
    if (Object.keys(classes).sort().join() !== Object.keys(inventory.required).sort().join()) {
      throw new Error('Incomplete delivery')
    }
    for (const [name, data] of Object.entries(classes)) {
      assert.match(name, /^[a-z]+$/)
      writeFileSync(join(successor, name), Buffer.from(data, 'base64'), { flag: 'wx', mode: 0o600 })
    }
    const saved = await restore({ ...manifest, successor, checkpoints: mandate.checkpoints }, requireArchive, roots, [], async (envelope, documents) => {
      const { states } = unpack(envelope)
      assert.equal(envelope.manifest.passportId, passportId)
      assert.equal(envelope.manifest.completeness.snapshots[0].snapshotId, inventory.snapshot)
      // Fail closed on an untrusted header source before opening any protected material.
      for (const state of states) {
        if (!state.merklePath || !await state.merklePath.verify(state.id('hex'), tracker)) {
          throw new ArchiveCheckError('Untrusted state inclusion')
        }
      }
      const tip = findDppOutputs(states.at(-1)!)[0].state
      assert.deepEqual(documents, profileDocuments(editionDocuments(tip.payloadPublic)))
      if (await ownerKeyFor(passportId, holderWallet) !== tip.ownerIdentityKey) throw new ArchiveCheckError('Wrong holder')
    })
    const { acknowledged, continuity, inventorySha256, restoreMs, classes: count } = saved.retention
    assert(acknowledged && continuity.continuous)
    Object.assign(detail, { acknowledged, continuous: continuity.continuous, inventorySha256, restoreMs, classes: count,
      attachmentBinding: 'retention-inventory' })
    return { states: unpack(saved.envelope).states, anchor: Transaction.fromBEEF(saved.anchorBeef),
      body: saved.body, notes: saved.notes, ...saved.custody, reader: holderWallet }
  } finally {
    rmSync(successor, { recursive: true })
  }
}

async function read() {
  assert.equal(!!packet.publisher, mode === 'replacement')
  assert.equal(!!packet.mandate, held)
  if (packet.pins) installEditionTrust(packet.pins, packet.publisher ? PrivateKey.fromHex(packet.publisher) : undefined)
  let materials: Materials
  let id = passportId
  if (mode === 'wallet') {
    assert.deepEqual(fields, [])
    assert.equal(packet.roots, undefined)
    // Compare the actual pre-closure selector result with the same lookup on a fresh service.
    const found = await byWallet(packet.indexAvailable ? newNode() : undefined)
    detail.lookup = found.reason
    materials = { states: found.states, noIndependentId: true }
  } else if (mode === 'identifier' || mode === 'replica') {
    if (mode === 'replica') assert.deepEqual(fields, ['anchor', 'identifier', 'states'])
    id = (input as Copy).identifier
    materials = await indexed(input as Copy)
  } else if (mode === 'publicPackage') {
    assert.deepEqual(fields, ['envelope'])
    const envelope = (input as { envelope: EvidencePackageEnvelope }).envelope
    id = envelope.manifest.passportId
    materials = { states: unpack(envelope).states, noIndependentId: true }
  } else {
    assert(held)
    assert.deepEqual(fields, ['classes', 'manifest', 'offeredReplica'])
    materials = await authorised(input as Held)
  }

  const { states, receipts } = materials
  const { snapshotComplete: _ignored, ...report } = await verify({ ...materials, payloadValidator: validateDeclared }, tracker, [], [], id)
  const tip = states.length ? findDppOutputs(states.at(-1)!)[0].state : undefined
  const declaration = tip ? await validateEdition(id, tip.payloadPublic) : undefined
  if (mode === 'replacement' && tip) {
    // A verified snapshot is not an assurance of freshness. Reject known contrary observations
    // and a proposed prefix. In the absence of observations only an offline candidate is exercised.
    if (packet.proposedHistory && packet.proposedHistory.join() !== ids(states).join()) throw new Error('Incomplete proposed history')
    if (packet.observedSpend) {
      const observation: LatestStateObserver = { id: 'replica', kind: 'overlay-lookup',
        observe: async () => ({ result: 'spent', spendingTxid: packet.observedSpend }) }
      const previous = await verify({ states, receipts }, tracker, [], [observation], id)
      if (previous.freshness === 'superseded') throw new Error('Observed spent tip')
      throw new Error('Unexpected observer outcome')
    }
    const target = packet.migration ?? tip.payloadPublic
    const route = profileContinuityRoute(tip, { ...tip, op: 'UPDATE', payloadPublic: target })
    detail.route = route
    if (route.route === 'maintain' || route.route === 'migrate') {
      assert.equal(declaration?.status, 'pass')
      // Credential authority and token authority have separate policies. Unavailable external
      // credential status cannot authorise the token spend.
      const token = await verify({ states, receipts, payloadValidator: validateDeclared }, tracker, [], [], id)
      for (const check of ['actorSignatures', 'publisherSignatures', 'issuerAuthority', 'linkage', 'inclusion',
        'subjectBinding', 'schema', 'evidenceAvailability']) assert.equal(token.checks[check], 'pass', check)
      detail.tokenChecks = token.checks
      const targetEdition = await validateEdition(id, target)
      if (targetEdition.status !== 'pass') throw new Error('Invalid target')
      if (route.route === 'migrate' && JSON.parse(target).dataCarrier !== JSON.parse(tip.payloadPublic).dataCarrier) {
        throw new Error('Changed carrier')
      }
      detail.targetEdition = targetEdition
      permitted = true
      Object.assign(report, await continueHistory(states, holderWallet, tracker, receipts, target, validateDeclared))
      permitted = false
      if (report.continued) delete report.reason
    } else if (route.route === 'refuse') {
      report.reason = route.reason
    }
  }
  return { ids: ids(states), declaration, detail, report, attachmentPresent: !!materials.notes }
}

// A failed precondition is a result only when the calling test explicitly expects its exact reason.
let outcome
try {
  outcome = await read()
} catch (error) {
  outcome = { rejected: error instanceof Error ? error.message.slice(0, 120) : 'unknown' }
}
assert.equal(method.fetch, 0)
const rootHeights = Object.keys(roots).map(Number).sort((a, b) => a - b)
process.stdout.write(JSON.stringify({ pid: process.pid, rootHeights, fields, method, ...outcome }) + '\n')
