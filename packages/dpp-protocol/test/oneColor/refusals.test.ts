import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LockingScript, Transaction, Utils } from '@bsv/sdk'
import { encodeStrictCbor, OneColor, readOneColorAttributes } from '@bsv/templates'
import { canonicalJson } from '../../src/canonicalJson.js'
import { generalItem, generalModel } from '../../experimental/oneColor/general.js'
import { readHistory } from '../../experimental/oneColor/reader.js'
import { digest, PROCESSOR, type Body } from '../../experimental/oneColor/record.js'
import { livePayload, terminalScript } from '../../experimental/oneColor/transaction.js'
import {
  bicycle, envelope, identity, issuer, makeDisclosure, makeExample, proposedSpend,
  publisher, receiver, receiverSpend, recordScript, senderSpend,
} from './bicycle.js'
import { alternative, signedAlternative } from './branches.js'
import { signedAlternatives } from './handoverVectors.js'

const trial = await makeExample(await makeDisclosure())
const { records, points, example: { transactions, trust, acceptance } } = trial
const consents = new Map([['bike-3', acceptance]])
const read = (hex: string[]) => readHistory(hex, trust, generalItem, consents)
const through = (i: number, hex: string) => read([...transactions.slice(0, i), hex])
const hold = records[1].body
const lock = LockingScript.fromHex(hold.destinationScript)
const otherLock = LockingScript.fromHex(trust.destinations[identity(receiver)])
const testUpdate = async (script: LockingScript) => through(1, await alternative(trial, 1, script))
const scriptFor = (payload: number[]) => OneColor.lockRemainder(trust.assetId, 1n, lock, payload)

describe('signed branches that the General reader must refuse', () => {
  it('reproduces the signed handover alternatives from the fixed bicycle disclosure', async () => {
    const path = new URL('../../../../examples/one-color/signed-alternatives.json', import.meta.url)
    expect(await signedAlternatives()).toEqual(JSON.parse(readFileSync(path, 'utf8')))
  })

  it('identifies missing required fields without repeating the refused data', async () => {
    const publicJSON = canonicalJson({ ...bicycle, name: undefined, provenance: 'Private workshop' })
    const result = through(1, await signedAlternative(trial, 1, { publicJSON }))
    expect(result.checks[1]).toMatchObject({ refusal: 'bad-product', missingFields: ['/name'] })
    expect(JSON.stringify(result)).not.toContain('Private workshop')
  })

  it('accepts a separately expected model without ever downgrading an item to a model', async () => {
    const model = await signedAlternative(trial, 0, {
      subject: 'model:CITY-01', passportId: 'https://passports.example/models/001',
      publicJSON: canonicalJson({ ...bicycle, serialNumber: undefined }),
    })
    const expected = {
      ...trust, assetId: Transaction.fromHex(model).id('hex') + '_0',
      passportId: 'https://passports.example/models/001', subject: 'model:CITY-01',
    }
    expect(readHistory([model], expected, generalModel).continuity).toBe('verified')
    expect(readHistory([model], expected, generalItem).refusal).toBe('bad-product')
    expect(readHistory(transactions, trust, generalModel).refusal).toBe('bad-product')
  })

  it.each<[Partial<Body>, string]>([
    [{ network: 'main' as Body['network'] }, 'wrong-network'],
    [{ format: 'dpp-1color@4' }, 'wrong-processor'],
    [{ format: 'dpp-1color@5' }, 'wrong-processor'],
    [{ format: 'dpp-1color@6' }, 'wrong-processor'],
    [{ format: 'dpp-1color@7' }, 'wrong-processor'],
    [{ format: 'dpp-1color@8' }, 'wrong-processor'],
    [{ format: 'dpp-1color@9' as Body['format'] }, 'unsupported-format'],
    [{ profile: 'general@1' }, 'untrusted-edition'],
    [{ profile: 'custom@1' }, 'untrusted-edition'],
    [{ profileDigest: '00'.repeat(32) }, 'untrusted-edition'],
    [{ profileUri: 'https://other.example' as Body['profileUri'] }, 'wrong-processor'],
    [{ protectedDigest: 'ab'.repeat(32) }, 'product-changed'],
    [{ issuer: identity(publisher) }, 'wrong-issuer'],
    [{ controller: identity(receiver) }, 'wrong-controller'],
    [{ destinationScript: otherLock.toHex() }, 'wrong-destination'],
    [{ passportId: 'https://other.example' }, 'wrong-passport'],
    [{ subject: 'item:CITY-01/BIKE-02' }, 'wrong-subject'],
    [{ publicJSON: canonicalJson({ ...bicycle, modelIdentifier: 'CITY-02' }) }, 'wrong-subject'],
    [{ publicJSON: canonicalJson({ ...bicycle, serialNumber: undefined }) }, 'bad-product'],
    [{ publicJSON: canonicalJson({ ...bicycle, provenance: 'Private workshop' }) }, 'bad-product'],
    [{ publicJSON: canonicalJson({ ...bicycle, status: 'inactive' }) }, 'bad-product'],
    [{ publicJSON: canonicalJson({ ...bicycle, profile_binding_sha256: hold.profileDigest }) }, 'bad-product'],
    [{ publicJSON: canonicalJson({ ...bicycle, careNote: 'Other instructions' }) }, 'product-changed'],
    [{ publicJSON: JSON.stringify(bicycle) }, 'bad-product'],
    [{ publicJSON: '{"profile":"unknown",' + hold.publicJSON.slice(1) }, 'bad-product'],
    [{ status: 'active' }, 'wrong-status'],
    [{ event: { eventFormat: 'dpp-event@1', changeReason: 'hold' } }, 'bad-event'],
    [{ previous: hold.previous!.slice(0, -1) + '1' }, 'wrong-link'],
    [{ previousDigest: 'aa'.repeat(32) }, 'wrong-link'],
    [{ units: 2 }, 'wrong-effect'],
    [{ outputIndex: 0 }, 'wrong-effect'],
    [{ carrierSatoshis: 1 }, 'wrong-effect'],
    [{ nonce: records[0].body.nonce }, 'replayed-request'],
    [{ requestId: records[0].body.requestId }, 'replayed-request'],
    [{ timestamp: records[0].body.timestamp }, 'bad-time'],
    [{ timestamp: hold.expiresAt }, 'bad-time'],
    [{ feeLimitSatoshis: 99 }, 'fee-limit'],
    [{ feeLimitSatoshis: 101 }, 'fee-limit'],
  ])('checks a newly signed hold against the expected policy (%#)', async (edit, reason) => {
    const failure = through(1, await signedAlternative(trial, 1, edit))
    expect(failure.refusal).toBe(reason)
    expect(failure.history).toHaveLength(1)
  })

  it('distinguishes a valid actor with no mandate from a false signature or a different publisher', async () => {
    const unauthorised = await signedAlternative(trial, 1, { actor: identity(receiver) }, b => envelope(b, receiver))
    expect(through(1, unauthorised).refusal).toBe('unauthorised-actor')
    const wrongActor = await signedAlternative(trial, 1, {}, b => envelope(b, receiver))
    expect(through(1, wrongActor).refusal).toBe('bad-actor-signature')
    const wrongKey = await signedAlternative(trial, 1, {}, b => envelope(b, issuer, receiver))
    expect(through(1, wrongKey).refusal).toBe('bad-publisher-signature')
    const wrongPublisher = await signedAlternative(trial, 1, { publisher: identity(receiver) }, b => envelope(b, issuer, receiver))
    expect(through(1, wrongPublisher).refusal).toBe('wrong-publisher')
  })

  it('does not confuse receipt of the unit with closure powers', async () => {
    const wrongActor = await signedAlternative(trial, 4, { actor: identity(receiver) }, b => envelope(b, receiver))
    expect(through(4, wrongActor).refusal).toBe('unauthorised-actor')
    const badReceipt = await alternative(trial, 4, terminalScript(encodeStrictCbor(records[3])))
    expect(through(4, badReceipt).refusal).toBe('bad-receipt')
    const differentReason = await signedAlternative(trial, 4, { event: hold.event })
    expect(through(4, differentReason).refusal).toBe('bad-closure')
  })

  it('requires the exact outstanding hold and forbids a handover during the hold', async () => {
    const release = await signedAlternative(trial, 2, { event: {
      eventFormat: 'dpp-event@1', changeReason: 'release', references: [{ purpose: 'target', recordId: hold.previous! }],
    } })
    expect(through(2, release).refusal).toBe('wrong-hold')
    const { event, ...body } = records[2].body
    const transfer = await envelope({
      ...body, op: 'TRANSFER', controller: identity(receiver), destinationScript: otherLock.toHex(),
    })
    expect(through(2, await alternative(trial, 2, recordScript(transfer))).refusal).toBe('outstanding-hold')
  })

  it('keeps the second hold in force when the first is released', async () => {
    const second = await envelope({ ...records[2].body, status: 'inactive', event: hold.event })
    const hex = await alternative(trial, 2, recordScript(second))
    const tx = Transaction.fromHex(hex)
    const previous = tx.id('hex') + ':0'
    const release: Body = {
      ...records[2].body, previous, previousDigest: digest(encodeStrictCbor(second)),
      requestId: 'release-first', nonce: 'cd'.repeat(32), carrierSatoshis: 180,
      timestamp: records[3].body.timestamp, expiresAt: records[3].body.expiresAt,
    }
    for (const status of ['inactive', 'active'] as const) {
      const lockingScript = recordScript(await envelope({ ...release, status }))
      const spend = proposedSpend({ tx, index: 0 }, senderSpend, [{ satoshis: 180, lockingScript }])
      await spend.sign()
      const report = read([...transactions.slice(0, 2), hex, spend.toHex()])
      if (status === 'active') expect(report.refusal).toBe('wrong-status')
      else expect(report.history[3].holds).toEqual([previous])
    }
  })

  it('binds the decision to all outputs including ordinary change', async () => {
    const changed = await alternative(trial, 3, recordScript(records[3]), 1)
    const failure = through(3, changed)
    expect(failure.refusal).toBe('bad-acceptance')
    expect(failure.checks[3]).toMatchObject({ authority: 'verified', token: 'unit', acceptance: 'invalid' })
    const late = { ...acceptance, decision: { ...acceptance.decision, decisionAt: records[3].body.expiresAt } }
    expect(readHistory(transactions, trust, generalItem, new Map([['bike-3', late]])).refusal).toBe('bad-acceptance')
  })

  it('verifies the unlocking signature against the actual preceding script', () => {
    const tx = Transaction.fromHex(transactions[1])
    const bytes = tx.inputs[0].unlockingScript!.chunks[0].data!
    const altered = bytes.slice()
    altered[10] ^= 1
    const result = through(1, transactions[1].replace(Utils.toHex(bytes), Utils.toHex(altered)))
    expect(result.refusal).toBe('bad-spend')
    expect(result.checks[1].spent).toBeUndefined()
  })

  it('does not admit additional units, mint authority, another colour or another deploy', async () => {
    for (const [id, amount, refusal] of [
      [trust.assetId, 2n, 'bad-token'], [trust.assetId, 0n, 'bad-token'],
      ['aa'.repeat(32) + '_0', 1n, 'wrong-asset'], [null, 1n, 'wrong-asset'],
    ] as const) {
      const script = OneColor.lockRemainder(id, amount, lock, livePayload(records[1]))
      expect((await testUpdate(script)).refusal).toBe(refusal)
    }
    const issue = proposedSpend(trial.funding, senderSpend, [
      { satoshis: 1, lockingScript: lock }, { satoshis: 500, lockingScript: recordScript(records[0]) },
    ])
    await issue.sign()
    expect(read([issue.toHex()]).refusal).toBe('bad-deploy')
  })

  it('rejects a second coloured output, unauthorised change and an authority beside a receipt', async () => {
    for (const [script, reason] of [[recordScript(records[1]), 'competing-outputs'], [otherLock, 'unexpected-change']] as const) {
      const tx = proposedSpend(points[0], senderSpend, [
        { satoshis: 20, lockingScript: script }, { satoshis: 380, lockingScript: recordScript(records[1]) },
      ])
      await tx.sign()
      expect(through(1, tx.toHex()).refusal).toBe(reason)
    }
    const authority = OneColor.lockRemainder(trust.assetId, 0n, otherLock)
    const tx = proposedSpend(points[3], receiverSpend, [
      { satoshis: 50, lockingScript: authority }, { satoshis: 0, lockingScript: recordScript(records[4]) },
    ])
    await tx.sign()
    expect(through(4, tx.toHex()).refusal).toBe('competing-outputs')
  })

  it('refuses opaque or ambiguous CBOR and extra data even with the original signed record', async () => {
    const ext = { [PROCESSOR]: records[1] }
    for (const bytes of [[0xa1], [0xa2, 0x61, 97, 1, 0x61, 97, 2], [0xa1, 0x61, 97, 0x18, 1]]) {
      expect(readOneColorAttributes(bytes).payload).toBe('opaque')
      expect((await testUpdate(scriptFor(bytes))).refusal).toBe('bad-payload')
    }
    expect((await testUpdate(scriptFor(encodeStrictCbor({ ext, uncontrolled: true })))).refusal).toBe('bad-payload')
    expect((await testUpdate(scriptFor(encodeStrictCbor({ ext, req: hold.req })))).refusal).toBe('wrong-processor')
    const extra = { ...records[1], body: { ...hold, extra: 1 } }
    expect((await testUpdate(scriptFor(encodeStrictCbor({ ext: { [PROCESSOR]: extra } })))).refusal).toBe('bad-record')
  })

  it('requires the processor on the actual deployment and canonical units on the wire', async () => {
    const payload = encodeStrictCbor({ dec: 0, ext: { [PROCESSOR]: records[0] } })
    const missing = OneColor.lockRemainder(null, 1n, lock, payload)
    const hex = await alternative(trial, 0, missing)
    const expected = { ...trust, assetId: Transaction.fromHex(hex).id('hex') + '_0' }
    expect(readHistory([hex], expected, generalItem).refusal).toBe('wrong-processor')
    const bytes = missing.toBinary()
    expect(bytes.slice(0, 3)).toEqual([0, 0x51, 0x6d])
    const nonminimal = LockingScript.fromBinary([0, 1, 1, ...bytes.slice(2)])
    expect(() => OneColor.decode(nonminimal)).toThrow()
    expect(read([await alternative(trial, 0, nonminimal)]).refusal).toBe('bad-token')
  })
})
