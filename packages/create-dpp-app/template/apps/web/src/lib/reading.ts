// How a reader's page words a passport: the name it is known by, the groups
// its checks are read in, a sentence for each reason code and a word for each
// entry of its history. Nothing here decides anything: a check keeps the
// answer the reader gave it, and the code it came with stays on the page
// beside the sentence.
import type { Check } from './api'
import { isRecord, parseIdentifier } from './format'

/** The text of a JSON-LD value: a plain string, `{ "@value": ... }`, or the first of a list of either. */
function textOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() === '' ? undefined : value
  if (Array.isArray(value)) {
    for (const item of value) {
      const text = textOf(item)
      if (text != null) return text
    }
    return undefined
  }
  if (isRecord(value) && Object.hasOwn(value, '@value')) return textOf(String(value['@value']))
  return undefined
}

/** The product's name as its payload gives it: the `name` of a field-list profile, or the product name of a product document. */
export function productNameOf(payload: unknown): string | undefined {
  if (!isRecord(payload)) return undefined
  const direct = textOf(payload.name)
  if (direct != null) return direct
  const product = isRecord(payload.product) ? payload.product : payload
  return textOf(product['gs1:productName']) ?? textOf(product['schema:name']) ?? textOf(product.name)
}

/** What a page calls a passport when it has no product name: its serial, or the identifier as a last resort. */
export function serialTitleOf(passportId: string): string {
  const parsed = parseIdentifier(passportId)
  return parsed == null ? passportId : `Serial ${parsed.serial}`
}

interface GroupDefinition {
  id: string
  title: string
  about: string
  names: string[]
}

/** The groups a report's checks are read in, by the check's name. A check this list does not know goes under "Other". */
const GROUPS: GroupDefinition[] = [
  { id: 'record', title: "The passport's record", about: 'Whether the entries that make up the passport are well formed, signed and joined up.', names: ['recordEncoding', 'actorSignatures', 'publisherSignatures', 'linkage', 'inclusion'] },
  { id: 'subject', title: 'Subject, issuer and data', about: 'Whether the record is about this passport, was issued with authority and fits its profile.', names: ['subjectBinding', 'issuerAuthority', 'schema'] },
  { id: 'claims', title: 'Lifecycle claims and anchors', about: 'Whether what was claimed about the product after it was issued is signed and anchored as it says.', names: ['nativeAttestationSignature', 'anchorSignature', 'anchorKeyDerivation', 'anchorDigestAndMetadataBinding'] },
  { id: 'credentials', title: 'Credentials', about: 'Whether any credential attached to the passport verifies, is in date and is not revoked or suspended.', names: ['externalCredentialProof', 'credentialTime', 'credentialStatus'] },
  { id: 'evidence', title: 'Evidence', about: 'Whether the reader could get everything the checks rely on.', names: ['evidenceAvailability'] },
]

export interface CheckGroup {
  id: string
  title: string
  about: string
  checks: Check[]
}

/** The checks of a report in their groups, each group in the report's own order. A group with no check is left out. */
export function groupChecks(checks: Check[]): CheckGroup[] {
  const known = new Set(GROUPS.flatMap((group) => group.names))
  const groups: CheckGroup[] = GROUPS.map(({ names, ...group }) => ({ ...group, checks: checks.filter((check) => names.includes(check.name)) }))
  const other = checks.filter((check) => !known.has(check.name))
  if (other.length > 0) groups.push({ id: 'other', title: 'Other', about: 'Checks this page has no group for.', checks: other })
  return groups.filter((group) => group.checks.length > 0)
}

/** The order counts are written in. */
const COUNT_ORDER = ['pass', 'fail', 'unknown', 'not-checked', 'not-applicable']

/** How many checks gave each answer: counts per answer, never one answer for the lot. */
export function countByStatus(checks: Array<{ status: string }>): Array<{ status: string; count: number }> {
  const counts = new Map<string, number>()
  for (const check of checks) counts.set(check.status, (counts.get(check.status) ?? 0) + 1)
  return [...counts.entries()].map(([status, count]) => ({ status, count })).sort((a, b) => (COUNT_ORDER.indexOf(a.status) + 1 || 99) - (COUNT_ORDER.indexOf(b.status) + 1 || 99))
}

/** A reason code in a sentence. The sentence says why the check answered as it did; it never changes the answer. */
const REASONS: Record<string, string> = {
  'no-evidence': 'Nothing of this kind was given to the reader, so there was nothing to check.',
  'not-selected': 'This reader is not set up to check entries against block headers, so it did not look.',
  'not-inspected': 'The entries were not inspected for this.',
  'proof-absent': 'No proof that an entry is in a block was supplied.',
  'proof-refuted': 'A proof that an entry is in a block was supplied and does not hold.',
  'header-source-unavailable': 'The reader could not reach a source of block headers.',
  'no-external-credential': 'The passport carries no external credential, so there is nothing for this check to apply to.',
  'verifier-not-supplied': 'The reader has no verifier for this kind of credential.',
  'representation-unsupported': 'The reader does not support the format this credential is in.',
  'format-defines-no-status': 'This format has no way to revoke or suspend, so the question does not arise.',
  'time-invalid': 'A credential is outside its validity period.',
  'schema-unavailable': 'The reader does not hold the schema for the declared profile.',
  'schema-invalid': 'The data does not fit the profile it declares.',
  'profile-undeclared': 'An entry declares no profile in its public data.',
  'signature-invalid': 'A signature does not verify.',
  'decode-failed': 'An entry could not be decoded.',
  'subject-mismatch': 'Something in the evidence concerns a different passport.',
  'issuer-mismatch': 'The signer is not the issuer the record names.',
  'state-mismatch': 'The evidence points at a different entry of the record than the one expected.',
  'genesis-mismatch': 'The history does not start at the first entry that was expected.',
  'genesis-ambiguous': 'More than one valid first entry carries this identifier.',
  'digest-mismatch': 'The bytes do not match the digest the record commits to.',
  'metadata-mismatch': 'What an anchor says about its content does not match the content.',
  'secured-bytes-absent': 'The bytes an anchor commits to were not supplied to the reader.',
  'referenced-artefact-unavailable': 'Something the evidence points at was not supplied to the reader.',
  'referenced-artefact-mismatch': 'Something the evidence points at does not match what the record commits to.',
  'authority-unconfirmed': "The reader's policy does not confirm the authority of an issuer.",
  'authority-unavailable': 'The source that confirms authority could not be asked.',
  'lineage-retired': 'An entry was written after the passport was retired.',
  'control-not-proven': 'An entry does not prove control of the passport.',
  'version-transition-invalid': 'A change of record version between two entries is not allowed.',
  'link-broken': 'An entry does not link to the one before it.',
}

/** The sentence for a reason code, when this page has one. A code it does not know is shown as the code alone. */
export const reasonSentence = (code: string | undefined): string | undefined => (code == null ? undefined : REASONS[code])

const OPS: Record<string, string> = { ISSUE: 'Issued', UPDATE: 'Updated', TRANSFER: 'Transferred', RETIRE: 'Retired' }

/** An entry of the history in a word a person reads. An operation this page does not know keeps its own name. */
export const opLabel = (op: string): string => OPS[op] ?? op
