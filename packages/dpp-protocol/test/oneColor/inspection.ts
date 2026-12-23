// Disposable wallets and synthetic headers. No network submission or publication.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { GS1_ARTEFACTS_DIR_ENV, provisionGs1Artefacts } from '@bsv/dpp-credentials'
import { MerklePath, P2PKH, ProtoWallet, Transaction, type ChainTracker, type LockingScript } from '@bsv/sdk'
import {
  buildEpcisLifecycleAnchors, buildEpcisLifecycleClaim, epcisLifecycleClaimBytes, signEpcisLifecycleClaim,
  type EpcisLifecycleRole,
} from '@bsv/dpp-credentials/epcis-lifecycle'
import { didKeyFromIdentityKey } from '../../src/did.js'
import { priceLayout, checkFunding } from '../../oneColor/funding.js'
import { readGeneralPassport } from '../../oneColor/index.js'
import { capture, inspectionRules, type InspectionPolicy } from '../../oneColor/inspection.js'
import { digest } from '../../oneColor/record.js'
import { attachedSources, verifySpend } from '../../oneColor/transaction.js'
import { identity, issuer, proposedSpend, publisher } from './bicycle.js'
import type { exerciseFunding } from './funded.js'

type Fixture = Awaited<ReturnType<typeof exerciseFunding>>['fixture']
export const funded: Fixture = JSON.parse(readFileSync(new URL('./funded.json', import.meta.url), 'utf8'))
const { trust, transactions, acceptances, fundingTransactions } = funded
export const branch = { transactions: transactions.slice(0, 4), acceptances, fundingTransactions }
export const states = readGeneralPassport(branch.transactions, trust, acceptances, undefined, fundingTransactions).history
// Use the same pinned files and cache as the credentials and profiles tests.
// Only the test set-up may fetch missing GS1 files. Readers work offline.
process.env[GS1_ARTEFACTS_DIR_ENV] ||= fileURLToPath(new URL('../../../../node_modules/.cache/dpp-gs1', import.meta.url))
let provisioned: ReturnType<typeof provisionGs1Artefacts> | undefined
export async function prepareGs1() {
  const ruleset = await (provisioned ??= provisionGs1Artefacts())
  if (!ruleset.ok) throw new Error('Could not provision the pinned GS1 files in ' + ruleset.dir)
}
const testKey = (purpose: string) => publisher.deriveChild(issuer.toPublicKey(), purpose)
export const inspector = testKey('independent inspector')
export const service = testKey('anchor service')
export const keeper = testKey('inspection evidence custodian')

export class TestHeaders implements ChainTracker {
  readonly roots: Record<number, string> = {}
  currentHeight = async () => 900100
  isValidRootForHeight = async (root: string, height: number) => this.roots[height] === root
  include(tx: Transaction, height: number) {
    const hash = tx.id('hex')
    const proof = new MerklePath(height, [[{ offset: 0, hash: 'ab'.repeat(32) }, { offset: 1, hash, txid: true }]])
    this.roots[height] = proof.computeRoot(hash)
    tx.merklePath = proof
    return proof.toHex()
  }
}

export async function separateSpend(lockingScript: LockingScript, purpose: string, satoshis = 1) {
  const key = testKey('fund ' + purpose)
  const lock = new P2PKH().lock(key.toPublicKey().toHash())
  const tx = proposedSpend({ tx: new Transaction(1, [], [{ lockingScript: lock, satoshis: 1000 }]), index: 0 },
    key, [{ lockingScript, satoshis }])
  const sources = attachedSources(tx)
  const change = new P2PKH().lock(testKey('change ' + purpose).toPublicKey().toHash())
  const terms = { miningFee: { satoshis: 1, bytes: 1000 }, changeScript: change.toHex() }
  const price = priceLayout(tx, sources, terms, 500)
  tx.addOutput({ lockingScript: change, satoshis: price.changeSatoshis })
  await tx.sign()
  const cost = checkFunding(tx, sources, terms, 500, verifySpend(tx, sources), true)
  return { tx, cost }
}

export const eventId = 'https://inspections.example/events/012'
export const appointment = {
  identityKey: identity(inspector), validFrom: '2026-12-19T10:00:00.000Z', validUntil: '2026-12-19T11:00:00.000Z',
}

export async function inspected(options: {
  target?: number, role?: EpcisLifecycleRole, signer?: typeof inspector, step?: string, subject?: string,
  eventTime?: string, eventId?: string, anchorKey?: typeof service, disposition?: string,
} = {}, subject = { trust, states }) {
  const { trust, states } = subject
  const [, hold] = states
  await prepareGs1()
  const event = {
    type: 'ObjectEvent', action: 'OBSERVE', disposition: options.disposition ?? 'conformant', bizStep: options.step ?? 'inspecting',
    eventTime: options.eventTime ?? '2026-12-19T10:15:00.000Z', eventTimeZoneOffset: '+00:00',
    eventID: options.eventId ?? eventId, epcList: [options.subject ?? trust.subject],
  }
  const source = capture(states[options.target ?? 1], trust.assetId, event)
  const signer = options.signer ?? inspector
  const claim = buildEpcisLifecycleClaim({
    event, issuer: didKeyFromIdentityKey(identity(signer)), assertedRole: options.role ?? 'observer',
    authorityScope: [trust.passportId], issuedAt: '2026-12-19T10:20:00.000Z',
    bindings: [{ passportId: trust.passportId, field: 'epcList', level: 'instance', identifier: event.epcList[0] }],
    source: { relation: 'captured', sourceDigest: digest(source), mediaType: 'application/json', eventPointer: '/event' },
  })
  // Negative cases have a willing signer and a real anchor. The verifier
  // still uses the original appointment, event, subject and state.
  const rules = inspectionRules({ ...trust, subject: event.epcList[0] }, { eventId: event.eventID, observer: appointment })
  if (options.signer || options.role || options.eventTime) rules.authorityResolver = () => ({ status: 'supported' })
  const signed = await signEpcisLifecycleClaim(claim, new ProtoWallet(signer), rules)
  const key = options.anchorKey ?? service
  const [script] = await buildEpcisLifecycleAnchors(signed, identity(key), new ProtoWallet(key))
  const { tx, cost } = await separateSpend(script, 'inspection')
  const policy: InspectionPolicy = {
    recordId: hold.recordId, eventId, observer: appointment, anchorPoint: tx.id('hex') + ':0', anchoredBy: identity(service),
  }
  const headers = new TestHeaders()
  const evidence = {
    source: Uint8Array.from(source), claim: Uint8Array.from(epcisLifecycleClaimBytes(signed)),
    anchor: tx.toHex(), proof: headers.include(tx, 900010),
  }
  return { policy, evidence, headers, tx, cost }
}
