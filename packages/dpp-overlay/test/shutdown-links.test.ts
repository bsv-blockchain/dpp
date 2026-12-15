import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { Beef, MerklePath, ProtoWallet, Transaction, Utils } from '@bsv/sdk'
import { RETIRED_PROFILE_IDS, profileContinuityRoute } from '@bsv/dpp-profiles'
import { inspectChain, type DppStateDataV2 } from '@bsv/dpp-protocol'
import {
  profileBacklink, profileEndorsement, resolveIndexedProfileSuccessor, resolveProfileSuccessor,
  type ProfileSuccessorEvidence, type ProfileSuccessorTrust,
} from '../src/profileSuccessor.js'
import { DppTopicManager } from '../src/tmDpp.js'
import { SERVER_ID, atomicOver, eventTx, genesisTx, makerPriv, ownerPriv } from './helpers.js'
import { K2, STRANGER, pub } from './policy-fixture.js'
import { linkFixtures } from './shutdown/continuity.js'

const { asOutpoint, newIssuer, reference, sectorPayloads, separateIssue, write } = linkFixtures
const cases = ['battery@2', 'battery@3', 'battery@4', 'textile@1', 'textile@2', 'textile@3', 'textile@4']
const holder = new ProtoWallet(ownerPriv)
const sourceWindow = { validFrom: '2026-01-01T00:00:00Z', validUntil: '2027-01-01T00:00:00Z' }
const newWindow = { validFrom: '2036-06-02T11:00:00Z', validUntil: '2036-06-10T00:00:00Z' }
type Validator = Awaited<ReturnType<typeof sectorPayloads>>['validate']
const archiveProof = (tx: Transaction) => Buffer.from(tx.toBEEF()).toString('base64')

// The one-hop link reader can establish the replacement ISSUE only. Inspect later spends separately.
async function retirement(issue: Transaction, profile: string, validate: Validator) {
  const { state, outpoint } = reference(issue)
  const update: DppStateDataV2 = {
    version: '2', op: 'UPDATE', passportId: state.passportId, timestamp: '2036-06-03T11:00:00Z',
    actorIdentityKey: pub(newIssuer), ownerIdentityKey: pub(newIssuer), actorKeyId: 'successor',
    payloadPublic: state.payloadPublic, payloadOwnerHash: '', eventData: '',
    previousTxid: outpoint.txid, previousOutputIndex: outpoint.outputIndex, lineageGenesis: outpoint,
    controlLinkage: '', authorisationCommitment: '',
  }
  const updated = await write(update, newIssuer, issue)
  const retired = await write({
    ...update, op: 'RETIRE', timestamp: '2036-06-04T11:00:00Z', previousTxid: updated.id('hex'),
    eventData: '{"reason":"end of record"}',
  }, newIssuer, updated)
  const history = [issue, updated, retired]
  const options = { serverIdentityKey: pub(K2), chainTracker: 'scripts only' as const }
  const checked = await inspectChain(history, options)
  assert.equal(checked.complete, true)
  assert.deepEqual(checked.states.map(s => s.state.op), ['ISSUE', 'UPDATE', 'RETIRE'])
  assert.deepEqual(checked.states.map(s => s.controlValid), [null, true, true])
  for (const { state: current } of checked.states) {
    assert.equal(current.payloadPublic, state.payloadPublic)
    const verdict = await validate({ profile, profileVersion: 2, passportId: current.passportId, payloadPublic: current.payloadPublic })
    assert.equal(verdict.status, 'pass')
  }

  const after = await write({
    ...update, timestamp: '2036-06-05T11:00:00Z', previousTxid: retired.id('hex'),
  }, newIssuer, retired)
  assert(await after.verify('scripts only'))
  const refused = await inspectChain([...history, after], options)
  assert.equal(refused.failure?.kind, 'linkage')
  assert.match(refused.failure!.message, /no state may follow RETIRE/)
  for (const operation of [after, issue]) {
    assert.deepEqual(profileContinuityRoute(reference(retired).state, reference(operation).state),
      { route: 'refuse', reason: 'lineage-retired' })
  }
  const overlay = new DppTopicManager(pub(K2))
  const beef = new Beef()
  const admitted = []
  for (const [i, tx] of [...history, after].entries()) {
    const copy = Transaction.fromHex(tx.toHex())
    copy.merklePath = MerklePath.fromCoinbaseTxidAndHeight(copy.id('hex'), 860_000 + i)
    beef.mergeTransaction(copy)
    const result = await overlay.identifyAdmissibleOutputs(atomicOver(beef, copy.id('hex')), i ? [0] : [])
    admitted.push(result.outputsToAdmit)
    if (tx === after) assert.deepEqual(result.coinsToRetain, [0])
  }
  assert.deepEqual(admitted, [[0], [0], [0], []])
  const reason = overlay.refusalFor(after.id('hex'))
  assert.equal(reason, 'lineage-retired')
  return { proofs: [...history, after].map(archiveProof), history: history.map(asOutpoint),
    schema: 'pass', attempted: asOutpoint(after), scriptValid: true,
    recognised: false, admission: admitted, overlay: reason, inclusion: 'unchecked' }
}

async function exercise(edition: string, fixtures: Awaited<ReturnType<typeof sectorPayloads>>) {
  const { validate, payloads } = fixtures
  const [sector, version] = edition.split('@')
  const profile = 'eu-' + sector
  const targetEdition = profile + '@2'
  const payload = payloads.get(targetEdition)!
  const { product, profile_binding_sha256: binding } = JSON.parse(payload)
  const passportId: string = product.id
  const original = passportId.replace('https://replacement.example/', 'https://source.example/')
  assert.notEqual(passportId, original)
  // Simulated old records preserve the signed declaration. Their schema stays unsupported.
  const archived = JSON.stringify({ profile: sector, profile_version: Number(version), serial: product['schema:serialNumber'] })
  const fields = { passportId: original, payloadPublic: archived, payloadOwnerHash: '' }
  const opening = await genesisTx(fields)
  const last = await eventTx(opening.tx, { ...fields, op: 'RECYCLED', eventData: '{"process":"recycling"}' })
  assert(await last.tx.verify('scripts only'))
  const history = [opening.tx.toHex(), last.tx.toHex()]
  const source = { passportId: original, genesis: asOutpoint(opening.tx), tip: asOutpoint(last.tx) }
  const trust: ProfileSuccessorTrust = {
    network: 'test', source, originalIssuer: pub(makerPriv), sourceSigner: pub(ownerPriv), sourcePublisher: SERVER_ID,
    replacementIssuer: pub(newIssuer), replacementPublisher: pub(K2),
    windows: { originalIssuer: sourceWindow, sourcePublisher: sourceWindow,
      replacementIssuer: newWindow, replacementPublisher: newWindow },
  }
  const backlink = profileBacklink(trust)
  const issue = await separateIssue(payload, newIssuer, backlink, passportId)
  const successor = { passportId, genesis: asOutpoint(issue) }
  const pinned = { ...trust, successor }
  const endorse = async (tx: Transaction, signer = holder): Promise<ProfileSuccessorEvidence> => {
    const { signature } = await signer.createSignature(profileEndorsement(trust, { passportId, genesis: asOutpoint(tx) }))
    return { history: [...history], issue: tx.toHex(), signature: Utils.toHex(signature) }
  }
  const candidate = await endorse(issue)
  const archive = new Map([original, passportId].map(label => [label, JSON.stringify([candidate])]))
  const lookup = (label: string) => JSON.parse(archive.get(label) ?? '[]') as ProfileSuccessorEvidence[]
  const validations: string[] = []
  const positive = (label: string, pins: ProfileSuccessorTrust) => resolveIndexedProfileSuccessor(label, lookup, pins, async data => {
    assert.equal(data.passportId, passportId)
    assert.equal(data.payloadPublic, payload)
    const result = await validate(data)
    validations.push(result.status)
    return result
  })
  const forward = await positive(original, trust)
  const selected = await positive(original, pinned)
  const reverse = await positive(passportId, pinned)
  assert.deepEqual(validations, ['pass', 'pass', 'pass'])
  assert.deepEqual(forward, { status: 'linked', source, successor, from: edition, to: targetEdition,
    sourceSpends: 1, freshness: 'unknown', inclusion: 'unchecked', protectedAccess: 'unchecked' })
  assert.deepEqual(reverse, forward)
  assert.deepEqual(selected, forward)

  // Re-sign negative targets so a broken signature cannot hide a missing backlink or an invalid payload.
  const noBacklink = await endorse(await separateIssue(payload, newIssuer, '', passportId))
  const unsupported = JSON.stringify({ ...JSON.parse(payload), undeclared: true })
  const changed = await endorse(await separateIssue(unsupported, newIssuer, backlink, passportId))
  const falseForward = await endorse(issue, new ProtoWallet(STRANGER))
  // Losing one index entry must be visible even when the other copy is fully signed.
  const lookupFailures = []
  for (const label of [original, passportId]) {
    const outcomes = []
    for (const [entries, reason] of [[[], 'unresolved'], [[changed], 'ambiguous'], [[candidate, changed], 'ambiguous']] as const) {
      const observed = await resolveIndexedProfileSuccessor(label, key => key === label ? lookup(key) : entries, pinned, validate)
      assert.deepEqual(observed, { status: 'refused', reason })
      outcomes.push(observed.reason)
    }
    lookupFailures.push({ label, outcomes })
  }
  const invalid = await validate({ profile, profileVersion: 2, passportId, payloadPublic: unsupported })
  assert.equal(invalid.status, 'fail')
  const refused: Record<string, string[]> = {}
  const challenge = async (name: string, reason: string, entries: ProfileSuccessorEvidence[], pins = pinned) => {
    refused[name] = []
    for (const label of [original, passportId]) {
      const observed = await resolveProfileSuccessor(label, entries, pins, validate)
      assert.deepEqual(observed, { status: 'refused', reason }, JSON.stringify({ edition, label, name, observed }))
      refused[name].push(reason)
    }
  }
  const changedPins = (entry: ProfileSuccessorEvidence) => ({
    ...trust, successor: { passportId, genesis: asOutpoint(Transaction.fromHex(entry.issue)) },
  })
  await challenge('missingIndex', 'unresolved', [])
  await challenge('competing', 'ambiguous', [candidate, changed])
  await challenge('missingGenesis', 'invalid-history', [{ ...candidate, history: history.slice(1) }])
  await challenge('missingTip', 'invalid-history', [{ ...candidate, history: history.slice(0, 1) }])
  await challenge('missingForward', 'invalid-forward-link', [{ ...candidate, signature: '' }])
  await challenge('unauthorisedSignature', 'invalid-forward-link', [falseForward])
  await challenge('missingBacklink', 'invalid-backlink', [noBacklink], changedPins(noBacklink))
  await challenge('invalidPayload', 'invalid-target', [changed], changedPins(changed))
  await challenge('stalePin', 'invalid-forward-link', [candidate], changedPins(changed))
  await challenge('wrongOriginalIssuer', 'unauthorised-source', [candidate], { ...pinned, originalIssuer: pub(STRANGER) })
  await challenge('wrongHolder', 'unauthorised-source', [candidate], { ...pinned, sourceSigner: pub(STRANGER) })
  await challenge('wrongSourcePublisher', 'invalid-history', [candidate], { ...pinned, sourcePublisher: pub(STRANGER) })
  await challenge('wrongIssuer', 'invalid-issue', [candidate], { ...pinned, replacementIssuer: pub(STRANGER) })
  await challenge('wrongPublisher', 'invalid-issue', [candidate], { ...pinned, replacementPublisher: pub(STRANGER) })
  await challenge('expiredMandate', 'missing-authority', [candidate],
    { ...pinned, windows: { ...trust.windows!, replacementIssuer: sourceWindow } })
  const unpinned = await resolveIndexedProfileSuccessor(passportId, lookup, trust, validate)
  assert.deepEqual(unpinned, { status: 'refused', reason: 'wrong-label' })
  assert.deepEqual(history, [opening.tx.toHex(), last.tx.toHex()])
  const terminal = await retirement(issue, profile, validate)
  return { candidate, proofs: [opening.tx, last.tx].map(archiveProof), lookupFailures,
    edition, binding, trust: pinned, forward, selected, reverse, validations, unpinned, refused, terminal }
}

test('both labels require reciprocal evidence for each withdrawn edition', async () => {
  assert.deepEqual([...RETIRED_PROFILE_IDS].sort(), cases)
  const fixtures = await sectorPayloads()
  const rows = []
  for (const edition of cases) rows.push(await exercise(edition, fixtures))
  if (process.env.npm_lifecycle_event === 'test:shutdown' || process.env.DPP_SHUTDOWN_LINKS_REPORT) {
    const report = process.env.DPP_SHUTDOWN_LINKS_REPORT || join(mkdtempSync(join(tmpdir(), 'dpp-links-')), 'links.json')
    writeFileSync(report, JSON.stringify({ format: 'dpp-shutdown-links@1', rows }, null, 2) + '\n',
      { mode: 0o600, flag: 'wx' })
    console.log('Local profile link examples saved to', report)
  }
}, 120_000)
