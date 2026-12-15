import { restore, type VerifyHeld } from './retained.js'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Beef, Transaction, type ChainTracker, type ProtoWallet } from '@bsv/sdk'
import {
  chainFromBeef, evidencePackageSigner, findDppOutputs, inspectEvidencePackage, verifyOwnerBlob,
  verifyPassportEvidence, type LatestStateObserver, type EvidencePolicy,
} from '@bsv/dpp-protocol'
import {
  EPCIS_LIFECYCLE_MEDIA_TYPE, EPCIS_LIFECYCLE_REPRESENTATION, epcisLifecycleCredentialVerifierFor,
} from '@bsv/dpp-credentials/epcis-lifecycle'
import { envelopeFiles, type EvidencePackageEnvelope } from '../../src/evidenceExport.js'
import { loadPublisherPolicyJson } from '../../src/policyConfig.js'
import { newNode } from '../helpers.js'
import { collect, discover, fromBareKey, type Loss } from './collection.js'
import { attemptUpdate, checkedAt, headers, holderWallet, managedWallet, openTier, passportId, trust } from './lifecycle.js'

function versions() {
  const lock = readFileSync(new URL('../../../../package-lock.json', import.meta.url))
  const { packages } = JSON.parse(lock.toString())
  return {
    node: process.version, lockSha256: createHash('sha256').update(lock).digest('hex'),
    dependencies: Object.fromEntries([
      'packages/dpp-protocol', 'packages/dpp-overlay', 'packages/dpp-profiles', 'packages/dpp-credentials',
      'node_modules/@bsv/sdk', 'node_modules/@bsv/overlay', 'node_modules/@bsv/gasp', 'node_modules/vitest',
    ].map(name => {
      const installed = JSON.parse(readFileSync(new URL('../../../../' + name + '/package.json', import.meta.url), 'utf8'))
      if (installed.version !== packages[name].version) throw new Error('Installed version differs from lockfile for ' + name)
      return [installed.name, installed.version]
    })),
  }
}

export function unpack(envelope: EvidencePackageEnvelope) {
  const { manifest } = envelope
  const files = envelopeFiles(envelope)
  const inspected = inspectEvidencePackage(envelope.manifest, files, {
    expectedSigner: evidencePackageSigner(trust.exporter, manifest.passportId),
  })
  if (!inspected.signatureValid || !inspected.inventoryVerified || !inspected.structureValid || inspected.failures.length) {
    throw new Error('Untrusted public package')
  }
  const beef = new Beef()
  for (const [path, bytes] of files) if (path.startsWith('proofs/')) beef.mergeBeef(bytes)
  const states = chainFromBeef(beef, manifest.passportId)
  const inventory: Record<string, number> = {}
  for (const entry of manifest.inventory) inventory[entry.category] = (inventory[entry.category] ?? 0) + 1
  const absent: string[] = []
  for (const tx of states) {
    const raw = files.get('transactions/' + tx.id('hex') + '.tx')
    if (!raw || tx.toHex() !== Buffer.from(raw).toString('hex')) throw new Error('Raw transaction differs from proof')
    const { state } = findDppOutputs(tx)[0]
    if (state.version === '2' && state.op === 'TRANSFER') absent.push('acceptance:sha256:' + state.authorisationCommitment)
  }
  if (JSON.stringify([...manifest.completeness.absent].sort()) !== JSON.stringify(absent.sort())) {
    throw new Error('The public package must identify each withheld receipt')
  }
  return { states, inventory }
}

export interface Materials {
  states: Transaction[]
  anchor?: Transaction
  body?: string
  notes?: number[]
  ciphertext?: number[]
  receipts?: unknown[]
  reader?: Pick<ProtoWallet, 'decrypt'>
  writer?: ProtoWallet
  counterparty?: string
  noIndependentId?: boolean
  payloadValidator?: EvidencePolicy['payloadValidator']
}

export async function continueHistory(states: Transaction[], wallet: ProtoWallet, tracker: ChainTracker,
  receipts?: unknown[], payloadPublic?: string, payloadValidator?: EvidencePolicy['payloadValidator']) {
  const update = await attemptUpdate(states, wallet, tracker, payloadPublic)
  if (!update) return { continued: false, reason: 'unlock-refused' }
  const expected = { passportId, source: 'request-context' as const }
  const evidence = { tokenHistory: [...states, update], acceptanceRecords: receipts }
  const oldPolicy = await verifyPassportEvidence(evidence, expected, { ...trust, chainTracker: tracker })
  const oldPublisherCheck = oldPolicy.checks.find(c => c.name === 'publisherSignatures')!.status
  const chain = [...trust.publisherPolicy.chain, trust.extension]
  const policy = loadPublisherPolicyJson(JSON.stringify(chain), trust.publisherPolicy.operatorIdentityKeys)
  const replacement = newNode('', { managedAcceptance: true }, { publisherPolicy: policy, quiet: true })
  replacement.engine.chainTracker = tracker
  for (const tx of evidence.tokenHistory) {
    const result = await replacement.engine.submit({ beef: tx.toBEEF(), topics: ['tm_dpp'] })
    if (!result.tm_dpp.outputsToAdmit.includes(0)) throw new Error('Replacement refused the lineage')
  }
  const restored = await discover(replacement, passportId)
  const extended = await verifyPassportEvidence({ ...evidence, tokenHistory: restored.states }, expected, {
    ...trust, chainTracker: tracker, payloadValidator, publisherPolicy: { chain, operatorIdentityKeys: policy.operators },
  })
  const successorChecks = Object.fromEntries(extended.checks.map(c => [c.name, c.status]))
  const continued = restored.states.length === states.length + 1 &&
    restored.states.at(-1)!.id('hex') === update.id('hex') &&
    states.every((tx, index) => tx.id('hex') === restored.states[index].id('hex'))
  return { continued, oldPublisherCheck, successorChecks, successor: update.id('hex'),
    successorPayloadMatches: findDppOutputs(restored.states.at(-1)!)[0].state.payloadPublic ===
      (payloadPublic ?? findDppOutputs(states.at(-1)!)[0].state.payloadPublic) }
}

export async function verify(input: Materials, tracker: ChainTracker, expectedIds: string[], observers: LatestStateObserver[] = [], id = passportId) {
  const { states, anchor, body, notes, receipts, ciphertext, reader, writer } = input
  const report = await verifyPassportEvidence({
    tokenHistory: states, acceptanceRecords: receipts,
    anchors: anchor ? [{ lockingScript: anchor.outputs[0].lockingScript, txid: anchor.id('hex'), outputIndex: 0, securedBytes: body }] : [],
    externalCredentials: body ? [{ representation: EPCIS_LIFECYCLE_REPRESENTATION, mediaType: EPCIS_LIFECYCLE_MEDIA_TYPE, bytes: body }] : [],
  }, { passportId: id, source: input.noIndependentId ? 'none' : 'request-context' }, {
    ...trust, chainTracker: tracker, observers, payloadValidator: input.payloadValidator, credentialVerifier: epcisLifecycleCredentialVerifierFor(),
  })
  let anchorInclusion = 'unknown'
  if (anchor?.merklePath) {
    try {
      anchorInclusion = await anchor.merklePath.verify(anchor.id('hex'), tracker) ? 'pass' : 'fail'
    } catch (error) {
      if (!(error instanceof Error && error.message === 'headers unavailable')) throw error
    }
  }
  const tip = states.at(-1)
  const attachment = !!(notes && tip && verifyOwnerBlob(notes, JSON.parse(findDppOutputs(tip)[0].state.payloadPublic).instructionsSha256))
  const protectedAccess = !!(tip && ciphertext && reader && input.counterparty && await openTier(tip, ciphertext, reader, input.counterparty))
  const continuation = tip && writer ? await continueHistory(states, writer, tracker, receipts) :
    { continued: false, reason: tip ? 'no-spending-wallet' : 'no-outpoint' }
  return {
    states: states.length, tip: report.suppliedTip, checks: Object.fromEntries(report.checks.map(c => [c.name, c.status])),
    reasons: Object.fromEntries(report.checks.filter(c => c.reasonCode).map(c => [c.name, c.reasonCode])),
    freshness: report.observations.latestState, observations: report.observations.sources,
    // Test oracle only. Neither discovery nor the verifier can consult the source snapshot.
    snapshotComplete: states.length === expectedIds.length && states.every((tx, i) => tx.id('hex') === expectedIds[i]),
    anchor: !!anchor, anchorInclusion, body: !!body, receipts: receipts?.length ?? 0, attachment, protectedAccess, ...continuation,
  }
}

const verifyHeld: VerifyHeld = async ({ envelope, custody, anchorBeef, body, notes }, roots, ids) => {
  const evidence = { states: unpack(envelope).states, anchor: Transaction.fromBEEF(anchorBeef), body, notes,
    ...custody, reader: holderWallet }
  const report = await verify(evidence, headers(roots), ids)
  const required = ['actorSignatures', 'publisherSignatures', 'subjectBinding', 'linkage', 'inclusion',
    'anchorSignature', 'anchorKeyDerivation', 'externalCredentialProof', 'anchorDigestAndMetadataBinding', 'evidenceAvailability']
  if (required.some(name => report.checks[name] !== 'pass') || !report.snapshotComplete || !report.protectedAccess ||
      report.anchorInclusion !== 'pass' || !report.attachment || report.receipts !== 2) {
    throw new Error('Holder copy failed verification before acknowledgement or restoration')
  }
}

async function recover(saved: Awaited<ReturnType<typeof collect>>) {
  const { roots, expectedIds, replica, probes, envelope, conflict } = saved
  const tracker = headers(roots)
  const { states, inventory: publicInventory } = unpack(envelope)
  const coldIndex = (await discover(newNode(), passportId)).discovery
  const { custody, anchorBeef, body, notes, retention, envelope: recovered } = await restore(saved.retained, verifyHeld, roots, expectedIds)
  const owner = holderWallet
  const archive = {
    states: unpack(recovered).states, anchor: Transaction.fromBEEF(anchorBeef), body, notes, ...custody,
    reader: { decrypt: owner.decrypt.bind(owner) },
  }
  const check = (input: Materials) => verify(input, tracker, expectedIds)
  async function scenario(probe: typeof probes[number]) {
    const synced = await discover(replica, passportId)
    const fallback = await fromBareKey(replica, '01/09521234543213/21/BAT-0001')
    const fallbackOnlyComplete = fallback.states.length === expectedIds.length &&
      fallback.states.every((tx, i) => tx.id('hex') === expectedIds[i])
    return {
      identifier: { ...probe.discovery, ...await check(probe.identifier) },
      wallet: { lookup: probe.wallet.reason, ...await check({ states: probe.wallet.states, noIndependentId: true }) },
      custodyBackup: probe.custody?.receipts.length === 2,
      publicPackage: await verify({ states, noIndependentId: true }, tracker, expectedIds, [], envelope.manifest.passportId),
      archive: await check(archive),
      replica: { fallbackOnlyComplete, ...synced.discovery, ...await check(synced) },
      replacement: await check({ ...archive, writer: holderWallet }),
    }
  }
  const scenarios = {} as Record<Loss, Awaited<ReturnType<typeof scenario>>>
  for (const probe of probes) scenarios[probe.loss] = await scenario(probe)
  const prefix = { states: states.slice(0, -1) }
  const observer: LatestStateObserver = {
    id: 'synchronised-replica', kind: 'overlay-lookup',
    async observe({ tip }) {
      const row = (await replica.records.findByPassport(passportId)).find(record => record.txid === tip?.txid && record.outputIndex === tip.outputIndex)
      if (!row) return { result: 'not-found' }
      return row.spent ? { result: 'spent', spendingTxid: row.spendingTxid } : { result: 'unspent' }
    },
  }
  const offline = async () => { throw new Error('headers unavailable') }
  const faults = {
    coldIndex, conflict,
    missingReceipt: await check({ ...archive, receipts: custody.receipts.slice(0, 1) }),
    missingBody: await check({ ...archive, body: undefined }),
    noHeaders: await verify(archive, { currentHeight: offline, isValidRootForHeight: offline }, expectedIds),
    omittedTip: await check(prefix),
    observedSpend: await verify(prefix, tracker, expectedIds, [observer]),
    wrongOrigin: await verify(archive, tracker, expectedIds, [], passportId.replace('id.gs1.org', 'other.example')),
    wrongHeaders: await verify(archive, headers({}), expectedIds),
    corruptClaim: await check({ ...archive, body: archive.body.replace('2026-11-08T10:00:00', '2026-11-08T10:01:00') }),
    damagedTier: await check({ ...archive, ciphertext: [...archive.ciphertext, 0] }),
    // Sender and recipient share the encryption key. Changing the lock cannot revoke the sender's past access.
    formerHolder: await check({ ...archive, reader: managedWallet, writer: managedWallet,
      counterparty: (await owner.getPublicKey({ identityKey: true })).publicKey }),
    beforeHandover: await check({ ...prefix, ...saved.beforeExit, reader: owner, writer: holderWallet }),
  }
  return { publicInventory, retention, trust: { ...trust, versions: versions(), syntheticRoots: roots, checkedAt }, scenarios, faults }
}

export async function runShutdown() {
  const directory = await mkdtemp(join(tmpdir(), 'dpp-shutdown-archive-'))
  const original = globalThis.fetch
  let attempted = 0
  globalThis.fetch = async () => {
    attempted++
    throw new Error('Network unavailable during shutdown')
  }
  try {
    const saved = await collect(original, directory, verifyHeld)
    const results = await recover(saved)
    if (attempted) throw new Error('Unexpected network access during shutdown')
    return results
  } finally {
    globalThis.fetch = original
    await rm(directory, { recursive: true, force: true })
  }
}
