import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ProtoWallet, Transaction, Utils } from '@bsv/sdk'
import { OneColor, readOneColorAttributes } from '@bsv/templates'
import { generalItem, readProvenance, type Disclosure } from '../../experimental/oneColor/general.js'
import { readHistory, type Expectations } from '../../experimental/oneColor/reader.js'
import type { Acceptance } from '../../experimental/oneColor/record.js'
import { bicycle, makeExample, publisher, receiver } from './bicycle.js'
import { branches } from './branches.js'

function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(name + '.json', import.meta.url), 'utf8'))
}
const trust = fixture<Expectations>('trust')
const transactions = fixture<string[]>('transactions')
const acceptance = fixture<Acceptance>('acceptance')
const disclosure = fixture<Disclosure>('holder')
const alternatives = fixture<Awaited<ReturnType<typeof branches>>>('branches')
const consents = new Map([['bike-3', acceptance]])
const read = (hex: string[]) => readHistory(hex, trust, generalItem, consents)

describe('General item, raw 1Color history with no network or prior index', () => {
  it('rebuilds identical signed bytes from the test identities and the fixed encrypted sample', async () => {
    const journey = await makeExample(disclosure)
    expect(journey.example).toEqual({ trust, transactions, acceptance })
    expect(await branches(journey)).toEqual(alternatives)
  })

  it('checks each actual spend and keeps the issue, hold, release, handover and receipt', () => {
    const report = read(transactions)
    expect(report).toMatchObject({
      continuity: 'verified', settlement: 'unknown', spendability: 'unknown', access: 'public-only',
    })
    const { history, checks } = report
    expect(history.map(s => [s.body.op, s.body.status])).toEqual([
      ['ISSUE', 'active'], ['UPDATE', 'inactive'], ['UPDATE', 'active'],
      ['TRANSFER', 'active'], ['RETIRE', 'archived'],
    ])
    expect(history.map(s => s.holds)).toEqual([[], [history[1].recordId], [], [], []])
    expect(history.map(s => s.body.outputIndex)).toEqual([0, 1, 0, 1, 1])
    expect(history[0].body).not.toHaveProperty('assetId')
    expect(history[0].recordId).toBe(trust.assetId.slice(0, 64) + ':0')
    expect(history[3].body.controller).not.toBe(history[2].body.controller)
    expect(checks[3].acceptance).toBe('verified')
    expect(checks.map(s => s.token)).toEqual(['unit', 'unit', 'unit', 'unit', 'consumed'])
    for (const [i, state] of history.entries()) {
      expect(JSON.parse(state.body.publicJSON)).toEqual(bicycle)
      expect(checks[i].authority).toBe('verified')
      if (i) {
        expect(checks[i].spent).toBe(history[i - 1].recordId)
        expect(state.body.previous).toBe(history[i - 1].recordId)
        expect(state.body.assetId).toBe(trust.assetId)
      }
    }
  })

  it('agrees with the upstream decoder on supply, asset and the distinct processing requirement', () => {
    for (const [i, index] of [0, 1, 0, 1].entries()) {
      const script = Transaction.fromHex(transactions[i]).outputs[index].lockingScript
      const parsed = OneColor.decode(script)
      expect(parsed.role).toBe(i ? 'value' : 'deploy')
      expect(parsed.amount).toBe(1n)
      expect(parsed.restPubKeyHash).toHaveLength(20)
      if (i) expect(OneColor.tokenIdToString(parsed.tokenId!)).toBe(trust.assetId)
      const attrs = readOneColorAttributes(parsed.payload)
      expect(attrs.ext.status).toBe('valid')
      expect(attrs.req.status).toBe(i ? 'absent' : 'valid')
      if (attrs.req.status === 'valid') {
        expect([...attrs.req.value]).toEqual([['https://dpp.example/wallet', { version: 1, params: null }]])
        expect(attrs.dec).toEqual({ status: 'valid', value: 0 })
      }
    }
    const terminal = Transaction.fromHex(transactions[4]).outputs[1]
    expect(terminal.satoshis).toBe(0)
    expect(terminal.lockingScript.toHex()).toMatch(/^006a/)
    expect(() => OneColor.decode(terminal.lockingScript)).toThrow()
  })

  it.each([
    ['tokenOnly', 'missing-record', 'unverified'],
    ['differentItem', 'wrong-subject', 'verified'],
  ] as const)('preserves the original record when %s spends a real unit', (name, refusal, authority) => {
    const report = read([transactions[0], alternatives[name]])
    expect(report).toMatchObject({ continuity: 'broken', refusal, settlement: 'unknown', spendability: 'unknown' })
    expect(report.history).toEqual(read([transactions[0]]).history)
    expect(report.checks[1]).toMatchObject({ token: 'unit', spent: report.history[0].recordId, authority })
  })

  it('refuses an accidental burn and never continues a signed retirement', () => {
    const burn = read([...transactions.slice(0, 4), alternatives.accidentalBurn])
    expect(burn.refusal).toBe('unexpected-spend')
    expect(burn.checks.at(-1)?.token).toBe('consumed')
    expect(burn.history.at(-1)?.body.status).toBe('active')
    expect(burn.checks.at(-1)?.spent).toBe(burn.history.at(-1)?.recordId)
    const after = read([...transactions, transactions[4]])
    expect(after.refusal).toBe('after-retirement')
    expect(after.history).toEqual(read(transactions).history)
  })

  it('discloses public history without claiming to have seen the private decision', () => {
    const report = readHistory(transactions, trust, generalItem)
    expect(report.continuity).toBe('incomplete')
    expect(report.checks[3].acceptance).toBe('undisclosed')
    expect(report.history).toEqual(read(transactions).history)
    expect(JSON.stringify(report)).not.toContain('Harbour workshop')
    expect(transactions.join('')).not.toContain(Utils.toHex(Utils.toArray('Harbour workshop', 'utf8')))
  })

  it('checks the protected commitment before opening a separately granted copy', async () => {
    const state = read(transactions.slice(0, 4)).history[3]
    const wallet = new ProtoWallet(receiver)
    expect(await readProvenance(state, disclosure, wallet)).toEqual({ provenance: 'Assembled at the fictional Harbour workshop.' })
    await expect(readProvenance(state, disclosure, new ProtoWallet(publisher))).rejects.toThrow()
    await expect(readProvenance(state, { ...disclosure, ciphertext: '00' + disclosure.ciphertext }, wallet))
      .rejects.toThrow('wrong-evidence')
  })

  it('requires a trusted deployment and a complete ordered branch', () => {
    expect(read([])).toMatchObject({ continuity: 'incomplete', refusal: 'missing-history' })
    expect(read([transactions[1]]).refusal).toBe('wrong-predecessor')
    expect(read([transactions[0], transactions[2]]).refusal).toBe('wrong-predecessor')
    expect(read([transactions[0], transactions[0]]).refusal).toBe('wrong-predecessor')
    expect(read([transactions[0] + '00']).refusal).toBe('bad-transaction')
    expect(readHistory(transactions, { ...trust, assetId: '00'.repeat(32) + '_0' }, generalItem))
      .toMatchObject({ continuity: 'broken', refusal: 'wrong-origin', history: [] })
  })
})
