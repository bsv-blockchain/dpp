/** Read-only preview. Signers and the private writer journal stay outside. */
import { generalItem } from './general.js'
import { reviewReplacements, type Replacement } from './replacement.js'
export type { Replacement, Review as ReplacementReview } from './replacement.js'

export function reviewGeneralReplacements(candidates: readonly Replacement[]) {
  return reviewReplacements(candidates, generalItem)
}

export { openAllocationProfile } from './allocation.js'
export { commitment as allocationDigest } from './allocationPlan.js'
export type { AllocationView, AllocationSource, AllocationEvidence, AllocationReport, LotBranch } from './allocation.js'
export type {
  AllocationPin, AllocationPlan, Approval as AllocationApproval, Receipt as AllocationReceipt, Confirmation, Draw, Output,
} from './allocationPlan.js'
export { reviewComponents } from './components.js'
export type { Association, ComponentChange, ComponentPolicy, ComponentReport } from './components.js'
