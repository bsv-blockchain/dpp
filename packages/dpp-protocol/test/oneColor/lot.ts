import { readFileSync } from 'node:fs'
import { openLotProfile, type LotApproval } from '../../oneColor/lot.js'
import type { TrialProduct } from './funded.js'

// The verifier selects the publisher and digest independently of the files.
export const approval: LotApproval = JSON.parse(readFileSync(new URL('./lot-approval.json', import.meta.url), 'utf8'))
export const folder = 'profiles/example-rice-lot@1/'
export function lotFiles() {
  const paths = ['profiles/profile-bundle.json',
    ...['binding.json', 'product.schema.json', 'mass.schema.json', 'vectors.json'].map(name => folder + name)]
  return new Map<string, Uint8Array>(paths.map(path => [path, readFileSync(new URL('./lot/' + path, import.meta.url))]))
}

export async function exampleLot() {
  const reader = await openLotProfile(approval, lotFiles())
  const product: TrialProduct = {
    subject: 'lot:01:09529876000101|10:LOT-26A',
    passportId: 'https://passports.example/01/09529876000101/10/LOT-26A',
    publicProduct: {
      id: 'https://id.example/01/09529876000101/10/LOT-26A', gtin: '09529876000101', lotNumber: 'LOT-26A',
      commodity: 'rice', netMassGrams: 250000,
    },
    profile: reader.profile, verifyOrigin: reader.verifyOrigin, fundingSatoshis: 1020,
  }
  return { reader, product }
}
