/**
 * The capability document (`spec/conformance.md` section 4,
 * `contracts/capabilities.schema.json`): what this node declares it supports,
 * built from the constants the wire is built from and from the configuration
 * the node actually runs with, never typed by hand where a constant exists.
 * A claim of support, checkable against the ledger; never proof of authority
 * or of conformance. `conformance/examples/capabilities-reference-node.json`
 * is what this produces for the reference configuration.
 */
import { readFileSync } from 'node:fs'
import {
  ATTESTATION_ANCHOR_PREFIX,
  LIFECYCLE_MEDIA_TYPE,
  LIFECYCLE_REPRESENTATION,
  MANAGED_CUSTODY_PROFILE,
  MANAGED_CUSTODY_EXPORT_PROFILE,
  STANDARD_VERSION,
  STANDARD_VERSION_V2,
  policyInForceAt,
} from '@bsv/dpp-protocol'
import { DPP_TOPIC } from './tmDpp.js'
import { DPP_SERVICE, MAX_LOOKUP_RESULTS } from './lsDpp.js'
import { ATTESTATION_TOPIC } from './tmAttestation.js'
import { ATTESTATION_SERVICE } from './lsAttestation.js'
import { DEFAULT_ATTESTATION_RESULTS, MAX_ATTESTATION_RESULTS } from './attestationStorage.js'
import { UORA_SERVICE, UORA_TOPIC } from './lsUoraDpp.js'
import { UORA_ANCHOR_PREFIX, UORA_ANCHOR_PREFIX_V1, UORA_ANCHOR_PREFIX_V2 } from './uoraAnchor.js'
import { DEFAULT_PAGE_SIZE, MAX_BODY_BYTES, MAX_EXPORT_PART_BYTES, MAX_EXPORT_STATES, MAX_PAGE_SIZE, SNAPSHOT_TTL_MS } from './limits.js'
import { newestPolicy, policyKeysFor, type PublisherPolicyConfig } from './policyConfig.js'
import { DEFAULT_SYNC_INTERVAL_MS } from './sync.js'

/**
 * `info.version` of `contracts/overlay.yaml`, the wire this node speaks. A
 * test holds the two equal, so the document cannot claim a contract version
 * the file does not carry.
 */
export const OVERLAY_HTTP_CONTRACT_VERSION = '0.14.0-draft'

/** The recommended baseline this node claims (`conformance/baseline-native-1.json`). */
export const BASELINE_ID = 'native-baseline@2'

/**
 * The policy version reported when no policy chain is configured: the keys
 * come from the environment, not from a signed policy, and this string, the
 * one the published example carries, says so.
 */
export const IMPLICIT_POLICY_VERSION = 'reference-node-environment'

/** The operator profile a node runs under when it neither pulls from peers nor discovers them. */
export const SINGLE_OPERATOR_PROFILE = 'single-operator@1'

/**
 * The operator profile of one administration whose index pulls from peers it
 * names or discovers: it exchanges records and claims nothing about
 * independent replication, however many peers it has.
 */
export const SINGLE_OPERATOR_PEERS_PROFILE = 'single-operator@2'

/**
 * The operator profile claimed only when both halves are configured: a
 * publisher policy whose scope names two or more operators, and peers to
 * synchronise from. Peers alone are single-operator@2, and a federation
 * policy alone is single-operator@1 with a longer configuration; the
 * profile's manifest says two processes under one administration prove the
 * mechanism and never independence, and the document claims support, not
 * independence.
 */
export const FEDERATED_OPERATORS_PROFILE = 'federated-operators@1'

/**
 * The operator profile an index runs, which its capability document and its
 * evidence packages both name. A publisher policy's own `scope.operatorProfile`
 * names the administration the policy governs and does not change when the
 * index adds peers; this is what the index does with it (this package's
 * README, operator profiles).
 */
/** The custody profile this index admits version 2 states under, as the document declares it and as a registration request must name it. */
export function declaredCustodyProfile(managedAcceptance: boolean): string {
  return managedAcceptance ? MANAGED_CUSTODY_PROFILE : 'record-model-baseline@2'
}

export function operatorProfileFor(policy: PublisherPolicyConfig | undefined, synchronising: boolean): string {
  if (synchronising && policy != null && newestPolicy(policy).scope.operators.length >= 2) return FEDERATED_OPERATORS_PROFILE
  return synchronising ? SINGLE_OPERATOR_PEERS_PROFILE : SINGLE_OPERATOR_PROFILE
}

/**
 * The VSC seal representation this node indexes commitments to. Its rules are
 * those of the parked profile in `spec/vsc-profile.md`, which no package in this
 * repository implements, so the two identifiers are repeated here; a test
 * holds them equal to `conformance/baseline-native-1.json`.
 */
export const VSC_SEAL_REPRESENTATION = 'vsc-seal-json-v1'
export const VSC_SEAL_MEDIA_TYPE = 'application/vc+ld+json'

/**
 * The EPCIS lifecycle claim representation this node indexes commitments to
 * (`spec/epcis-lifecycle-claim.md`). Its rules live in `@bsv/dpp-credentials`,
 * which this package does not depend on, so the two identifiers are repeated
 * here; a test holds them equal to the claim's published vectors. They are
 * not exported: the document is where a consumer reads them.
 *
 * The parked directly signed event representation, `epcis-event-vc@1`, is not
 * declared. The declaration describes what this node is run to index and
 * gates nothing: `tm_attestation` admits a well-formed anchor whatever
 * representation it names, so an anchor written under a representation that
 * is no longer declared is still admitted and still found.
 */
const EPCIS_LIFECYCLE_REPRESENTATION = 'dpp-epcis-lifecycle-json@1'
const EPCIS_LIFECYCLE_MEDIA_TYPE = 'application/json'

export type CapabilityRole = 'passport-reader' | 'attestation-verifier' | 'passport-writer' | 'attestation-issuer' | 'registry' | 'overlay'

export interface CapabilityDocument {
  capabilitiesVersion: '1'
  implementation: { name: string; version: string; sourceRevision?: string; baselineId?: string }
  roles: CapabilityRole[]
  protocols: Array<{ id: string; version: string }>
  profiles: Array<{
    id: string
    version: string
    kind: 'industry' | 'exchange' | 'operator' | 'custody'
    artefactDigests?: Record<string, string>
    options?: Record<string, unknown>
  }>
  representations: Array<{ id: string; mediaType: string; verification: 'content' | 'commitment-only' }>
  proofSuites: string[]
  anchorFormats: Array<{ prefix: string; status: 'current' | 'historical' | 'refused' }>
  topics: string[]
  services: string[]
  publisherPolicy: {
    policyVersion: string
    publisherKeys: string[]
    anchoringServices: string[]
  }
  synchronisation: { profile: string; discovery: 'none' | 'ship-slap' | 'static-peers'; gasp: boolean; peers: string[] }
  /** The exporter's identity key every evidence package names as exporter.id; its BRC-42 child per passport signs the manifest. Absent when the node signs no package. */
  exporterIdentityKey?: string
  limits: Record<string, number | string>
  unsupported: Array<{ id: string; reason: string }>
}

export interface CapabilityInput {
  /** REGISTRATION: whether POST /register registers a publisher at once, after approval, or not at all (absent). */
  registration?: 'open' | 'approval'
  /** The verified chain, when PUBLISHER_POLICY_FILE or PUBLISHER_POLICY_JSON is set. */
  publisherPolicy?: PublisherPolicyConfig
  /** SERVICE_IDENTITY_KEY: the whole policy when no chain is configured. */
  serviceIdentityKey?: string
  /** ANCHOR_SERVICE_KEYS: the anchoring services admitted when no chain is configured. */
  anchorServiceKeys?: string[]
  /** CONTROL_AUTHORITIES: identity keys whose version 2 UPDATE, TRANSFER or RETIRE is admitted without equality or linkage; none when unset. */
  controlAuthorities?: string[]
  /** ACCEPTANCE_COMMITMENT=required: the managed-custody profile is selected, so a version 2 TRANSFER must carry its acceptance commitment. */
  managedAcceptance?: boolean
  custodyExportProfile?: typeof MANAGED_CUSTODY_EXPORT_PROFILE
  /** Whether EXPORTER_PRIVATE_KEY is set, so evidence packages are signed. */
  exportAvailable: boolean
  /** The public half of EXPORTER_PRIVATE_KEY, which the document names so a reader derives each package's signer from it. */
  exporterIdentityKey?: string
  /** Whether EXPORT_TOKEN is set, so GET /evidence-export needs a bearer. */
  completeExportBearer?: boolean
  /** Whether POST /retract can ask the network about a transaction (false under CHAIN_TRACKER=scripts-only). */
  networkOracleConfigured: boolean
  /** The instant the active keys are read at. */
  at: Date
  /** A source revision to publish, when the deployment knows one. */
  sourceRevision?: string
  /** The peers this node synchronises from: SYNC_PEERS, and with discovery the hosts the last round found; none and no discovery means synchronisation is off. */
  syncPeers?: string[]
  /** Historical v3 anchors are explicitly included in peer sync. */
  syncLegacy?: boolean
  /** SYNC_DISCOVERY=ship: peers are also found from SHIP adverts (discovery.ts). */
  syncDiscovery?: boolean
  /** ADVERTISE=1: the index advertises its topics and lookup services through SHIP and SLAP (advertise.ts). */
  advertising?: boolean
  /** SYNC_INTERVAL_MS, reported beside the peers; 0 means one round at startup only. */
  syncIntervalMs?: number
}

/** This package's name and version, from its own manifest. */
export function implementationIdentity(): { name: string; version: string } {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { name: string; version: string }
  return { name: manifest.name, version: manifest.version }
}

/** `bsv-attestation-anchor-v1` is the protocol `bsv-attestation-anchor` at version `1`: the prefix is the constant, the split is here. */
export function protocolFromPrefix(prefix: string): { id: string; version: string } {
  const match = /^(.+)-v(\d+)$/.exec(prefix)
  if (match == null) throw new Error(`${prefix} does not end in a version`)
  return { id: match[1], version: match[2] }
}

function profileEntry(profile: string): { id: string; version: string } {
  const at = profile.indexOf('@')
  if (at <= 0) throw new Error(`${profile} is not id@version`)
  return { id: profile.slice(0, at), version: profile.slice(at + 1) }
}

export function buildCapabilities(input: CapabilityInput): CapabilityDocument {
  const policy = input.publisherPolicy
  const chain = policy?.chain
  const peers = [...(input.syncPeers ?? [])]
  // With discovery a node synchronises before it has found anyone: the round
  // runs and finds no peer yet, which is not synchronisation switched off.
  const synchronising = peers.length > 0 || input.syncDiscovery === true
  const discovery = input.syncDiscovery === true ? 'ship-slap' : synchronising ? 'static-peers' : 'none'
  const operatorProfile = operatorProfileFor(policy, synchronising)
  const inForce = chain == null ? undefined : policyInForceAt(chain, input.at)
  // The same question admission asks, at this instant: the policy's keys where
  // it covers the topic, the environment's where it does not or where there is
  // no policy at all.
  const publisherKeys =
    (chain == null ? undefined : policyKeysFor(chain, input.at, 'state-publisher', DPP_TOPIC)) ??
    (input.serviceIdentityKey == null || input.serviceIdentityKey === '' ? [] : [input.serviceIdentityKey])
  const anchorPolicyKeys = chain == null ? undefined : policyKeysFor(chain, input.at, 'anchor-publisher', ATTESTATION_TOPIC)
  const anchoringServices = anchorPolicyKeys ?? input.anchorServiceKeys ?? []
  // An empty list means two different things: under a policy that covers the
  // anchor topic, no anchoring service is admitted; with no policy over the
  // topic and no static list, every well-formed anchor is. The second is
  // named under unsupported so the list is never read as the first.
  const anchorsUnrestricted = anchorPolicyKeys == null && anchoringServices.length === 0
  const controlAuthorities = [...(input.controlAuthorities ?? [])]
  const managedAcceptance = input.managedAcceptance === true
  const custodyProfiles = [declaredCustodyProfile(managedAcceptance)]
  if (managedAcceptance && input.exportAvailable && input.custodyExportProfile === MANAGED_CUSTODY_EXPORT_PROFILE) {
    custodyProfiles.push(MANAGED_CUSTODY_EXPORT_PROFILE)
  }

  const unsupported: CapabilityDocument['unsupported'] = [
    ...(input.syncDiscovery === true
      ? input.advertising === true
        ? []
        : [{ id: 'ship-slap-advertising', reason: 'This node finds peers from SHIP adverts but advertises nothing of its own; other indexes reach it only by naming it.' }]
      : [
          input.advertising === true
            ? { id: 'ship-slap-discovery', reason: 'This node advertises itself but finds no peers from adverts; it pulls only from the peers it names.' }
            : { id: 'ship-slap-discovery', reason: 'This node advertises nothing; a public deployment declares its discovery profile separately.' },
        ]),
    ...(synchronising
      ? []
      : [{ id: 'gasp-synchronisation', reason: 'Peer synchronisation is off in this host; federated-operators@1 is a separate operator profile, and naming it does not start a synchronisation.' }]),
    ...(operatorProfile === SINGLE_OPERATOR_PEERS_PROFILE
      ? [{ id: 'independent-replication', reason: 'One administration cannot claim independently replicated evidence, however many peers it exchanges records with.' }]
      : []),
    { id: 'credential-content-verification', reason: 'An overlay indexes commitments and authenticates anchoring-service metadata; credential proof, status and authority are verified by a registry or reader.' },
  ]
  if (anchorsUnrestricted) {
    unsupported.push({
      id: 'anchoring-service-restriction',
      reason: 'No publisher policy covers tm_attestation and ANCHOR_SERVICE_KEYS is unset, so every well-formed anchor is admitted whoever wrote it; publisherPolicy.anchoringServices is empty because nothing restricts, not because nothing is admitted.',
    })
  }
  if (policy == null) {
    unsupported.push({
      id: 'publisher-key-rotation',
      reason: 'No publisher policy is configured (PUBLISHER_POLICY_FILE or PUBLISHER_POLICY_JSON): the single SERVICE_IDENTITY_KEY is an implicit single-operator policy with no rotation history, and every state is checked against it whatever its timestamp.',
    })
  }
  if (input.registration == null) {
    unsupported.push({
      id: 'self-service-registration',
      reason: 'REGISTRATION is unset, so POST /register answers 404 registration-unavailable; a publisher is added by the operator signing a policy version.',
    })
  }
  if (!input.exportAvailable) {
    unsupported.push({
      id: 'evidence-package-export',
      reason: 'EXPORTER_PRIVATE_KEY is unset, so GET /evidence-package and GET /evidence-export answer 503 export-unavailable; the bounded lookup and GET /history remain.',
    })
  }
  if (!input.networkOracleConfigured) {
    unsupported.push({
      id: 'retraction-network-check',
      reason: 'No header source is configured (CHAIN_TRACKER=scripts-only), so POST /retract cannot ask the network whether it knows a transaction and relies on the local merkle-path check alone, which its answer states.',
    })
  }

  const implementation = implementationIdentity()
  return {
    capabilitiesVersion: '1',
    implementation: {
      name: implementation.name,
      version: implementation.version,
      ...(input.sourceRevision == null ? {} : { sourceRevision: input.sourceRevision }),
      baselineId: BASELINE_ID,
    },
    roles: ['overlay'],
    protocols: [
      { id: 'dpp-record', version: STANDARD_VERSION },
      { id: 'dpp-record', version: STANDARD_VERSION_V2 },
      protocolFromPrefix(ATTESTATION_ANCHOR_PREFIX),
      { id: 'overlay-http', version: OVERLAY_HTTP_CONTRACT_VERSION },
    ],
    profiles: [
      {
        ...profileEntry(operatorProfile),
        kind: 'operator',
        options: {
          discovery,
          gasp: synchronising,
          ...(policy == null ? {} : { operators: [...newestPolicy(policy).scope.operators] }),
          ...(synchronising && input.syncLegacy !== undefined ? { syncLegacy: input.syncLegacy } : {}),
          registration: input.registration ?? 'off',
          ...(synchronising ? { peers, syncIntervalMs: input.syncIntervalMs ?? DEFAULT_SYNC_INTERVAL_MS } : {}),
        },
      },
      // The custody profile this index admits version 2 states under: the
      // managed-custody profile when its acceptance commitment is required,
      // else the record model baseline, named so a writer learns which rule
      // applies from the document and not from a refusal.
      ...custodyProfiles.map((profile) => ({
        ...profileEntry(profile),
        kind: 'custody' as const,
        options: {
          acceptanceCommitment: managedAcceptance ? 'required' : 'not-selected',
          controlAuthorities,
        },
      })),
    ],
    representations: [
      { id: LIFECYCLE_REPRESENTATION, mediaType: LIFECYCLE_MEDIA_TYPE, verification: 'commitment-only' },
      { id: VSC_SEAL_REPRESENTATION, mediaType: VSC_SEAL_MEDIA_TYPE, verification: 'commitment-only' },
      { id: EPCIS_LIFECYCLE_REPRESENTATION, mediaType: EPCIS_LIFECYCLE_MEDIA_TYPE, verification: 'commitment-only' },
    ],
    proofSuites: [],
    anchorFormats: [
      { prefix: ATTESTATION_ANCHOR_PREFIX, status: 'current' },
      { prefix: UORA_ANCHOR_PREFIX, status: 'historical' },
      { prefix: UORA_ANCHOR_PREFIX_V1, status: 'historical' },
      { prefix: UORA_ANCHOR_PREFIX_V2, status: 'refused' },
    ],
    topics: [DPP_TOPIC, ATTESTATION_TOPIC, UORA_TOPIC],
    services: [DPP_SERVICE, ATTESTATION_SERVICE, UORA_SERVICE],
    publisherPolicy: {
      policyVersion: policy == null ? IMPLICIT_POLICY_VERSION : String((inForce ?? newestPolicy(policy)).policyVersion),
      publisherKeys,
      anchoringServices,
    },
    synchronisation: { profile: operatorProfile, discovery, gasp: synchronising, peers },
    ...(input.exportAvailable && input.exporterIdentityKey != null ? { exporterIdentityKey: input.exporterIdentityKey } : {}),
    limits: {
      maxLookupResults: MAX_LOOKUP_RESULTS,
      defaultAnchorPageSize: DEFAULT_ATTESTATION_RESULTS,
      maxAnchorPageSize: MAX_ATTESTATION_RESULTS,
      maxBodyBytes: MAX_BODY_BYTES,
      defaultHistoryPageSize: DEFAULT_PAGE_SIZE,
      maxHistoryPageSize: MAX_PAGE_SIZE,
      historySnapshotTtlSeconds: SNAPSHOT_TTL_MS / 1000,
      evidencePackageExport: input.exportAvailable ? 'available' : 'unavailable',
      maxEvidencePackageStates: MAX_EXPORT_STATES,
      // The complete export: open like GET /history, or behind the bearer
      // EXPORT_TOKEN names; each part bounded by both numbers below.
      evidenceExport: input.exportAvailable ? (input.completeExportBearer === true ? 'bearer' : 'open') : 'unavailable',
      maxEvidenceExportPartStates: MAX_EXPORT_STATES,
      maxEvidenceExportPartBytes: MAX_EXPORT_PART_BYTES,
      maxSyncPageSize: MAX_PAGE_SIZE,
      ...(synchronising ? { syncIntervalMs: input.syncIntervalMs ?? DEFAULT_SYNC_INTERVAL_MS } : {}),
    },
    unsupported,
  }
}
