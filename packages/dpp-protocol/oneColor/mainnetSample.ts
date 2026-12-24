// Shared by the private writer and the receiving wallet. Keep this module
// independent of signing code. The review must be reproducible from the ID.
import { canonicalJson } from '../src/canonicalJson.js'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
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
    protectedDigest: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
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
