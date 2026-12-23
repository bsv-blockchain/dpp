import { readFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { describe, expect, it } from 'vitest'
import { canonicalJson } from '../../src/canonicalJson.js'
import { generalFor } from '../../oneColor/general.js'
import { readGeneralPassport, verifyDirectIssueOrigin } from '../../oneColor/index.js'
import { exerciseFunding, fundedIssue } from './funded.js'
import { model } from './model.js'
import { alternateHold } from './subject.js'
import { local, web } from './walletHarness.js'

type Fixture = Awaited<ReturnType<typeof exerciseFunding>>['fixture']
const sample: Fixture = JSON.parse(readFileSync(new URL('./model.json', import.meta.url), 'utf8'))
const validate = new Ajv2020({ strict: true }).compile(JSON.parse(
  readFileSync(new URL('../../oneColor/general-report.schema.json', import.meta.url), 'utf8')))

describe('a funded General model with no item serial', () => {
  it.each([local, web])('retains the model, original care note and hold through correction from %s', async origin => {
    const { fixture: f, flow } = await exerciseFunding(origin, model)
    expect(f).toEqual(sample)
    const result = readGeneralPassport(f.transactions, f.trust, f.acceptances, undefined, f.fundingTransactions)
    expect(validate(result), JSON.stringify(validate.errors)).toBe(true)
    expect(result).toMatchObject({ continuity: 'verified', settlement: 'unknown', spendability: 'unknown' })
    expect(verifyDirectIssueOrigin(f.transactions[0], f.trust, f.confirmation)).toBe(f.trust.assetId)
    const [issue, hold, correction, release, transfer, retirement] = result.history
    expect(result.history.map(s => s.body.status)).toEqual(['active', 'inactive', 'inactive', 'active', 'active', 'archived'])
    expect(result.history.map(s => s.body.op)).toEqual(['ISSUE', 'UPDATE', 'UPDATE', 'UPDATE', 'TRANSFER', 'RETIRE'])
    expect(correction.holds).toEqual([hold.recordId])
    expect(correction.body.previous).toBe(hold.recordId)
    expect(correction.body.actor).toBe(f.trust.issuer)
    expect(correction.body.controller).toBe(issue.body.controller)
    expect(correction.correction).toEqual({
      target: issue.recordId, field: '/careNote', before: 'Wipe the frame with a damp cltoh.', after: model.correction,
    })
    expect(release.body.event?.references).toEqual([{ purpose: 'target', recordId: hold.recordId }])
    expect(release.holds).toEqual([])
    expect(transfer.body.controller).not.toBe(issue.body.controller)
    expect(retirement.body.units).toBe(0)
    expect(result.checks.map(s => s.acceptance)).toEqual([
      'verified', 'not-required', 'not-required', 'not-required', 'verified', 'not-required',
    ])
    for (const [i, state] of result.history.entries()) {
      expect(state.body.subject).toBe('model:CITY-01')
      expect(state.body.profile).toBe('general@2')
      expect(JSON.parse(state.body.publicJSON)).not.toHaveProperty('serialNumber')
      expect(state.body.publicJSON).toBe(i < 2 ? issue.body.publicJSON : correction.body.publicJSON)
      expect(state.body.protectedDigest).toBe(issue.body.protectedDigest)
    }
    const prompts = [...flow.issue.host.prompts, ...flow.issue.recipient.prompts]
    expect(prompts.every(p => p.subject === model.subject && p.profileDigest === model.profile.manifestDigest)).toBe(true)
    expect(prompts.find(p => p.approval === 'correct')?.correction).toEqual(correction.correction)
  }, 15000)

  it('keeps public history and signed retirement when both receipts are withheld', () => {
    const f = sample
    const result = readGeneralPassport(f.transactions, f.trust, {}, undefined, f.fundingTransactions)
    expect(result.continuity).toBe('incomplete')
    expect(result.history.at(-1)?.body.status).toBe('archived')
    expect(result.checks.filter(c => c.acceptance === 'undisclosed')).toHaveLength(2)
  })

  it('refuses signed changes of identity without losing the accepted issue', async () => {
    const f = await alternateHold(model)
    for (const [fields, refusal] of [
      [{ publicJSON: canonicalJson({ ...model.publicProduct, serialNumber: 'BIKE-01' }) }, 'bad-product'],
      [{ publicJSON: canonicalJson({ ...model.publicProduct, modelIdentifier: 'CITY-02' }) }, 'wrong-subject'],
      [{ subject: 'item:CITY-01/BIKE-01' }, 'wrong-subject'],
      [{ profile: 'general@1' }, 'untrusted-edition'],
    ] as const) {
      const r = readGeneralPassport(await f.signed(fields), f.trust, f.acceptances, undefined, f.parents)
      expect(r).toMatchObject({ continuity: 'broken', refusal })
      expect(r.history).toHaveLength(1)
      expect(r.checks[1].spent).toBe(r.history[0].recordId)
    }
  })

  it('requires explicit model selection before issue', async () => {
    expect(() => generalFor('lot:CITY-01')).toThrow('unsupported-subject')
    await expect(fundedIssue(local, undefined, { ...model, subject: 'model:CITY-02' })).rejects.toThrow('wrong-subject')
    await expect(fundedIssue(local, undefined, { ...model, publicProduct: { ...model.publicProduct, serialNumber: 'X' } }))
      .rejects.toThrow('bad-product')
  })
})
