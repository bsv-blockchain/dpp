import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrivateKey, ProtoWallet, Transaction, Utils } from '@bsv/sdk'
import {
  canonicalJson, evidencePackageSigner, evidencePackageSigningKey, findDppOutputs, manifestSigningPreimage,
  verifyOwnerBlob, verifyPassportEvidence,
} from '@bsv/dpp-protocol'
import {
  EPCIS_LIFECYCLE_MEDIA_TYPE, EPCIS_LIFECYCLE_REPRESENTATION, epcisLifecycleCredentialVerifierFor,
} from '@bsv/dpp-credentials/epcis-lifecycle'
import { describe, expect, it, vi } from 'vitest'
import {
  buildEvidenceExportPart, exportCoveragePreimage, exportManifestDigest, joinEvidenceExport, type EvidenceExportPart,
} from '../src/evidenceExport.js'
import { HistoryPaginator } from '../src/history.js'
import { startOverlayService } from '../src/index.js'
import { loadPublisherPolicyJson } from '../src/policyConfig.js'
import {
  acknowledgeRetention, checkRetention, checkRetentionContinuity, readRetainedStateExport, retentionReceiptDigest,
  type ReadRetained, type RecoveryInventory, type RetainedStatePins,
} from '../src/retention.js'
import { newNode, SERVER_ID } from './helpers.js'
import { admit, EXPORT_KEY, HOST, IDENTITY, LONG_PASSPORT, longHistory, NOW } from './shutdown/boundary-fixture.js'
import { checkedAt, headers, makeHistory, passportId, trust } from './shutdown/lifecycle.js'

const point = (tx: Transaction) => ({ txid: tx.id('hex'), outputIndex: 0 })
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

async function managedCopy() {
  const { states, roots, anchor, body, notes } = await makeHistory()
  const tracker = headers(roots)
  const { chain, operatorIdentityKeys } = trust.publisherPolicy
  const publisherPolicy = loadPublisherPolicyJson(JSON.stringify(chain), operatorIdentityKeys)
  const node = newNode('', { managedAcceptance: true }, { quiet: true, publisherPolicy })
  node.engine.chainTracker = tracker
  await admit(node, states.map(tx => tx.toBEEF()))
  const now = () => new Date(checkedAt)
  const paginator = new HistoryPaginator(node.records, { now })
  const take = async () => {
    const parts: EvidenceExportPart[] = []
    let cursor: string | null = null
    for (;;) {
      const page: EvidenceExportPart | undefined = await buildEvidenceExportPart({ passportId, paginator, cursor,
        signingKey: EXPORT_KEY, engineStorage: node.storage, software: 'test', publisherPolicy, now: now(), maxStates: 2 })
      if (!page) throw new Error('Missing test evidence')
      parts.push(JSON.parse(JSON.stringify(page)))
      if (!page.nextCursor) return parts
      cursor = page.nextCursor
    }
  }
  const parts = await take()
  const pins: RetainedStatePins = {
    source: IDENTITY, passportId, snapshot: parts[0].snapshot.id, partCount: parts.length, stateCount: states.length, profiles: ['single-operator@1'],
    genesis: point(states[0]), tip: point(states.at(-1)!), publisher: trust.publisherPolicy, managedAcceptance: true, chainTracker: tracker,
  }
  return { parts, pins, node, take, states, anchor, body, notes }
}

describe('reading the independent replica of a signed index export', () => {
  it('recovers 499, 500 and 501 states from retained HTTP responses after the original service closes', async () => {
    const source = newNode(SERVER_ID, {}, { quiet: true })
    const { txs, beefs } = await longHistory(501)
    const roots = Object.fromEntries(txs.map(tx => [tx.merklePath!.blockHeight, tx.id('hex')]))
    const token = randomBytes(32).toString('hex')
    const directory = await mkdtemp(join(tmpdir(), 'retained-parts-'))
    const path = (n: number, i: number) => join(directory, n + '-part-' + i + '.json')
    const cases: RetainedStatePins[] = []
    try {
      const server = await startOverlayService(source.engine, { host: HOST, port: 0, components: source.components,
        exportIdentityKey: EXPORT_KEY.toHex(), exportToken: token, now: () => NOW })
      try {
        let previous = 0
        for (const stateCount of [499, 500, 501]) {
          await admit(source, beefs.slice(previous, stateCount))
          previous = stateCount
          const endpoint = new URL('http://' + HOST + ':' + server.port + '/evidence-export')
          endpoint.searchParams.set('passportId', LONG_PASSPORT)
          const partCount = stateCount > 500 ? 2 : 1
          for (let i = 1; i <= partCount; i++) {
            const response = await fetch(endpoint, { headers: { authorization: 'Bearer ' + token }, redirect: 'error' })
            expect(response.status).toBe(200)
            const bytes = Buffer.from(await response.arrayBuffer())
            expect(bytes.includes(token)).toBe(false)
            const part = JSON.parse(bytes.toString()) as EvidenceExportPart
            if (i === 1) cases.push({
              passportId: LONG_PASSPORT, snapshot: part.snapshot.id, source: IDENTITY, tip: point(txs[stateCount - 1]),
              genesis: point(txs[0]), publisher: SERVER_ID, chainTracker: headers(roots), partCount, stateCount, profiles: ['single-operator@1'],
            })
            if (part.nextCursor) endpoint.searchParams.set('cursor', part.nextCursor)
            await writeFile(path(stateCount, i), bytes, { flag: 'wx', mode: 0o600 })
          }
        }
      } finally {
        await server.close()
      }
      const offline = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Source unavailable'))
      try {
        for (const pins of cases) {
          const read = async (index: number) => JSON.parse(await readFile(path(pins.stateCount, index), 'utf8')) as EvidenceExportPart
          const recovered = await readRetainedStateExport(pins, read)
          expect(recovered.history.map(tx => tx.toHex())).toEqual(txs.slice(0, pins.stateCount).map(tx => tx.toHex()))
          expect(recovered.withheld).toHaveLength(3)
          expect(recovered.absent).toEqual([])
          expect(recovered.read('protected')).toBeUndefined()
          expect(recovered.read('receipts')).toBeUndefined()
          await rm(path(pins.stateCount, pins.partCount))
          await expect(readRetainedStateExport(pins, read)).rejects.toThrow(/ENOENT/)
        }
        expect(offline).not.toHaveBeenCalled()
      } finally {
        offline.mockRestore()
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }, 180_000)

  it('reconciles signed ranges with the exact subjects, proofs, publisher history and withheld transfer commitments', async () => {
    const { parts, pins, states, anchor, body, notes } = await managedCopy()
    const read = async (index: number) => parts[index - 1]
    const recovered = await readRetainedStateExport(pins, read)
    expect(recovered.history.map(point)).toEqual(states.map(point))
    expect(recovered.absent).toHaveLength(2)
    expect(recovered.absent.every(item => item.startsWith('acceptance:sha256:'))).toBe(true)
    expect(Object.keys(recovered.required).sort()).toEqual(['proofs', 'states', 'status', 'transactions'])
    const data = recovered.read('states')
    if (data?.status !== 'verified') throw new Error('Missing inventory')
    expect(Buffer.from(data.bytes).toString()).not.toContain('nextCursor')
    expect(sha(data.bytes)).toBe(recovered.required.states!.sha256)
    // Keep the other mandatory classes separate. Export bytes alone cannot obtain a receipt.
    const extra = { authority: Buffer.from(canonicalJson(trust.authority)), policies: Buffer.from(canonicalJson(trust.publisherPolicy)),
      claims: Buffer.from(body), anchors: Buffer.from(anchor.toBEEF()), attachments: Buffer.from(notes),
      profiles: await readFile(new URL('../../dpp-profiles/manifests/operator/single-operator@1.json', import.meta.url)) }
    const restoredAnchor = Transaction.fromBEEF([...extra.anchors])
    const claim = extra.claims.toString()
    const report = await verifyPassportEvidence({
      tokenHistory: recovered.history, anchors: [{ lockingScript: restoredAnchor.outputs[0].lockingScript,
        txid: restoredAnchor.id('hex'), outputIndex: 0, securedBytes: claim }],
      externalCredentials: [{ representation: EPCIS_LIFECYCLE_REPRESENTATION, mediaType: EPCIS_LIFECYCLE_MEDIA_TYPE, bytes: claim }],
    }, { passportId, source: 'request-context' }, {
      ...trust, chainTracker: pins.chainTracker, credentialVerifier: epcisLifecycleCredentialVerifierFor(),
    })
    expect(Object.fromEntries(report.checks.map(check => [check.name, check.status]))).toMatchObject({
      anchorSignature: 'pass', anchorKeyDerivation: 'pass', anchorDigestAndMetadataBinding: 'pass',
      externalCredentialProof: 'pass', evidenceAvailability: 'unknown',
    })
    expect(await restoredAnchor.merklePath?.verify(restoredAnchor.id('hex'), pins.chainTracker)).toBe(true)
    const tip = findDppOutputs(recovered.history.at(-1)!)[0].state
    expect(verifyOwnerBlob([...extra.attachments], JSON.parse(tip.payloadPublic).instructionsSha256)).toBe(true)
    expect(JSON.parse(extra.profiles.toString()).profile).toBe(pins.profiles[0])
    const inventory: RecoveryInventory = {
      passportId, source: IDENTITY, snapshot: pins.snapshot, purpose: 'reader',
      required: { ...recovered.required, ...Object.fromEntries(Object.entries(extra)
        .map(([name, bytes]) => [name, { bytes: bytes.length, sha256: sha(bytes) }])) },
      exclusions: { protected: 'outside-disclosure', receipts: 'outside-disclosure' },
    }
    const replica = new ProtoWallet(PrivateKey.fromRandom())
    const now = Date.parse(checkedAt)
    const terms = { service: 'replica', acknowledgedAt: now, renewBy: now + 1000, retainUntil: now + 2000,
      maximumRestoreMs: 500, maximumLoss: 0 }
    await expect(acknowledgeRetention(replica, inventory, terms, recovered.read)).rejects.toThrow(/authority:missing/)
    const supplement = (input: ReadRetained): ReadRetained => kind => kind in extra
      ? { status: 'verified', bytes: extra[kind as keyof typeof extra] } : input(kind)
    const receipt = await acknowledgeRetention(replica, inventory, terms, supplement(recovered.read))
    const policy = {
      source: IDENTITY, replica: (await replica.getPublicKey({ identityKey: true })).publicKey,
      independentlyAdministered: true, service: terms.service, minimumUntil: terms.retainUntil, maximumRestoreMs: 500, earliestReceipt: now,
    }
    const restored = await readRetainedStateExport(pins, read)
    expect(checkRetention(receipt, inventory, policy, now + 1, supplement(restored.read))).toEqual({ acknowledged: true, findings: [] })
    // Reopen the signed parts and supplementary classes at each inspection.
    // Two temporary directories and keys simulate separate operators.
    const folder = await mkdtemp(join(tmpdir(), 'retained-reader-'))
    const first = join(folder, 'first.json'), second = join(folder, 'second.json')
    const reopen = async (file: string): Promise<ReadRetained> => {
      const copy = JSON.parse(await readFile(file, 'utf8'))
      const history = await readRetainedStateExport(pins, async index => copy.parts[index - 1])
      return kind => {
        if (!Object.hasOwn(extra, kind)) return history.read(kind)
        if (!Object.hasOwn(copy.extra, kind)) return { status: 'missing' }
        const bytes = Buffer.from(copy.extra[kind], 'base64')
        // These exact bytes passed the credential, anchor and attachment checks above.
        if (!bytes.equals(extra[kind as keyof typeof extra])) return { status: 'invalid' }
        return { status: 'verified', bytes }
      }
    }
    try {
      await writeFile(first, JSON.stringify({ parts, extra: Object.fromEntries(Object.entries(extra)
        .map(([kind, bytes]) => [kind, bytes.toString('base64')])) }), { mode: 0o600 })
      const initial = await acknowledgeRetention(replica, inventory, terms, await reopen(first))
      const renewal = await acknowledgeRetention(replica, inventory,
        { ...terms, acknowledgedAt: now + 700, renewBy: now + 1500 }, await reopen(first))
      const next = new ProtoWallet(PrivateKey.fromRandom())
      const nextPolicy = { ...policy, service: 'successor', replica: (await next.getPublicKey({ identityKey: true })).publicKey }
      await writeFile(second, await readFile(first), { mode: 0o600 })
      const replacement = await acknowledgeRetention(next, inventory,
        { ...terms, service: nextPolicy.service, acknowledgedAt: now + 1200, renewBy: now + 1900 }, await reopen(second))
      const receipts = [initial, renewal, replacement]
      const checkpoints = receipts.map((item, index) => ({
        receiptSha256: retentionReceiptDigest(item), inspectedAt: item.acknowledgedAt + 1,
        expiresAt: now + 1800, policy: index === 2 ? nextPolicy : policy,
      }))
      await rm(first)
      const offline = await reopen(second)
      const result = checkRetentionContinuity(receipts, inventory, checkpoints, now + 1600, offline)
      expect(result).toEqual({ continuous: true, findings: [], nextCheckBy: now + 1800 })
      const altered = JSON.parse(await readFile(second, 'utf8'))
      delete altered.extra.claims
      altered.extra.attachments = Buffer.from('changed').toString('base64')
      await writeFile(second, JSON.stringify(altered))
      const gaps = checkRetentionContinuity(receipts, inventory, checkpoints, now + 1700, await reopen(second))
      expect(gaps.continuous).toBe(false)
      expect(gaps.findings.sort()).toEqual(['attachments:invalid', 'claims:missing'])
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
    data.bytes.fill(0)
    expect(checkRetention(receipt, inventory, policy, now + 1, supplement(recovered.read)).acknowledged).toBe(true)
  })

  it('rejects a correctly signed snapshot whose spend observations contradict its transactions', async () => {
    const { pins, node, states, take } = await managedCopy()
    await node.records.markSpent(states[0].id('hex'), 0, states[2].id('hex'))
    const parts = await take()
    expect(joinEvidenceExport(parts, { expectedPassportId: passportId, expectedSigner: evidencePackageSigner(IDENTITY, passportId) }).complete).toBe(true)
    await expect(readRetainedStateExport(pins, async index => parts[index - 1])).rejects.toThrow(/spend observations disagree/)
  })

  it('rejects a raw transaction substituted by the exporter even with matching digests and signatures', async () => {
    const { pins, parts, states } = await managedCopy()
    const first = parts[0]
    const { manifest, files } = first.package
    const item = manifest.inventory.find(entry => entry.category === 'transactions')!
    const other = Buffer.from(states.at(-1)!.toBinary())
    files[item.path] = other.toString('base64')
    item.sha256 = sha(other)
    item.byteLength = other.length
    const child = evidencePackageSigningKey(EXPORT_KEY, passportId)
    manifest.signature.value = Utils.toHex(child.sign(manifestSigningPreimage(manifest)).toDER() as number[])
    first.manifestSha256 = exportManifestDigest(manifest)
    first.signature.value = Utils.toHex(child.sign(exportCoveragePreimage(first)).toDER() as number[])
    expect(joinEvidenceExport(parts, { expectedPassportId: passportId, expectedSigner: evidencePackageSigner(IDENTITY, passportId) }).complete).toBe(true)
    await expect(readRetainedStateExport(pins, async index => parts[index - 1])).rejects.toThrow(/transaction differs from proof/)
  })

  it('refuses missing or changed parts, a different scope, untrusted policy, inconsistent headers and unavailable proofs', async () => {
    const { parts, pins } = await managedCopy()
    const read = async (index: number) => parts[index - 1]
    for (const change of [
      { tip: pins.genesis }, { genesis: pins.tip }, { stateCount: 4 }, { partCount: 1 },
      { passportId: LONG_PASSPORT }, { source: SERVER_ID }, { snapshot: 'different' }, { profiles: ['single-operator@2'] },
      { publisher: SERVER_ID }, { publisher: { ...trust.publisherPolicy, operatorIdentityKeys: {} } },
      { chainTracker: headers({}) },
    ]) await expect(readRetainedStateExport({ ...pins, ...change }, read)).rejects.toThrow()
    const tracker = { ...pins.chainTracker, isValidRootForHeight: async () => { throw new Error('No headers') } }
    await expect(readRetainedStateExport({ ...pins, chainTracker: tracker }, read)).rejects.toThrow(/Unproved/)
    await expect(readRetainedStateExport(pins, async () => undefined)).rejects.toThrow(/Missing/)
    await expect(readRetainedStateExport(pins, async () => parts[0])).rejects.toThrow(/misplaced/)
    const proof = Object.keys(parts[1].package.files).find(path => path.startsWith('proofs/'))!
    parts[1].package.files[proof] = 'AA=='
    await expect(readRetainedStateExport(pins, read)).rejects.toThrow(/Invalid retained state export/)
  })
})
