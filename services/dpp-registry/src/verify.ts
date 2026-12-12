import {
  LIFECYCLE_CLAIM_FORMAT, LIFECYCLE_REPRESENTATION, LIFECYCLE_MEDIA_TYPE, RECORD_ID_PATTERN,
  lifecycleClaimBytes, lifecycleClaimDigest, verifyLifecycleClaim, verifyPassportEvidence,
  type EvidenceReport, type ExternalCredentialVerification, type PassportEvidence,
  type SignedLifecycleClaim, type PartialCheck,
} from '@bsv/dpp-protocol'
import {
  EPCIS_LIFECYCLE_REPRESENTATION, EPCIS_LIFECYCLE_MAX_BYTES, parseStrictJcsJson,
  epcisLifecycleReportEntries, verifyEpcisLifecycleClaim,
} from '@bsv/dpp-credentials/epcis-lifecycle'
import { profilePayloadValidator } from '@bsv/dpp-profiles'
import { Ajv2020 } from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { BadInput, bindHistory, lifecycleMapping, readHistory, type History } from './verification/history.js'
import { compareProduct } from './verification/epcis.js'
import { instant, object } from './util.js'
import type { Decision, Validation, VerificationContext } from './model.js'

export { BadInput } from './verification/history.js'
export { loadSchema } from './verification/epcis.js'

const compiler = new Ajv2020({ strict: false })
addFormats.default(compiler)
const payloadValidator = profilePayloadValidator(compiler)
const contract = 'attestation-registry/1'
const noSelector = 'unsupported representation; an explicit claimFormat or representation is required'
const unsupported = 'representation-unsupported'
const externalCredential = 'vc-di-ecdsa-rdfc-2019@1'
const parkedEvent = 'epcis-event-vc@1'
const noSubject = 'The evidence does not name one passport. Supply a subject to scope the report.'

function validTime(value: string): boolean {
  try {
    instant(value)
    return true
  } catch { return false }
}

function subject(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[\u0000-\u001f\u007f]/.test(value)
}

/** Only a hint for the reporting scope when a representation failed to decode.
 * Never use these identifiers for filing, authorisation or signature checks. */
function subjectHints(text: string, epcis: boolean): string[] {
  try {
    const value = parseStrictJcsJson(text, { maxBytes: EPCIS_LIFECYCLE_MAX_BYTES, maxDepth: 64 })
    if (!object(value)) return []
    const field = epcis ? value.bindings : value.credentialSubject
    const values = Array.isArray(field) ? field : [field]
    return [...new Set(values.filter(object).map(x => epcis ? x.passportId : x.id).filter(subject))]
  } catch { return [] }
}

function issuerBinding(claim: { issuer: string, issuerKeyDid?: string }, context: VerificationContext): PartialCheck {
  if (claim.issuer.startsWith('did:key:')) return { status: 'pass', detail: 'key-identified' }
  const keys = context.issuerKeys
  if (!keys || !Object.hasOwn(keys, claim.issuer)) return { status: 'unknown', reasonCode: 'x-issuer-key-unavailable' }
  if (!claim.issuerKeyDid || keys[claim.issuer] !== claim.issuerKeyDid) return { status: 'fail', reasonCode: 'issuer-mismatch' }
  return { status: 'pass', detail: 'configured-key-binding' }
}

async function reportFor(
  context: VerificationContext,
  passportId: string | undefined,
  evidence: PassportEvidence,
  options: { binding?: PartialCheck, external?: ExternalCredentialVerification } = {},
): Promise<EvidenceReport | undefined> {
  if (!passportId) return
  const { binding, external } = options
  return verifyPassportEvidence({ ...evidence, anchors: context.anchors }, {
    passportId, source: context.subjectSource ?? (context.subject ? 'request-context' : 'none'),
  }, {
    policyId: context.policyId ?? 'registry-key-attribution-v1',
    checkedAt: context.now, chainTracker: 'scripts only', payloadValidator,
    credentialVerifier: external && (async () => external),
    authority: {
      required: true,
      // Identifying the key never establishes permission to assert a role.
      verify: async q => q.role === 'lifecycle-claimant' && binding?.status === 'fail'
        ? binding : { status: 'unknown', reasonCode: 'authority-unavailable' },
    },
  })
}

function decision(invalid: string[], missing: string[], checks: unknown, report?: EvidenceReport): Validation {
  return {
    contract, outcome: invalid.length ? 'invalid' : missing.length ? 'indeterminate' : 'verified',
    issues: [...new Set([...invalid, ...missing])], checks,
    ...(report ? { report } : { reportOmitted: noSubject }),
  }
}

function signedNative(value: unknown): value is SignedLifecycleClaim {
  return verifyLifecycleClaim(value).signature === 'verified'
}

async function native(body: Record<string, unknown>, context: VerificationContext, history?: History): Promise<Decision> {
  const passportId = context.subject ?? (subject(body.passportId) ? body.passportId : undefined)
  const evidence = { nativeClaims: [body], tokenHistory: history?.transactions }
  if (!signedNative(body)) {
    const report = await reportFor(context, passportId, evidence)
    bindHistory(history, report, [])
    return { result: decision(['signature-invalid'], [], { signature: 'invalid' }, report) }
  }

  // The protocol verifier has validated the closed signed shape. A reader
  // also accepts historical txid-only references, so enforce intake here.
  const claim = body
  const binding = issuerBinding(claim, context)
  const report = await reportFor(context, passportId, evidence, { binding })
  const found = bindHistory(history, report, [claim.passportId], claim.recordId)
  const invalid: string[] = []
  const missing: string[] = []
  const outpoint = RECORD_ID_PATTERN.test(claim.recordId) && Number(claim.recordId.slice(65)) <= 0xffff_ffff
  if (!outpoint) invalid.push('x-outpoint-required')
  if (!validTime(claim.timestamp)) invalid.push('time-invalid')
  if (claim.passportId !== passportId) invalid.push('subject-mismatch')
  if (found.issue) invalid.push(found.issue)
  if (binding.status === 'fail') invalid.push('issuer-mismatch')
  if (binding.status === 'unknown') missing.push('x-issuer-key-unavailable')
  const result = decision(invalid, missing, {
    signature: 'verified', issuerBinding: binding, outpoint,
    ...(history && { history: found.issue ?? 'verified' }),
  }, report)
  if (outpoint) result.tokenRecordId = claim.recordId
  if (report && !invalid.length) result.lifecycleMapping = lifecycleMapping(claim, found.state)
  if (result.outcome !== 'verified') return { result }

  const digest = lifecycleClaimDigest(claim)
  return {
    result,
    claim: {
      representation: LIFECYCLE_REPRESENTATION, mediaType: LIFECYCLE_MEDIA_TYPE,
      securedBytes: Buffer.from(lifecycleClaimBytes(claim)).toString('utf8'),
      attestationId: 'urn:sha256:' + digest, digest, issuer: claim.issuer, subjects: [claim.passportId],
      tokenRecordId: claim.recordId, attestationType: claim.eventType, timestamp: claim.timestamp,
    },
  }
}

async function epcis(body: Record<string, unknown>, context: VerificationContext, history?: History): Promise<Decision> {
  const invalid: string[] = []
  const missing: string[] = []
  if (Object.keys(body).some(key => !['representation', 'claim', 'subject'].includes(key)) ||
      (Object.hasOwn(body, 'subject') && !subject(body.subject)) || typeof body.claim !== 'string') {
    invalid.push('x-envelope-invalid')
  }
  const selected = subject(body.subject) ? body.subject : undefined
  const expected = context.subject ?? selected
  if (selected && context.subject && selected !== context.subject) invalid.push('subject-mismatch')

  const bytes = typeof body.claim === 'string' ? body.claim : ''
  const v = await verifyEpcisLifecycleClaim(bytes, {
    expected: { passportId: expected }, anchors: context.anchors,
    eventSchemaValidator: context.schemaCheck, authorityResolver: context.authorityResolver, compareProduct,
    related: context.related && { claims: context.related, complete: context.relatedComplete ?? true },
  })
  const { claim, boundPassports, findings } = v
  const external = epcisLifecycleReportEntries(v)
  const binding = claim && findings.signature.status === 'pass' ? issuerBinding(claim, context) : undefined
  for (const check of [findings.signature, findings.eventStructure, findings.eventSemantics, findings.productBinding]) {
    if (check.status === 'fail') invalid.push(check.reasonCode ?? 'schema-invalid')
    else if (check.status !== 'pass') missing.push(check.reasonCode ?? 'verifier-not-supplied')
  }
  if (!v.eventType || !v.attestationId || !claim || !boundPassports.length) invalid.push('decode-failed')
  if (claim && !validTime(claim.issuedAt)) invalid.push('time-invalid')
  if (findings.authority.status === 'refused') invalid.push(findings.authority.reasonCode ?? 'authority-unconfirmed')
  if (context.authorityResolver && findings.authority.status === 'unavailable') missing.push('authority-unavailable')
  if (binding?.status === 'fail') {
    invalid.push('issuer-mismatch')
    external.authority = binding
  } else if (binding?.status === 'unknown') {
    missing.push('x-issuer-key-unavailable')
    if (external.authority.status !== 'fail') external.authority = binding
  }

  // Failure to name a single reporting scope never suppresses validation of
  // the supplied history. Use an internal scope for its chain checks only.
  const subjects = claim ? boundPassports : subjectHints(bytes, true)
  const visibleScope = expected ?? (subjects.length === 1 ? subjects[0] : undefined)
  const report = await reportFor({ ...context, subject: expected }, visibleScope ?? (history && subjects[0]), {
    tokenHistory: history?.transactions,
    externalCredentials: [{ representation: v.representation, mediaType: v.mediaType, bytes }],
  }, { external })
  const found = bindHistory(history, report, expected ? [expected] : boundPassports)
  if (found.issue) invalid.push(found.issue)

  // Correction state and signature authenticity are distinct. A declaration
  // and the original signed observation can both remain in the same registry.
  const result = decision(invalid, missing, {
    ...findings, issuerBinding: binding, boundPassports, itemParticipants: v.itemParticipants,
    bindings: v.bindings, relations: v.relations,
    ...(history && { history: found.issue ?? 'verified' }),
  }, visibleScope ? report : undefined)
  if (result.outcome !== 'verified' || !claim || !v.attestationId || !v.eventType) return { result }
  return {
    result,
    claim: {
      representation: v.representation, mediaType: v.mediaType, securedBytes: bytes,
      attestationId: v.attestationId, digest: v.digest, issuer: claim.issuer, subjects: boundPassports,
      attestationType: v.eventType, timestamp: claim.issuedAt,
    },
  }
}

async function unimplemented(body: Record<string, unknown>, context: VerificationContext, history?: History): Promise<Decision> {
  const bytes = typeof body.credential === 'string' ? body.credential : ''
  const expected = context.subject ?? (subject(body.subject) ? body.subject : undefined)
  const representation = body.representation === parkedEvent ? parkedEvent : externalCredential
  const hints = representation === parkedEvent ? [] : subjectHints(bytes, false)
  const unknown: PartialCheck = { status: 'unknown', reasonCode: unsupported }
  const report = await reportFor({ ...context, subject: expected }, expected ?? (hints.length === 1 ? hints[0] : undefined), {
    tokenHistory: history?.transactions, externalCredentials: [{ representation, bytes }],
  }, { external: { proof: unknown, schema: unknown, authority: unknown, time: unknown, status: unknown } })
  bindHistory(history, report, [])
  return { result: {
    contract, outcome: 'unsupported', issues: [unsupported], checks: { proof: unknown },
    ...(report ? { report } : { reportOmitted: noSubject }),
  } }
}

export async function verify(input: Record<string, unknown>, context: VerificationContext): Promise<Decision> {
  if (!object(input)) throw new BadInput('Expected a JSON object')
  if (context.subject !== undefined && !subject(context.subject)) throw new BadInput('Invalid subject')
  const { tokenHistory, ...body } = input
  const history = Object.hasOwn(input, 'tokenHistory') ? readHistory(tokenHistory) : undefined
  const { representation, claimFormat, type } = body
  if (representation === 'vsc-seal-json-v1' || type === 'VSC-SEAL' || (Array.isArray(type) && type.includes('VSC-SEAL'))) {
    return { result: { contract, outcome: 'unsupported', issues: [unsupported], reportOmitted: 'This representation is parked.' } }
  }
  if (claimFormat === LIFECYCLE_CLAIM_FORMAT && !Object.hasOwn(body, 'representation')) return native(body, context, history)
  if (!Object.hasOwn(body, 'claimFormat')) {
    if (representation === EPCIS_LIFECYCLE_REPRESENTATION) return epcis(body, context, history)
    if (representation === externalCredential || representation === parkedEvent) return unimplemented(body, context, history)
  }
  return { result: { contract, outcome: 'invalid', issues: [noSelector], reportOmitted: noSelector } }
}
