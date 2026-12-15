import assert from 'node:assert/strict'
import { beforeAll, test } from 'vitest'
import { ProtoWallet, Signature, Utils } from '@bsv/sdk'
import { inspectChain } from '@bsv/dpp-protocol'
import {
  profileBacklink, profileEndorsement, resolveIndexedProfileSuccessor, resolveProfileSuccessor,
  type ProfileSuccessorEvidence, type ProfileSuccessorTrust,
} from '../src/profileSuccessor.js'
import { SERVER_ID, eventTx, genesisTx, makerPriv, ownerPriv } from './helpers.js'
import { K2, pub } from './policy-fixture.js'
import { linkFixtures } from './shutdown/continuity.js'

const { asOutpoint, newIssuer, reference, sectorPayloads, separateIssue, write } = linkFixtures
const original = 'https://source.example/01/09521000000018/21/BATT-0001'
const replacement = 'https://replacement.example/01/09521000000018/21/BATT-0001'
const holder = new ProtoWallet(ownerPriv)

async function archive() {
  const { payloadPublic, validate } = await sectorPayloads()
  const fields = { passportId: original, payloadOwnerHash: '',
    payloadPublic: JSON.stringify({ profile: 'battery', profile_version: 4, serial: 'BATT-0001' }) }
  const opening = await genesisTx(fields)
  const last = await eventTx(opening.tx, { ...fields, op: 'RECYCLED', eventData: '{"process":"recycling"}' })
  const history = [opening.tx.toHex(), last.tx.toHex()]
  const trust: ProfileSuccessorTrust = {
    network: 'test', source: { passportId: original, genesis: asOutpoint(opening.tx), tip: asOutpoint(last.tx) },
    originalIssuer: pub(makerPriv), sourceSigner: pub(ownerPriv), sourcePublisher: SERVER_ID,
    replacementIssuer: pub(newIssuer), replacementPublisher: pub(K2),
  }
  // Select a real endorsement whose first integer needs a positive sign byte.
  for (let i = 0; i < 32; i++) {
    const issue = await separateIssue(payloadPublic, newIssuer, profileBacklink(trust))
    const successor = { passportId: replacement, genesis: asOutpoint(issue) }
    const { signature } = await holder.createSignature(profileEndorsement(trust, successor))
    if (signature[4] !== 0) continue
    const entry = { history, issue: issue.toHex(), signature: Utils.toHex(signature) }
    return { trust, pinned: { ...trust, successor }, entry, validate, issue }
  }
  throw new Error('Missing sign-padded fixture')
}

let fixture: Awaited<ReturnType<typeof archive>>
beforeAll(async () => { fixture = await archive() }, 90_000)

test('both labels reject a non-canonical encoding of a genuine endorsement', async () => {
  const { entry, pinned, validate } = fixture
  const bytes = Utils.toArray(entry.signature, 'hex')
  bytes.splice(4, 1)
  bytes[1]--
  bytes[3]--
  assert.equal(Signature.fromDER(bytes).toDER('hex'), entry.signature)
  const altered = { ...entry, signature: Utils.toHex(bytes) }
  for (const label of [original, replacement]) {
    assert.equal((await resolveProfileSuccessor(label, [entry], pinned, validate)).status, 'linked')
    assert.deepEqual(await resolveProfileSuccessor(label, [altered], pinned, validate),
      { status: 'refused', reason: 'invalid-forward-link' })
  }
})

test('a candidate list must be an array', async () => {
  const { entry, pinned, validate } = fixture
  const fake = { 0: entry, length: 1 } as unknown as ProfileSuccessorEvidence[]
  assert.deepEqual(await resolveProfileSuccessor(replacement, fake, pinned, validate),
    { status: 'refused', reason: 'invalid-evidence' })
  const list = [entry] as unknown as () => ProfileSuccessorEvidence[]
  assert.deepEqual(await resolveIndexedProfileSuccessor(replacement, list, pinned, validate),
    { status: 'refused', reason: 'invalid-evidence' })
})

test('both scans require matching archives and validate the signed issue once', async () => {
  const { entry, trust, pinned, validate } = fixture
  const expected = await resolveProfileSuccessor(original, [entry], trust, validate)
  assert.equal(expected.status, 'linked')
  for (const [label, other, pins] of [[original, replacement, trust], [replacement, original, pinned]] as const) {
    const calls: string[] = []
    const result = await resolveIndexedProfileSuccessor(label, async key => {
      calls.push(key)
      return [structuredClone(entry)]
    }, pins, async request => {
      calls.push('validate')
      return validate(request)
    })
    assert.deepEqual(result, expected)
    assert.deepEqual(calls, [label, 'validate', other])
  }
})

test('reverse discovery checks the independent pins before consulting the index', async () => {
  const { entry, trust, pinned, validate } = fixture
  const calls: string[] = []
  const lookup = (key: string) => { calls.push(key); return [entry] }
  const missing = { ...pinned, successor: { passportId: replacement } } as ProfileSuccessorTrust
  assert.deepEqual(await resolveIndexedProfileSuccessor(replacement, lookup, trust, validate),
    { status: 'refused', reason: 'wrong-label' })
  assert.deepEqual(await resolveIndexedProfileSuccessor(replacement, lookup, missing, validate),
    { status: 'refused', reason: 'missing-authority' })
  const reused = { ...pinned, successor: { ...pinned.successor, genesis: pinned.source.tip } }
  assert.deepEqual(await resolveIndexedProfileSuccessor(replacement, lookup, reused, validate),
    { status: 'refused', reason: 'missing-authority' })
  const alien = replacement + '-other'
  const mismatch = { ...pinned, successor: { ...pinned.successor, passportId: alien } }
  assert.deepEqual(await resolveIndexedProfileSuccessor(alien, lookup, mismatch, validate),
    { status: 'refused', reason: 'wrong-product' })
  assert.deepEqual(calls, [])
})

test('a stale tip, stale pin or invalid signature stops before the second query', async () => {
  const { entry, pinned, validate } = fixture
  const staleSource = { ...pinned, source: { ...pinned.source, tip: pinned.source.genesis } }
  const staleTarget = { ...pinned, successor: { ...pinned.successor, genesis: 'a'.repeat(64) + ':0' } }
  for (const [pins, candidate, reason] of [
    [staleSource, entry, 'invalid-history'],
    [staleTarget, entry, 'invalid-forward-link'],
    [pinned, { ...entry, signature: '' }, 'invalid-forward-link'],
    [pinned, { ...entry, history: entry.history.slice(1) }, 'invalid-history'],
  ] as const) {
    for (const label of [original, replacement]) {
      const calls: string[] = []
      const result = await resolveIndexedProfileSuccessor(label, key => {
        calls.push(key)
        return [candidate]
      }, pins, validate)
      assert.deepEqual(result, { status: 'refused', reason })
      assert.deepEqual(calls, [label])
    }
  }
})

test('missing, unavailable, competing or mutated reciprocal copies fail closed', async () => {
  const { entry, pinned, validate } = fixture
  const alternate = await separateIssue(reference(fixture.issue).state.payloadPublic, newIssuer, profileBacklink(pinned))
  const { signature } = await holder.createSignature(profileEndorsement(pinned, { passportId: replacement, genesis: asOutpoint(alternate) }))
  const conflict = { ...entry, issue: alternate.toHex(), signature: Utils.toHex(signature) }
  assert.equal((await resolveProfileSuccessor(original, [conflict], fixture.trust, validate)).status, 'linked')
  for (const label of [original, replacement]) {
    for (const [other, reason] of [
      [[], 'unresolved'], [undefined, 'unresolved'], [[entry, conflict], 'ambiguous'], [[conflict], 'ambiguous'],
      [[{ ...entry, history: entry.history.slice(1) }], 'ambiguous'],
    ] as const) {
      const result = await resolveIndexedProfileSuccessor(label, key => {
        if (key === label) return [entry]
        if (!other) throw new Error('Archive unavailable')
        return other
      }, pinned, validate)
      assert.deepEqual(result, { status: 'refused', reason })
    }
  }
  const shared = structuredClone(entry)
  const result = await resolveIndexedProfileSuccessor(original, key => {
    if (key === replacement) shared.history[0] = '00'
    return [shared]
  }, pinned, validate)
  assert.deepEqual(result, { status: 'refused', reason: 'ambiguous' })
})

test('even a fresh pair of signed references cannot extend a terminal v2 source', async () => {
  const { issue, validate } = fixture
  const { state, outpoint } = reference(issue)
  const retired = await write({
    version: '2', op: 'RETIRE', timestamp: '2036-06-03T11:00:00Z', passportId: replacement,
    actorIdentityKey: pub(newIssuer), ownerIdentityKey: pub(newIssuer), actorKeyId: 'successor',
    payloadPublic: state.payloadPublic, payloadOwnerHash: '', eventData: '{"reason":"end of record"}',
    previousTxid: outpoint.txid, previousOutputIndex: outpoint.outputIndex, lineageGenesis: outpoint,
    controlLinkage: '', authorisationCommitment: '',
  }, newIssuer, issue)
  const history = [issue, retired]
  const checked = await inspectChain(history, { serverIdentityKey: pub(K2), chainTracker: 'scripts only' })
  assert(checked.complete)
  assert.equal(checked.states.at(-1)?.state.op, 'RETIRE')
  const trust: ProfileSuccessorTrust = {
    network: 'test', source: { passportId: replacement, genesis: asOutpoint(issue), tip: asOutpoint(retired) },
    originalIssuer: pub(newIssuer), sourceSigner: pub(newIssuer), sourcePublisher: pub(K2),
    replacementIssuer: pub(newIssuer), replacementPublisher: pub(K2),
  }
  const payload = state.payloadPublic.replaceAll(replacement, original)
  const after = await separateIssue(payload, newIssuer, profileBacklink(trust), original, '2036-06-04T11:00:00Z')
  const successor = { passportId: original, genesis: asOutpoint(after) }
  const { signature } = await new ProtoWallet(newIssuer).createSignature(profileEndorsement(trust, successor))
  const entry = { history: history.map(tx => tx.toHex()), issue: after.toHex(), signature: Utils.toHex(signature) }
  for (const label of [replacement, original]) {
    assert.deepEqual(await resolveIndexedProfileSuccessor(label, () => [entry], { ...trust, successor }, validate),
      { status: 'refused', reason: 'invalid-history' })
  }
})
