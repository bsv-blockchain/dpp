import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { Transaction } from '@bsv/sdk'
import {
  readGeneralPassport, type GeneralExpectations, type RecipientAcceptance, type GeneralReport,
} from '../../oneColor/index.js'
import { canonicalJson } from '../../src/canonicalJson.js'
import { signedAlternative } from './branches.js'
import { bicycle, makeExample } from './bicycle.js'
import type { Disclosure } from '../../experimental/oneColor/general.js'

function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(name + '.json', import.meta.url), 'utf8'))
}
const txs = fixture<string[]>('transactions')
const expected = fixture<GeneralExpectations>('trust')
const receipt = fixture<RecipientAcceptance>('acceptance')
const decisions = { 'bike-3': receipt }
const branches = fixture<Record<string, string>>('branches')
const schema = JSON.parse(readFileSync(new URL('../../oneColor/general-report.schema.json', import.meta.url), 'utf8'))
const valid = new Ajv2020({ strict: true }).compile(schema)

function read(...args: Parameters<typeof readGeneralPassport>): GeneralReport {
  const report = readGeneralPassport(...args)
  expect(valid(report), JSON.stringify(valid.errors)).toBe(true)
  return report
}

describe('General reference entry point', () => {
  it('reports custody and both private decisions under the matching managed edition', () => {
    const { trust, transactions, acceptances } = fixture<{
      trust: GeneralExpectations, transactions: string[], acceptances: Record<string, RecipientAcceptance>,
    }>('managed')
    const report = read(transactions, trust, acceptances)
    expect(report.reportVersion).toBe('dpp-1color-general-report@5')
    expect(valid({ ...report, reportVersion: 'dpp-1color-general-report@4' })).toBe(false)
    const altered = structuredClone(report)
    delete altered.history[0].body.custodian
    expect(valid(altered)).toBe(false)
    const publicOnly = read(transactions, trust)
    expect(publicOnly.history).toEqual(report.history)
    expect(publicOnly.continuity).toBe('incomplete')
    for (const [id, receipt] of Object.entries(acceptances)) {
      const partial = read(transactions, trust, { [id]: receipt })
      expect(partial.continuity).toBe('incomplete')
      expect(partial.checks.filter(c => c.acceptance === 'verified')).toHaveLength(1)
      expect(transactions.join('')).not.toContain(receipt.signature)
      expect(JSON.stringify(report)).not.toContain(receipt.signature)
      const wrong = read(transactions, trust, { ...acceptances, [id === 'wallet-0' ? 'wallet-3' : 'wallet-0']: receipt })
      expect(wrong.refusal).toBe('bad-acceptance')
    }
    const older = fixture<{ trust: GeneralExpectations, transactions: string[] }>('direct')
    const legacy = read(older.transactions, older.trust)
    legacy.history[0].body.custodian = trust.initialHolder!.custodian
    expect(valid(legacy)).toBe(false)
  })

  it('separates initial acceptance from a later transfer and keeps public history independently readable', () => {
    const { trust, transactions, acceptances } = fixture<{
      trust: GeneralExpectations, transactions: string[], acceptances: Record<string, RecipientAcceptance>,
    }>('direct')
    const report = read(transactions, trust, acceptances)
    expect(report.reportVersion).toBe('dpp-1color-general-report@4')
    expect(valid({ ...report, reportVersion: 'dpp-1color-general-report@3' })).toBe(false)
    const publicOnly = read(transactions, trust)
    expect(publicOnly.history).toEqual(report.history)
    expect(publicOnly.continuity).toBe('incomplete')
    expect(publicOnly.checks.map(c => c.acceptance)).toEqual(['undisclosed', 'not-required', 'not-required', 'undisclosed'])
    for (const [id, receipt] of Object.entries(acceptances)) {
      const partial = read(transactions, trust, { [id]: receipt })
      expect(partial.continuity).toBe('incomplete')
      expect(partial.checks.filter(c => c.acceptance === 'verified')).toHaveLength(1)
      const key = id === 'wallet-0' ? 'wallet-3' : 'wallet-0'
      const wrong = read(transactions, trust, { [key]: receipt })
      expect(wrong.refusal).toBe('bad-acceptance')
      expect(wrong.checks.at(-1)?.acceptance).toBe('invalid')
      expect(wrong.history).toEqual(report.history.slice(0, key === 'wallet-0' ? 0 : 3))
    }
    const first = read([transactions[0]], { ...trust, destinations: {} }, acceptances)
    expect(first.continuity).toBe('verified')
    expect(read(transactions, { ...trust, destinations: {} }, acceptances).refusal).toBe('wrong-destination')
    const holder = trust.initialHolder!
    expect(read(transactions, { ...trust, destinations: { [holder.controller]: holder.destinationScript } }).refusal)
      .toBe('wrong-destination')
    expect(() => read(transactions, { ...trust, initialHolder: { ...holder, destinationScript: '' } }))
      .toThrow('invalid-expectations')
  })

  it('validates the versioned shape for open findings, their grounds and the review hold', () => {
    const { trust, transactions, acceptances } = fixture<{
      trust: GeneralExpectations, transactions: string[], acceptances: Record<string, RecipientAcceptance>,
    }>('findings')
    const report = read(transactions, trust, acceptances)
    expect(read(transactions, trust).continuity).toBe('incomplete')
    expect(report.reportVersion).toBe('dpp-1color-general-report@3')
    expect(valid({ ...report, reportVersion: 'dpp-1color-general-report@2' })).toBe(false)
    for (const change of [
      (r: GeneralReport) => { delete r.history[3].body.findingGrounds },
      (r: GeneralReport) => { r.history[3].body.findingGrounds = 'unknown' },
      (r: GeneralReport) => { r.history[3].body.findingGrounds = 'duplicate-ruled-out' },
      (r: GeneralReport) => { r.history[7].body.findingGrounds = 'duplicate-issuance' },
      (r: GeneralReport) => { r.history[2].body.event!.scope = 'transfer-and-retirement' },
      (r: GeneralReport) => { r.history[4].findings = [] },
      (r: GeneralReport) => { delete r.history[5].body.event!.references },
      (r: GeneralReport) => { r.history[6].body.status = 'active' },
      (r: GeneralReport) => { delete r.history[7].findings },
      (r: GeneralReport) => { r.history[8].holds = [r.history[2].recordId] },
    ]) {
      const changed = structuredClone(report)
      change(changed)
      expect(valid(changed)).toBe(false)
    }
  })

  it('requires a correction report only for the matching edition and event', () => {
    const { trust, transactions, acceptances } = fixture<{
      trust: GeneralExpectations, transactions: string[], acceptances: Record<string, RecipientAcceptance>,
    }>('correction')
    const report = read(transactions, trust, acceptances)
    expect(report.reportVersion).toBe('dpp-1color-general-report@2')
    expect(report.continuity).toBe('verified')
    expect(read(transactions, trust).continuity).toBe('incomplete')
    expect(valid({ ...report, reportVersion: 'dpp-1color-general-report@1' })).toBe(false)
    const edit = report.history[3]
    expect(edit.correction?.field).toBe('/careNote')
    report.history[1].correction = edit.correction
    expect(valid(report)).toBe(false)
    delete report.history[1].correction
    edit.body.req['https://dpp.example/wallet'].version = 1
    expect(valid(report)).toBe(false)
    edit.body.req['https://dpp.example/wallet'].version = 2
    expect(valid(report)).toBe(true)
    delete edit.correction
    expect(valid(report)).toBe(false)
  })

  it('replays the same public states with or without the private receipt', () => {
    const disclosed = read(txs, expected, decisions)
    const publicOnly = read(txs, expected)
    expect(disclosed).toMatchObject({
      reportVersion: 'dpp-1color-general-report@1', continuity: 'verified',
      settlement: 'unknown', spendability: 'unknown', access: 'public-only',
    })
    expect(disclosed.history.map(s => s.body.status)).toEqual(['active', 'inactive', 'active', 'active', 'archived'])
    expect(disclosed.checks[3].acceptance).toBe('verified')
    expect(publicOnly.history).toEqual(disclosed.history)
    expect(publicOnly.checks[3].acceptance).toBe('undisclosed')
    expect(publicOnly.continuity).toBe('incomplete')
    expect(JSON.stringify(disclosed)).not.toContain(receipt.signature)
    expect(JSON.stringify(disclosed)).not.toContain(receipt.decision.evidenceDigest)
    expect(valid({ ...disclosed, spendability: 'unspent' })).toBe(false)
    expect(valid({ ...disclosed, receipt })).toBe(false)
  })

  it('reports the valid prefix when a spend removes the record, substitutes an item or burns the unit', () => {
    for (const [name, count, reason] of [
      ['tokenOnly', 1, 'missing-record'], ['differentItem', 1, 'wrong-subject'], ['accidentalBurn', 4, 'unexpected-spend'],
    ] as const) {
      const result = read([...txs.slice(0, count), branches[name]], expected, decisions)
      expect(result).toMatchObject({ continuity: 'broken', refusal: reason })
      expect(result.history).toHaveLength(count)
      expect(result.checks[count].spent).toBe(result.history.at(-1)!.recordId)
      expect(result.history.at(-1)!.body.status).toBe('active')
    }
    expect(read([...txs, txs[4]], expected, decisions).refusal).toBe('after-retirement')
    expect(read([], expected)).toMatchObject({ refusal: 'missing-history', continuity: 'incomplete' })
    expect(read([txs[0], 'ff'], expected).refusal).toBe('bad-transaction')
  })

  it('refuses a malformed or invalid supplied decision and never discloses it', () => {
    for (const bad of [null, { ...receipt, signature: '00' }, { ...receipt, privateNote: 'not public' }]) {
      const result = read(txs, expected, { 'bike-3': bad as RecipientAcceptance })
      expect(result).toMatchObject({ continuity: 'broken', refusal: 'bad-acceptance' })
      expect(result.checks[3].acceptance).toBe('invalid')
      expect(JSON.stringify(result)).not.toContain('not public')
    }
    expect(read(txs, expected, { unrelated: receipt }).continuity).toBe('incomplete')
  })

  it('requires independent expectations and checks the exact deployment, publisher and destination', () => {
    for (const bad of [null, { ...expected, publisher: undefined }, { ...expected, feeLimitSatoshis: '100' },
      { ...expected, subject: 'batch:X' }, { ...expected, destinations: {} }]) {
      expect(() => read(txs, bad as GeneralExpectations)).toThrow('invalid-expectations')
    }
    expect(read(txs, { ...expected, assetId: '00'.repeat(32) + '_0' }).refusal).toBe('wrong-origin')
    expect(read(txs, { ...expected, publisher: expected.issuer }).refusal).toBe('wrong-publisher')
    const other = { ...expected, destinations: { [expected.issuer]: expected.funding.lockingScript } }
    expect(read(txs, other, decisions).refusal).toBe('wrong-destination')
  })

  it('prevents a caller editing an earlier report from changing the next verification', () => {
    const first = read(txs, expected, decisions)
    first.history[0].body.req['https://dpp.example/wallet'].version = 99
    expect(first.history[1].body.req['https://dpp.example/wallet'].version).toBe(1)
    expect(read(txs, expected, decisions).continuity).toBe('verified')
  })

  it('does not treat a model as an item or fall back to an untrusted edition', async () => {
    const trial = await makeExample(fixture<Disclosure>('holder'))
    const model = await signedAlternative(trial, 0, {
      subject: 'model:CITY-01', passportId: 'https://passports.example/models/001',
      publicJSON: canonicalJson({ ...bicycle, serialNumber: undefined }),
    })
    const assetId = Transaction.fromHex(model).id('hex') + '_0'
    const modelTrust = { ...expected, assetId, passportId: 'https://passports.example/models/001' }
    expect(read([model], modelTrust).refusal).toBe('bad-product')
    expect(read([model], { ...modelTrust, subject: 'model:CITY-01' }).continuity).toBe('verified')
    const other = await signedAlternative(trial, 1, { profile: 'custom@1' })
    expect(read([txs[0], other], expected).refusal).toBe('untrusted-edition')
  })
})
