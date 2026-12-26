// Node adapter for General items and models. Other editions supply their own
// validation and identity rules to the same transaction reader.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { canonicalJson } from '../src/canonicalJson.js'
import { check, digest, DIRECT_FORMAT, Refusal } from './record.js'
import { readGeneralScope } from './generalScope.js'
import type { Profile } from './reader.js'

const require = createRequire(import.meta.url)
const manifestDigest = '70bbcaa8d145dd8928dcc61fc5e44343784c97d71783695e2b46cf91531b1c7d'
export function pinned(file: string, hash: string) {
  const bytes = readFileSync(require.resolve('@bsv/dpp-profiles/' + file))
  check(digest(Array.from(bytes)) === hash, 'untrusted-edition')
  return JSON.parse(bytes.toString('utf8'))
}

pinned('manifests/general@2.json', manifestDigest)
export const compiler = new Ajv2020({ strict: false, allErrors: true, ownProperties: true })
require('ajv-formats')(compiler)
export const publicSchemaDigest = 'fa82ad26b73ddfb99b7fea20b464b20c6f2e4c58ef750f567c880f83f5fa8a6c'
const publicProduct = compiler.compile<{ modelIdentifier?: string, serialNumber?: string, careNote: string }>(
  pinned('generated/payload-schema/general@2.public.schema.json', publicSchemaDigest))

function productFields(product: unknown) {
  if (publicProduct(product)) return product
  // Only name required schema fields. A refused document may contain private values.
  const missing = publicProduct.errors?.filter(e => e.keyword === 'required')
    .map(e => e.instancePath + '/' + e.params.missingProperty)
  throw new Refusal('bad-product', missing)
}

// This trial gives the issuer responsibility for one public General field.
// Derive the change from the two documents, never from an app's description.
function issuerCorrection(before: unknown, after: unknown) {
  const old = productFields(before)
  const next = productFields(after)
  check(canonicalJson({ ...old, careNote: next.careNote }) === canonicalJson(next), 'unauthorised-field')
  check(next.careNote.trim().length > 0 && old.careNote !== next.careNote, 'invalid-correction')
  return { field: '/careNote', before: old.careNote, after: next.careNote }
}

// The trial issuer retains these decision powers after transfer. Each code
// names the only counter-finding that can overturn it in this edition.
const issuerFindings = Object.freeze({
  'duplicate-issuance': 'duplicate-ruled-out',
  'subject-mismatch': 'subject-confirmed',
})

export const generalItem: Profile = {
  edition: 'general@2',
  recoveryWhileHeld: true,
  manifestDigest,
  issuerFindings,
  issuerCorrection,
  subjectOf(product) {
    const { modelIdentifier, serialNumber } = productFields(product)
    if (modelIdentifier && serialNumber) {
      return 'item:' + encodeURIComponent(modelIdentifier) + '/' + encodeURIComponent(serialNumber)
    }
  },
}

/** A model requires an explicit choice by the caller. A missing serial in
 * an item history can never switch the verifier to this identity rule. */
export const generalModel: Profile = {
  edition: 'general@2',
  recoveryWhileHeld: true,
  manifestDigest,
  issuerFindings,
  issuerCorrection,
  subjectOf(product) {
    const { modelIdentifier, serialNumber } = productFields(product)
    if (modelIdentifier && serialNumber === undefined) {
      return 'model:' + encodeURIComponent(modelIdentifier)
    }
  },
}

/** Choose from the verifier's expected subject before reading any record. */
export function generalFor(subject: string): Profile {
  if (/^item:[^/]+\/[^/]+$/.test(subject)) return generalItem
  if (/^model:[^/]+$/.test(subject)) return generalModel
  if (/^lot:general:01:[0-9]{14}[|]10:[^/]+$/.test(subject)) return {
    ...generalModel,
    subjectOf(product) {
      return generalModel.subjectOf(product) && subject
    },
    checkRecord(body) {
      check(body.format === DIRECT_FORMAT && body.subject === subject, 'wrong-subject')
      try {
        readGeneralScope(body.network, body, JSON.parse(body.publicJSON).modelIdentifier)
      } catch { throw new Refusal('wrong-subject') }
    },
  }
  throw new Refusal('unsupported-subject')
}
