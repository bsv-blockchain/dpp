import type { AnchorEvidence, EvidenceReport } from '@bsv/dpp-protocol'
import type { EpcisLifecycleVerificationOptions } from '@bsv/dpp-credentials/epcis-lifecycle'

export interface VerificationContext {
  now: string
  subject?: string
  subjectSource?: 'established-binding' | 'request-context' | 'none'
  policyId?: string
  schemaCheck?: EpcisLifecycleVerificationOptions['eventSchemaValidator']
  authorityResolver?: EpcisLifecycleVerificationOptions['authorityResolver']
  issuerKeys?: Record<string, string>
  related?: string[]
  relatedComplete?: boolean
  anchors?: AnchorEvidence[]
}

export interface SecuredClaim {
  attestationId: string
  digest: string
  representation: 'dpp-lifecycle-json-v1' | 'dpp-epcis-lifecycle-json@1'
  mediaType: 'application/json'
  securedBytes: string
  issuer: string
  subjects: string[]
  attestationType: string
  timestamp: string
  tokenRecordId?: string
}

export interface Validation {
  contract: 'attestation-registry/1'
  outcome: 'verified' | 'invalid' | 'indeterminate' | 'unsupported'
  issues: unknown[]
  checks?: unknown
  tokenRecordId?: string
  report?: EvidenceReport
  reportOmitted?: string
  lifecycleMapping?: unknown
}

export interface Decision {
  result: Validation
  claim?: SecuredClaim
}

export interface Admission {
  receivedAt: string
  submitter: string
  policyId: string
  reports: EvidenceReport[]
  checks: unknown
}

export interface Anchoring {
  recordId: string
  rawTransaction: string
  outputs: { subject: string, outputIndex: number, lockingScript: string }[]
  anchoredBy: string
  broadcastAt: string
}

export interface RecordInput extends SecuredClaim {
  admission: Admission
}

export interface StoredRecord extends RecordInput {
  sequence: number
  anchor?: Anchoring
}
