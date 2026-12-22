// Reuse the same transaction, fee, publisher and receipt shapes in both
// readers. Keep the General schema closed to other editions and subjects.
import { readFileSync } from 'node:fs'

const schema = (name: string) => JSON.parse(readFileSync(new URL(name + '.schema.json', import.meta.url), 'utf8'))
export const lotBinding = schema('lot-binding')
// Separate opt-in rules. An approval of the first edition cannot enable
// consumption or the recycling of a remainder.
export const allocationBinding = structuredClone(lotBinding)
allocationBinding.$id = 'urn:bsv:dpp:1color:allocation-binding:1'
allocationBinding.title = 'Whole-gram allocation of fictional rice lots'
Object.assign(allocationBinding.properties, {
  profile: { const: 'example-rice-lot@2' },
  lifecycle: { const: 'exclusive-allocation@1' },
  capabilities: { const: ['json-schema-2020-12', 'gs1-lot@1', 'dpp-allocation@1'] },
  allocation: { const: {
    field: '/netMassGrams', unit: 'GRM', basis: 'net', toleranceGrams: 0,
    consumed: 'retire', remainder: 'retain-and-release', outputs: 'all-tracked',
  } },
})
allocationBinding.required.push('allocation')
export const lotApproval = {
  $schema: lotBinding.$schema, $id: 'urn:bsv:dpp:1color:lot-approval:1',
  title: 'Independently approved identity and status of a lot edition',
  type: 'object', additionalProperties: false, required: ['profile', 'bindingDigest', 'publisher', 'state'],
  properties: {
    profile: lotBinding.properties.profile, publisher: lotBinding.properties.publisher,
    bindingDigest: { type: 'string', pattern: '^[0-9a-f]{64}$' }, state: { enum: ['active', 'retired'] },
  },
}
const subject = { type: 'string', pattern: '^lot:01:[0-9]{14}[|]10:[A-Z0-9-]{1,20}$' }
export const lotExpectations = schema('expectations')
lotExpectations.$id = 'urn:bsv:dpp:1color:lot-expectations:1'
lotExpectations.title = 'Independent inputs for a funded lot passport'
Object.assign(lotExpectations.properties, { subject, recoveryAuthority: false, delegation: false })
lotExpectations.properties.initialHolder.properties.custodian = false

// An unissued position has no asset ID. The joint reader requires a real
// pinned origin as soon as a signed record is supplied for that position.
export const allocationExpectations = structuredClone(lotExpectations)
allocationExpectations.$id = 'urn:bsv:dpp:1color:allocation-expectations:1'
allocationExpectations.title = 'Independent inputs for an allocating rice lot'
allocationExpectations.properties.assetId.pattern = '^([0-9a-f]{64}_0)?$'
allocationExpectations.properties.issueDestination = { $ref: '#/$defs/lock' }
allocationExpectations.required.push('issueDestination')
allocationExpectations.properties.initialHolder = false

export const lotReport = schema('general-report')
lotReport.$id = 'urn:bsv:dpp:1color:lot-report:1'
lotReport.title = 'Funded lot passport verification report'
lotReport.required.push('edition')
lotReport.properties.reportVersion = { const: 'dpp-1color-lot-report@1' }
lotReport.properties.edition = {
  type: 'object', additionalProperties: false, required: ['profile', 'bindingDigest', 'status'],
  properties: {
    profile: lotBinding.properties.profile, bindingDigest: { $ref: '#/$defs/hash' },
    status: { enum: ['verified', 'unknown', 'failed'] }, reason: { $ref: '#/$defs/reason' },
  },
  if: { properties: { status: { const: 'verified' } } },
  then: { properties: { reason: false } }, else: { required: ['reason'], properties: { reason: true } },
}
lotReport.properties.history.items = { allOf: [{ $ref: '#/$defs/state' }, { $ref: '#/$defs/version8' }] }
lotReport.allOf = lotReport.allOf.filter((rule: { if: { properties: object } }) => 'continuity' in rule.if.properties)
lotReport.allOf.push({
  if: { properties: { continuity: { const: 'verified' } } },
  then: { properties: { edition: { type: 'object', properties: { status: { const: 'verified' } } } } },
})
Object.assign(lotReport.$defs.body.properties, {
  subject, profile: lotBinding.properties.profile, profileDigest: { $ref: '#/$defs/hash' },
  custodian: false, grantDigest: false, recoveryAuthority: false, findingGrounds: false,
})
const event = lotReport.$defs.body.properties.event
event.properties.changeReason = { enum: ['hold', 'release', 'profile:voluntary-closure'] }
event.if = { properties: { changeReason: { const: 'release' } } }
event.then = { required: ['references'], properties: { references: { $ref: '#/$defs/target' } } }
event.else = { properties: { references: false } }
Object.assign(lotReport.$defs.state.properties, { correction: false, link: false, findings: { type: 'array', maxItems: 0 } })
lotReport.$defs.check.properties.delegation = false
lotReport.$defs.check.anyOf = [
  { required: ['refusal'], properties: { refusal: true } },
  { required: ['funding'], properties: { funding: true } },
]
