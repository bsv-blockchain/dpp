import { Utils } from '@bsv/sdk'
import { check, originProof, verifies, type Acceptance } from './record.js'
import { parseTransaction } from './transaction.js'
import type { Reading } from './reader.js'

export function validateBranch<T extends { funding: { outpoint: string } }>(
  transactions: readonly string[], expected: T, acceptances: Readonly<Record<string, Acceptance>>,
  valid: (expected: T) => boolean,
) {
  if (!valid(expected) || Number(expected.funding.outpoint.split(':')[1]) > 0xffffffff) {
    throw new TypeError('invalid-expectations')
  }
  if (!Array.isArray(transactions)) throw new TypeError('invalid-transactions')
  if (!acceptances || typeof acceptances !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(acceptances))) {
    throw new TypeError('invalid-acceptances')
  }
}

export function confirmOrigin<T extends { issuer: string, assetId?: string }>(
  signed: string, expected: T, signature: string, read: (pins: T & { assetId: string }) => Reading,
) {
  const assetId = parseTransaction(signed).id('hex') + '_0'
  check(expected.assetId === undefined || expected.assetId === '' || expected.assetId === assetId, 'wrong-origin')
  const report = read({ ...expected, assetId })
  const [issue] = report.history
  check(issue && !report.refusal, report.refusal ?? 'missing-issue')
  const proof = originProof(issue.body, issue.recordId, issue.recordDigest)
  check(typeof signature === 'string' && /^(?:[a-f0-9]{2}){1,72}$/.test(signature) &&
    verifies(expected.issuer, proof, Uint8Array.from(Utils.toArray(signature, 'hex'))), 'bad-origin-confirmation')
  return assetId
}
