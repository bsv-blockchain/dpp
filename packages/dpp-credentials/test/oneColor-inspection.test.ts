import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { generalItem } from '../../dpp-protocol/experimental/oneColor/general.js'
import { readHistory } from '../../dpp-protocol/experimental/oneColor/reader.js'
import {
  buildEpcisLifecycleClaim, epcisLifecycleClaimBytes, signEpcisLifecycleClaim, verifyEpcisLifecycleClaim,
  type EpcisLifecycleIssuanceOptions,
} from '../src/epcis-lifecycle.js'
import { bind, input, pinnedSchemaValidator, S } from './epcis-lifecycle-vectors.js'

const fixture = (name: string) => JSON.parse(readFileSync(
  new URL('../../dpp-protocol/test/oneColor/' + name + '.json', import.meta.url), 'utf8',
))

it('verifies an independent inspection of the General item without lifting its hold', async () => {
  const history = fixture('transactions').slice(0, 2)
  const report = readHistory(history, fixture('trust'), generalItem)
  expect(report.continuity).toBe('verified')
  const { passportId, subject } = report.history[1].body
  const inspection = {
    type: 'ObjectEvent', action: 'OBSERVE', bizStep: 'inspecting',
    eventTime: '2026-12-19T10:15:00.000Z', eventTimeZoneOffset: '+00:00',
    eventID: 'https://service.example/inspections/7', epcList: ['item:CITY-01/BIKE-01'],
  }
  const policy: EpcisLifecycleIssuanceOptions = {
    expected: { passportId, eventId: inspection.eventID },
    eventSchemaValidator: pinnedSchemaValidator,
    compareProduct: binding => binding.passportId === passportId && binding.level === 'instance' &&
      binding.identifier === subject ? { status: 'pass' } : { status: 'fail', reasonCode: 'subject-mismatch' },
    authorityResolver: q => ({
      status: q.issuerKey === S.repairer.identityKey && q.role === 'observer' && q.passportId === passportId &&
        q.eventId === inspection.eventID ? 'supported' : 'unsupported',
    }),
  }
  const claim = buildEpcisLifecycleClaim(input(S.repairer, inspection, [
    bind(passportId, 'epcList', inspection.epcList[0]),
  ], { issuedAt: '2026-12-19T10:20:00.000Z' }))
  const signed = await signEpcisLifecycleClaim(claim, S.repairer.wallet, policy)
  const bytes = epcisLifecycleClaimBytes(signed)
  const checked = await verifyEpcisLifecycleClaim(bytes, policy)
  expect(checked.itemParticipants).toEqual([passportId])
  expect(checked.findings).toMatchObject({
    signature: { status: 'pass' }, eventStructure: { status: 'pass' },
    productBinding: { status: 'pass' }, authority: { status: 'supported' }, inclusion: { status: 'unknown' },
  })
  const untrusted = await verifyEpcisLifecycleClaim(bytes, { ...policy, authorityResolver: undefined })
  expect(untrusted.findings.authority.status).toBe('unavailable')
  const unrelated = await verifyEpcisLifecycleClaim(bytes, {
    ...policy, compareProduct: () => ({ status: 'fail', reasonCode: 'subject-mismatch' }),
  })
  expect(unrelated.itemParticipants).toEqual([])
  expect(report.history[1].body.status).toBe('inactive')
  expect(report.history[1].holds).toEqual([report.history[1].recordId])
})
