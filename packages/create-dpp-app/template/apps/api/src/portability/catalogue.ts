import { parseGs1DigitalLink } from '@bsv/dpp-profiles'
import { licensedGtin, mintGtin, validQualifier } from '../identifiers.js'
import { catalogueBinding, type PassportRecord, type ProductDetails, type ProductRecord } from '../store.js'
import { PortabilityRefused } from './package.js'

/** Preserve the issued product even after a later publication or a second export. */
export function portableJournal(record: PassportRecord): PassportRecord {
  const { registration: _receipt, ...journal } = record
  const catalogue = catalogueBinding(record)
  return catalogue ? { ...journal, catalogue } : journal
}

function details(value: ProductDetails): boolean {
  return value != null && typeof value.name === 'string' && !!value.name.trim() && value.name.length <= 128 &&
    typeof value.description === 'string' && value.description.length <= 2000 &&
    Number.isSafeInteger(value.revision) && value.revision > 0
}

function sameRevision(a: ProductDetails, b: ProductDetails): boolean {
  return a.revision !== b.revision || (a.name === b.name && a.description === b.description)
}

/** Check the operator's catalogue independently of the destination's licence grants.
 * An archived product may have lost its allocation. Restoring it grants no authority. */
export function validateCatalogue(products: ProductRecord[], journals: PassportRecord[], brands: Set<string>, identifiers: { host: string; prefix: string }): void {
  const invalid = () => new PortabilityRefused('records-inconsistent', 'The product, its GTIN, publication, lots or issued snapshots disagree.')
  const byNumber = new Map<string, ProductRecord>()
  const revisions = new Map<string, ProductDetails>()
  for (const product of products) {
    if (!details(product) || Object.hasOwn(product, '_reservation') || Object.hasOwn(product, '_id') ||
        !brands.has(product.brandId) || byNumber.has(product.gtin) || typeof product.itemReference !== 'string') throw invalid()
    let gtin: string
    try {
      gtin = product.itemReference.length === 14 ? licensedGtin(product.itemReference) : mintGtin(identifiers.prefix, product.itemReference)
    } catch { throw invalid() }
    if (gtin !== product.gtin) throw invalid()
    const current = product.published
    if (current !== undefined && (!details(current) || current.revision > product.revision || !sameRevision(current, product))) throw invalid()
    const numbers = new Set<string>()
    if (!Array.isArray(product.lots ?? [])) throw invalid()
    for (const lot of product.lots ?? []) {
      if (!current || typeof lot?.number !== 'string' || !validQualifier(lot.number) || numbers.has(lot.number) ||
          !Number.isSafeInteger(lot.revision) || lot.revision < 1 || lot.revision > current.revision ||
          typeof lot.details !== 'string' || !lot.details.trim() || lot.details.length > 2000) throw invalid()
      numbers.add(lot.number)
    }
    byNumber.set(gtin, product)
  }
  for (const record of journals) {
    if (record.registration != null) throw invalid()
    const binding = record.catalogue
    if (binding == null && !products.length) continue
    const link = parseGs1DigitalLink(record.passportId)
    if (binding == null) {
      if (byNumber.has(link.gtin)) throw invalid()
      continue
    }
    const { model, lot } = binding
    if (!details(model) || link.gtin !== model.gtin || link.host !== identifiers.host || !link.serial) throw invalid()
    const product = byNumber.get(model.gtin)
    const current = product?.published
    if (!current || product.brandId !== record.brandId || model.revision > current.revision || !sameRevision(model, current)) throw invalid()
    if (record.profile === 'general@2') {
      const issued = JSON.parse(record.states[0]!.payloadPublic)
      if (issued.name !== model.name || issued.serialNumber !== link.serial) throw invalid()
    }
    if (lot != null && !product.lots?.some(entry => entry.number === lot && entry.revision === model.revision)) throw invalid()
    const key = model.gtin + '/' + model.revision
    const previous = revisions.get(key)
    if (previous && !sameRevision(previous, model)) throw invalid()
    revisions.set(key, model)
  }
}
