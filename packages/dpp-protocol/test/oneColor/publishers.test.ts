import { expect, it } from 'vitest'
import { PrivateKey, Transaction } from '@bsv/sdk'
import { policyDigest, policySigningPreimage, verifyPolicyChain } from '../../src/publisherPolicy.js'
import { generalItem } from '../../experimental/oneColor/general.js'
import { readHistory } from '../../experimental/oneColor/reader.js'
import { selectPublisher, type PublisherMandate } from '../../experimental/oneColor/publishers.js'
import { appointments, at, refresh, witness } from './appointments.js'
import { envelope, identity, issuer, makeDisclosure, makeExample, publisher, receiver } from './bicycle.js'
import { signedAlternative } from './branches.js'
import { journey } from './walletJourney.js'

const first = identity(publisher)
const standby = PrivateKey.fromRandom()
const second = identity(standby)
const trial = await makeExample(await makeDisclosure())
const { points, example: { trust, transactions, acceptance } } = trial
const receipts = new Map([[trial.records[3].body.requestId, acceptance]])
const id = (i: number) => points[i].tx.id('hex') + ':' + points[i].index
const read = (policy: PublisherMandate, history = transactions) =>
  readHistory(history, { ...trust, publisher: policy }, generalItem, receipts)

it('checks all four actions against historical authority even after the last publisher retires', () => {
  const { mandate, rotate } = appointments()
  points.forEach((_, i) => witness(mandate, id(i), at(9 + i)))
  rotate({ retire: first }, at(14))
  expect(read(mandate).continuity).toBe('verified')
  expect(read(mandate).checks.map(s => s.publisherEvidence?.version)).toEqual([1, 1, 1, 1, 1])
  refresh(mandate, at(14))
  expect(() => selectPublisher(mandate, [first], at(14))).toThrow('publisher-unavailable')
  for (const [i] of points.entries()) {
    const missing = structuredClone(mandate)
    delete missing.observed[id(i)]
    const report = read(missing)
    expect(report.continuity).toBe('incomplete')
    expect(report.refusal).toBe('missing-publisher-evidence')
    expect(report.history).toHaveLength(i)
  }
})

it('uses the witnessed execution time and treats retirement as an exclusive boundary', () => {
  const { mandate, rotate } = appointments()
  witness(mandate, id(0), at(9))
  rotate({ retire: first, add: { key: second, role: 'state-publisher' } }, at(10))
  witness(mandate, id(1), at(10, '05'))
  expect(read(mandate, transactions.slice(0, 2)).continuity).toBe('verified')
  mandate.observed[id(1)].at = at(10)
  expect(read(mandate).refusal).toBe('publisher-policy-mismatch')
  witness(mandate, id(1), at(10))
  expect(read(mandate).refusal).toBe('unauthorised-publisher')
  witness(mandate, id(1), at(10, '10'))
  expect(read(mandate).refusal).toBe('wrong-publisher-time')
  refresh(mandate, at(10))
  expect(selectPublisher(mandate, [first, second], at(10))).toBe(second)
})

it('requires new approval after withdrawal even if the same key is appointed again', () => {
  const { mandate, rotate } = appointments()
  witness(mandate, id(0), at(9))
  rotate({ retire: first }, at(10, '02'))
  rotate({ add: { key: first, role: 'state-publisher' } }, at(10, '04'))
  refresh(mandate, at(10))
  expect(selectPublisher(mandate, [first], at(10))).toBe(first)
  witness(mandate, id(1), at(10))
  expect(read(mandate).refusal).toBe('unauthorised-publisher')
})

it('rejects late appointment, proof substitution and a change of publisher after actor approval', async () => {
  const { mandate, rotate } = appointments()
  witness(mandate, id(0), at(9))
  rotate({ add: { key: second, role: 'state-publisher' } }, at(10, '02'))
  const checkHold = (hex: string) => {
    witness(mandate, Transaction.fromHex(hex).id('hex') + ':1', at(10))
    return read(mandate, [transactions[0], hex])
  }
  const early = await signedAlternative(trial, 1, { publisher: second }, body => envelope(body, issuer, standby))
  expect(checkHold(early).refusal).toBe('unauthorised-publisher')
  const change = { publisher: second, timestamp: at(10, '02') }
  const good = await signedAlternative(trial, 1, change, body => envelope(body, issuer, standby))
  expect(checkHold(good).continuity).toBe('verified')
  const wrongKey = await signedAlternative(trial, 1, change)
  expect(checkHold(wrongKey).refusal).toBe('bad-publisher-signature')
  const switched = await signedAlternative(trial, 1, change, async body => ({
    ...await envelope(body, issuer, standby), actorSignature: trial.records[1].actorSignature,
  }))
  expect(checkHold(switched).refusal).toBe('bad-actor-signature')
})

it('does not recognise an anchor, an overlay, a holder or an issuer as a standby by default', () => {
  const { mandate, rotate } = appointments()
  rotate({ add: { key: second, role: 'anchor-publisher' } }, at(9))
  refresh(mandate, at(10))
  const candidates = [identity(receiver), identity(issuer), mandate.identityKey, second]
  expect(() => selectPublisher(mandate, candidates, at(10))).toThrow('publisher-unavailable')
  expect(selectPublisher(mandate, [...candidates, first], at(10))).toBe(first)
})

it('requires fresh, independently pinned authority and detects a truncated policy chain', () => {
  const { mandate, rotate } = appointments()
  rotate({ retire: first, add: { key: second, role: 'state-publisher' } }, at(10))
  const select = () => selectPublisher(mandate, [first, second], at(11))
  expect(select).toThrow('publisher-policy-unavailable')
  refresh(mandate, at(10, '56'))
  expect(select).toThrow('publisher-policy-unavailable')
  refresh(mandate, at(11, '07'))
  expect(select).toThrow('publisher-policy-unavailable')
  refresh(mandate, at(11))
  expect(select()).toBe(second)
  const latest = mandate.chain.pop()!
  expect(select).toThrow('publisher-policy-mismatch')
  mandate.chain.push({ ...latest, notes: 'modified' })
  expect(select).toThrow('invalid-publisher-policy')
  mandate.chain = [latest]
  expect(select).toThrow('invalid-publisher-policy')
})

it('requires the pinned authority even for a rotation accepted by the general index rules', () => {
  const { mandate, rotate } = appointments()
  rotate({ add: { key: second, role: 'state-publisher' } }, at(9))
  const change = mandate.chain[1]
  change.authorisation.signer = first
  change.authorisation.value = publisher.sign(policySigningPreimage(change)).toDER('hex') as string
  expect(verifyPolicyChain(mandate.chain, { [mandate.operator]: mandate.identityKey }).ok).toBe(true)
  refresh(mandate, at(10))
  expect(() => selectPublisher(mandate, [second], at(10))).toThrow('wrong-publisher-scope')
})

it('rejects the wrong topic, identity or evidence for the observed policy', () => {
  const { mandate } = appointments()
  witness(mandate, id(0), at(9))
  const altered = structuredClone(mandate)
  altered.chain[0].scope.topics = ['tm_other']
  expect(read(altered).refusal).toBe('wrong-publisher-scope')
  expect(read({ ...mandate, identityKey: second }).refusal).toBe('wrong-publisher-scope')
  mandate.observed[id(0)].digest = 'aa'.repeat(32)
  expect(read(mandate).refusal).toBe('publisher-policy-mismatch')
})

it.each(['withdrawal', 'changed policy', 'expired evidence'])('withholds the wallet signature during %s at approval', async kind => {
  const f = await journey()
  const pending = await (await f.transferOffer()).create()
  await pending.accept()
  const { mandate, rotate } = appointments()
  witness(mandate, f.tx.id('hex') + ':0', at(9))
  refresh(mandate, at(10, '00'))
  f.host.facts.trust.publisher = mandate
  f.host.duringPrompt = () => {
    if (kind === 'expired evidence') {
      f.host.time = at(10, '09')
      return
    }
    rotate(kind === 'withdrawal' ? { retire: first } : { add: { key: second, role: 'state-publisher' } }, at(10))
    refresh(mandate, at(10))
  }
  if (kind === 'expired evidence') mandate.maxAgeMs = 9 * 60_000
  const reason = kind === 'withdrawal' ? 'unauthorised-publisher'
    : kind === 'changed policy' ? 'review-changed' : 'publisher-policy-unavailable'
  await expect(pending.release()).rejects.toThrow(reason)
  expect(f.host.prompts.at(-1)).toMatchObject({
    approval: 'transfer', publisher: first, publisherPolicyDigest: policyDigest(mandate.chain[0]),
  })
  expect(f.senderWallet.counts).toEqual({ signatures: 0, releases: 0, credits: 1 })
})
