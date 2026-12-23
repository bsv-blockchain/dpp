// Report contracts only. The reader verifies signatures, time and quantities.
const version = 'https://json-schema.org/draft/2020-12/schema'
const name = { type: 'string', minLength: 1 }
const point = { type: 'string', pattern: '^[a-f0-9]{64}:0$' }
const hash = { type: 'string', pattern: '^[a-f0-9]{64}$' }
const time = { type: 'string', format: 'date-time' }
const grams = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
const count = { type: 'integer', minimum: 0, maximum: 16 }
const status = { enum: ['verified', 'incomplete', 'refused'] }
const verified = { properties: { status: { const: 'verified' } } }
const list = (items: object, maxItems: number) => ({ type: 'array', items, maxItems, uniqueItems: true })
function closed(properties: Record<string, unknown>, optional: string[] = []) {
  return { type: 'object', additionalProperties: false, properties,
    required: Object.keys(properties).filter(k => !optional.includes(k)) }
}
const endpoint = closed({ passportId: name, genesis: point, recordId: point })
const members = { ...list(name, 16), minItems: 1 }
const lot = closed({
  passportId: name, recordId: point, status: { enum: ['active', 'inactive', 'archived'] }, units: { enum: [0, 1] },
  declaredGrams: { ...grams, minimum: 1 }, remainingGrams: grams, availableGrams: grams, dependencies: list(hash, 64),
  sources: list(endpoint, 16), outputs: list(endpoint, 64),
}, ['availableGrams', 'remainingGrams'])
const process = closed({
  processId: name, digest: hash, kind: { enum: ['merge', 'split', 'combined', 'conversion'] },
  inputs: members, outputs: members, inputGrams: grams, outputGrams: grams, lossGrams: grams,
  held: count, issued: count, decided: count, confirmed: { type: 'boolean' }, completedAt: time,
}, ['completedAt'])
const amounts = { availableGrams: true, remainingGrams: true }
export const allocationReport = {
  $schema: version, $id: 'urn:bsv:dpp:1color:allocation-report:1', title: 'Joint rice lot verification',
  ...closed({
    reportVersion: { const: 'dpp-1color-allocation@1' }, status, reason: name,
    lots: list(lot, 64), processes: list(process, 64), availableGrams: grams, lossGrams: grams,
    settlement: { const: 'unknown' }, spendability: { const: 'unknown' },
  }, ['reason', 'availableGrams', 'lossGrams']),
  if: verified,
  then: {
    required: ['availableGrams', 'lossGrams'],
    properties: {
      reason: false, availableGrams: true, lossGrams: true,
      lots: { type: 'array', minItems: 1, items: { type: 'object', required: Object.keys(amounts), properties: amounts } },
      processes: { type: 'array', items: { type: 'object', required: ['completedAt'],
        properties: { completedAt: true, confirmed: { const: true } } } },
    },
  },
  else: {
    required: ['reason'], properties: { reason: true, availableGrams: false, lossGrams: false,
      lots: { type: 'array', items: { type: 'object', properties: { availableGrams: false, remainingGrams: false } } } },
  },
}

const interval = {
  ...closed({ parent: name, component: name, installation: name, from: time, removal: name, until: time }, ['removal', 'until']),
  dependentRequired: { removal: ['until'], until: ['removal'] },
}
export const componentReport = {
  $schema: version, $id: 'urn:bsv:dpp:1color:component-report:1', title: 'General component installation history',
  ...closed({ reportVersion: { const: 'dpp-1color-components@1' }, status, reason: name,
    intervals: list(interval, 256) }, ['reason']),
  if: verified,
  then: { properties: { reason: false, intervals: { type: 'array', minItems: 1 } } },
  else: { required: ['reason'], properties: { reason: true, intervals: { type: 'array', maxItems: 0 } } },
}
