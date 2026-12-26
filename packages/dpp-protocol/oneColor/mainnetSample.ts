// Modified for the DPP app General Mainnet pilot.
// Shared by the private writer and the receiving wallet. Keep this module
// independent of signing code so both sides can reproduce the review.
import { canonicalJson } from '../src/canonicalJson.js'

import { generalIdentity, readGeneralScope, type GeneralScope } from './generalScope.js'
export { checkGeneralScope, generalIdentity, readGeneralScope, type GeneralScope } from './generalScope.js'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const emptyDigest = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
const original = 'Wipe the frame with a damp cloth.'
const corrected = 'Dry with a cloth.'

export function sampleCorrection(current: string) {
  if (current === original) return corrected
  if (current === corrected) return original
  throw new Error('mainnet-sample-required')
}

export function mainnetSample(requestId: string) {
  if (typeof requestId !== 'string' || !uuid.test(requestId)) throw new Error('bad-request')
  const serialNumber = 'DEMO-' + (requestId.slice(0, 8) + requestId.slice(-7)).toUpperCase()
  const modelIdentifier = 'DEMO-CITY-04'
  return {
    passportId: 'urn:uuid:' + requestId,
    subject: 'item:' + modelIdentifier + '/' + serialNumber,
    publicJSON: canonicalJson({
      profile: 'general', profile_version: 2, name: 'Harbour commuter (sample)', category: 'Bicycle',
      modelIdentifier, serialNumber, manufacturer: 'Example Cycles', manufacturerContact: 'care@cycles.example',
      materials: [{ part: 'Frame', material: 'Aluminium' }], careNote: original,
      notice: 'Experimental 1Color v4. Fictional product on Mainnet.',
    }),
    // SHA-256 of the empty byte string. No off-chain product data.
    protectedDigest: emptyDigest,
  }
}

// Apply to new writes and resubmissions only. Historical readers must still
// accept evidence produced before the sample restriction.
export function isSampleBranch(issue: ReturnType<typeof mainnetSample> & { requestId: string },
  steps: readonly { change?: string, careNote?: string }[] = []) {
  if (!uuid.test(issue.requestId)) return false
  const expected = mainnetSample(issue.requestId)
  if (issue.publicJSON !== expected.publicJSON || issue.subject !== expected.subject ||
    issue.passportId !== expected.passportId || issue.protectedDigest !== expected.protectedDigest) return false
  let care = original
  for (const step of steps) {
    if (step.change === 'correction') {
      care = sampleCorrection(care)
      if (step.careNote !== care) return false
    } else if (step.careNote !== undefined) return false
  }
  return true
}

// Application extension for reviewed General items. A distinct notice keeps
// earlier unrestricted records outside the set of writable pilot branches.
export const generalNotice = 'Experimental 1Color v4. General product demo on Mainnet.'
export const workspaceNotice = 'Experimental 1Color v4. General product with a linked public record on Mainnet.'
const limits = {
  name: 120, category: 80, modelIdentifier: 64, serialNumber: 64, manufacturer: 120,
  manufacturerContact: 160, part: 80, material: 80, careNote: 320,
}
type GeneralItem = Record<Exclude<keyof typeof limits, 'serialNumber'>, string> & { serialNumber?: string }
function validText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= limit &&
    value === value.trim() && !/[\p{Cc}\p{Cs}]/u.test(value)
}

export function mainnetGeneral(requestId: string, item: GeneralItem, digest?: string, scope?: GeneralScope) {
  if (digest !== undefined && (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest) || digest === emptyDigest)) {
    throw new Error('bad-product')
  }
  if (typeof requestId !== 'string' || !uuid.test(requestId) || (scope && (!digest || 'serialNumber' in item)) ||
    Object.keys(item).length !== Object.keys(limits).length - (scope ? 1 : 0) ||
    !Object.entries(limits).every(([key, limit]) => (scope && key === 'serialNumber') || validText(item[key as keyof GeneralItem], limit))) {
    throw new Error('bad-product')
  }
  const { name, category, modelIdentifier, serialNumber, manufacturer, manufacturerContact, part, material, careNote } = item
  return {
    ...(scope ? generalIdentity('main', scope, modelIdentifier) : {
      passportId: 'urn:uuid:' + requestId,
      subject: 'item:' + encodeURIComponent(modelIdentifier) + '/' + encodeURIComponent(serialNumber!),
    }),
    publicJSON: canonicalJson({
      profile: 'general', profile_version: 2, name, category, modelIdentifier, ...(!scope && { serialNumber }),
      manufacturer, manufacturerContact, materials: [{ part, material }], careNote, notice: digest ? workspaceNotice : generalNotice,
    }),
    protectedDigest: digest ?? emptyDigest,
  }
}

export function validPilotCorrection(item: { notice: string, careNote: string }, next: unknown) {
  return item.notice === generalNotice || item.notice === workspaceNotice
    ? validText(next, limits.careNote) && item.careNote !== next
    : next === sampleCorrection(item.careNote)
}

export function isGeneralBranch(issue: ReturnType<typeof mainnetGeneral> & { requestId: string },
  steps: readonly { change?: string, careNote?: string }[] = []) {
  try {
    const { name, category, modelIdentifier, serialNumber, manufacturer, manufacturerContact,
      materials: [{ part, material }], careNote, notice } = JSON.parse(issue.publicJSON)
    const scope = serialNumber === undefined ? readGeneralScope('main', issue, modelIdentifier) : undefined
    const expected = mainnetGeneral(issue.requestId, {
      name, category, modelIdentifier, ...(!scope && { serialNumber }), manufacturer, manufacturerContact, part, material, careNote,
    }, notice === workspaceNotice ? issue.protectedDigest : undefined, scope)
    if (issue.publicJSON !== expected.publicJSON || issue.subject !== expected.subject ||
      issue.passportId !== expected.passportId || issue.protectedDigest !== expected.protectedDigest) return false
    let care = careNote
    for (const step of steps) {
      if (step.change === 'correction') {
        if (!validPilotCorrection({ notice: generalNotice, careNote: care }, step.careNote)) return false
        care = step.careNote
      } else if (step.careNote !== undefined) return false
    }
    return true
  } catch {
    return false
  }
}

export function isPilotBranch(...args: Parameters<typeof isSampleBranch>) {
  return isSampleBranch(...args) || isGeneralBranch(...args)
}
