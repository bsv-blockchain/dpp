// The invented product behind a form's "Load example" button.
//
// The API sends a sample with every profile, but for a profile drawn from a
// manifest it is filler: each field holds its own name and the word
// "placeholder", which shows nothing of what belongs there and is not a
// value a list of choices accepts. So the example is written here instead,
// one believable value for each field a profile is known to ask for, and the
// API's sample is used only for a field this file has never heard of.
//
// Everything below is made up. The names, the workshop and its addresses
// under `.example` belong to nobody.
import type { ManifestProfile, ProfileField } from '@/lib/api'

const INVENTED: Record<string, unknown> = {
  name: 'Harbour weekend satchel',
  category: 'luggage',
  manufacturer: 'Fitzroy Leather Workshop',
  manufacturerContact: 'hello@workshop.example',
  modelIdentifier: 'HWS-02',
  serialNumber: '0042',
  manufacturingPlace: { city: 'Melbourne', country: 'AU' },
  made: '2026-03',
  dimensions: '38 x 28 x 12 cm',
  weight: 820,
  edition: 'Number 42 of 150',
  makerName: 'Bench three',
  authentication: ['serial', 'makersMark'],
  certificate: 'https://workshop.example/certificates/0042',
  materials: [
    { part: 'Body', material: 'Vegetable-tanned leather', origin: 'AU' },
    { part: 'Lining', material: 'Organic cotton', origin: 'IN' },
  ],
  method: 'handmade',
  finish: 'Waxed edges, brass hardware',
  substanceStatement: 'None known. The leather is tanned without chromium.',
  careNote: 'Wipe with a damp cloth. Condition the leather twice a year.',
  serviceInterval: 'Every two years',
  expectedLifetime: 25,
  guarantee: 60,
  guaranteeTerms: 'https://workshop.example/guarantee',
  repairability: 'Straps, buckles and lining can be replaced. Seams can be restitched.',
  spareParts: 'Straps and buckles, kept for 15 years.',
  repairInstructions: 'https://workshop.example/repair',
  repairServices: 'https://workshop.example/repairs',
  serviceNotes: 'Saddle stitch, 0.8 mm waxed linen thread. Buckles are riveted, not sewn.',
  collection: 'Post it back to the workshop. It is taken back at no charge.',
  recyclability: 'Brass hardware and leather offcuts.',
  separability: 'The hardware unscrews. The lining is stitched, not glued.',
}

const isFiller = (value: unknown): boolean => typeof value === 'string' && value.endsWith(' placeholder')

/** A choice a closed list would refuse is swapped for the first one it offers. */
function fitted(field: ProfileField, value: unknown): unknown {
  const list = field.codeList
  if (list == null || !list.closed || list.options.length === 0) return value
  const allowed = new Set(list.options.map((option) => option.value))
  if (Array.isArray(value)) {
    const kept = value.filter((entry) => typeof entry === 'string' && allowed.has(entry))
    return kept.length > 0 ? kept : [list.options[0].value]
  }
  return typeof value === 'string' && allowed.has(value) ? value : list.options[0].value
}

/**
 * Example values for a profile's form, keyed by field: the fields a member
 * must or should fill, and none of the optional ones, so the form's optional
 * parts stay folded. A required field this file has no value for takes the
 * API's sample, filler or not, so that the example never leaves a required
 * field empty.
 */
export function exampleFor(profile: ManifestProfile): Record<string, unknown> {
  const example: Record<string, unknown> = {}
  for (const field of profile.fields) {
    if (field.obligation === 'optional') continue
    const sample = profile.sample[field.key]
    if (field.key in INVENTED) example[field.key] = fitted(field, INVENTED[field.key])
    else if (sample !== undefined && (field.obligation === 'required' || !isFiller(sample))) example[field.key] = sample
  }
  return example
}
