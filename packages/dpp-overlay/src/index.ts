/**
 * The DPP overlay node: an HTTP host for two rails, wrapping the
 * `@bsv/overlay` Engine.
 *
 *   the passport   `tm_dpp` admits states, `ls_dpp` resolves them
 *   the anchors    `tm_attestation` admits generic anchors, `ls_attestation`
 *                  looks them up; `tm_uora_dpp` and `ls_uora_dpp` carry the
 *                  historical UORA anchors
 *
 * The wire contract is the ecosystem's standard one (BRC-22 submit, BRC-24
 * lookup), pinned as OpenAPI in `contracts/overlay.yaml`:
 *
 *   POST /submit   application/octet-stream body = BEEF bytes
 *                  X-Topics: ["tm_dpp"]            -> STEAK as JSON, plus an
 *                  X-Admission answer header (topic=admitted|duplicate|none)
 *                  and, for a refused state, X-Admission-Refusal naming why
 *                  (topic=code, the codes in tmDpp.ts)
 *                  Authorization: Bearer <token>   when SUBMIT_TOKEN is set
 *   POST /lookup   {"service":"ls_dpp","query":{"passportId"|"uid"|"gs1Key": "..."}}
 *                  {"service":"ls_uora_dpp","query":{"issuer":"did:key:z..."}}
 *                                                  -> {type:"output-list",
 *                                                      outputs:[{beef,outputIndex}]}
 *   POST /arc-ingest {"txid","merklePath","blockHeight"}
 *                                                  -> the proof, checked and
 *                  applied to the held state (spec/services.md section 2);
 *                  X-Callback-Token or bearer when ARC_CALLBACK_TOKEN is set
 *   GET  /health                                   -> {status:"ok",...}
 *
 * And the extensions this reference deployment serves beside them, each in
 * the shape a contract in `contracts/` fixes:
 *
 *   GET  /publisher-policy                         -> the signed
 *                  dpp-publisher-policy@1 chain this index admits under, oldest
 *                  first, as it verified it at boot and, where it registers
 *                  publishers, with every version appended since, verified as
 *                  an extension of the chain; 404 without a policy. A reader
 *                  verifies it against operator keys it got elsewhere
 *   GET  /capabilities                             -> the capability document
 *                  (contracts/capabilities.schema.json), built from constants
 *                  and configuration, never typed by hand
 *   GET  /history?passportId=|uid=&limit=&cursor=  -> one page of a stable
 *                  snapshot (contracts/paginated-history.schema.json), the
 *                  export beside the bounded lookup; a reference feature of
 *                  this package, not part of the overlay contract
 *   GET  /evidence-package?passportId=             -> dpp-evidence-package@1
 *                  as {manifest, files} (contracts/evidence-package.schema.json),
 *                  signed by the BRC-42 child of EXPORTER_PRIVATE_KEY for the
 *                  passport; 503 when it is unset; bounded to the newest 500
 *                  states, the rest declared absent
 *   GET  /evidence-export?passportId=&cursor=      -> one part of the complete
 *                  export (schemas/evidence-export.schema.json), a reference
 *                  feature of this package: a package over a contiguous
 *                  sequence range of one snapshot, oldest first, bounded by
 *                  states and bytes, resumed by cursor;
 *                  Authorization: Bearer <token> when EXPORT_TOKEN is set
 *   POST /retract  {"txid","outputIndex","reason"} -> removes a state the
 *                  network refused, behind the /submit bearer; 409 when the
 *                  state is proven, spent or known to the chain tracker
 *   POST /requestSyncResponse, POST /requestForeignGASPNode
 *                                                  -> the upstream GASP
 *                  routes a peer synchronises from, exactly as the overlay
 *                  protocol defines them
 *
 * Everything is environment; an unset variable switches its feature off or
 * falls back, and only a missing identity key (or a policy file that does not
 * verify) fails the boot. See the Configuration table in this package's
 * README.
 *
 * This file is both the entry point and a library: it boots only when node
 * runs it directly, so tests can drive `createRequestHandler` and
 * `startOverlayService` without a container.
 *
 * Deliberately absent: a Broadcaster and an Advertiser. The app's wallet has
 * already broadcast the transaction by the time it announces it here, so a
 * second broadcast would only add a failure mode; and SHIP/SLAP advertising
 * would need this service to hold a funded wallet of its own. Neither is
 * needed for the demo, and both can be added later without changing the wire.
 * Peer synchronisation is present but static: SYNC_PEERS names the operators
 * this node pulls from through the SDK's GASP (sync.ts), and a state a peer
 * offers passes the same topic managers as one a writer announces.
 * Because this host does not broadcast, no broadcaster's callback reaches it
 * on its own: merkle proofs arrive through POST /arc-ingest, pushed by the
 * writer once its wallet has them or by a broadcaster whose callback URL a
 * writer pointed here (spec/writing.md section 7). Re-announcing a mined state
 * would not do it: the engine skips a txid it already holds.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { MongoClient, type Db } from 'mongodb'
import {
  MerklePath,
  PrivateKey,
  Transaction,
  Utils,
  type ChainTracker,
  type STEAK,
} from '@bsv/sdk'
import type { Engine, LookupService } from '@bsv/overlay'
import { PeerEngine } from './peerEngine.js'
import { DppTopicManager, DPP_TOPIC, type AdmissionRefusals } from './tmDpp.js'
import { DppLookupService, DPP_SERVICE } from './lsDpp.js'
import { InMemoryDppStorage, MongoDppStorage, type DppRecordStore } from './storage.js'
import { MANAGED_CUSTODY_EXPORT_PROFILE, findDppOutputs, verifyServerSignature } from '@bsv/dpp-protocol'
import { tokenDigest, tokenStoreFromEnvironment, writeAccessWarnings, type PublisherTokenStore, type TokenUse } from './publisherTokens.js'
import { identityKeyFromDidKey, tryParseUoraAnchor } from './uoraAnchor.js'
import { decodeAttestationAnchor } from './attestationAnchor.js'
import { InMemoryOverlayStorage, MongoOverlayStorage, type RetractableStorage } from './engineStorage.js'
import { UoraAnchorTopicManager } from './tmUoraDpp.js'
import { UoraAnchorLookupService, UORA_SERVICE, UORA_TOPIC } from './lsUoraDpp.js'
import { AttestationTopicManager, ATTESTATION_TOPIC } from './tmAttestation.js'
import { AttestationLookupService, ATTESTATION_SERVICE } from './lsAttestation.js'
import { InMemoryAttestationStorage, MongoAttestationStorage, validateAttestationQuery, type AttestationStore } from './attestationStorage.js'
import {
  InMemoryUoraAnchorStorage,
  MongoUoraAnchorStorage,
  type UoraAnchorStore,
} from './anchorStorage.js'
import { MAX_BODY_BYTES, MAX_PAGE_SIZE } from './limits.js'
import { buildCapabilities, declaredCustodyProfile, implementationIdentity, operatorProfileFor } from './capabilities.js'
import { HistoryError, HistoryPaginator } from './history.js'
import { buildEvidenceExportPart, buildEvidencePackage, PublicDisclosureRefused } from './evidenceExport.js'
import { RetractionRefused, retractOutput } from './retraction.js'
import { policyKeysFor, publisherPolicyFromEnvironment, type PublisherPolicyConfig } from './policyConfig.js'
import { inspectRegistration } from '@bsv/dpp-protocol'
import { RegistrationRateLimiter, processRegistration, refreshPolicyChain, registrationSettingsFromEnvironment, registrationStoreFromEnvironment, sameIndexUrl, sourceAddress, type RegistrationSettings } from './registration.js'
import { startPeerSynchronisation, syncConfigurationFor, syncSettingsFromEnvironment, type SyncSettings } from './sync.js'
import { discoverySettingsFromEnvironment, shipAdvertLookup, startPeerDiscovery, type DiscoverySettings } from './discovery.js'
import { advertiseIndex, advertiserWallet, advertisingSettingsFromEnvironment } from './advertise.js'
import { headerTracker, pacedChainTracker, withProofDeadline } from './headerSource.js'

export const TOPIC = DPP_TOPIC
export const SERVICE = DPP_SERVICE
export { UORA_SERVICE, UORA_TOPIC }
export { ATTESTATION_SERVICE, ATTESTATION_TOPIC }
/** How long a stop waits for in-flight requests before it gives up. */
const SHUTDOWN_GRACE_MS = 10_000

/** The slice of the Engine the HTTP layer uses, so a test can stand one in. */
export type OverlayEngine = Pick<
  Engine,
  | 'submit'
  | 'lookup'
  | 'listTopicManagers'
  | 'listLookupServiceProviders'
  | 'handleNewMerkleProof'
  | 'getDocumentationForTopicManager'
  | 'getDocumentationForLookupServiceProvider'
  | 'provideForeignSyncResponse'
  | 'provideForeignGASPNode'
> & {
  /** The Engine's topic managers, read for the refusal reason a manager recorded (`AdmissionRefusals`); a stand-in engine may omit them. */
  managers?: Engine['managers']
  /** An authoritative record for this exact topic and transaction, including spends without successors. */
  hasRecordedSubmission?(topic: string, txid: string): Promise<boolean>
}

/**
 * The stores, services and policy the extension routes work on, which the
 * Engine does not expose through its own surface. `/history` and
 * `/evidence-package` read the record store and the engine storage;
 * `/retract` removes from both and tells the lookup services; `/capabilities`
 * reports the policy. Without them, the read routes answer 503 by name and the
 * capability document describes a node with no configured policy.
 */
export interface NodeComponents {
  records: DppRecordStore
  engineStorage: RetractableStorage
  lookupServices: Record<string, LookupService>
  publisherPolicy?: PublisherPolicyConfig
  serviceIdentityKey?: string
  anchorServiceKeys?: string[]
  /** CONTROL_AUTHORITIES and ACCEPTANCE_COMMITMENT, the version 2 admission options (`spec/record-model-v2.md` §6, `spec/managed-custody.md`). */
  controlAuthorities?: string[]
  managedAcceptance?: boolean
  custodyExportProfile?: typeof MANAGED_CUSTODY_EXPORT_PROFILE
  /**
   * SYNC_PEERS and SYNC_INTERVAL_MS, reported by the capability document; the
   * Engine holds the same peers as its syncConfiguration. With discovery,
   * `peers` is replaced after each plan by every peer the round asks, and
   * `staticPeers` keeps the named ones.
   */
  sync?: Pick<SyncSettings, 'peers' | 'intervalMs' | 'rescan'> & { legacy?: boolean; staticPeers?: string[]; discovery?: DiscoverySettings }
  /** ADVERTISE=1, reported by the capability document. */
  advertising?: boolean
  /**
   * The per-publisher write tokens (`publisherTokens.ts`): a bearer bound to
   * one key and one use, checked on POST /submit, /retract and /arc-ingest
   * beside the legacy operator-wide tokens. Absent on a node built without
   * stores, which then has the legacy tokens only.
   */
  publisherTokens?: PublisherTokenStore
  /**
   * REGISTRATION=open|approval (`registration.ts`): POST /register appends a
   * policy version for a registering publisher and issues its tokens. Absent,
   * the route answers 404 and the capability document says so.
   */
  registration?: RegistrationSettings
}

/** Whether a node pulls from peers it names or discovers, as its capability document and evidence packages reckon it. */
export function synchronisingIn(components: Pick<NodeComponents, 'sync'> | undefined): boolean {
  return (components?.sync?.peers.length ?? 0) > 0 || components?.sync?.discovery?.enabled === true
}

export interface OverlayHttpOptions {
  /**
   * Shared secret required as `Authorization: Bearer` on POST /submit and
   * POST /retract, the two routes that change what the index holds.
   * `/lookup` and `/health` stay open: browser verification is a stated goal,
   * and a read costs no header quota. Unset leaves both open too, which is only
   * acceptable on a container nobody else can reach.
   */
  submitToken?: string
  /**
   * Shared secret required on POST /arc-ingest, as `Authorization: Bearer` or
   * as `X-Callback-Token`, the two ways an ARC-compatible broadcaster sends the
   * token it was given at submission. Unset leaves the route open; every proof
   * is still verified against the header source before it is stored, so an
   * open route costs header quota rather than truth.
   */
  proofToken?: string
  /**
   * The header source a pushed proof is validated against before it is
   * applied, normally the same one the engine verifies submissions with.
   * A scripts-only engine cannot ingest proofs. With no extra tracker here,
   * the engine performs its own header check.
   */
  chainTracker?: ChainTracker | 'scripts only'
  /** Includes queueing and header checks. Leave time for a five-second caller to receive the result. */
  proofTimeoutMs?: number
  /** Reported by /health. */
  network?: string
  /** Reported by /health. Defaults to the moment the handler was made. */
  startedAt?: string
  /**
   * The address to bind. Unset binds the wildcard, which is what a container
   * wants and what `runFromEnvironment()` selects unless HOST is set.
   *
   * **A test must set this, and the reason is not tidiness.** A wildcard bind
   * on an ephemeral port succeeds even when another process already holds that
   * exact port bound to `127.0.0.1` alone: there is no `EADDRINUSE`, and
   * `address().port` reports the port as though it were ours. A request to
   * `127.0.0.1` then goes to the more specific binding, so the caller is
   * answered by the other process and the service it started never sees the
   * request. Found on 2026-08-06 behind an intermittent failure in
   * `test/http.test.ts`: a Logitech daemon holding three ports at the bottom of
   * the ephemeral range answered `501` with an empty body, which surfaces
   * either as a wrong status or as `Unexpected end of JSON input`, roughly once
   * in a hundred server starts. Binding the loopback explicitly makes the
   * socket a caller reaches the socket that was bound.
   */
  host?: string
  /** What the extension routes work on; see `NodeComponents`. */
  components?: NodeComponents
  /**
   * EXPORTER_PRIVATE_KEY: the exporter's identity key, hex, a key of its own.
   * Every evidence-package manifest names its public key as exporter.id and
   * is signed by its BRC-42 child for [1, 'dpp evidence package v1'], the
   * passport identifier and counterparty anyone (spec/portable-evidence.md
   * section 2), and the capability document names it as exporterIdentityKey.
   * Unset, GET /evidence-package answers 503 export-unavailable and the
   * capability document lists the export as unsupported. Malformed, the
   * handler refuses to be built, which is the boot.
   */
  exportIdentityKey?: string
  /**
   * EXPORT_TOKEN: shared secret required as `Authorization: Bearer` on GET
   * /evidence-export, the complete export, whose parts are each bounded but
   * whose number is not. Unset leaves it open, as GET /history is; the bounded
   * GET /evidence-package stays open either way, and the capability document
   * says which.
   */
  exportToken?: string
  /**
   * Whether the network knows a transaction, for POST /retract: asked of the
   * header source's operator before an output is removed. Unset when there is
   * no header source (CHAIN_TRACKER=scripts-only); the retraction then runs on
   * the local merkle-path check alone and its answer says so.
   */
  knownOnChain?: (txid: string) => Promise<boolean>
  /** The clock: snapshot expiry, export time and the policy's "active now" read it. Injectable for tests. */
  now?: () => Date
}

/** An error that answers with something other than the default 400. */
class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

/** A refusal the wire names, so a client branches on `error` and reads `description` as prose. */
class NamedError extends HttpError {
  constructor(
    status: number,
    readonly code: string,
    message: string,
    readonly hint?: string
  ) {
    super(status, message)
  }
}

function json(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): void {
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
    'Access-Control-Allow-Origin': '*',
    ...headers,
  })
  response.end(payload)
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = chunk as Buffer
    size += buffer.length
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'request body too large')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

function topicsFrom(request: IncomingMessage): string[] {
  const header = request.headers['x-topics']
  const raw = Array.isArray(header) ? header[0] : header
  if (raw == null || raw === '') return [TOPIC]
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new HttpError(400, 'X-Topics must be a JSON array of strings')
  }
  if (!Array.isArray(parsed) || parsed.some((t) => typeof t !== 'string')) {
    throw new HttpError(400, 'X-Topics must be a JSON array of strings')
  }
  return parsed as string[]
}

/**
 * BRC-22 allows off-chain values to ride along with the BEEF, length-prefixed.
 * The app never sends them; supporting the header keeps a standard client
 * (the SDK's SHIPBroadcaster) from being silently mis-parsed.
 */
function splitBody(
  request: IncomingMessage,
  body: Buffer
): {
  beef: number[]
  offChainValues?: number[]
} {
  const flag = request.headers['x-includes-off-chain-values']
  if (flag !== 'true') return { beef: [...body] }
  const reader = new Utils.Reader([...body])
  const length = reader.readVarIntNum()
  return { beef: reader.read(length), offChainValues: reader.read() }
}

/**
 * Constant-time bearer comparison. The token is a shared secret rather than a
 * per-caller credential, so the only thing worth denying an attacker is a
 * byte-at-a-time oracle.
 */
function bearerAccepted(request: IncomingMessage, expected: string): boolean {
  const header = request.headers.authorization
  const raw = Array.isArray(header) ? header[0] : header
  if (raw == null) return false
  // The scheme is checked by fixed-width prefix and the token is what follows
  // it, trimmed: no regex over the caller-controlled value, so a header of
  // many spaces costs linear time.
  const trimmed = raw.trim()
  if (trimmed.length < 7 || trimmed.slice(0, 6).toLowerCase() !== 'bearer' || !/\s/.test(trimmed[6])) return false
  const token = trimmed.slice(7).trim()
  if (token === '') return false
  return secretsEqual(token, expected)
}

function secretsEqual(given: string, expected: string): boolean {
  const a = Buffer.from(given, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/** The bearer a request presents, or undefined: the scheme by fixed-width prefix, the token trimmed, no regex over the value. */
function bearerToken(request: IncomingMessage): string | undefined {
  const header = request.headers.authorization
  const raw = Array.isArray(header) ? header[0] : header
  if (raw == null) return undefined
  const trimmed = raw.trim()
  if (trimmed.length < 7 || trimmed.slice(0, 6).toLowerCase() !== 'bearer' || !/\s/.test(trimmed[6])) return undefined
  const token = trimmed.slice(7).trim()
  return token === '' ? undefined : token
}

/** The token a callback presents: the bearer, else X-Callback-Token. */
function callbackToken(request: IncomingMessage): string | undefined {
  const bearer = bearerToken(request)
  if (bearer != null) return bearer
  const header = request.headers['x-callback-token']
  const raw = Array.isArray(header) ? header[0] : header
  const token = raw?.trim() ?? ''
  return token === '' ? undefined : token
}

/** Who a write request is from: the operator (a legacy token), one publisher (a per-publisher token), nobody in particular (an open route), or refused. */
type Writer = 'operator' | 'open' | { publisherKey: string } | { refused: string } | { unavailable: true }

/** The answer every write route gives when the token store cannot be read: fixed words, no path, no detail. */
const STORE_UNAVAILABLE = 'token store unavailable; try again'

/**
 * Resolve the writer before the body is read (`publisherTokens.ts`). The
 * legacy token for the route, when set, is compared constant-time and names
 * the operator, who may write anything. Otherwise the per-publisher store is
 * asked: an unknown, revoked or wrong-use token is refused by name. With
 * neither a legacy token nor a store the route is open.
 */
async function resolveWriter(
  request: IncomingMessage,
  route: string,
  use: TokenUse,
  legacy: string | undefined,
  store: PublisherTokenStore | undefined,
  legacyDescription: string
): Promise<Writer> {
  const token = use === 'callback' ? callbackToken(request) : bearerToken(request)
  if (legacy != null && token != null && secretsEqual(token, legacy)) return 'operator'
  if (store == null) return legacy == null ? 'open' : { refused: legacyDescription }
  if (token == null) return { refused: `${route} requires a ${use} token` }
  let record
  try {
    record = await store.find(tokenDigest(token))
  } catch (cause) {
    // A corrupt or unreadable store is the operator's problem, logged here;
    // the caller learns only that the service cannot answer now.
    console.warn(`${route}: the token store could not be read:`, cause instanceof Error ? cause.message : cause)
    return { unavailable: true }
  }
  if (record == null) return { refused: `${route} requires a ${use} token` }
  if (record.revokedAt != null) return { refused: `${route}: this token was revoked at ${record.revokedAt}` }
  if (record.use !== use) return { refused: `${route} requires a ${use} token; this is a ${record.use} token` }
  return { publisherKey: record.publisherKey }
}

/**
 * Whether every passport state and every anchor among a transaction's outputs
 * (or the one at `onlyIndex`) was signed by the key a token belongs to: the
 * state's publisher countersignature verifies under it, or the anchor names
 * it as its anchoring service. Returns the first mismatch, one sentence, or
 * undefined. Outputs that are neither are not this check's business.
 */
function signerMismatch(tx: Transaction, publisherKey: string, onlyIndex?: number): string | undefined {
  const key = publisherKey.toLowerCase()
  const states = new Map(findDppOutputs(tx).map((o) => [o.outputIndex, o.state]))
  for (let index = 0; index < tx.outputs.length; index += 1) {
    if (onlyIndex != null && index !== onlyIndex) continue
    const script = tx.outputs[index].lockingScript
    const state = states.get(index)
    if (state != null) {
      if (!verifyServerSignature(state, key)) return `output ${index} is a passport state whose publisher signature does not verify under the token's key ${key}`
      continue
    }
    const anchor = decodeAttestationAnchor(script)
    if (anchor != null) {
      if (anchor.anchoredBy.toLowerCase() !== key) return `output ${index} is an anchor by ${anchor.anchoredBy}, not the token's key ${key}`
      continue
    }
    const legacyAnchor = tryParseUoraAnchor(script)
    if (legacyAnchor != null) {
      const by = legacyAnchor.anchoredBy.startsWith('did:key:') ? identityKeyFromDidKey(legacyAnchor.anchoredBy) : legacyAnchor.anchoredBy
      if ((by ?? '').toLowerCase() !== key) return `output ${index} is a legacy anchor by ${legacyAnchor.anchoredBy}, not the token's key ${key}`
    }
  }
  return undefined
}

/**
 * The body of a proof callback, as the stack's broadcast contract defines it
 * (`ArcMerkleCallback`): the txid, the BRC-74 BUMP in hex, and the block
 * height, which the BUMP also carries. A proof that does not contain the
 * txid, or a body that disagrees with itself about the height, is refused
 * rather than trusted on either value. No merkle path means a status-only
 * callback, which the caller acknowledges rather than refuses.
 */
function parseProofCallback(body: Buffer): { txid: string; merklePath?: MerklePath } {
  let parsed: unknown
  try {
    parsed = JSON.parse(body.toString('utf8'))
  } catch {
    throw new HttpError(400, 'body must be JSON')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(400, 'body must be a JSON object with txid and merklePath')
  }
  const { txid, merklePath, blockHeight } = parsed as Record<string, unknown>
  if (typeof txid !== 'string' || !/^[0-9a-f]{64}$/.test(txid)) {
    throw new HttpError(400, 'txid must be 64 lower-case hex characters')
  }
  if (merklePath == null || merklePath === '') return { txid }
  if (typeof merklePath !== 'string') throw new HttpError(400, 'merklePath must be a BUMP in hex')
  let proof: MerklePath
  try {
    proof = MerklePath.fromHex(merklePath)
  } catch {
    throw new HttpError(400, 'merklePath is not a BUMP')
  }
  try {
    proof.computeRoot(txid)
  } catch {
    throw new HttpError(400, 'merklePath does not contain txid')
  }
  if (blockHeight != null && blockHeight !== proof.blockHeight) {
    throw new HttpError(400, 'blockHeight does not match the merkle path')
  }
  return { txid, merklePath: proof }
}

/** A JSON object body, or a 400 naming what it should have carried. */
function parseJsonObject(body: Buffer, expected: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(body.toString('utf8'))
  } catch {
    throw new HttpError(400, 'body must be JSON')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(400, `body must be a JSON object with ${expected}`)
  }
  return parsed as Record<string, unknown>
}

/**
 * The body of a retraction: the outpoint and the writer's reason, which is
 * logged and echoed and never interpreted. Bounded so a log line stays a log
 * line.
 */
function parseRetraction(body: Buffer): { txid: string; outputIndex: number; reason: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(body.toString('utf8'))
  } catch {
    throw new HttpError(400, 'body must be JSON')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(400, 'body must be a JSON object with txid, outputIndex and reason')
  }
  const { txid, outputIndex, reason } = parsed as Record<string, unknown>
  if (typeof txid !== 'string' || !/^[0-9a-f]{64}$/.test(txid)) {
    throw new HttpError(400, 'txid must be 64 lower-case hex characters')
  }
  if (typeof outputIndex !== 'number' || !Number.isSafeInteger(outputIndex) || outputIndex < 0) {
    throw new HttpError(400, 'outputIndex must be a non-negative integer')
  }
  if (typeof reason !== 'string' || reason.trim() === '' || reason.length > 1000) {
    throw new HttpError(400, 'reason must be a non-empty string of at most 1000 characters')
  }
  return { txid, outputIndex, reason: reason.trim() }
}

/**
 * The lookup query, checked before it reaches any engine. The Mongo stores
 * build filters from these fields, so a value that is not a plain string is a
 * query operator waiting to run: `{"uid":{"$ne":""}}` would otherwise match
 * every document. `limit` alone may be a number; `ls_uora_dpp` documents it as
 * the answer's page size and the stores bound it themselves.
 */
function checkedQuery(query: unknown, service?: string): Record<string, unknown> {
  if (service === ATTESTATION_SERVICE) {
    try { return { ...validateAttestationQuery(query) } }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'invalid attestation query') }
  }
  if (typeof query !== 'object' || query === null || Array.isArray(query)) {
    throw new HttpError(400, 'query must be an object of string fields')
  }
  for (const [key, value] of Object.entries(query)) {
    if (key === 'limit') {
      if (typeof value === 'number' && Number.isFinite(value)) continue
      throw new HttpError(400, 'query.limit must be a finite number')
    }
    if (typeof value !== 'string') {
      throw new HttpError(400, `query.${key} must be a string`)
    }
  }
  return query as Record<string, unknown>
}

type AdmissionOutcome = 'admitted' | 'duplicate' | 'none'

/**
 * In @bsv/overlay 2.8 a duplicate and a failed validation both skip mutation
 * and omit `coinsRemoved`. Where available, check the topic's own record.
 * Retention alone cannot tell us whether the manager accepted a spend.
 */
async function admissionOutcome(engine: OverlayEngine, topic: string, txid: string, instructions: STEAK[string]): Promise<AdmissionOutcome> {
  const removed = instructions.coinsRemoved
  if (instructions.outputsToAdmit.length > 0 || (removed?.length ?? 0) > 0) return 'admitted'
  const recorded = await engine.hasRecordedSubmission?.(topic, txid)
  if (recorded === false) return 'none'
  if (removed === undefined) return 'duplicate'
  if (recorded && instructions.coinsToRetain.length > 0) return 'admitted'
  return 'none'
}

/**
 * Why each refused topic refused this transaction, from the managers that
 * record it (`AdmissionRefusals`, which tm_dpp implements). A topic whose
 * manager records nothing, or a stand-in engine without managers, is left out
 * rather than guessed at. A code is a lower-case word list, so it is safe in
 * a header as it stands.
 */
function refusalReasons(engine: OverlayEngine, topics: string[], txid: string): Array<[string, string]> {
  const reasons: Array<[string, string]> = []
  for (const topic of topics) {
    const manager = engine.managers?.[topic] as Partial<AdmissionRefusals> | undefined
    const code = typeof manager?.refusalFor === 'function' ? manager.refusalFor(txid) : undefined
    if (code != null && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(code)) reasons.push([topic, code])
  }
  return reasons
}

/** Correlate a topic's submission record and any refusal with this BEEF. */
function txidOf(beef: number[]): string {
  try {
    return Transaction.fromBEEF(beef).id('hex')
  } catch {
    return 'an unparseable BEEF'
  }
}

/**
 * A "duplicate" the engine holds nothing for was refused earlier: the Engine
 * records every transaction it validates as applied to the topic, admitted or
 * not, and skips a txid it has applied, so a state refused once for a reason
 * that has since gone (its predecessor announced after it, a policy version
 * not yet loaded, a stranger announcing a successor before the writer could
 * announce its predecessor) would read as a duplicate for ever and the writer
 * would record success. This package's own storages record nothing for a
 * refusal (`engineStorage.ts`, `insertAppliedTransaction`), so with them the
 * case never arises; a foreign storage that records every submission still
 * reaches here. When the storage shows no admitted output of the txid for a
 * topic that read as a duplicate, the applied record is cleared and the
 * transaction submitted again for those topics, so the answer is what the
 * topic managers say today: admitted, or none. Returns the topics
 * re-evaluated; `steak` is updated in place for them. Without the storage (a
 * stand-in engine) nothing changes.
 */
async function reconsiderRefusedEarlier(
  engine: OverlayEngine,
  options: HandlerOptions,
  beef: number[],
  offChainValues: number[] | undefined,
  steak: STEAK,
  outcomes: ReadonlyArray<readonly [string, AdmissionOutcome]>
): Promise<string[]> {
  const storage = options.components?.engineStorage
  // A journal-confirmed duplicate may intentionally have no output.
  if (engine.hasRecordedSubmission || storage == null || storage.deleteAppliedTransaction == null) return []
  const duplicates = outcomes.filter(([, outcome]) => outcome === 'duplicate').map(([topic]) => topic)
  if (duplicates.length === 0) return []
  let txid: string
  try {
    txid = Transaction.fromBEEF(beef).id('hex')
  } catch {
    return []
  }
  const held = await storage.findOutputsForTransaction(txid)
  const refusedEarlier = duplicates.filter((topic) => !held.some((output) => output.topic === topic))
  if (refusedEarlier.length === 0) return []
  for (const topic of refusedEarlier) await storage.deleteAppliedTransaction(txid, topic)
  const again = await engine.submit({ beef, topics: refusedEarlier, offChainValues })
  for (const topic of refusedEarlier) if (again[topic] != null) steak[topic] = again[topic]
  return refusedEarlier
}

/**
 * The whole HTTP surface, as a plain node request listener. Separated from the
 * server so a test can exercise the wire contract against a stand-in engine.
 */
export function createRequestHandler(
  engine: OverlayEngine,
  options: OverlayHttpOptions = {}
): (request: IncomingMessage, response: ServerResponse) => void {
  const network = options.network ?? 'main'
  const startedAt = options.startedAt ?? new Date().toISOString()
  const submitToken =
    options.submitToken != null && options.submitToken !== '' ? options.submitToken : undefined
  const proofToken =
    options.proofToken != null && options.proofToken !== '' ? options.proofToken : undefined
  const chainTracker = options.chainTracker
  const now = options.now ?? (() => new Date())
  const registrationLimiter = options.components?.registration == null ? undefined : new RegistrationRateLimiter(options.components.registration.rateLimitPerHour)
  const components = options.components
  // The paginator holds this process's cursor secret, so it lives as long as
  // the handler: one per node, drawn at boot.
  const paginator = components == null ? undefined : new HistoryPaginator(components.records, { now })
  const exportIdentity =
    options.exportIdentityKey != null && options.exportIdentityKey !== ''
      ? PrivateKey.fromHex(options.exportIdentityKey)
      : undefined
  const exportToken =
    options.exportToken != null && options.exportToken !== '' ? options.exportToken : undefined
  const identity = implementationIdentity()

  const resolved: HandlerOptions = {
    submitToken,
    proofToken,
    proofTimeoutMs: options.proofTimeoutMs ?? 4_000,
    chainTracker,
    network,
    startedAt,
    now,
    components,
    paginator,
    exportIdentity,
    exportToken,
    knownOnChain: options.knownOnChain,
    ...(registrationLimiter == null ? {} : { registrationLimiter }),
    software: `${identity.name}@${identity.version}`,
  }
  return (request, response) => {
    void handle(engine, request, response, resolved)
  }
}

interface HandlerOptions {
  submitToken?: string
  proofToken?: string
  proofTimeoutMs: number
  chainTracker?: ChainTracker | 'scripts only'
  network: string
  startedAt: string
  now: () => Date
  components?: NodeComponents
  paginator?: HistoryPaginator
  /** The exporter's identity key, whose BRC-42 child per passport signs every package. */
  exportIdentity?: PrivateKey
  exportToken?: string
  knownOnChain?: (txid: string) => Promise<boolean>
  software: string
  registrationLimiter?: RegistrationRateLimiter
}

async function ingestProof(
  engine: OverlayEngine,
  request: IncomingMessage,
  options: HandlerOptions,
  signal: AbortSignal
) {
  // A merkle proof for a state this index holds, in the shape an
  // ARC-compatible broadcaster's callback carries, so a writer offering a
  // proof and a broadcaster whose callback URL points here send the same
  // body (spec/writing.md section 7). The token is checked before the body
  // is read, as on /submit.
  const writer = await resolveWriter(request, 'POST /arc-ingest', 'callback', options.proofToken, options.components?.publisherTokens, 'POST /arc-ingest requires the callback token')
  if (typeof writer === 'object' && 'unavailable' in writer) {
    request.resume()
    throw new HttpError(503, STORE_UNAVAILABLE)
  }
  if (typeof writer === 'object' && 'refused' in writer) {
    request.resume()
    throw new HttpError(401, writer.refused)
  }
  signal.throwIfAborted()
  const callback = parseProofCallback(await readBody(request))
  signal.throwIfAborted()
  if (typeof writer === 'object' && 'publisherKey' in writer && options.components != null) {
    // A per-publisher callback token delivers proofs for the states its
    // key signed: every held output of the transaction is checked. A
    // transaction this index does not hold is answered as before, 404.
    for (const held of await options.components.engineStorage.findOutputsForTransaction(callback.txid, true)) {
      if (held.beef == null) continue
      const mismatch = signerMismatch(Transaction.fromBEEF(held.beef), writer.publisherKey, held.outputIndex)
      if (mismatch != null) throw new NamedError(403, 'token-publisher-mismatch', mismatch)
    }
  }
  if (callback.merklePath === undefined) {
    // A status-only callback (seen, rejected) carries no proof and is not
    // an error: answering 200 keeps a broadcaster from retrying it forever.
    return { status: 'ignored', txid: callback.txid, reason: 'no merkle path' }
  }
  signal.throwIfAborted()
  const { txid, merklePath } = callback
  // spec/services.md section 2: a pushed proof is admission of a kind, so
  // it is validated against the header source before anything is stored.
  // No answer from the source is neither agreement nor refutation; the
  // proof is not applied and the caller is told to try again.
  const tracker = options.chainTracker
  if (tracker === 'scripts only') {
    if (options.components != null && (await options.components.engineStorage.findOutputsForTransaction(txid)).length === 0) {
      throw new HttpError(404, 'this index holds no output of that transaction')
    }
    throw new HttpError(503, 'proof ingestion requires a chain tracker')
  }
  if (tracker != null) {
    signal.throwIfAborted()
    let proven: boolean
    try {
      proven = await merklePath.verify(txid, tracker)
    } catch (cause) {
      console.warn(`POST /arc-ingest could not evaluate the proof for ${txid}:`, cause)
      throw new HttpError(503, 'header source unavailable; the proof was not applied, try again')
    }
    if (!proven) throw new HttpError(400, 'merklePath does not validate against block headers')
  }
  signal.throwIfAborted()
  try {
    await engine.handleNewMerkleProof(txid, merklePath, merklePath.blockHeight)
  } catch (cause) {
    if (cause instanceof Error && cause.message === 'Merkle proof ingestion requires a ChainTracker') {
      throw new HttpError(503, 'proof ingestion requires a chain tracker')
    }
    if (cause instanceof Error && /Could not find matching transaction outputs/.test(cause.message)) {
      throw new HttpError(404, 'this index holds no output of that transaction')
    }
    throw cause
  }
  console.log(`POST /arc-ingest applied the proof for ${txid} at height ${merklePath.blockHeight}`)
  return { status: 'applied', txid, blockHeight: merklePath.blockHeight }
}

async function handle(
  engine: OverlayEngine,
  request: IncomingMessage,
  response: ServerResponse,
  options: HandlerOptions
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://localhost')
  const route = `${request.method ?? 'GET'} ${url.pathname}`

  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers':
        'Authorization, Content-Type, X-Topics, X-Includes-Off-Chain-Values, X-Callback-Token',
    })
    response.end()
    return
  }

  try {
    if (route === 'GET /health') {
      json(response, 200, {
        status: 'ok',
        // `topic` and `service` name the passport rail and stay singular:
        // deployed health checks read them, and a second rail is not a reason
        // to break a probe. The full set is beside them.
        topic: TOPIC,
        service: SERVICE,
        topics: [TOPIC, ATTESTATION_TOPIC, UORA_TOPIC],
        services: [SERVICE, ATTESTATION_SERVICE, UORA_SERVICE],
        legacyTopics: [UORA_TOPIC],
        legacyServices: [UORA_SERVICE],
        network: options.network,
        startedAt: options.startedAt,
      })
      return
    }

    if (route === 'GET /publisher-policy') {
      // The chain, and never the operator keys that authorise it: a reader
      // takes those from the operator, because a chain checked against keys
      // the same index supplied proves nothing (the README's publisher key policy).
      const policy = options.components?.publisherPolicy
      const chain = policy?.chain
      if (policy == null || chain == null) {
        json(response, 404, {
          status: 'error',
          code: 'no-publisher-policy',
          description: 'this index runs no publisher policy; its one publisher key is in GET /capabilities',
        })
        return
      }
      // A version the operator's command line appended, or another process
      // registered, is taken up here, so what is served is what the store holds.
      const registration = options.components?.registration
      if (registration != null) await refreshPolicyChain(policy, registration.store)
      json(response, 200, chain)
      return
    }

    if (route === 'GET /capabilities') {
      const components = options.components
      json(response, 200, buildCapabilities({
        publisherPolicy: components?.publisherPolicy,
        serviceIdentityKey: components?.serviceIdentityKey,
        anchorServiceKeys: components?.anchorServiceKeys,
        controlAuthorities: components?.controlAuthorities,
        managedAcceptance: components?.managedAcceptance,
        custodyExportProfile: components?.custodyExportProfile,
        registration: components?.registration?.mode,
        exportAvailable: options.exportIdentity != null,
        ...(options.exportIdentity == null ? {} : { exporterIdentityKey: options.exportIdentity.toPublicKey().toString() }),
        completeExportBearer: options.exportToken != null,
        networkOracleConfigured: options.knownOnChain != null,
        at: options.now(),
        syncPeers: components?.sync?.peers,
        syncLegacy: components?.sync?.legacy,
        syncIntervalMs: components?.sync?.intervalMs,
        syncDiscovery: components?.sync?.discovery?.enabled === true,
        advertising: components?.advertising === true,
      }))
      return
    }

    if (route === 'GET /listTopicManagers') {
      json(response, 200, await engine.listTopicManagers())
      return
    }

    if (route === 'GET /listLookupServiceProviders') {
      json(response, 200, await engine.listLookupServiceProviders())
      return
    }

    if (route === 'GET /getDocumentationForTopicManager' || route === 'GET /getDocumentationForLookupServiceProvider') {
      const params = new URL(request.url ?? '/', 'http://localhost').searchParams
      const topic = route === 'GET /getDocumentationForTopicManager'
      const parameter = topic ? 'manager' : 'lookupService'
      const name = params.get(parameter)
      const available = topic ? await engine.listTopicManagers() : await engine.listLookupServiceProviders()
      if (!name || params.getAll(parameter).length !== 1 || !Object.hasOwn(available, name)) {
        json(response, 400, { status: 'error', description: `unknown or missing ${parameter}` })
        return
      }
      const documentation = topic ? await engine.getDocumentationForTopicManager(name) : await engine.getDocumentationForLookupServiceProvider(name)
      response.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Access-Control-Allow-Origin': '*' })
      response.end(documentation)
      return
    }

    if (route === 'POST /submit') {
      // Checked before the body is buffered: an unauthorised caller should not
      // get to spend memory here, let alone the header quota that
      // Engine.submit's SPV check spends downstream.
      const writer = await resolveWriter(request, 'POST /submit', 'submit', options.submitToken, options.components?.publisherTokens, 'POST /submit requires a bearer token')
      if (typeof writer === 'object' && 'unavailable' in writer) {
        request.resume()
        json(response, 503, { status: 'error', description: STORE_UNAVAILABLE })
        return
      }
      if (typeof writer === 'object' && 'refused' in writer) {
        request.resume()
        json(response, 401, { status: 'error', description: writer.refused })
        return
      }
      const body = await readBody(request)
      if (body.length === 0) {
        json(response, 400, { status: 'error', description: 'empty body' })
        return
      }
      const topics = topicsFrom(request)
      const { beef, offChainValues } = splitBody(request, body)
      if (typeof writer === 'object' && 'publisherKey' in writer) {
        // A per-publisher token writes what its key signed and nothing else
        // (publisherTokens.ts): checked here, before the engine spends header
        // quota on it, against every state and anchor the transaction carries.
        const mismatch = signerMismatch(Transaction.fromBEEF(beef), writer.publisherKey)
        if (mismatch != null) throw new NamedError(403, 'token-publisher-mismatch', mismatch)
      }
      const steak = await engine.submit({ beef, topics, offChainValues })
      const txid = txidOf(beef)
      const outcomesForSubmission = () => Promise.all(topics.filter((topic) => steak[topic] != null).map(async (topic) => {
        const outcome = await admissionOutcome(engine, topic, txid, steak[topic])
        // A rejected topic and a duplicate can both have an empty STEAK.
        const refused = outcome === 'duplicate' && refusalReasons(engine, [topic], txid).length > 0
        return [topic, refused ? 'none' : outcome] as const
      }))
      let outcomes = await outcomesForSubmission()
      const refusedEarlier = await reconsiderRefusedEarlier(engine, options, beef, offChainValues, steak, outcomes)
      if (refusedEarlier.length > 0) outcomes = await outcomesForSubmission()
      const refused = outcomes.filter(([, outcome]) => outcome === 'none').map(([topic]) => topic)
      const reasons = refused.length === 0 ? [] : refusalReasons(engine, refused, txid)
      if (refused.length > 0) {
        const again = refused.filter((topic) => refusedEarlier.includes(topic))
        console.warn(
          `POST /submit admitted nothing on ${refused.join(', ')} for ${txid}: ` +
            (reasons.length === 0 ? '' : `${reasons.map(([topic, code]) => `${topic} says ${code}`).join(', ')}; `) +
            'not a duplicate, so the submission was refused (wrong identity key, a ' +
            'predecessor this instance never admitted, or a rule of the custody profile ' +
            'this instance selects). Re-announce after repair, ' +
            'oldest state first: an index that never admitted a predecessor ' +
            'refuses every later state.' +
            (again.length === 0 ? '' : ` This transaction was announced and refused before on ${again.join(', ')} and was re-evaluated now, not skipped.`)
        )
      }
      // The STEAK body stays exactly what the engine returned, because that is
      // the protocol's shape (a client reads every key of it as a topic); the
      // headers are where the outcome, and why a state was refused, are
      // allowed to be plainer than the body.
      json(response, 200, steak, {
        'X-Admission': outcomes.map(([topic, outcome]) => `${topic}=${outcome}`).join(', '),
        ...(reasons.length === 0 ? {} : { 'X-Admission-Refusal': reasons.map(([topic, code]) => `${topic}=${code}`).join(', ') }),
        'Access-Control-Expose-Headers': 'X-Admission, X-Admission-Refusal',
      })
      return
    }

    if (route === 'POST /register') {
      // A publisher key registers itself (the request of spec/services.md
      // section 2; registration.ts and the README for the rest): the request is checked from itself before the
      // index's own expectations, each refusal is named, and a limiter per
      // source address bounds what a stranger can make the operator key sign.
      const registration = options.components?.registration
      const tokens = options.components?.publisherTokens
      const policy = options.components?.publisherPolicy
      if (registration == null || tokens == null || policy == null) {
        request.resume()
        throw new NamedError(404, 'registration-unavailable', 'this index does not register publishers itself; its operator adds a publisher by signing a policy version')
      }
      const source = sourceAddress(request.headers, request.socket.remoteAddress, registration.trustProxy)
      if (options.registrationLimiter != null && !options.registrationLimiter.allow(source, options.now())) {
        request.resume()
        throw new NamedError(429, 'registration-rate-limited', `at most ${registration.rateLimitPerHour} registration requests per source address per hour`)
      }
      const body = await readBody(request)
      let parsed: unknown
      try {
        parsed = JSON.parse(body.toString('utf8'))
      } catch {
        throw new NamedError(400, 'registration-malformed', 'the body must be a dpp-index-registration@1 JSON object')
      }
      const inspection = inspectRegistration(parsed, { now: options.now(), network: options.network, custodyProfile: registration.custodyProfile })
      const failure = inspection.failures[0]
      if (failure != null) {
        const detail = inspection.failures.map((f) => f.detail).join('; ')
        if (failure.reason === 'format') throw new NamedError(400, 'registration-malformed', detail)
        if (failure.reason === 'signature-invalid') throw new NamedError(401, 'registration-signature-invalid', detail)
        if (failure.reason === 'request-stale') throw new NamedError(400, 'request-stale', detail, 'sign a fresh request: requestedAt must be within ten minutes of the index clock')
        throw new NamedError(409, failure.reason, detail)
      }
      const signed = inspection.request!
      if (!sameIndexUrl(signed.indexUrl, registration.indexUrl)) {
        throw new NamedError(400, 'index-url-mismatch', `the request is for ${signed.indexUrl}; this index is ${registration.indexUrl}`)
      }
      const outcome = await processRegistration({ settings: registration, policy, tokens }, signed, options.now())
      switch (outcome.kind) {
        case 'registered':
          json(response, 201, { status: 'registered', policyVersion: outcome.policyVersion, tokens: outcome.tokens })
          return
        case 'pending':
          json(response, 202, { status: 'pending' })
          return
        case 'already-registered':
          throw new NamedError(409, 'already-registered', 'this publisher key is registered and its tokens were handed over; ask the operator to reissue them')
        case 'refused':
          throw new NamedError(403, 'registration-refused', 'the operator refused this publisher key')
        case 'revoked':
          throw new NamedError(403, 'registration-revoked', 'the operator revoked this publisher key')
        case 'full':
          throw new NamedError(503, 'registration-unavailable', 'this index cannot register another publisher: its policy version holds as many entries as a policy may; ask the operator')
      }
    }

    if (route === 'POST /arc-ingest') {
      try {
        const result = await withProofDeadline(options.proofTimeoutMs, signal =>
          ingestProof(engine, request, options, signal)
        )
        json(response, 200, result)
      } catch (cause) {
        if (cause instanceof Error && cause.name === 'AbortError') {
          // A store call may have started already. The caller must reconcile
          // this uncertain result before offering the same proof again.
          throw new HttpError(503, 'proof deadline exceeded, check the stored proof before retrying')
        }
        throw cause
      }
      return
    }

    if (route === 'POST /requestSyncResponse') {
      // The first half of a peer's synchronisation (GASP, as the upstream
      // overlay protocol defines it): which outputs this index holds for the
      // topic named in X-BSV-Topic since the peer's checkpoint. Read-only, and
      // open like /lookup: what it lists is findable either way.
      const header = request.headers['x-bsv-topic']
      const topic = Array.isArray(header) ? header[0] : header
      if (topic == null || topic === '') throw new HttpError(400, 'X-BSV-Topic header is required')
      if (!Object.hasOwn(await engine.listTopicManagers(), topic)) throw new HttpError(400, `unknown topic ${topic}`)
      const body = parseJsonObject(await readBody(request), 'version and since')
      const { version, since, limit } = body
      if (typeof version !== 'number' || !Number.isFinite(version)) throw new HttpError(400, 'version must be a number')
      if (typeof since !== 'number' || !Number.isSafeInteger(since) || since < 0) throw new HttpError(400, 'since must be a non-negative integer')
      if (limit !== undefined && (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1)) {
        throw new HttpError(400, 'limit must be a positive integer')
      }
      // The engine's storage applies no cap of its own, so an absent or a
      // large limit would hand an anonymous peer every unspent output of the
      // topic in one answer. The page is bounded as every other answer is;
      // a peer holding more continues from its checkpoint next round.
      const page = Math.min(typeof limit === 'number' ? limit : MAX_PAGE_SIZE, MAX_PAGE_SIZE)
      json(response, 200, await engine.provideForeignSyncResponse({ version, since, limit: page }, topic))
      return
    }

    if (route === 'POST /requestForeignGASPNode') {
      // The second half: one transaction of a graph the peer is assembling,
      // with its merkle path when this index holds one. The graph identifier
      // is the outpoint at the tip of the graph, txid.outputIndex.
      const body = parseJsonObject(await readBody(request), 'graphID, txid and outputIndex')
      const { graphID, txid, outputIndex } = body
      if (typeof graphID !== 'string' || !/^[0-9a-f]{64}\.\d+$/.test(graphID)) throw new HttpError(400, 'graphID must be txid.outputIndex')
      if (typeof txid !== 'string' || !/^[0-9a-f]{64}$/.test(txid)) throw new HttpError(400, 'txid must be 64 lower-case hex characters')
      if (typeof outputIndex !== 'number' || !Number.isSafeInteger(outputIndex) || outputIndex < 0) {
        throw new HttpError(400, 'outputIndex must be a non-negative integer')
      }
      /*
       * Answered from this index's own storage first, by the transaction the
       * peer asked for. The engine's provider walks the graph from its root
       * through hydrated inputs, and since `@bsv/overlay` 2.3.1 the engine
       * stores a proven state as the compact atomic BEEF of that state alone,
       * so a walk from a proven tip meets an unhydrated input at the first
       * step and a peer starting from nothing could never fetch a lineage
       * whose tip is proven. Every retained state is held here with its own
       * proof, so the node the peer names is served directly; the engine's
       * walk remains the answer for anything this index does not hold by
       * outpoint.
       */
      const held = options.components?.engineStorage == null ? undefined : await options.components.engineStorage.findOutput(txid, outputIndex, undefined, undefined, true)
      /*
       * Any output of a held transaction names the same bytes and the same
       * proof. A peer assembling an unproven state asks for every input the
       * state spends, and a wallet-funded writer spends the predecessor's
       * change beside its passport output; that change is no coin of this
       * topic, so it is not held by outpoint, and until this was answered from
       * the transaction it belongs to, no lineage funded that way could be
       * synchronised from any node, this one included.
       */
      const storage = options.components?.engineStorage
      const sibling = held?.beef == null && storage != null
        ? (await storage.findOutputsForTransaction(txid, true)).find((output) => output.beef != null)
        : undefined
      const beef = held?.beef ?? sibling?.beef
      if (beef != null) {
        try {
          const tx = Transaction.fromBEEF(beef)
          if (tx.id('hex') === txid) {
            json(response, 200, { rawTx: tx.toHex(), graphID, outputIndex, ...(tx.merklePath == null ? {} : { proof: tx.merklePath.toHex() }) })
            return
          }
        } catch {
          // A stored BEEF this reader cannot parse falls through to the engine.
        }
      }
      try {
        json(response, 200, await engine.provideForeignGASPNode(graphID, txid, outputIndex))
      } catch (cause) {
        if (cause instanceof Error && /No matching output found|Unable to find output|Incomplete SPV data/.test(cause.message)) {
          throw new HttpError(404, 'this index holds no such output in that graph')
        }
        throw cause
      }
      return
    }

    if (route === 'POST /lookup') {
      const body = await readBody(request)
      let question: { service?: unknown; query?: unknown }
      try {
        question = JSON.parse(body.toString('utf8')) as { service?: unknown; query?: unknown }
      } catch {
        throw new HttpError(400, 'body must be JSON')
      }
      if (typeof question.service !== 'string') {
        json(response, 400, { status: 'error', description: 'service is required' })
        return
      }
      const answer = await engine.lookup({
        service: question.service,
        query: checkedQuery(question.query, question.service),
      })
      json(response, 200, answer)
      return
    }

    if (route === 'GET /history') {
      // The export beside the bounded lookup (spec/portable-evidence.md
      // section 1): pages of one snapshot, in the record store's own order.
      if (options.paginator == null) {
        throw new NamedError(503, 'history-unavailable', 'this node was started without its record store; GET /history is not served')
      }
      const params = url.searchParams
      const page = await options.paginator.page({
        selector: { passportId: params.get('passportId') ?? undefined, uid: params.get('uid') ?? undefined },
        limit: params.get('limit'),
        cursor: params.get('cursor'),
      })
      json(response, 200, page)
      return
    }

    if (route === 'GET /evidence-package') {
      // spec/portable-evidence.md section 2. The signer is the switch: without
      // one there is no manifest anyone could hold this node to, so the route
      // says so rather than serving an unsigned bundle.
      if (options.exportIdentity == null) {
        throw new NamedError(503, 'export-unavailable', 'EXPORTER_PRIVATE_KEY is unset, so this node signs no evidence package; GET /history and POST /lookup remain')
      }
      if (options.components == null || options.paginator == null) {
        throw new NamedError(503, 'export-unavailable', 'this node was started without its stores; GET /evidence-package is not served')
      }
      const passportId = url.searchParams.get('passportId')
      if (passportId == null || passportId === '') {
        throw new NamedError(400, 'query-invalid', 'passportId is required')
      }
      const envelope = await buildEvidencePackage({
        passportId,
        paginator: options.paginator,
        engineStorage: options.components.engineStorage,
        signingKey: options.exportIdentity,
        publisherPolicy: options.components.publisherPolicy,
        operatorProfile: operatorProfileFor(options.components.publisherPolicy, synchronisingIn(options.components)),
        custodyExportProfile: options.components.custodyExportProfile,
        serviceIdentityKey: options.components.serviceIdentityKey,
        controlAuthorities: options.components.controlAuthorities,
        managedAcceptance: options.components.managedAcceptance,
        chainTracker: options.chainTracker,
        now: options.now(),
        software: options.software,
      })
      if (envelope == null) {
        throw new NamedError(404, 'passport-unknown', `this index holds no state of ${passportId}`)
      }
      json(response, 200, envelope)
      return
    }

    if (route === 'GET /evidence-export') {
      // The complete export, a reference feature of this package: parts over
      // one snapshot, oldest first, each bounded, resumed by cursor. The same
      // signer switch as the bounded package, plus the bearer when the
      // deployment sets one, checked before any store is read.
      if (options.exportToken != null && !bearerAccepted(request, options.exportToken)) {
        throw new NamedError(401, 'export-unauthorised', 'GET /evidence-export requires the EXPORT_TOKEN bearer; the bounded GET /evidence-package and GET /history remain open')
      }
      if (options.exportIdentity == null) {
        throw new NamedError(503, 'export-unavailable', 'EXPORTER_PRIVATE_KEY is unset, so this node signs no evidence package; GET /history and POST /lookup remain')
      }
      if (options.components == null || options.paginator == null) {
        throw new NamedError(503, 'export-unavailable', 'this node was started without its stores; GET /evidence-export is not served')
      }
      const passportId = url.searchParams.get('passportId')
      if (passportId == null || passportId === '') {
        throw new NamedError(400, 'query-invalid', 'passportId is required')
      }
      const part = await buildEvidenceExportPart({
        passportId,
        cursor: url.searchParams.get('cursor'),
        paginator: options.paginator,
        engineStorage: options.components.engineStorage,
        signingKey: options.exportIdentity,
        publisherPolicy: options.components.publisherPolicy,
        operatorProfile: operatorProfileFor(options.components.publisherPolicy, synchronisingIn(options.components)),
        custodyExportProfile: options.components.custodyExportProfile,
        serviceIdentityKey: options.components.serviceIdentityKey,
        now: options.now(),
        software: options.software,
      })
      if (part == null) {
        throw new NamedError(404, 'passport-unknown', `this index holds no state of ${passportId}`)
      }
      json(response, 200, part)
      return
    }

    if (route === 'POST /retract') {
      // A writer announced before sending, as the writing rules allow, and the
      // network refused the transaction; the index holds a phantom tip. The
      // same bearer as /submit: whoever may add a state may withdraw one.
      const writer = await resolveWriter(request, 'POST /retract', 'submit', options.submitToken, options.components?.publisherTokens, 'POST /retract requires the /submit bearer token')
      if (typeof writer === 'object' && 'unavailable' in writer) {
        request.resume()
        json(response, 503, { status: 'error', description: STORE_UNAVAILABLE })
        return
      }
      if (typeof writer === 'object' && 'refused' in writer) {
        request.resume()
        json(response, 401, { status: 'error', description: writer.refused })
        return
      }
      if (options.components == null) {
        request.resume()
        throw new NamedError(503, 'retraction-unavailable', 'this node was started without its stores; POST /retract is not served')
      }
      const { txid, outputIndex, reason } = parseRetraction(await readBody(request))
      if (typeof writer === 'object' && 'publisherKey' in writer) {
        // Whoever may add a state may withdraw one: the per-publisher token
        // withdraws only an output its key signed. An output this index does
        // not hold is answered by the retraction itself, 404.
        const held = await options.components.engineStorage.findOutput(txid, outputIndex, TOPIC, undefined, true)
        if (held?.beef != null) {
          const mismatch = signerMismatch(Transaction.fromBEEF(held.beef), writer.publisherKey, outputIndex)
          if (mismatch != null) throw new NamedError(403, 'token-publisher-mismatch', mismatch)
        }
      }
      const retraction = await retractOutput({
        storage: options.components.engineStorage,
        lookupServices: options.components.lookupServices,
        records: options.components.records,
        topic: TOPIC,
        txid,
        outputIndex,
        reason,
        knownOnChain: options.knownOnChain,
      })
      console.warn(
        `POST /retract removed ${TOPIC} output ${txid}:${outputIndex} (${reason})` +
          (retraction.restoredTip == null ? '' : `; ${retraction.restoredTip.txid}:${retraction.restoredTip.outputIndex} is the tip again`) +
          (retraction.networkChecked ? '' : '; the network was not asked, no header source is configured')
      )
      json(response, 200, {
        status: 'retracted',
        ...retraction,
        ...(retraction.networkChecked
          ? {}
          : { note: 'the network was not asked whether it knows this transaction: no header source is configured (CHAIN_TRACKER=scripts-only), so only the local merkle-path check ran' }),
      })
      return
    }

    json(response, 404, { status: 'error', description: `no route for ${route}` })
  } catch (cause) {
    const description = cause instanceof Error ? cause.message : 'unknown error'
    if (cause instanceof NamedError || cause instanceof HistoryError || cause instanceof PublicDisclosureRefused || cause instanceof RetractionRefused) {
      // Named refusals are the client's to branch on and are not failures of
      // this node, so they are logged as a line rather than a stack.
      console.warn(`${route} refused (${cause.code}): ${description}`)
      json(response, cause.status, {
        status: 'error',
        error: cause.code,
        description,
        ...('hint' in cause && cause.hint != null ? { hint: cause.hint } : {}),
      })
      return
    }
    const status = cause instanceof HttpError ? cause.status : 400
    console.error(`${route} failed:`, cause)
    json(response, status, { status: 'error', description })
  }
}

export interface RunningService {
  server: Server
  /** The port actually bound, which matters when the caller asked for 0. */
  port: number
  close: () => Promise<void>
}

/** Bind the HTTP surface. Resolves once the socket is listening. */
export async function startOverlayService(
  engine: OverlayEngine,
  options: OverlayHttpOptions & { port?: number } = {}
): Promise<RunningService> {
  const server = createServer(createRequestHandler(engine, options))
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    // `listen(port, host)` when a host is given, `listen(port)` otherwise: the
    // wildcard stays the default so a container is unchanged.
    const listening = (): void => {
      server.removeListener('error', reject)
      resolve()
    }
    if (options.host != null && options.host !== '') {
      server.listen(options.port ?? 8080, options.host, listening)
      return
    }
    server.listen(options.port ?? 8080, () => {
      server.removeListener('error', reject)
      resolve()
    })
  })
  const address = server.address()
  const port = typeof address === 'object' && address != null ? address.port : (options.port ?? 0)
  return {
    server,
    port,
    close: async () => {
      await new Promise<void>((resolve) => {
        // Idle keep-alive sockets would otherwise hold the close open until a
        // platform's kill timer beat it.
        server.closeIdleConnections()
        server.close(() => resolve())
        setTimeout(resolve, SHUTDOWN_GRACE_MS).unref()
      })
    },
  }
}

/**
 * The key `server_signature` is checked against (`spec/record-model.md` §5). Only the
 * public half is needed, so the deployment should set SERVICE_IDENTITY_KEY
 * and this service never holds the treasury secret. SERVER_PRIVATE_KEY is
 * accepted as a fallback because it is what every other component is
 * configured with, but it grants this container more than it needs.
 */
export function serviceIdentityKey(): string {
  const declared = optionalServiceIdentityKey()
  if (declared != null) return declared
  throw new Error('Set SERVICE_IDENTITY_KEY (or SERVER_PRIVATE_KEY) so admission can be checked')
}

/** The same key when the environment names one, or undefined: under a publisher policy the key is optional. */
function optionalServiceIdentityKey(): string | undefined {
  const declared = process.env.SERVICE_IDENTITY_KEY
  if (declared != null && declared !== '') return declared
  const priv = process.env.SERVER_PRIVATE_KEY
  if (priv != null && priv !== '') {
    console.warn(
      'SERVICE_IDENTITY_KEY is unset; deriving it from SERVER_PRIVATE_KEY. ' +
        'Set the public key instead so this service holds no secret.'
    )
    return PrivateKey.fromHex(priv).toPublicKey().toString()
  }
  return undefined
}

/**
 * Identity keys of the anchoring services whose UORA anchors this instance
 * admits, comma-separated in ANCHOR_SERVICE_KEYS.
 *
 * A list rather than one key, because the shared overlay instances this topic
 * is meant for may serve more than one anchoring deployment, and because the
 * resolver already established that this programme has anchored under two
 * treasuries without being able to tell which.
 *
 * Public keys only. Unlike `serviceIdentityKey` there is no private-key
 * fallback: the anchoring treasury is a different custody boundary from this
 * container, and inviting an operator to paste its secret here to save a step
 * is exactly the convenience that should not exist.
 */
export function anchorServiceKeys(): string[] {
  const declared = process.env.ANCHOR_SERVICE_KEYS
  if (declared == null || declared.trim() === '') return []
  return declared
    .split(',')
    .map((key) => key.trim())
    .filter((key) => key !== '')
}

/**
 * Settings an earlier release read and this one does not: OWNER_CONSENT and
 * TRANSFER_AUTHORITIES selected the owner-signed transfer for version 1
 * lineages, which the standard no longer defines, and INSTRUCTION_COMMITMENT
 * selected the managed-custody instruction rule, which is parked outside it.
 * An index deployed with one set expected a rule this release does not run, so
 * the boot fails rather than admitting what the operator meant to refuse.
 */
const REMOVED_CUSTODY_SETTINGS: Array<{ name: string; why: string }> = [
  { name: 'OWNER_CONSENT', why: 'the owner-signed transfer for version 1 lineages was removed from the standard; name recovery keys for version 2 states in CONTROL_AUTHORITIES' },
  { name: 'TRANSFER_AUTHORITIES', why: 'the owner-signed transfer for version 1 lineages was removed from the standard; where CONTROL_AUTHORITIES was unset, these keys were also the index\'s control authorities, so move them to CONTROL_AUTHORITIES to keep admitting the same states' },
  { name: 'INSTRUCTION_COMMITMENT', why: 'the instruction rule of the managed-custody profile is parked outside the standard' },
]

export function refuseRemovedCustodySettings(env: NodeJS.ProcessEnv = process.env): void {
  for (const { name, why } of REMOVED_CUSTODY_SETTINGS) {
    if ((env[name] ?? '').trim() !== '') throw new Error(`${name} is no longer read: ${why}. Unset it.`)
  }
}

/**
 * The version 2 admission options (`spec/record-model-v2.md` §6,
 * `spec/managed-custody.md`). ACCEPTANCE_COMMITMENT=required selects the
 * managed-custody profile: a version 2 TRANSFER is admitted only with its
 * acceptance commitment. CONTROL_AUTHORITIES names, comma-separated, the
 * identity keys whose version 2 UPDATE, TRANSFER or RETIRE is admitted
 * without equality or linkage (recovery); unset, there are none. Public keys
 * only, validated when the topic manager is built; any other value of
 * ACCEPTANCE_COMMITMENT fails the boot.
 */
export function versionTwoAdmission(): { managedAcceptance: boolean; controlAuthorities?: string[]; custodyExportProfile?: typeof MANAGED_CUSTODY_EXPORT_PROFILE } {
  const declared = (process.env.ACCEPTANCE_COMMITMENT ?? '').trim()
  if (declared !== '' && declared !== 'required') {
    throw new Error(`ACCEPTANCE_COMMITMENT must be "required" or unset, got "${declared}"`)
  }
  const custodyExportProfile = (process.env.CUSTODY_EXPORT_PROFILE ?? '').trim()
  if (custodyExportProfile && custodyExportProfile !== MANAGED_CUSTODY_EXPORT_PROFILE) {
    throw new Error(`CUSTODY_EXPORT_PROFILE must be ${MANAGED_CUSTODY_EXPORT_PROFILE} or unset`)
  }
  if (custodyExportProfile && declared !== 'required') {
    throw new Error('CUSTODY_EXPORT_PROFILE requires ACCEPTANCE_COMMITMENT=required')
  }
  const authorities = (process.env.CONTROL_AUTHORITIES ?? '')
    .split(',')
    .map((key) => key.trim())
    .filter((key) => key !== '')
  return {
    managedAcceptance: declared === 'required',
    ...(custodyExportProfile ? { custodyExportProfile: MANAGED_CUSTODY_EXPORT_PROFILE } : {}),
    ...(authorities.length === 0 ? {} : { controlAuthorities: authorities }),
  }
}

/**
 * EXPORTER_PRIVATE_KEY, the exporter's identity key, a key of its own: each
 * evidence-package manifest names its public key and is signed by its BRC-42
 * child for the passport (`spec/portable-evidence.md` section 2). It is never
 * the publisher key, and it is read apart from OPERATOR_SIGNING_KEY, so
 * exporting does not need the key that signs publisher-policy versions on
 * the node and registration does not switch exports on. Optional, because
 * a node that exports nothing needs no key; malformed, it fails the boot,
 * because a key that cannot sign is a promise the capability document would
 * break.
 *
 * EXPORT_SIGNING_KEY, which an earlier release signed manifests with
 * directly, is refused: a node booted with it expected packages signed by
 * that key, and they are no longer. Moving its value to EXPORTER_PRIVATE_KEY
 * keeps the exporter identity readers hold, and a package the old key signed
 * still inspects under its own signer.
 */
export function exportIdentityKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if ((env.EXPORT_SIGNING_KEY ?? '').trim() !== '') {
    throw new Error(
      'EXPORT_SIGNING_KEY is no longer read: evidence packages are signed by the BRC-42 child of EXPORTER_PRIVATE_KEY, ' +
        'which the capability document names as exporterIdentityKey (spec/portable-evidence.md section 2). ' +
        'Move the key to EXPORTER_PRIVATE_KEY, or set a new one there, and unset EXPORT_SIGNING_KEY; packages the old key signed still verify under its public half.'
    )
  }
  const declared = (env.EXPORTER_PRIVATE_KEY ?? '').trim()
  if (declared === '') {
    console.warn('EXPORTER_PRIVATE_KEY is unset: GET /evidence-package answers 503 export-unavailable')
    return undefined
  }
  try {
    PrivateKey.fromHex(declared)
  } catch {
    throw new Error('EXPORTER_PRIVATE_KEY is not a private key in hex')
  }
  return declared
}

/**
 * 'scripts only' skips header verification, which is a local-development
 * convenience and never a hosted setting: it would admit a transaction whose
 * ancestry is not proved.
 */
function chainTracker(network: 'main' | 'test'): ChainTracker | 'scripts only' {
  if (process.env.CHAIN_TRACKER === 'scripts-only') {
    console.warn('CHAIN_TRACKER=scripts-only: submissions are NOT verified against block headers')
    return 'scripts only'
  }
  const apiKey = process.env.WOC_API_KEY
  const keyed = apiKey != null && apiKey !== ''
  // Paced and remembered (headerSource.ts): anonymous WhatsOnChain answers 429
  // past a few requests a second, which a synchronisation round exceeds.
  return pacedChainTracker(headerTracker(network, apiKey), { minIntervalMs: keyed ? 100 : 350 })
}

/**
 * Whether the network knows a transaction, asked of the same explorer the
 * default header source reads, for POST /retract: a transaction it answers is
 * one the network took, and an index does not retract what a block holds. A
 * 404 is the one negative; any other failure is neither and is reported as
 * the source being unavailable.
 */
export function whatsOnChainKnows(network: 'main' | 'test', apiKey?: string): (txid: string) => Promise<boolean> {
  const base = `https://api.whatsonchain.com/v1/bsv/${network}/tx/hash/`
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (apiKey != null && apiKey.trim() !== '') headers.Authorization = apiKey
  return async (txid: string): Promise<boolean> => {
    const response = await fetch(base + txid, { headers })
    if (response.status === 404) return false
    if (response.ok) return true
    throw new Error(`the explorer answered ${response.status} for ${txid}`)
  }
}

/**
 * The engine as the environment describes it, plus what the routes work on and whatever it has to close.
 *
 * A setting refused after the database connection is open closes that
 * connection before the refusal is thrown. Left open, it keeps the process
 * alive: the `dpp-index` command would print the refusal and never exit,
 * where the same code started as `node dist/index.js` exits at once.
 */
async function engineFromEnvironment(
  network: 'main' | 'test',
  tracker: ChainTracker | 'scripts only'
): Promise<{
  engine: Engine
  components: NodeComponents
  close: () => Promise<void>
}> {
  const opened: Array<() => Promise<void>> = []
  try {
    return await buildEngineFromEnvironment(network, tracker, opened)
  } catch (cause) {
    for (const close of opened) await close().catch(() => {})
    throw cause
  }
}

async function buildEngineFromEnvironment(
  network: 'main' | 'test',
  tracker: ChainTracker | 'scripts only',
  opened: Array<() => Promise<void>>
): Promise<{
  engine: Engine
  components: NodeComponents
  close: () => Promise<void>
}> {
  // The policy first: with a chain, the single identity key is optional and,
  // where the chain covers tm_dpp, not consulted at all.
  const publisherPolicy = publisherPolicyFromEnvironment()
  const identityKey = publisherPolicy == null ? serviceIdentityKey() : optionalServiceIdentityKey()
  if (publisherPolicy != null) {
    console.log(
      `${TOPIC} admits under publisher policy versions ${publisherPolicy.versions.join(', ')} from ${publisherPolicy.source} ` +
        `(${publisherPolicy.chain[publisherPolicy.chain.length - 1].scope.operatorProfile}); ` +
        (identityKey == null ? 'no SERVICE_IDENTITY_KEY is set' : 'SERVICE_IDENTITY_KEY applies only where the policy does not cover a topic')
    )
  }
  const mongoUrl = process.env.MONGO_URL

  let records: DppRecordStore
  let anchors: UoraAnchorStore
  let attestations: AttestationStore
  let engineStorage: InMemoryOverlayStorage | MongoOverlayStorage
  let close = async (): Promise<void> => {}
  let db: Db | undefined

  if (mongoUrl != null && mongoUrl !== '') {
    const client = new MongoClient(mongoUrl)
    opened.push(async () => { await client.close() })
    await client.connect()
    db = client.db(process.env.MONGO_DB)
    const mongoRecords = new MongoDppStorage(db)
    // Indexes and the sequence numbering of rows older than the field, before
    // a request can ask for a page (storage.ts).
    await mongoRecords.ensureReady()
    records = mongoRecords
    anchors = new MongoUoraAnchorStorage(db)
    attestations = new MongoAttestationStorage(db)
    const storage = new MongoOverlayStorage(db)
    await storage.ensureIndexes()
    engineStorage = storage
    close = async () => {
      await client.close()
    }
    console.log('overlay state persists to MongoDB')
  } else {
    records = new InMemoryDppStorage()
    anchors = new InMemoryUoraAnchorStorage()
    attestations = new InMemoryAttestationStorage()
    engineStorage = new InMemoryOverlayStorage()
    console.warn(
      'MONGO_URL is unset: overlay state is in memory and is lost on restart. ' +
        'Fine locally, never hosted.'
    )
  }
  const tokensFile = (process.env.PUBLISHER_TOKENS_FILE ?? '').trim()
  // A store only where one is configured: with neither a file nor a database
  // the node has the legacy operator-wide tokens alone, and a write route
  // without one stays open, as it always has on the memory-only node.
  const publisherTokens = tokensFile !== '' || db != null ? tokenStoreFromEnvironment(process.env, db) : undefined
  if (publisherTokens != null && tokensFile !== '') {
    const held = (await publisherTokens.list()).filter((t) => t.revokedAt == null).length
    console.log(
      `per-publisher tokens are read from PUBLISHER_TOKENS_FILE ${tokensFile}` +
        (held === 0 ? ', which holds no live token yet: a per-publisher bearer is refused until one is issued (dpp-index tokens issue)' : `, which holds ${held} live token${held === 1 ? '' : 's'}`)
    )
  } else if (db != null) {
    console.log('per-publisher tokens are read from the publisherTokensV1 collection (dpp-index tokens issue)')
  }

  // The versions registration appended, from the store the environment
  // selects, merged into the configured chain before the topic managers are
  // built: a restart serves and admits under what was registered.
  const registrationStore = publisherPolicy == null ? undefined : registrationStoreFromEnvironment(process.env, db)
  if (publisherPolicy != null && registrationStore != null) {
    const added = await refreshPolicyChain(publisherPolicy, registrationStore)
    if (added.length > 0) console.log(`publisher policy versions ${added.join(', ')} were appended by registration and are admitted under too`)
  }

  const acceptedAnchorServices = anchorServiceKeys()
  // A policy restricts the anchor rail only where its scope covers the topic;
  // elsewhere the static list is in charge, and an empty static list admits
  // anchors from anyone. The capability document says the same under
  // unsupported (anchoring-service-restriction), so the warning and the
  // document never disagree about what an empty list means.
  const anchorsRestrictedByPolicy =
    publisherPolicy != null && policyKeysFor(publisherPolicy.chain, new Date(), 'anchor-publisher', ATTESTATION_TOPIC) != null
  if (acceptedAnchorServices.length === 0 && !anchorsRestrictedByPolicy) {
    console.warn(
      `ANCHOR_SERVICE_KEYS is unset${publisherPolicy == null ? '' : ' and the publisher policy does not cover the anchor topic'}: ` +
        `${ATTESTATION_TOPIC} admits any well-formed anchor, whoever wrote it. Name the anchoring services on any deployment a stranger can reach.`
    )
  }
  // The historical rail reads the list the other way round (spec/rules.md §7):
  // it is closed to new writes, so an empty list admits nothing there.
  if (acceptedAnchorServices.length === 0) {
    console.log(`${UORA_TOPIC} is historical and closed: ANCHOR_SERVICE_KEYS names no anchoring service, so it admits nothing new and serves what it already holds.`)
  }

  refuseRemovedCustodySettings()
  const versionTwo = versionTwoAdmission()
  const registration = registrationSettingsFromEnvironment(process.env, publisherPolicy, registrationStore, declaredCustodyProfile(versionTwo.managedAcceptance))
  if (registration != null && publisherTokens == null) {
    throw new Error('REGISTRATION needs a per-publisher token store for the credentials it hands out: set PUBLISHER_TOKENS_FILE, or MONGO_URL and MONGO_DB')
  }
  if (registration != null) {
    console.log(
      `POST /register is ${registration.mode}: a publisher key registers against ${registration.indexUrl} under ${registration.custodyProfile}` +
        (registration.mode === 'open' ? ' and is admitted at once' : ' and waits for dpp-index registrations approve') +
        `, at most ${registration.rateLimitPerHour} requests per source address per hour`
    )
  }
  console.log(
    versionTwo.managedAcceptance
      ? `${TOPIC} admits a version 2 TRANSFER only with its acceptance commitment (ACCEPTANCE_COMMITMENT=required, the managed-custody profile)`
      : `${TOPIC} admits a version 2 TRANSFER with or without an acceptance commitment (ACCEPTANCE_COMMITMENT is unset)`
  )
  if (versionTwo.controlAuthorities != null) {
    console.log(`${TOPIC} admits version 2 states by the control authorities ${versionTwo.controlAuthorities.join(', ')} without equality or linkage`)
  }

  const sync = syncSettingsFromEnvironment()
  const discovery = discoverySettingsFromEnvironment(network)
  if (sync.peers.length > 0 || discovery.enabled) {
    const sources = [
      ...(sync.peers.length > 0 ? [sync.peers.join(', ')] : []),
      ...(discovery.enabled ? [`at most ${discovery.maxPeers} hosts found from SHIP adverts through ${discovery.trackers.join(', ')}`] : []),
    ]
    console.log(
      `synchronising ${TOPIC} and ${ATTESTATION_TOPIC}${sync.legacy ? ` and ${UORA_TOPIC}` : ''} from ${sources.join(' and ')}` +
        (sync.intervalMs > 0 ? ` every ${sync.intervalMs} ms` : ' once, at startup')
    )
  }

  const lookupServices: Record<string, LookupService> = {
    [SERVICE]: new DppLookupService(records),
    [ATTESTATION_SERVICE]: new AttestationLookupService(attestations),
    [UORA_SERVICE]: new UoraAnchorLookupService(anchors),
  }
  const engine = new PeerEngine(
    {
      // The engine's storage is handed to tm_dpp so a state whose BEEF omits
      // its admitted predecessor (a proven state announced alone, or one a
      // peer offers) is judged against the predecessor this index holds.
      [TOPIC]: new DppTopicManager(identityKey ?? '', { ...versionTwo, publisherPolicy: publisherPolicy?.chain, admittedOutputs: engineStorage }),
      [ATTESTATION_TOPIC]: new AttestationTopicManager(acceptedAnchorServices, { publisherPolicy: publisherPolicy?.chain }),
      [UORA_TOPIC]: new UoraAnchorTopicManager(acceptedAnchorServices),
    },
    lookupServices,
    engineStorage,
    tracker,
    process.env.PUBLIC_URL,
    undefined, // shipTrackers: no peer discovery
    undefined, // slapTrackers
    undefined, // broadcaster: the app's wallet already broadcast
    undefined, // advertiser: SHIP/SLAP would need a funded wallet here
    // Static peers per topic when SYNC_PEERS names them, false otherwise: no
    // GASP with anyone the operator did not name.
    syncConfigurationFor(sync, { passport: TOPIC, attestation: ATTESTATION_TOPIC, legacy: UORA_TOPIC })
  )

  const components: NodeComponents = {
    records,
    engineStorage,
    lookupServices,
    publisherPolicy,
    serviceIdentityKey: identityKey,
    anchorServiceKeys: acceptedAnchorServices,
    managedAcceptance: versionTwo.managedAcceptance,
    custodyExportProfile: versionTwo.custodyExportProfile,
    ...(versionTwo.controlAuthorities == null ? {} : { controlAuthorities: versionTwo.controlAuthorities }),
    sync: { peers: [...sync.peers], staticPeers: [...sync.peers], intervalMs: sync.intervalMs, legacy: sync.legacy, rescan: sync.rescan, ...(discovery.enabled ? { discovery } : {}) },
    ...(publisherTokens == null ? {} : { publisherTokens }),
    ...(registration == null ? {} : { registration }),
  }
  return { engine, components, close }
}

/** Start the configured operator process, including graceful signal handling. */
export async function runFromEnvironment(): Promise<void> {
  const port = Number(process.env.PORT ?? 8080)
  const network = (process.env.NETWORK ?? 'main') as 'main' | 'test'
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be an integer from 0 to 65535')
  if (network !== 'main' && network !== 'test') throw new Error('NETWORK must be main or test')
  const submitToken = process.env.SUBMIT_TOKEN
  const proofToken = process.env.ARC_CALLBACK_TOKEN
  // Whether a write route is open depends on the token store too, which the
  // engine's environment selects below; the warnings follow it.

  const tracker = chainTracker(network)
  const knownOnChain = tracker === 'scripts only'
    ? undefined
    : whatsOnChainKnows(network, process.env.WOC_API_KEY)
  if (knownOnChain == null) {
    console.warn('CHAIN_TRACKER=scripts-only: POST /retract cannot ask the network about a transaction; its answers say so')
  }
  const signingKey = exportIdentityKey()
  const exportToken = process.env.EXPORT_TOKEN
  if (signingKey != null && (exportToken == null || exportToken === '')) {
    console.warn(
      'EXPORT_TOKEN is unset: GET /evidence-export serves the complete export to anyone, one bounded part per request. ' +
        'Set it on any deployment a stranger can reach; the bounded GET /evidence-package stays open either way.'
    )
  }
  // Read before the engine starts, so a malformed advertising setting stops the boot.
  const advertising = advertisingSettingsFromEnvironment()
  const { engine, components, close } = await engineFromEnvironment(network, tracker)
  if (advertising.enabled) components.advertising = true
  for (const warning of writeAccessWarnings({ submitToken, proofToken, store: components.publisherTokens != null })) console.warn(warning)
  const service = await startOverlayService(engine, {
    port,
    host: process.env.HOST,
    submitToken,
    proofToken,
    chainTracker: tracker,
    network,
    components,
    exportIdentityKey: signingKey,
    exportToken,
    knownOnChain,
  }).catch(async (error: unknown) => {
    await close()
    throw error
  })

  // The first round after the socket is listening, so a peer that is also a
  // peer of ours can answer us; later rounds on the interval. Nothing awaits
  // a round: a peer that is down is a log line, not a stalled node.
  const sync = components.sync
  const synchronisedTopics = [TOPIC, ATTESTATION_TOPIC, ...(sync?.legacy === true ? [UORA_TOPIC] : [])]
  const staticPeers = sync?.staticPeers ?? sync?.peers ?? []
  // With discovery, each round's peers come from the SHIP adverts beside the
  // named ones, and a discovered host is compared with this index's own
  // capability document before it is asked for anything (discovery.ts).
  const discovery = sync?.discovery == null
    ? undefined
    : startPeerDiscovery({
        topics: synchronisedTopics,
        staticPeers,
        self: process.env.PUBLIC_URL,
        maxPeers: sync.discovery.maxPeers,
        intervalMs: sync.intervalMs,
        findAdverts: shipAdvertLookup(sync.discovery.trackers, network),
        ownCapabilities: () => buildCapabilities({
          publisherPolicy: components.publisherPolicy,
          serviceIdentityKey: components.serviceIdentityKey,
          anchorServiceKeys: components.anchorServiceKeys,
          controlAuthorities: components.controlAuthorities,
          managedAcceptance: components.managedAcceptance,
          custodyExportProfile: components.custodyExportProfile,
          registration: components.registration?.mode,
          exportAvailable: signingKey != null,
          ...(signingKey == null ? {} : { exporterIdentityKey: PrivateKey.fromHex(signingKey).toPublicKey().toString() }),
          completeExportBearer: exportToken != null && exportToken !== '',
          networkOracleConfigured: knownOnChain != null,
          at: new Date(),
          syncPeers: sync.peers,
          syncLegacy: sync.legacy,
          syncIntervalMs: sync.intervalMs,
          syncDiscovery: true,
        }),
        passportTopic: TOPIC,
        attestationTopic: ATTESTATION_TOPIC,
      })
  const synchronisation = sync != null && (staticPeers.length > 0 || discovery != null)
    ? startPeerSynchronisation(engine, {
        intervalMs: sync.intervalMs,
        peers: staticPeers,
        // After each round, what the peers offered is checked against what
        // arrived, and the checkpoint held where something did not (sync.ts).
        reconcile: {
          storage: components.engineStorage,
          topics: synchronisedTopics,
          rescan: sync.rescan,
        },
        ...(discovery == null
          ? {}
          : {
              plan: async (round: number) => {
                const plan = await discovery.plan(round)
                // The capability document names every peer this round asks.
                sync.peers.splice(0, sync.peers.length, ...discovery.peers())
                return plan
              },
              afterRound: discovery.afterRound,
            }),
      })
    : undefined
  if (synchronisation != null) void synchronisation.runOnce()

  // Once the socket listens, so a tracker that follows an advert reaches it.
  // A failure is a log line: an index that cannot advertise still serves and
  // still pulls; it is found only by the indexes that name it.
  if (advertising.enabled) {
    void (async () => {
      try {
        const wallet = await advertiserWallet(advertising.privateKey!, advertising.storageUrl!, network)
        await advertiseIndex({
          wallet,
          domain: advertising.domain!,
          topics: [TOPIC, ATTESTATION_TOPIC, UORA_TOPIC],
          services: [SERVICE, ATTESTATION_SERVICE, UORA_SERVICE],
          network,
        })
      } catch (cause) {
        console.warn(`advertising failed, so other indexes find this one only if they name it: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
    })()
  }

  let stopping = false
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      if (stopping) return
      stopping = true
      console.log(`${signal} received, draining`)
      synchronisation?.stop()
      void service
        .close()
        .then(close)
        .finally(() => process.exit(0))
    })
  }
  // An operator may stop the process as soon as this readiness message arrives.
  console.log(`dpp overlay listening on http://localhost:${service.port}`)
  console.log(`topics ${TOPIC}, ${ATTESTATION_TOPIC}; services ${SERVICE}, ${ATTESTATION_SERVICE}; legacy ${UORA_TOPIC}, ${UORA_SERVICE}`)
  console.log(`network ${network}`)
}

/** Booted only when node runs this file; imported, it is a library. */
function runningAsEntryPoint(): boolean {
  const entry = process.argv[1]
  if (entry == null) return false
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href
  } catch {
    return false
  }
}

if (runningAsEntryPoint()) await runFromEnvironment()
