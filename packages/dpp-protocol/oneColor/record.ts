import { CachedKeyDeriver, Hash, Signature, Utils, type Transaction, type WalletProtocol } from '@bsv/sdk'
import { encodeStrictCbor, StrictCborLink, type StrictCborMap, type StrictCborValue } from '@bsv/templates'
import { frameFields } from '../src/signatures.js'

export const FORMAT = 'dpp-1color@1'
export const CORRECTION_FORMAT = 'dpp-1color@2'
export const FINDING_FORMAT = 'dpp-1color@3'
export const DIRECT_FORMAT = 'dpp-1color@4'
export const MANAGED_FORMAT = 'dpp-1color@5'
export const DELEGATED_FORMAT = 'dpp-1color@6'
export const RECOVERY_FORMAT = 'dpp-1color@7'
export const FUNDED_FORMAT = 'dpp-1color@8'
export type Format = typeof FORMAT | typeof CORRECTION_FORMAT | typeof FINDING_FORMAT | typeof DIRECT_FORMAT
  | typeof MANAGED_FORMAT | typeof DELEGATED_FORMAT | typeof RECOVERY_FORMAT | typeof FUNDED_FORMAT
export const supportsRecovery = (format: Format) => format === RECOVERY_FORMAT || format === FUNDED_FORMAT
export const supportsDelegation = (format: Format) => format === DELEGATED_FORMAT || supportsRecovery(format)
export const supportsCustody = (format: Format) => format === MANAGED_FORMAT || supportsDelegation(format)
export const supportsFindings = (format: Format) =>
  format === FINDING_FORMAT || format === DIRECT_FORMAT || supportsCustody(format)
export const PROCESSOR = 'https://dpp.example/wallet'
export const PROTOCOL: WalletProtocol = [1, 'dpp 1color trial 1']
export const requirements = { [PROCESSOR]: { version: 1, params: null } }
export const correctionRequirements = { [PROCESSOR]: { version: 2, params: null } }
export const findingRequirements = { [PROCESSOR]: { version: 3, params: null } }
export const directRequirements = { [PROCESSOR]: { version: 4, params: null } }
export const processors = {
  [FORMAT]: requirements, [CORRECTION_FORMAT]: correctionRequirements, [FINDING_FORMAT]: findingRequirements,
  [DIRECT_FORMAT]: directRequirements, [MANAGED_FORMAT]: { [PROCESSOR]: { version: 5, params: null } },
  [DELEGATED_FORMAT]: { [PROCESSOR]: { version: 6, params: null } },
  [RECOVERY_FORMAT]: { [PROCESSOR]: { version: 7, params: null } },
  [FUNDED_FORMAT]: { [PROCESSOR]: { version: 8, params: null } },
}
export const digest = (bytes: number[]) => Utils.toHex(Hash.sha256(bytes))

export const REPLACEMENT = 'dpp-replacement@1'
export const ALLOCATION = 'dpp-allocation@1'
export const RESULT = 'dpp-allocation-result@1'
export type PlanReference = { purpose: 'approval', representation: typeof REPLACEMENT, digest: string }
export type AllocationReference = { purpose: 'approval', representation: typeof ALLOCATION, digest: string }
  | { purpose: 'detail', representation: typeof RESULT, digest: string }
export type Endpoint = { passportId: string, genesis: string, recordId: string }
export type EventData = {
  eventFormat: 'dpp-event@1'
  changeReason: 'hold' | 'release' | 'profile:voluntary-closure' | 'succession' | 'correction'
    | 'invalidation' | 'invalidation-reversal' | 'profile:managed-exit' | 'recovery' | 'profile:allocation'
  scope?: 'transfer-and-retirement' | 'replacement'
  references?: (PlanReference | AllocationReference | ({ purpose: 'source' | 'successor' } & Endpoint) | { purpose: 'target', recordId: string })[]
}

export type Body = {
  format: Format
  network: 'test'
  passportId: string
  subject: string
  profile: string
  profileDigest: string
  publicJSON: string
  protectedDigest: string
  profileUri: typeof PROCESSOR
  req: typeof requirements
  op: 'ISSUE' | 'UPDATE' | 'TRANSFER' | 'RETIRE'
  status: 'active' | 'inactive' | 'invalid' | 'archived'
  event?: EventData
  findingGrounds?: string
  issuer: string
  actor: string
  publisher: string
  controller: string
  custodian?: string
  grantDigest?: string
  recoveryAuthority?: string
  requestId: string
  nonce: string
  timestamp: string
  expiresAt: string
  units: number
  outputIndex: number
  carrierSatoshis: number
  destinationScript: string
  feeLimitSatoshis: number
  assetId?: string
  previous?: string
  previousDigest?: string
}

// Only framing and proof verification are shared with the private Mainnet
// issuer. The ordinary decoder, history and wallet APIs remain test-only.
export type MainnetIssue = Omit<Body, 'network'> & {
  network: 'main', format: typeof DIRECT_FORMAT, op: 'ISSUE', status: 'active', units: 1, outputIndex: 0
}
export type MainnetTransfer = Omit<MainnetIssue, 'op' | 'status' | 'units'> & Pick<Body, 'status' | 'units'> & { op: 'TRANSFER' | 'UPDATE' | 'RETIRE' }
export type ProofBody = Body | MainnetIssue | MainnetTransfer

export type RecordEnvelope<B extends ProofBody = Body> = {
  body: B, actorSignature: Uint8Array, publisherSignature: Uint8Array, recoverySignature?: Uint8Array,
}
export type Decision = { slot: 'recipient', decision: 'accept', decisionAt: string, evidenceDigest: string }
export type Acceptance = { decision: Decision, signature: string }
export type Proof = { data: number[], keyID: string }

export function requiresAcceptance(body: ProofBody) {
  return body.op === 'TRANSFER' || (body.op === 'ISSUE' && body.controller !== body.issuer)
}

// The recipient of a unit can spend it. A managed recipient cannot use
// that fact as the controller's instruction to change the passport.
export const spendingIdentity = (body: ProofBody) => body.custodian ?? body.controller

export class Refusal extends Error {
  constructor(reason: string, readonly missingFields?: string[]) {
    super(reason)
  }
}
export function check(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Refusal(reason)
}

export function message(role: string, keyID: string, ...fields: number[][]): Proof {
  return signedMessage(FORMAT, role, keyID, ...fields)
}

export function signedMessage(format: Format, role: string, keyID: string, ...fields: number[][]): Proof {
  return { keyID, data: frameFields([Utils.toArray(format + '/' + role, 'utf8'), ...fields]) }
}

export function actorProof(body: ProofBody): Proof {
  return signedMessage(body.format, 'actor', 'actor ' + body.requestId, encodeStrictCbor(body))
}

export function recoveryProof(body: Body, actorSignature: Uint8Array): Proof {
  return signedMessage(body.format, 'recovery', 'recovery ' + body.requestId, encodeStrictCbor(body), Array.from(actorSignature))
}

export function publisherProof(body: ProofBody, actorSignature: Uint8Array, recoverySignature?: Uint8Array): Proof {
  return signedMessage(body.format, 'publisher', body.passportId, encodeStrictCbor(body), Array.from(actorSignature),
    ...(recoverySignature ? [Array.from(recoverySignature)] : []))
}

// Only after funding can the issuer confirm this particular deployment.
export function originProof(body: ProofBody, recordId: string, recordDigest: string): Proof {
  check((body.format === DIRECT_FORMAT || supportsCustody(body.format)) &&
    body.op === 'ISSUE' && requiresAcceptance(body), 'expected-direct-issue')
  const { network, passportId, issuer, requestId } = body
  return signedMessage(body.format, 'origin', 'origin ' + requestId,
    encodeStrictCbor({ network, passportId, issuer, requestId, recordId, recordDigest }))
}

// The decision lives outside the transaction. Including it in the reviewed
// outputs would change the very bytes the recipient had agreed to accept.
export function recipientProof(tx: Transaction, inputSatoshis: readonly number[], body: ProofBody, decision: Decision): Proof {
  check(inputSatoshis.length === tx.inputs.length, 'missing-source')
  const review = {
    version: tx.version, lockTime: tx.lockTime,
    inputs: tx.inputs.map((i, index) => ({
      outpoint: i.sourceTXID + ':' + i.sourceOutputIndex, satoshis: inputSatoshis[index], sequence: i.sequence!,
    })),
    outputs: tx.outputs.map(o => ({ satoshis: o.satoshis!, lockingScript: o.lockingScript.toHex() })),
  }
  return signedMessage(body.format, 'recipient', 'accept ' + body.requestId,
    Hash.sha256(encodeStrictCbor(review)), encodeStrictCbor(decision))
}

const anyone = new CachedKeyDeriver('anyone')
export function verifies(identity: string, proof: Proof, bytes: Uint8Array): boolean {
  try {
    const signature = Signature.fromDER(Array.from(bytes))
    return signature.toDER('hex') === Utils.toHex(Array.from(bytes)) &&
      anyone.derivePublicKey(PROTOCOL, proof.keyID, identity).verify(proof.data, signature)
  } catch {
    return false
  }
}

export function isMap(value: StrictCborValue | undefined): value is StrictCborMap {
  return value != null && typeof value === 'object' && !Array.isArray(value) &&
    !(value instanceof Uint8Array) && !(value instanceof StrictCborLink)
}

export const sameMap = (a: StrictCborMap, b: StrictCborMap) =>
  Utils.toHex(encodeStrictCbor(a)) === Utils.toHex(encodeStrictCbor(b))

export function utc(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value && value.length === 24
}

const textFields = [
  'format', 'network', 'passportId', 'subject', 'profile', 'profileDigest', 'publicJSON', 'protectedDigest',
  'profileUri', 'op', 'status', 'issuer', 'actor', 'publisher', 'controller', 'requestId', 'nonce',
  'timestamp', 'expiresAt', 'destinationScript',
]
const amounts = ['units', 'outputIndex', 'carrierSatoshis', 'feeLimitSatoshis']

/** Strict CBOR decodes integers as bigint. Convert only the bounded fields
 * named by this edition, leaving native token quantities to the 1Color codec. */
export function readEnvelope(value: StrictCborValue | undefined): RecordEnvelope {
  check(isMap(value) && isMap(value.body) &&
    value.actorSignature instanceof Uint8Array && value.publisherSignature instanceof Uint8Array, 'bad-envelope')
  const { body, actorSignature, publisherSignature, recoverySignature } = value
  const recovery = supportsRecovery(body.format as Format) && body.op === 'TRANSFER' &&
    isMap(body.event) && body.event.changeReason === 'recovery'
  if (recovery) check(typeof body.recoveryAuthority === 'string' && /^0[23][a-f0-9]{64}$/.test(body.recoveryAuthority) &&
    recoverySignature instanceof Uint8Array, 'missing-recovery-approval')
  check(Object.keys(value).length === (recovery ? 4 : 3), 'bad-envelope')
  return { body: readBody(body, recovery), actorSignature, publisherSignature,
    ...(recoverySignature instanceof Uint8Array && { recoverySignature }) }
}

/** Apply the same closed record rules before a wallet adds its signature. */
export function readBody(body: StrictCborValue, recovery = false): Body {
  return checkedBody(body, recovery, 'test') as Body
}

// Private archive only. Authenticate the original bytes in their own domain.
export function pilotBody(body: StrictCborValue, network: 'main' | 'test'): ProofBody {
  check(isMap(body) && body.format === DIRECT_FORMAT && (network === 'test' || network === 'main'), 'unsupported-format')
  return checkedBody(body, false, network) as ProofBody
}

function checkedBody(body: StrictCborValue, recovery: boolean, network: 'main' | 'test') {
  check(isMap(body), 'bad-record')
  check(typeof body.format === 'string' && Object.hasOwn(processors, body.format), 'unsupported-format')
  check(body.network === network, 'wrong-network')
  const required = processors[body.format as Format]
  check(body.profileUri === PROCESSOR && isMap(body.req) && sameMap(body.req, required), 'wrong-processor')
  check(body.op === 'ISSUE' || body.op === 'UPDATE' || body.op === 'TRANSFER' || body.op === 'RETIRE', 'unsupported-operation')
  const strings = body.op === 'ISSUE' ? textFields : [...textFields, 'assetId', 'previous', 'previousDigest']
  const managed = supportsCustody(body.format as Format)
  const hasEvent = body.op === 'UPDATE' || body.op === 'RETIRE' ||
    ((body.op === 'ISSUE' || (managed && body.op === 'TRANSFER')) && 'event' in body)
  const hasCustodian = managed && Object.hasOwn(body, 'custodian')
  const hasGrant = supportsDelegation(body.format as Format) && Object.hasOwn(body, 'grantDigest')
  if (hasGrant) check(typeof body.grantDigest === 'string' && /^[a-f0-9]{64}$/.test(body.grantDigest), 'bad-grant')
  if (hasCustodian) check(typeof body.custodian === 'string' && /^0[23][a-f0-9]{64}$/.test(body.custodian), 'bad-custodian')
  const hasGrounds = supportsFindings(body.format as Format) && Object.hasOwn(body, 'findingGrounds')
  check(strings.every(field => typeof body[field] === 'string') &&
    Object.keys(body).length === strings.length + amounts.length + 1 + Number(hasEvent) + Number(hasGrounds) +
      Number(hasCustodian) + Number(hasGrant) + Number(recovery) &&
    (!hasEvent || isMap(body.event)), 'bad-record')
  // Report objects must never share mutable state with the verification rules.
  const normal: Record<string, StrictCborValue> = { ...body, req: structuredClone(required) }
  // The CBOR decoder uses null-prototype maps. Return ordinary objects for
  // the multi-target event so JSON validators can compare the references.
  if (recovery) normal.event = structuredClone(body.event)
  for (const field of amounts) {
    const n = body[field]
    check(typeof n === 'bigint' && n >= 0n && n <= BigInt(Number.MAX_SAFE_INTEGER), 'bad-amount')
    normal[field] = Number(n)
  }
  check(typeof body.requestId === 'string' && /^[a-z0-9-]{1,64}$/.test(body.requestId) &&
    typeof body.nonce === 'string' && /^[a-f0-9]{64}$/.test(body.nonce) &&
    typeof body.protectedDigest === 'string' && /^[a-f0-9]{64}$/.test(body.protectedDigest), 'bad-record')
  check(utc(body.timestamp) && utc(body.expiresAt) && body.expiresAt > body.timestamp, 'bad-time')
  // The complete event map and reported status are matched to the transition
  // before the reader will expose this record to a caller.
  return normal
}
