import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import {
  Beef, MerklePath, PrivateKey, ProtoWallet, PublicKey, Transaction, UnlockingScript, Utils, type WalletProtocol,
} from '@bsv/sdk'
import {
  buildLockingScript, canonicalJson, completeState, findDppOutputs, inspectChain, ownerBlobHash, verifyLifecycleClaim,
  verifyOwnerBlob, verifyPolicyChain, type DppStateData, type DppStateDataV2, type SignedLifecycleClaim,
} from '@bsv/dpp-protocol'
import {
  BUNDLED_BINDINGS, BUNDLED_BINDING_DIGESTS, RETIRED_PROFILE_IDS, authorisedPayloadValidator,
  createProfileRegistry, parseGs1DigitalLinkUri, prepareBoundPayload, profileContinuityRoute, profilePayloadValidator,
  registerBundledBindings, sameGs1Key,
} from '@bsv/dpp-profiles'
import { createValidationEngine } from '@bsv/dpp-profiles/validation-engine'
import {
  profileBacklink, profileEndorsement, resolveProfileSuccessor, type ProfileSuccessorTrust,
} from '../../src/profileSuccessor.js'
import { DppTopicManager } from '../../src/tmDpp.js'
import {
  SERVER_ID, atomicOver, eventTx, fundingTx, genesisTx, makerPriv, makerWallet, ownerPriv, unlockDppOutput,
} from '../helpers.js'
import { K1, K2, OPERATORS, policyChain, pub } from '../policy-fixture.js'
import { holderWallet } from './lifecycle.js'

const reference = (tx: Transaction) => {
  const outputs = findDppOutputs(tx)
  assert.equal(outputs.length, 1)
  return { state: outputs[0].state, outpoint: { txid: tx.id('hex'), outputIndex: outputs[0].outputIndex } }
}
const asText = (text: string) => Utils.toArray(text, 'utf8')
const notice = 'Demonstration passport. No such product exists.'
const native = { publisherPolicy: policyChain(), chainTracker: 'scripts only' as const }

/** Local spends under the record's direct key convention. The subject and publisher sign separately. */
async function write(data: DppStateData | DppStateDataV2, actor: PrivateKey, previous?: Transaction, funding = fundingTx()) {
  const state = await completeState(data, new ProtoWallet(actor), new ProtoWallet(K2))
  const tx = new Transaction()
  if (previous) tx.addInput({ sourceTransaction: previous, sourceOutputIndex: 0, unlockingScript: new UnlockingScript([]) })
  tx.addInput({ sourceTransaction: funding, sourceOutputIndex: 0, unlockingScript: new UnlockingScript([]) })
  tx.addOutput({ satoshis: 1, lockingScript: buildLockingScript(state, PublicKey.fromString(state.ownerIdentityKey)) })
  if (previous) tx.inputs[0].unlockingScript = unlockDppOutput(tx, 0, actor)
  assert.equal(await tx.verify('scripts only'), true)
  return tx
}

async function sameHistory(validate: ReturnType<typeof profilePayloadValidator>) {
  // A synthetic historical state, never submitted. Only the later UPDATE declares general@2.
  const identity = { notice, profile: 'general', dataCarrier: 'TAG-1' }
  const old = JSON.stringify({ ...identity, profile_version: 1 })
  const fresh = JSON.stringify({
    ...identity, profile_version: 2, name: 'Chair', category: 'Furniture', manufacturer: 'Test workshop',
    manufacturerContact: 'workshop@example.test', materials: [{ part: 'Seat', material: 'Timber' }], careNote: 'Keep dry',
  })
  const validateGeneral = (payloadPublic: string, profileVersion: number) => validate({ profile: 'general', profileVersion, payloadPublic })
  assert.equal((await validateGeneral(old, 1)).status, 'pass')
  assert.equal((await validateGeneral(old, 2)).status, 'fail')
  assert.equal((await validateGeneral(fresh, 2)).status, 'pass')
  const passportId = 'https://source.example/01/09521000000018/21/CHAIR-1'
  const permission = { protocolID: [2, 'dpp owner data v1'] as WalletProtocol, keyID: passportId }
  const plaintext = asText('Restricted service record')
  const { ciphertext } = await makerWallet.encrypt({ ...permission, counterparty: 'self', plaintext })
  const original = await genesisTx({
    passportId, timestamp: '2026-05-01T11:00:00Z', payloadPublic: old,
    payloadOwnerHash: ownerBlobHash(ciphertext), ownerIdentityKey: pub(makerPriv),
  }, new ProtoWallet(K1))
  const saved = original.tx.toHex()
  const genesis = reference(original.tx).outpoint
  const update: DppStateDataV2 = {
    version: '2', op: 'UPDATE', passportId, timestamp: '2026-08-01T11:00:00Z',
    actorIdentityKey: pub(makerPriv), ownerIdentityKey: original.state.ownerIdentityKey, actorKeyId: 'maker',
    payloadPublic: fresh, payloadOwnerHash: original.state.payloadOwnerHash, eventData: JSON.stringify({ source: genesis }),
    previousTxid: genesis.txid, previousOutputIndex: genesis.outputIndex, lineageGenesis: genesis,
    controlLinkage: '', authorisationCommitment: '',
  }
  const migrated = await write(update, makerPriv, original.tx)
  const route = profileContinuityRoute(original.state, reference(migrated).state)
  assert.equal(route.route, 'migrate')
  assert.equal(original.tx.toHex(), saved)
  assert(verifyOwnerBlob(ciphertext, reference(migrated).state.payloadOwnerHash))
  assert.deepEqual((await makerWallet.decrypt({ ...permission, counterparty: 'self', ciphertext })).plaintext, plaintext)

  // A transfer is a later spend. Only its intended recipient can open the newly encrypted copy.
  const delivery = await makerWallet.encrypt({ ...permission, counterparty: pub(ownerPriv), plaintext })
  const transfer: DppStateDataV2 = {
    ...update, op: 'TRANSFER', timestamp: '2026-08-02T11:00:00Z', previousTxid: migrated.id('hex'),
    ownerIdentityKey: pub(ownerPriv), payloadOwnerHash: ownerBlobHash(delivery.ciphertext), eventData: '',
  }
  const handed = await write(transfer, makerPriv, migrated)
  assert(verifyOwnerBlob(delivery.ciphertext, reference(handed).state.payloadOwnerHash))
  assert.deepEqual((await new ProtoWallet(ownerPriv).decrypt({
    ...permission, counterparty: pub(makerPriv), ciphertext: delivery.ciphertext,
  })).plaintext, plaintext)
  const retire: DppStateDataV2 = {
    ...transfer, op: 'RETIRE', timestamp: '2026-08-03T11:00:00Z', previousTxid: handed.id('hex'),
    actorIdentityKey: pub(ownerPriv), actorKeyId: 'holder', eventData: '{"reason":"end of record"}',
  }
  const retired = await write(retire, ownerPriv, handed)
  const history = [original.tx, migrated, handed, retired]
  const inspection = await inspectChain(history, native)
  assert.equal(inspection.complete, true, inspection.failure?.message ?? 'history incomplete')
  assert.deepEqual(inspection.states.map(s => s.controlValid), [null, true, true, true])
  assert.deepEqual(inspection.states.map(s => s.state.passportId), history.map(() => passportId))
  assert.equal(profileContinuityRoute(reference(migrated).state, reference(handed).state).route, 'maintain')
  assert.equal(profileContinuityRoute(reference(handed).state, reference(retired).state).route, 'maintain')

  const manager = new DppTopicManager('', { publisherPolicy: native.publisherPolicy })
  const beef = new Beef()
  const packet = (base: Beef, tx: Transaction, index: number) => {
    const copy = Transaction.fromHex(tx.toHex())
    copy.merklePath = MerklePath.fromCoinbaseTxidAndHeight(copy.id('hex'), 830_000 + index)
    base.mergeTransaction(copy)
    return atomicOver(base, copy.id('hex'))
  }
  for (const [index, tx] of history.entries()) {
    const admitted = await manager.identifyAdmissibleOutputs(packet(beef, tx, index), index === 0 ? [] : [0])
    assert.deepEqual(admitted.outputsToAdmit, [0])
  }

  // Each attempt spends the same terminal output and funding coin in isolation.
  const funding = fundingTx()
  const next = { ...retire, timestamp: '2026-08-04T11:00:00Z', previousTxid: retired.id('hex'), eventData: '' }
  const attempts: (DppStateData | DppStateDataV2)[] = [
    { ...next, op: 'UPDATE' },
    { ...next, op: 'TRANSFER', ownerIdentityKey: pub(makerPriv) },
    { ...next, op: 'RETIRE', eventData: retire.eventData },
    { ...next, op: 'ISSUE', previousTxid: '', previousOutputIndex: null, lineageGenesis: null },
    { op: 'REPAIRED', passportId, timestamp: next.timestamp, previousTxid: next.previousTxid,
      actorIdentityKey: pub(ownerPriv), ownerIdentityKey: pub(ownerPriv), actorKeyId: 'holder',
      payloadPublic: fresh, payloadOwnerHash: retire.payloadOwnerHash, eventData: '{"repair":"seat"}' },
  ]
  const blocked = []
  for (const data of attempts) {
    const later = await write(data, ownerPriv, retired, funding)
    const refused = await inspectChain([...history, later], native)
    assert.equal(refused.failure?.kind, 'linkage')
    assert.equal(refused.failure.index, history.length)
    assert.equal(refused.states.at(-1)?.userSignatureValid, true)
    assert.equal(refused.states.at(-1)?.serverSignatureValid, true)
    assert.deepEqual(profileContinuityRoute(reference(retired).state, reference(later).state),
      { route: 'refuse', reason: 'lineage-retired' })
    const bytes = packet(beef.clone(), later, history.length)
    const admission = await manager.identifyAdmissibleOutputs(bytes, [0])
    assert.deepEqual(admission, { outputsToAdmit: [], coinsToRetain: [0] })
    const overlay = manager.refusalFor(later.id('hex'))
    const reason = data.op === 'ISSUE' ? 'genesis-spends-passport-output' :
      data.op === 'REPAIRED' ? 'version-transition-invalid' : 'lineage-retired'
    assert.equal(overlay, reason)
    await assert.rejects(manager.identifyAdmissibleOutputs(bytes, [0], undefined, 'current-tx'),
      { message: 'DPP admission refused: ' + reason })
    blocked.push({ op: data.op, scriptValid: true, recognised: refused.complete, overlay })
  }
  const { scriptValid, recognised, overlay } = blocked[0]
  return {
    transition: { ...route, passportId, genesis, operations: inspection.states.map(s => s.op),
      originalBytesPreserved: original.tx.toHex() === saved, ownerTier: 'retained-then-reencrypted', inclusion: 'pending' },
    terminal: { scriptValid, recognised, overlay, blocked },
  }
}

interface HistoricalState { rawTx: string; claim: SignedLifecycleClaim }
interface SuccessorEvidence {
  history: HistoricalState[]
  ownerBlob?: number[]
  issue: Transaction
  forward?: number[]
}

// Pins from the archived demonstration. Neither the scanned host nor a candidate supplies trust roots.
const originalId = 'https://dpp.bsvb.net/01/09521000000018/21/BATT-0001'
const replacementId = 'https://replacement.example/01/09521000000018/21/BATT-0001'
const newIssuer = PrivateKey.fromHex('88'.repeat(32))
const authority = {
  originalIssuer: pub(makerPriv),
  sourceSigner: '032c0b7cf95324a07d05398b240174dc0c2be444d96b159aa6c7f7b1e668680991',
  replacementIssuer: pub(newIssuer),
}
const predecessor = {
  passportId: originalId,
  genesis: '8b62f89ce02185d7505248c3ab9ec8151757bc23c406e0abe1948f87a2650015:0',
  tip: '957497021da4900a355c0d8f405a2b032e809fd461b9e2446fd0fa1f0db7afd2:0',
}
const asOutpoint = (tx: Transaction) => {
  const { txid, outputIndex } = reference(tx).outpoint
  return txid + ':' + outputIndex
}

// An exercise-specific endorsement, outside the record and native claim formats.
// The two outpoints commit to the exact signed payloads and the destination issuer.
function endorsement(issue: Transaction) {
  return {
    protocolID: [1, 'dpp continuity test'] as WalletProtocol, keyID: originalId,
    data: asText(JSON.stringify(['forward', predecessor, reference(issue).state.passportId, asOutpoint(issue)])),
  }
}

async function separateIssue(payloadPublic: string, actor = newIssuer, eventData = JSON.stringify({ predecessor }),
  passportId = replacementId, timestamp = '2036-06-02T11:00:00Z') {
  return write({
    version: '2', op: 'ISSUE', timestamp, passportId,
    actorIdentityKey: pub(actor), ownerIdentityKey: pub(actor), actorKeyId: 'successor', payloadPublic,
    payloadOwnerHash: '', eventData, previousTxid: '', previousOutputIndex: null, lineageGenesis: null,
    controlLinkage: '', authorisationCommitment: '',
  }, actor)
}

async function forwardTo(issue: Transaction, signer = holderWallet) {
  const { signature } = await signer.createSignature({ ...endorsement(issue), counterparty: 'anyone' })
  return signature
}

/** Resolve one archived hop. A resolver entry only locates evidence. Both directions must authenticate. */
async function resolveFromLabel(label: string, index: Map<string, SuccessorEvidence[]>, validate: ReturnType<typeof authorisedPayloadValidator>) {
  const candidates = index.get(label)
  if (!candidates?.length) return 'unresolved'
  if (candidates.length !== 1) return 'ambiguous'
  const { history, forward, ownerBlob } = candidates[0]
  const issue = Transaction.fromHex(candidates[0].issue.toHex())
  const source = history.map(entry => Transaction.fromHex(entry.rawTx))
  if (!source.length || asOutpoint(source[0]) !== predecessor.genesis || asOutpoint(source.at(-1)!) !== predecessor.tip) return 'incomplete-history'
  const checked = await inspectChain(source, { serverIdentityKey: SERVER_ID, chainTracker: 'scripts only' })
  if (!checked.complete || checked.states[0].state.actorIdentityKey !== authority.originalIssuer) return 'invalid-history'
  const tip = checked.states.at(-1)!.state
  if (tip.passportId !== label) return 'wrong-label'
  if (tip.ownerIdentityKey !== authority.sourceSigner) return 'unauthorised-source'
  for (const [i, entry] of history.entries()) {
    if (verifyLifecycleClaim(entry.claim, { passportId: label, recordId: asOutpoint(source[i]) }).signature !== 'verified') return 'invalid-claim'
    if (!ownerBlob || !verifyOwnerBlob(ownerBlob, checked.states[i].state.payloadOwnerHash)) return 'private-evidence-unavailable'
  }
  const target = await inspectChain([issue], native)
  if (!target.complete) return 'invalid-issue'
  const next = target.states[0].state
  if (next.actorIdentityKey !== authority.replacementIssuer) return 'unauthorised-issuer'
  if (issue.inputs.some(input => checked.states.some(s =>
    input.sourceTXID === s.txid && input.sourceOutputIndex === s.outputIndex))) return 'spends-original'
  if (profileContinuityRoute(tip, next).route !== 'linked-issue') return 'unsupported-transition'
  const from = parseGs1DigitalLinkUri(label)
  const to = parseGs1DigitalLinkUri(next.passportId)
  if (from.kind !== 'uncompressed' || to.kind !== 'uncompressed' || !sameGs1Key(from, to)) return 'wrong-product'
  if (next.eventData !== JSON.stringify({ predecessor })) return 'invalid-backlink'
  if (!forward) return 'missing-forward-link'
  // The archived v1 owner key is a direct identity key. A derived key needs its own authority proof.
  try {
    await new ProtoWallet('anyone').verifySignature({ ...endorsement(issue), counterparty: tip.ownerIdentityKey, signature: forward })
  } catch { return 'invalid-forward-link' }
  const result = await validate({ profile: 'eu-battery', profileVersion: 2, passportId: next.passportId, payloadPublic: next.payloadPublic })
  if (result.status !== 'pass') return 'invalid-target'
  return next.passportId
}

/** Fresh synthetic product facts for each sector, validated against the pinned bindings without a resolver. */
async function sectorPayloads() {
  const registry = createProfileRegistry({ trustedBindingDigests: BUNDLED_BINDING_DIGESTS })
  for (const registration of await registerBundledBindings(registry)) assert(registration.ok)
  const engines = await createValidationEngine()
  const editions: Record<string, string> = {}
  const payloads = new Map<string, string>()
  for (const binding of BUNDLED_BINDINGS) {
    const [id, version] = binding.profile.split('@')
    const battery = id === 'eu-battery'
    const passportId = battery ? replacementId : 'https://replacement.example/01/09521234003007/21/AUR-2026-000001'
    const sector = battery ? 'battery' : 'textile'
    const product = {
      '@context': ['https://ref.openepcis.org/extensions/common/core/dpp-core-context.jsonld',
        'https://ref.openepcis.org/extensions/eu/' + sector + '/' + sector + '-context.jsonld'],
      type: battery ? ['gs1:Product', 'eubat:Battery'] : ['gs1:Clothing', 'eutex:TextileApparel'],
      id: passportId, 'oec:granularityLevel': 'item', 'oec:passportStatus': 'archived',
      'gs1:gtin': battery ? '09521000000018' : '09521234003007',
      'schema:serialNumber': battery ? 'BATT-0001' : 'AUR-2026-000001',
      ...(battery ? {
        'gs1:hasSerialNumber': 'BATT-0001', 'oec:lastUpdated': '2036-06-02T11:00:00Z',
        'oec:hasReportingGranularity': { id: 'oec:ItemLevel' }, 'schema:schemaVersion': '1.3',
        'eubat:batteryModelIdentifier': 'DEMO-IND-48V-100',
      } : {}),
    }
    const prepared = await prepareBoundPayload({ registry, engines, profile: id, profileVersion: Number(version), product, passportId, notice })
    assert(prepared.ok, JSON.stringify(prepared))
    assert.equal(prepared.restrictedProduct, undefined)
    payloads.set(binding.profile, prepared.payloadPublic)
    const state = { version: '2' as const, op: 'UPDATE', passportId, ownerIdentityKey: pub(newIssuer), payloadOwnerHash: '', payloadPublic: prepared.payloadPublic }
    const route = profileContinuityRoute(state, state)
    assert.equal(route.route, 'maintain')
    editions[binding.profile] = route.route
    if (version === '2') {
      const old = { ...state, payloadPublic: payloads.get(id + '@1')! }
      assert.equal(profileContinuityRoute(old, state).route, 'refuse')
    }
  }
  for (const edition of RETIRED_PROFILE_IDS) {
    const [profile, version] = edition.split('@')
    const refused = await prepareBoundPayload({ registry, engines, profile, profileVersion: Number(version), product: {}, passportId: originalId })
    assert(!refused.ok && refused.code === 'profile-retired')
    editions[edition] = refused.code
  }
  return { editions, payloads, payloadPublic: payloads.get('eu-battery@2')!, validate: authorisedPayloadValidator({ registry, engines }) }
}

// Share the local synthetic transaction builders with the per-edition link tests.
export const linkFixtures = { asOutpoint, newIssuer, reference, sectorPayloads, separateIssue, write }

/** The frozen battery example lacks usable input signatures. Use another, fully spent test history. */
async function portableLink(history: HistoricalState[], payload: string, validate: ReturnType<typeof authorisedPayloadValidator>) {
  const prior = reference(Transaction.fromHex(history[0].rawTx)).state.payloadPublic
  const protocolID: WalletProtocol = [2, 'dpp owner data v1']
  const holder = new ProtoWallet(ownerPriv)
  const plaintext = asText('Restricted legacy product record')
  const { ciphertext } = await holder.encrypt({ protocolID, keyID: originalId, counterparty: 'self', plaintext })
  const fields = { passportId: originalId, payloadPublic: prior, payloadOwnerHash: ownerBlobHash(ciphertext) }
  const opening = await genesisTx(fields)
  const last = await eventTx(opening.tx, { ...fields, op: 'RECYCLED',
    eventData: '{"process":"recycling"}', timestamp: '2026-07-26T10:00:00.0002Z' })
  assert(await last.tx.verify('scripts only'))
  assert(verifyOwnerBlob(ciphertext, last.state.payloadOwnerHash))
  const restored = new ProtoWallet(ownerPriv)
  const decrypted = await restored.decrypt({ protocolID, keyID: originalId, counterparty: 'self', ciphertext })
  assert.deepEqual(decrypted.plaintext, plaintext)
  const source = { passportId: originalId, genesis: asOutpoint(opening.tx), tip: asOutpoint(last.tx) }
  const trust: ProfileSuccessorTrust = {
    source, network: 'test', originalIssuer: pub(makerPriv), sourceSigner: pub(ownerPriv), sourcePublisher: SERVER_ID,
    replacementIssuer: pub(newIssuer), replacementPublisher: pub(K2),
  }
  const issue = await separateIssue(payload, newIssuer, profileBacklink(trust))
  const successor = { passportId: replacementId, genesis: asOutpoint(issue) }
  const { signature } = await holder.createSignature(profileEndorsement(trust, successor))
  const candidate = { history: [opening.tx.toHex(), last.tx.toHex()], issue: issue.toHex(), signature: Utils.toHex(signature) }
  const entries = JSON.parse(JSON.stringify([candidate])) as typeof candidate[]
  const linked = await resolveProfileSuccessor(originalId, entries, trust, validate)
  assert(linked.status === 'linked', JSON.stringify(linked))
  assert.deepEqual(linked.successor, successor)
  const check = async (patch: Partial<typeof candidate>, pins = trust) =>
    resolveProfileSuccessor(originalId, [{ ...candidate, ...patch }], pins, validate)
  const bad = Transaction.fromHex(last.tx.toHex())
  bad.inputs[0].unlockingScript = new UnlockingScript([])
  const malformed = new Transaction(bad.version, bad.inputs, bad.outputs, bad.lockTime)
  const alternative = await separateIssue(payload, newIssuer, profileBacklink(trust))
  const withoutBacklink = await separateIssue(payload)
  // Give each conflict a valid fresh endorsement so that a signature failure cannot mask it.
  const endorsed = async (tx: Transaction, pins = trust) => {
    const { signature } = await holder.createSignature(profileEndorsement(trust, { ...successor, genesis: asOutpoint(tx) }))
    return check({ issue: tx.toHex(), signature: Utils.toHex(signature) }, pins)
  }
  const withTime = (timestamp: string) => separateIssue(payload, newIssuer, profileBacklink(trust), replacementId, timestamp)
  const premature = await endorsed(await withTime('2026-07-26T10:00:00.0001Z'))
  assert(premature.status === 'refused' && premature.reason === 'invalid-issue')
  assert.equal((await endorsed(await withTime('2026-07-26T11:00:00.00020+01:00'))).status, 'linked')
  for (const field of ['oec:passportIdentifier', 'gs1:productID']) {
    const conflicting = JSON.parse(payload)
    conflicting.product[field] = originalId
    const result = await endorsed(await separateIssue(canonicalJson(conflicting), newIssuer, profileBacklink(trust)))
    assert(result.status === 'refused' && result.reason === 'invalid-target')
  }
  const reused = new Transaction(issue.version, [opening.tx.inputs[0]], issue.outputs, issue.lockTime)
  const altered = JSON.parse(payload)
  altered.product['schema:serialNumber'] = 'other-item'
  const otherItem = await separateIssue(canonicalJson(altered), newIssuer, profileBacklink(trust))
  const incomplete = JSON.parse(payload)
  delete incomplete.product['gs1:gtin']
  const withoutGtin = await separateIssue(canonicalJson(incomplete), newIssuer, profileBacklink(trust))
  const { signature: foreign } = await makerWallet.createSignature(profileEndorsement(trust, successor))
  const refused = {
    reused: await endorsed(reused), serial: await endorsed(otherItem), gtin: await endorsed(withoutGtin),
    fixture: await check({ history: history.map(s => s.rawTx) }, { ...trust, ...authority, source: predecessor }),
    damaged: await check({ history: [opening.tx.toHex(), malformed.toHex()] }, { ...trust, source: { ...source, tip: asOutpoint(malformed) } }),
    missing: await check({ history: candidate.history.slice(1) }),
    treasury: await check({ signature: Utils.toHex(foreign) }),
    issuer: await check({}, { ...trust, replacementIssuer: pub(ownerPriv) }),
    publisher: await check({}, { ...trust, replacementPublisher: SERVER_ID }),
    absent: await resolveProfileSuccessor(originalId, [], trust, validate),
    conflict: await resolveProfileSuccessor(originalId, [candidate, { ...candidate, issue: alternative.toHex() }], trust, validate),
    origin: await resolveProfileSuccessor(replacementId, entries, trust, validate),
    substituted: await check({ issue: alternative.toHex() }),
    back: await check({ issue: withoutBacklink.toHex() }),
    network: await check({}, { ...trust, network: 'main' }),
    validation: await resolveProfileSuccessor(originalId, entries, trust, async () => { throw new Error('offline') }),
  }
  const reasons = Object.fromEntries(Object.entries(refused).map(([key, result]) => {
    assert(result.status === 'refused')
    return [key, result.reason]
  }))
  assert.deepEqual(reasons, {
    reused: 'reused-input', serial: 'invalid-target', gtin: 'invalid-target',
    fixture: 'invalid-spend', damaged: 'invalid-spend', missing: 'invalid-history', treasury: 'invalid-forward-link',
    issuer: 'invalid-issue', publisher: 'invalid-issue', absent: 'unresolved', conflict: 'ambiguous', origin: 'wrong-label',
    substituted: 'invalid-forward-link', back: 'invalid-backlink', network: 'invalid-backlink', validation: 'unavailable-validation',
  })

  // Local expectations pin the destination and the relevant time for each key.
  // The original issuer need not still be active at the last publication.
  const issueTime = reference(issue).state.timestamp
  const replacementWindow = { validFrom: issueTime, validUntil: '2036-06-02T11:00:00.0001Z' }
  const windows = {
    originalIssuer: { validFrom: opening.state.timestamp, validUntil: last.state.timestamp },
    sourcePublisher: { validFrom: opening.state.timestamp, validUntil: '2026-07-26T11:00:00.0003+01:00' },
    replacementIssuer: replacementWindow, replacementPublisher: replacementWindow,
  }
  const selected = { ...trust, successor, windows }
  const reverse = await resolveProfileSuccessor(replacementId, entries, selected, validate)
  assert.deepEqual(await check({}, selected), linked)
  assert.equal((await endorsed(alternative)).status, 'linked')

  // Use the supplied change output as the only funding input. Put the new passport at index 1.
  const change = last.tx.outputs[1]
  const funded = (index: number, amount: number) => new Transaction(issue.version, [{
    sourceTXID: last.tx.id('hex'), sourceOutputIndex: index, unlockingScript: new UnlockingScript([]),
  }], [{ ...change, satoshis: amount }, ...issue.outputs], issue.lockTime)
  const exact = funded(1, change.satoshis! - 1)
  const target = { ...successor, genesis: asOutpoint(exact) }
  assert.equal(target.genesis, exact.id('hex') + ':1')
  assert.deepEqual(await endorsed(exact, { ...selected, successor: target }), { ...linked, successor: target })

  const decision = (result: typeof reverse) => result.status === 'linked' ? 'linked' : result.reason
  const under = (overrides: Partial<typeof windows>) => check({}, { ...selected, windows: { ...windows, ...overrides } })
  assert.deepEqual({
    reverse: decision(reverse),
    anotherEndorsedIssue: decision(await endorsed(alternative, selected)),
    wrongOrigin: decision(await check({}, { ...selected, successor: { ...successor,
      passportId: replacementId.replace('://', '://other.') } })),
    wrongIndex: decision(await endorsed(exact, { ...selected, successor: { ...target, genesis: exact.id('hex') + ':0' } })),
    originalIssuer: decision(await under({ originalIssuer: { ...windows.originalIssuer, validFrom: '2026-07-26T09:00:00.0001Z' } })),
    earlyPublication: decision(await under({ sourcePublisher: { ...windows.sourcePublisher, validFrom: last.state.timestamp } })),
    latePublication: decision(await under({ sourcePublisher: { ...windows.sourcePublisher, validUntil: '2026-07-26T11:00:00.00020+01:00' } })),
    replacementIssuer: decision(await under({ replacementIssuer: windows.sourcePublisher })),
    replacementPublisher: decision(await under({ replacementPublisher: { validFrom: last.state.timestamp, validUntil: issueTime } })),
    missingParentOutput: decision(await endorsed(funded(last.tx.outputs.length, 0))),
    negativeFee: decision(await endorsed(funded(1, change.satoshis!))),
  }, {
    reverse: 'linked', anotherEndorsedIssue: 'invalid-forward-link', wrongOrigin: 'invalid-forward-link',
    wrongIndex: 'invalid-forward-link', originalIssuer: 'missing-authority', earlyPublication: 'missing-authority',
    latePublication: 'missing-authority', replacementIssuer: 'missing-authority', replacementPublisher: 'missing-authority',
    missingParentOutput: 'invalid-evidence', negativeFee: 'invalid-evidence',
  })
  assert.deepEqual(reverse, linked)
  assert.equal(decision(await resolveProfileSuccessor(replacementId + '/', entries, selected, validate)), 'wrong-label')
  assert.equal(decision(await check({ signature: Utils.toHex(foreign) }, selected)), 'invalid-forward-link')
  for (const invalid of [
    { ...windows, originalIssuer: { ...windows.originalIssuer, validFrom: '2026-02-30T00:00:00Z' } },
    { ...windows, replacementIssuer: { validFrom: issueTime, validUntil: issueTime } },
    { ...windows, sourcePublisher: undefined },
    { ...windows, sourceSigner: windows.originalIssuer },
  ]) {
    assert.equal(decision(await check({}, { ...selected, windows: invalid } as ProfileSuccessorTrust)), 'missing-authority')
  }
  if (process.env.DPP_PROFILE_LINK_REPORT) {
    writeFileSync(process.env.DPP_PROFILE_LINK_REPORT, JSON.stringify({ trust, entries, linked }), { mode: 0o600 })
  }
  return { ...linked, reasons, ownerTier: 'opened-separately', fixtureSpends: 'invalid' }
}

export async function runContinuityCases() {
  assert(verifyPolicyChain(native.publisherPolicy, OPERATORS).ok)
  const compiler = new Ajv2020({ strict: false })
  addFormats.default(compiler)
  const validate = profilePayloadValidator(compiler)
  const { transition, terminal } = await sameHistory(validate)
  const { editions, payloadPublic, validate: validateBound } = await sectorPayloads()
  const path = new URL('../../../../fixtures/battery-lifecycle-v1.json', import.meta.url)
  const history: HistoricalState[] = JSON.parse(readFileSync(path, 'utf8')).states
  const tip = reference(Transaction.fromHex(history.at(-1)!.rawTx)).state
  assert.equal(tip.op, 'RECYCLED')
  const schema = await validate({ profile: 'battery', profileVersion: 2, payloadPublic: tip.payloadPublic })
  assert.equal(schema.status, 'unknown')
  const issue = await separateIssue(payloadPublic)
  const route = profileContinuityRoute(tip, reference(issue).state)
  assert.equal(route.route, 'linked-issue')
  // Archiving the document does not close the output. A subsequent metadata entry leaves disposition intact.
  const archived = reference(issue)
  const entry = await write({
    version: '2', op: 'UPDATE', timestamp: '2036-06-03T11:00:00Z', passportId: replacementId,
    actorIdentityKey: pub(newIssuer), ownerIdentityKey: pub(newIssuer), actorKeyId: 'successor',
    payloadPublic, payloadOwnerHash: '', eventData: '{"entry":"archive reviewed"}',
    previousTxid: archived.outpoint.txid, previousOutputIndex: archived.outpoint.outputIndex, lineageGenesis: archived.outpoint,
    controlLinkage: '', authorisationCommitment: '',
  }, newIssuer, issue)
  const recorded = await inspectChain([issue, entry], native)
  assert(recorded.complete)
  assert.equal(profileContinuityRoute(archived.state, reference(entry).state).route, 'maintain')
  const archiveStatus = JSON.parse(reference(entry).state.payloadPublic).product['oec:passportStatus']
  assert.equal(archiveStatus, 'archived')
  // The original fixture generator used four placeholder bytes. A matching hash says nothing about decryption.
  const candidate = { history, ownerBlob: [7, 7, 7, 7], issue, forward: await forwardTo(issue) }
  const index = new Map([[predecessor.passportId, [candidate]]])
  const resolved = await resolveFromLabel(originalId, index, validateBound)
  assert.equal(resolved, replacementId)
  const lookup = (entries: SuccessorEvidence[], label = originalId) => resolveFromLabel(label, new Map([[label, entries]]), validateBound)
  const wrongIssuer = await separateIssue(payloadPublic, ownerPriv)
  const noBacklink = await separateIssue(payloadPublic, newIssuer, '')
  const other = replacementId.replace('BATT-0001', 'BATT-0002')
  const wrongProduct = await separateIssue(payloadPublic.replaceAll('BATT-0001', 'BATT-0002'), newIssuer, undefined, other)
  const substitutedPayload = JSON.parse(payloadPublic)
  delete substitutedPayload.product.type
  const invalidTarget = await separateIssue(JSON.stringify(substitutedPayload))
  const spent = Transaction.fromHex(issue.toHex())
  spent.addInput({ sourceTransaction: Transaction.fromHex(history.at(-1)!.rawTx), sourceOutputIndex: 0 })
  spent.inputs[1].unlockingScript = unlockDppOutput(spent, 1, makerPriv)
  const alternative = await separateIssue(payloadPublic)
  const damaged = structuredClone(history)
  damaged[2].claim.timestamp = '2036-06-01T10:00:00Z'
  const refusals = {
    missingIndex: await lookup([]),
    wrongLabel: await lookup([candidate], originalId + 'X'),
    missingState: await lookup([{ ...candidate, history: history.slice(0, -1) }]),
    missingMiddle: await lookup([{ ...candidate, history: history.filter((_, i) => i !== 2) }]),
    corruptClaim: await lookup([{ ...candidate, history: damaged }]),
    missingOwnerBlob: await lookup([{ ...candidate, ownerBlob: undefined }]),
    corruptOwnerBlob: await lookup([{ ...candidate, ownerBlob: [7, 7, 7] }]),
    missingForward: await lookup([{ ...candidate, forward: undefined }]),
    wrongController: await lookup([{ ...candidate, forward: await forwardTo(issue, makerWallet) }]),
    wrongIssuer: await lookup([{ ...candidate, issue: wrongIssuer, forward: await forwardTo(wrongIssuer) }]),
    wrongProduct: await lookup([{ ...candidate, issue: wrongProduct, forward: await forwardTo(wrongProduct) }]),
    invalidTarget: await lookup([{ ...candidate, issue: invalidTarget, forward: await forwardTo(invalidTarget) }]),
    spendsOriginal: await lookup([{ ...candidate, issue: spent, forward: await forwardTo(spent) }]),
    missingBacklink: await lookup([{ ...candidate, issue: noBacklink, forward: await forwardTo(noBacklink) }]),
    substitutedIssue: await lookup([{ ...candidate, issue: alternative }]),
    competingIssues: await lookup([candidate, { ...candidate, issue: alternative, forward: await forwardTo(alternative) }]),
  }
  assert.deepEqual(refusals, {
    missingIndex: 'unresolved', wrongLabel: 'wrong-label', missingState: 'incomplete-history',
    missingMiddle: 'invalid-history', corruptClaim: 'invalid-claim', wrongProduct: 'wrong-product', invalidTarget: 'invalid-target',
    spendsOriginal: 'spends-original',
    missingOwnerBlob: 'private-evidence-unavailable', corruptOwnerBlob: 'private-evidence-unavailable',
    missingForward: 'missing-forward-link', wrongController: 'invalid-forward-link', wrongIssuer: 'unauthorised-issuer',
    missingBacklink: 'invalid-backlink', substitutedIssue: 'invalid-forward-link', competingIssues: 'ambiguous',
  })
  return {
    transition, editions, terminal, refusals, portable: await portableLink(history, payloadPublic, validateBound),
    successor: { ...route, predecessor, authority, resolved, genesis: asOutpoint(issue), claims: history.length,
      previousOperation: tip.op, assessment: 'signed-references-only', spendHistory: 'invalid', archived: archiveStatus === 'archived', archivedMetadataUpdate: recorded.complete,
      historicalSchema: schema.status, inclusion: 'pending', freshness: 'unknown', ownerBlob: 'placeholder-hash-only' },
  }
}
