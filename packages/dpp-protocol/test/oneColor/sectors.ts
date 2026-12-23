// Test-only adapters for two immutable, independently selected product documents.
// The same funded writer and verifier handle both. No sector keys or live inputs.
import { readFileSync } from 'node:fs'
import {
  buildGs1DigitalLink, createProfileRegistry, CURRENT_SECTOR_BINDINGS, parseGs1DigitalLink,
  prepareBoundPayload, registerBundledBindings,
} from '@bsv/dpp-profiles'
import { createValidationEngine } from '@bsv/dpp-profiles/validation-engine'
import { canonicalJson } from '../../src/canonicalJson.js'
import { confirmOrigin } from '../../oneColor/branch.js'
import { readHistory, type Profile } from '../../oneColor/reader.js'
import { check, FUNDED_FORMAT } from '../../oneColor/record.js'
import type { TrialProduct } from './funded.js'

const examples = {
  'eu-battery@2': { file: 'amperia-staxwall-item', funding: 1030 },
  'eu-textile@2': { file: 'fjordline-aurora-item', funding: 1040 },
} as const
type Edition = keyof typeof examples

function bindingFor(edition: Edition) {
  const binding = CURRENT_SECTOR_BINDINGS.find(b => b.profile === edition)
  check(binding, 'unsupported-sector-edition')
  return binding
}

export function sectorDocument(edition: Edition): Record<string, unknown> {
  const { artefactDirectory } = bindingFor(edition)
  const folder = '../../../dpp-profiles/test/fixtures/sector-bindings/'
  const source = new URL(folder + artefactDirectory + '/vectors/' + examples[edition].file + '.jsonld', import.meta.url)
  return JSON.parse(readFileSync(source, 'utf8'), (k, v) => k.startsWith('_comment') ? undefined : v)
}

export async function sectorItem(edition: Edition, document = sectorDocument(edition)): Promise<TrialProduct> {
  const { bindingDigest } = bindingFor(edition)
  const registry = createProfileRegistry({ trustedBindingDigests: [bindingDigest] })
  const [registered] = await registerBundledBindings(registry, { profiles: [edition] })
  check(registered?.ok, 'untrusted-edition')
  check(typeof document.id === 'string', 'missing-item')
  const { gtin, serial } = parseGs1DigitalLink(document.id)
  check(serial && document['gs1:gtin'] === gtin && document['schema:serialNumber'] === serial &&
    document['oec:granularityLevel'] === 'item' &&
    (document['gs1:hasSerialNumber'] === undefined || document['gs1:hasSerialNumber'] === serial), 'wrong-subject')
  const passportId = buildGs1DigitalLink('passports.example', gtin, serial)
  const prepared = await prepareBoundPayload({
    profile: edition.split('@')[0], profileVersion: 2, registry, engines: await createValidationEngine(),
    product: document, passportId,
  })
  check(prepared.ok && prepared.publicView.status === 'pass', 'bad-sector-document')
  const publicProduct = JSON.parse(prepared.payloadPublic)
  const approved = canonicalJson(publicProduct)
  const subject = 'item:' + gtin + '/' + encodeURIComponent(serial)

  // Compare with the exact public projection reviewed before signing. An
  // incoming record cannot select a different binding or add private fields.
  const profile: Profile = {
    edition, manifestDigest: bindingDigest,
    checkRecord(body) {
      check(body.format === FUNDED_FORMAT && body.passportId === passportId, 'wrong-sector-passport')
    },
    subjectOf(product) {
      return canonicalJson(product) === approved ? subject : undefined
    },
  }
  return {
    profile, subject, passportId, publicProduct, fundingSatoshis: examples[edition].funding,
    verifyOrigin(signed, expected, signature, fundingTransactions) {
      return confirmOrigin(signed, expected, signature,
        pins => readHistory([signed], { ...pins, fundingTransactions }, profile, new Map()))
    },
  }
}
