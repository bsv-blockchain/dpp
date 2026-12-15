import { randomBytes } from 'node:crypto'
import { expect } from 'vitest'
import { Beef, Utils } from '@bsv/sdk'
import { chainFromBeef, evidencePackageSigner, inspectEvidencePackage, verifyChain } from '@bsv/dpp-protocol'
import { envelopeFiles, joinEvidenceExport, type EvidenceExportPart, type EvidencePackageEnvelope } from '../../src/evidenceExport.js'
import { startOverlayService } from '../../src/index.js'
import { bodyOf, newNode, SERVER_ID } from '../helpers.js'
import { admit, EXPORT_KEY, fetchPart, HOST, IDENTITY, LONG_PASSPORT, longHistory, NOW, walk } from './boundary-fixture.js'

const trust = {
  expectedPassportId: LONG_PASSPORT,
  expectedSigner: evidencePackageSigner(IDENTITY, LONG_PASSPORT),
  publisher: SERVER_ID,
  exportedAt: NOW.toISOString(),
  headers: 'none', // Synthetic proofs allow local admission. Inclusion remains unverified.
}

interface Snapshot {
  states: number
  unauthorisedStatus: number
  bounded: EvidencePackageEnvelope
  parts: EvidenceExportPart[]
}

/** Take three snapshots of one growing history. Neither the operator nor its bearer survives collection. */
async function collect() {
  const source = newNode()
  const exportToken = randomBytes(32).toString('hex')
  const { txs, beefs } = await longHistory(501)
  const service = await startOverlayService(source.engine, {
    host: HOST,
    port: 0,
    components: source.components,
    exportIdentityKey: EXPORT_KEY.toHex(),
    exportToken,
    now: () => NOW,
  })
  const base = `http://${HOST}:${service.port}`
  const snapshots: Snapshot[] = []
  try {
    let admitted = 0
    for (const states of [499, 500, 501]) {
      await admit(source, beefs.slice(admitted, states))
      admitted = states
      const { status } = await fetchPart(base, LONG_PASSPORT)
      const response = await fetch(`${base}/evidence-package?passportId=${encodeURIComponent(LONG_PASSPORT)}`)
      if (!response.ok) throw new Error(`Public package returned HTTP ${response.status}`)
      const bounded = await bodyOf(response) as EvidencePackageEnvelope
      const parts = await walk(base, LONG_PASSPORT, { authorization: `Bearer ${exportToken}` })
      snapshots.push({ states, unauthorisedStatus: status, bounded, parts })
    }
    return { snapshots, expectedIds: txs.map(tx => tx.id('hex')) }
  } finally {
    await service.close()
  }
}

function readChain(files: Map<string, number[]>) {
  const beef = new Beef()
  for (const [path, bytes] of files) if (path.startsWith('proofs/')) beef.mergeBeef(bytes)
  return chainFromBeef(beef, LONG_PASSPORT)
}

async function inspectPublic(envelope: EvidencePackageEnvelope) {
  const { manifest } = envelope
  const files = envelopeFiles(envelope)
  const inspected = inspectEvidencePackage(manifest, files, trust)
  const inventory = {
    signedInventory: inspected.signatureValid === true && inspected.inventoryVerified && inspected.structureValid && inspected.failures.length === 0,
    completeForSnapshot: manifest.completeness.snapshots[0].completeForSnapshot,
    genesis: manifest.genesis != null,
    absent: manifest.completeness.absent.length,
    states: [...files.keys()].filter(path => path.startsWith('transactions/')).length,
  }
  try {
    const chain = readChain(files)
    const { valid, spv } = await verifyChain(chain, { serverIdentityKey: trust.publisher })
    return { ...inventory, reconstructable: chain.length === inventory.states && valid, spv }
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('genesis state, found 0')) throw error
    return { ...inventory, reconstructable: false, reason: 'missing-genesis' }
  }
}

function corruptLastProof(parts: EvidenceExportPart[]) {
  const copy = [...parts]
  const last = structuredClone(copy.pop()!)
  const path = Object.keys(last.package.files).find(path => path.startsWith('proofs/'))!
  const bytes = Buffer.from(last.package.files[path], 'base64')
  bytes[0] ^= 1
  last.package.files[path] = bytes.toString('base64')
  return [...copy, last]
}

/** The original IDs are an oracle for the test only. The reader gets the saved bytes and pinned trust inputs. */
export async function runBoundaryCases() {
  const { snapshots, expectedIds } = await collect()
  const previousFetch = globalThis.fetch
  let attempted = false
  globalThis.fetch = async () => {
    attempted = true
    throw new Error('No network during recovery')
  }
  try {
    const cases = []
    let replayed = 0
    for (const { states, unauthorisedStatus, bounded, parts } of snapshots) {
      const joined = joinEvidenceExport(parts, trust)
      const chain = readChain(joined.files)
      const { valid, spv } = await verifyChain(chain, { serverIdentityKey: trust.publisher })
      const exactHistory = valid && chain.length === states && chain.every((tx, index) =>
        tx.id('hex') === expectedIds[index] && Utils.toHex(joined.files.get(`transactions/${tx.id('hex')}.tx`)!) === tx.toHex())
      cases.push({
        states,
        unauthorisedStatus,
        public: await inspectPublic(bounded),
        authorised: {
          parts: parts.map(part => part.part.states),
          complete: joined.complete && joined.absent.length === 0,
          states: chain.length,
          exactHistory,
          spv,
          missingPartRejected: parts.every((_, index) =>
            !joinEvidenceExport(parts.filter((_, i) => i !== index), trust).complete),
          corruptPartRejected: !joinEvidenceExport(corruptLastProof(parts), trust).complete,
        },
      })
      if (states === 501 && joined.complete) {
        const replacement = newNode(trust.publisher)
        await admit(replacement, chain.map(tx => joined.files.get(`proofs/${tx.id('hex')}.beef`)!))
        const restored = await replacement.records.findByPassport(LONG_PASSPORT)
        expect(restored.map(item => item.txid)).toEqual(expectedIds)
        expect(restored.filter(item => !item.spent).map(item => item.txid)).toEqual([expectedIds.at(-1)])
        replayed = restored.length
      }
    }
    if (attempted) throw new Error('Recovery attempted a network request')
    return { trust, cases, replayed }
  } finally {
    globalThis.fetch = previousFetch
  }
}
