import {
  Beef,
  Hash,
  LockingScript,
  MerklePath,
  PrivateKey,
  ProtoWallet,
  Transaction,
  TransactionSignature,
  UnlockingScript,
  Utils,
  type PublicKey,
} from '@bsv/sdk'
import type { Engine, LookupService } from '@bsv/overlay'
import { PeerEngine } from '../src/peerEngine.js'
import { readFileSync } from 'node:fs'
import { buildLockingScript, completeState, ownerBlobHash, type DppState, type DppStateData } from '@bsv/dpp-protocol'
import { DppTopicManager, type DppAdmissionOptions } from '../src/tmDpp.js'
import { DppLookupService } from '../src/lsDpp.js'
import { AttestationTopicManager } from '../src/tmAttestation.js'
import { AttestationLookupService } from '../src/lsAttestation.js'
import { InMemoryAttestationStorage } from '../src/attestationStorage.js'
import { InMemoryDppStorage } from '../src/storage.js'
import { InMemoryOverlayStorage } from '../src/engineStorage.js'
import { syncConfigurationFor } from '../src/sync.js'
import type { PublisherPolicyConfig } from '../src/policyConfig.js'
import type { NodeComponents } from '../src/index.js'

/**
 * Shared by the tests of the extension routes: the same synthetic keys and
 * transaction shapes engine.test.ts and http.test.ts build inline, so a
 * retraction, an export and a policy test read the same way as the admission
 * tests do, plus the chain fixture admitted the way a backfill announces it.
 * Test keys, published on purpose; nothing derived from them will ever hold a
 * satoshi.
 */

export const makerPriv = PrivateKey.fromHex('11'.repeat(32))
export const serverPriv = PrivateKey.fromHex('22'.repeat(32))
export const ownerPriv = PrivateKey.fromHex('33'.repeat(32))
export const makerWallet = new ProtoWallet(makerPriv)
export const serverWallet = new ProtoWallet(serverPriv)
export const SERVER_ID = serverPriv.toPublicKey().toString()
export const lockKey: PublicKey = makerPriv.toPublicKey()

export const PASSPORT_ID = 'https://dpp.example.org/01/09521234000013/21/EXT-1'
export const UID = 'EXT-UID-1'
export const ANYONE = new LockingScript([{ op: 0x51 }])
const SIGHASH = TransactionSignature.SIGHASH_ALL | TransactionSignature.SIGHASH_FORKID

export function makeData(overrides: Partial<DppStateData> = {}): DppStateData {
  return {
    passportId: PASSPORT_ID,
    op: 'ACTIVATE',
    timestamp: '2026-07-26T09:00:00Z',
    ownerIdentityKey: ownerPriv.toPublicKey().toString(),
    actorIdentityKey: makerPriv.toPublicKey().toString(),
    actorKeyId: 'maker',
    eventData: '',
    payloadPublic: JSON.stringify({ name: 'Hearth 10', dataCarrier: UID }),
    payloadOwnerHash: ownerBlobHash([1, 2, 3]),
    previousTxid: '',
    ...overrides,
  }
}

let fundingNonce = 0

/** Give each synthetic funding coin a distinct outpoint. */
export function fundingTx(): Transaction {
  const tx = new Transaction()
  tx.lockTime = ++fundingNonce
  tx.addOutput({ satoshis: 10_000, lockingScript: ANYONE })
  // Each simulated one-transaction block has its own root, so it needs a distinct height.
  tx.merklePath = MerklePath.fromCoinbaseTxidAndHeight(tx.id('hex'), 700_000 + fundingNonce)
  return tx
}

/** The DPP output is `<pubkey> OP_CHECKSIG <fields> OP_2DROP...`: a plain signature push unlocks it, the way P2PK does. */
export function unlockDppOutput(spending: Transaction, inputIndex: number, key: PrivateKey = makerPriv): UnlockingScript {
  const input = spending.inputs[inputIndex]
  const source = input.sourceTransaction!
  const sourceOutput = source.outputs[input.sourceOutputIndex]
  const preimage = TransactionSignature.format({
    sourceTXID: source.id('hex'),
    sourceOutputIndex: input.sourceOutputIndex,
    sourceSatoshis: sourceOutput.satoshis!,
    transactionVersion: spending.version,
    otherInputs: spending.inputs.filter((_, i) => i !== inputIndex),
    outputs: spending.outputs,
    inputIndex,
    subscript: sourceOutput.lockingScript,
    inputSequence: input.sequence ?? 0xffffffff,
    lockTime: spending.lockTime,
    scope: SIGHASH,
  })
  const raw = key.sign(Hash.sha256(preimage))
  const signature = new TransactionSignature(raw.r, raw.s, SIGHASH)
  const der = [...signature.toChecksigFormat()]
  return new UnlockingScript([{ op: der.length, data: der }])
}

/** A genesis transaction, spending a synthetic mined funding output. `server` defaults to the key the engines here check. */
export async function genesisTx(
  overrides: Partial<DppStateData> = {},
  server: ProtoWallet = serverWallet
): Promise<{ tx: Transaction; state: DppState }> {
  const state = await completeState(makeData(overrides), makerWallet, server)
  const funding = fundingTx()
  const tx = new Transaction()
  tx.addInput({ sourceTransaction: funding, sourceOutputIndex: 0, unlockingScript: new UnlockingScript([]) })
  tx.addOutput({ satoshis: 1, lockingScript: buildLockingScript(state, lockKey) })
  tx.addOutput({ satoshis: 9_000, lockingScript: ANYONE })
  return { tx, state }
}

/** A later state spending the previous transaction's DPP output at index 0, properly unlocked. */
export async function eventTx(
  previous: Transaction,
  overrides: Partial<DppStateData> = {},
  server: ProtoWallet = serverWallet
): Promise<{ tx: Transaction; state: DppState }> {
  const state = await completeState(
    makeData({
      op: 'SOLD',
      timestamp: '2026-07-26T10:00:00Z',
      eventData: '{"channel":"store"}',
      previousTxid: previous.id('hex'),
      ...overrides,
    }),
    makerWallet,
    server
  )
  const funding = fundingTx()
  const tx = new Transaction()
  tx.addInput({ sourceTransaction: previous, sourceOutputIndex: 0, unlockingScript: new UnlockingScript([]) })
  tx.addInput({ sourceTransaction: funding, sourceOutputIndex: 0, unlockingScript: new UnlockingScript([]) })
  tx.addOutput({ satoshis: 1, lockingScript: buildLockingScript(state, lockKey) })
  tx.addOutput({ satoshis: 9_000, lockingScript: ANYONE })
  tx.inputs[0].unlockingScript = unlockDppOutput(tx, 0)
  return { tx, state }
}

/**
 * A later state funded the way a wallet-backed writer funds one: it spends
 * the previous transaction's DPP output at index 0 and its change at index 1,
 * so two inputs name the same predecessor. The reference application writes
 * every state this way, and the fixtures never did, which is how a
 * synchronisation defect stayed invisible to every test.
 */
export async function changeFundedEventTx(
  previous: Transaction,
  overrides: Partial<DppStateData> = {},
  server: ProtoWallet = serverWallet
): Promise<{ tx: Transaction; state: DppState }> {
  const state = await completeState(
    makeData({
      op: 'SOLD',
      timestamp: '2026-07-26T10:00:00Z',
      eventData: '{"channel":"store"}',
      previousTxid: previous.id('hex'),
      ...overrides,
    }),
    makerWallet,
    server
  )
  const tx = new Transaction()
  tx.addInput({ sourceTransaction: previous, sourceOutputIndex: 0, unlockingScript: new UnlockingScript([]) })
  tx.addInput({ sourceTransaction: previous, sourceOutputIndex: 1, unlockingScript: new UnlockingScript([]) })
  tx.addOutput({ satoshis: 1, lockingScript: buildLockingScript(state, lockKey) })
  tx.addOutput({ satoshis: 8_000, lockingScript: ANYONE })
  tx.inputs[0].unlockingScript = unlockDppOutput(tx, 0)
  return { tx, state }
}

/**
 * The genesis of another passport funded from `funder`'s change at index 1,
 * the way a wallet-backed writer funds a new passport from whatever change it
 * holds, including the change of a different lineage's latest state.
 */
export async function crossFundedGenesisTx(
  funder: Transaction,
  overrides: Partial<DppStateData> = {},
  server: ProtoWallet = serverWallet
): Promise<{ tx: Transaction; state: DppState }> {
  const state = await completeState(makeData(overrides), makerWallet, server)
  const tx = new Transaction()
  tx.addInput({ sourceTransaction: funder, sourceOutputIndex: 1, unlockingScript: new UnlockingScript([]) })
  tx.addOutput({ satoshis: 1, lockingScript: buildLockingScript(state, lockKey) })
  tx.addOutput({ satoshis: 7_000, lockingScript: ANYONE })
  return { tx, state }
}

export interface TestStores {
  storage: InMemoryOverlayStorage
  records: InMemoryDppStorage
  attestations: InMemoryAttestationStorage
}

export interface TestNode extends TestStores {
  engine: Engine
  lookupServices: Record<string, LookupService>
  components: NodeComponents
}

export interface NodeOptions {
  /** The verified chain, wired into both topic managers and reported by the capability document. */
  publisherPolicy?: PublisherPolicyConfig
  /** ANCHOR_SERVICE_KEYS for the anchor rail; empty admits any well-formed anchor. */
  anchorServices?: string[]
  /** SYNC_PEERS: the Engine synchronises tm_dpp and tm_attestation from these. */
  syncPeers?: string[]
  syncIntervalMs?: number
  /** PUBLIC_URL, which the Engine removes from its own peer list. */
  hostingURL?: string
  /** The clock the anchor topic reads admission time from. */
  now?: () => Date
  /** Reuse a stopped node's stores: what a restart is, in process. */
  stores?: TestStores
  /** Silence the Engine's own log lines (the GASP sync narration); refusals logged by the topic managers still reach console. */
  quiet?: boolean
}

const silence = (): void => {}

/**
 * A real Engine over in-memory stores and a fixture header source, with the
 * pieces the extension routes need beside it. `admittedOutputs` is wired as
 * the node does it, so a state whose BEEF omits its predecessor is judged
 * against the predecessor this node holds.
 */
export function newNode(identityKey: string = SERVER_ID, admission: DppAdmissionOptions = {}, options: NodeOptions = {}): TestNode {
  const storage = options.stores?.storage ?? new InMemoryOverlayStorage()
  const records = options.stores?.records ?? new InMemoryDppStorage()
  const attestations = options.stores?.attestations ?? new InMemoryAttestationStorage()
  const chain = options.publisherPolicy?.chain ?? admission.publisherPolicy
  const lookupServices: Record<string, LookupService> = {
    ls_dpp: new DppLookupService(records),
    ls_attestation: new AttestationLookupService(attestations),
  }
  const peers = options.syncPeers ?? []
  const logger = options.quiet
    ? ({ ...console, log: silence, info: silence, warn: silence, error: silence } as typeof console)
    : console
  const engine = new PeerEngine(
    {
      tm_dpp: new DppTopicManager(identityKey, { ...admission, publisherPolicy: chain, admittedOutputs: storage }),
      tm_attestation: new AttestationTopicManager(options.anchorServices ?? [], { publisherPolicy: chain, now: options.now }),
    },
    lookupServices,
    storage,
    { currentHeight: async () => 900_000, isValidRootForHeight: async () => true },
    options.hostingURL,
    undefined,
    undefined,
    undefined,
    undefined,
    syncConfigurationFor({ peers, legacy: false }, { passport: 'tm_dpp', attestation: 'tm_attestation', legacy: 'tm_uora_dpp' }),
    false,
    '[OVERLAY_ENGINE] ',
    false,
    undefined,
    logger
  )
  return {
    engine,
    storage,
    records,
    attestations,
    lookupServices,
    components: {
      records,
      engineStorage: storage,
      lookupServices,
      publisherPolicy: options.publisherPolicy,
      serviceIdentityKey: identityKey === '' ? undefined : identityKey,
      anchorServiceKeys: options.anchorServices ?? [],
      ...(peers.length === 0 ? {} : { sync: { peers, intervalMs: options.syncIntervalMs ?? 0 } }),
    },
  }
}

export interface FixtureChain {
  passportId: string
  uid: string
  serverKey: string
  /** The six pinned transactions, each given a synthetic proof at a distinct height. */
  txs: Transaction[]
  /** Each state atomic over its whole stored chain, the shape a backfill announces. */
  beefs: number[][]
  outputIndexes: number[]
}

/**
 * `fixtures/chain-v1.json`, prepared the way `scripts/announce.ts` announces a
 * stored chain: every state given its own (synthetic) merkle path, then each
 * submitted as the atomic subject of a BEEF holding every predecessor, so the
 * topic manager finds the parent's bytes and the engine's SPV
 * check is satisfied by the proof. The fixture's own transactions are unfunded
 * and, for four of six states, unsigned at the input, so nothing else would
 * admit them through a real Engine, which is exactly the backfill situation
 * the proven shape exists for.
 */
export function fixtureChain(): FixtureChain {
  const fixture = JSON.parse(readFileSync(new URL('../../../fixtures/chain-v1.json', import.meta.url), 'utf8')) as {
    serverKey: string
    states: Array<{ rawTx: string; txid: string; outputIndex: number; data: { passportId: string; payloadPublic: string } }>
  }
  const txs = fixture.states.map((s, i) => {
    const tx = Transaction.fromHex(s.rawTx)
    tx.merklePath = MerklePath.fromCoinbaseTxidAndHeight(tx.id('hex'), 800_100 + i)
    return tx
  })
  const beefs = txs.map((tx, i) => {
    const beef = new Beef()
    for (const earlier of txs.slice(0, i + 1)) beef.mergeTransaction(earlier)
    return atomicOver(beef, tx.id('hex'))
  })
  const payload = JSON.parse(fixture.states[0].data.payloadPublic) as { dataCarrier: string }
  return {
    passportId: fixture.states[0].data.passportId,
    uid: payload.dataCarrier,
    serverKey: fixture.serverKey,
    txs,
    beefs,
    outputIndexes: fixture.states.map((s) => s.outputIndex),
  }
}

/**
 * The atomic frame (BRC-95: the prefix, the subject txid reversed, then the
 * BEEF) over a whole BEEF. Since `@bsv/sdk` 2.4.2 `Beef.toBinaryAtomic`
 * serialises exactly the subject and its unproven ancestry, so a proven
 * predecessor merged beside a proven subject is dropped; the backfill shape
 * these tests exercise, the subject atomic over the whole stored chain, is
 * framed here by hand and reads back through `Transaction.fromBEEF` and
 * `Beef.fromBinary` exactly as before.
 */
export function atomicOver(beef: Beef, subjectTxid: string): number[] {
  const txid = Utils.toArray(subjectTxid, 'hex').reverse()
  return [0x01, 0x01, 0x01, 0x01, ...txid, ...beef.toBinary()]
}

export const JSON_BODY = { 'Content-Type': 'application/json' }
export const OCTET = { 'Content-Type': 'application/octet-stream' }

/** `Response.json()` answers `unknown`; every assertion here wants a record. */
export async function bodyOf(response: Response): Promise<Record<string, any>> {
  return (await response.json()) as Record<string, any>
}

export async function submitBeef(base: string, beef: number[], headers: Record<string, string> = {}): Promise<Response> {
  return await fetch(`${base}/submit`, {
    method: 'POST',
    headers: { ...OCTET, 'x-topics': JSON.stringify(['tm_dpp']), ...headers },
    body: new Uint8Array(beef),
  })
}

export async function lookupPassport(base: string, query: object): Promise<Array<{ beef: number[]; outputIndex: number }>> {
  const response = await fetch(`${base}/lookup`, {
    method: 'POST',
    headers: JSON_BODY,
    body: JSON.stringify({ service: 'ls_dpp', query }),
  })
  const answer = await bodyOf(response)
  return answer.outputs as Array<{ beef: number[]; outputIndex: number }>
}
