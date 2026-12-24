import { CURRENT_SECTOR_BINDINGS, parseGs1DigitalLink } from '@bsv/dpp-profiles'
import { canonicalJson } from '../src/canonicalJson.js'
import { confirmOrigin, validateBranch } from './branch.js'
import { Ajv2020 } from 'ajv/dist/2020.js'
import type { GeneralExpectations, RecipientAcceptance, FundingTransactions } from './index.js'
import { readHistory, type Profile } from './reader.js'
import { check, FUNDED_FORMAT } from './record.js'
import { readFileSync } from 'node:fs'

export type SectorApproval = {
  edition: 'eu-battery@2' | 'eu-textile@2'
  bindingDigest: string
  passportId: string
  publicJSON: string
}
const valid = new Ajv2020({ strict: false, ownProperties: true }).compile<GeneralExpectations>(JSON.parse(readFileSync(new URL('./expectations.schema.json', import.meta.url), 'utf8')))

// The relying party supplies the exact public projection after validation by
// the pinned sector binding. A record cannot nominate its own trusted edition.
export function openSectorProfile({ edition, bindingDigest, passportId, publicJSON }: SectorApproval) {
  check((edition === 'eu-battery@2' || edition === 'eu-textile@2') &&
    CURRENT_SECTOR_BINDINGS.some(b => b.profile === edition && b.bindingDigest === bindingDigest), 'untrusted-edition')
  const { gtin, serial } = parseGs1DigitalLink(passportId)
  const envelope = JSON.parse(publicJSON)
  check(canonicalJson(envelope) === publicJSON && serial && envelope.profile + '@' + envelope.profile_version === edition &&
    envelope.profile_binding_sha256 === bindingDigest && typeof envelope.product?.id === 'string', 'wrong-subject')
  const item = parseGs1DigitalLink(envelope.product.id)
  check(item.gtin === gtin && item.serial === serial, 'wrong-subject')
  const subject = 'item:' + gtin + '/' + encodeURIComponent(serial)
  const profile: Profile = {
    edition, manifestDigest: bindingDigest,
    checkRecord(body) {
      check(body.format === FUNDED_FORMAT && body.passportId === passportId, 'wrong-sector-passport')
    },
    subjectOf(value) { return canonicalJson(value) === publicJSON ? subject : undefined },
  }
  function read(transactions: readonly string[], expected: GeneralExpectations,
    acceptances: Readonly<Record<string, RecipientAcceptance>> = {}, fundingTransactions?: FundingTransactions) {
    validateBranch(transactions, expected, acceptances, valid)
    check(expected.passportId === passportId && expected.subject === subject, 'wrong-subject')
    return readHistory(transactions, { ...expected, fundingTransactions }, profile, new Map(Object.entries(acceptances)))
  }
  function verifyOrigin(signed: string, expected: GeneralExpectations, signature: string, parents?: FundingTransactions) {
    return confirmOrigin(signed, expected, signature, pins => read([signed], pins, {}, parents))
  }
  return { read, verifyOrigin }
}
