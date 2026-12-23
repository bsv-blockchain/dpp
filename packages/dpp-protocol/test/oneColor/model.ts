import { generalModel } from '../../oneColor/general.js'
import { bicycle } from './bicycle.js'
import type { TrialProduct } from './funded.js'

const { serialNumber, ...design } = bicycle

export const model: TrialProduct = {
  subject: 'model:CITY-01',
  passportId: 'https://passports.example/models/001',
  publicProduct: { ...design, careNote: 'Wipe the frame with a damp cltoh.' },
  profile: generalModel,
  fundingSatoshis: 1010,
  correction: bicycle.careNote,
}
