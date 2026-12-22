import { Transaction } from '@bsv/sdk'
import { expect, it } from 'vitest'
import { verifyInspection } from '../../../dpp-protocol/oneColor/inspection.js'
import { branch, funded, inspected, states } from '../../../dpp-protocol/test/oneColor/inspection.js'
import { ATTESTATION_SERVICE } from '../../src/lsAttestation.js'
import { ATTESTATION_TOPIC } from '../../src/tmAttestation.js'
import { readPassport, verifiedOutputs } from '../../experimental/oneColor/verify.js'
import { operator } from './operators.js'

it('recovers an anchor independently of the passport and retrieves the exact inspection after shutdown', async () => {
  const { policy, headers, tx, evidence } = await inspected()
  const { trust } = funded
  const pins = { ...trust, fundingTransactions: branch.fundingTransactions }
  const primary = await operator(pins, headers, undefined, policy.anchoredBy)
  const replica = await operator(structuredClone(pins), headers, undefined, policy.anchoredBy)
  const retained = structuredClone({ claim: evidence.claim, source: evidence.source })
  try {
    try {
      for (const [i, hex] of branch.transactions.slice(0, 2).entries()) {
        const state = Transaction.fromHex(hex)
        headers.include(state, 900000 + i)
        expect(await primary.submit(state)).toBe('tm_dpp=admitted')
      }
      await replica.pull(primary)
      const held = await readPassport(await replica.lookup(), pins, headers)
      expect(held.report.history[1].holds).toEqual([policy.recordId])
      expect(await primary.submit(tx, ATTESTATION_TOPIC)).toBe('tm_attestation=admitted')
      await replica.pull(primary, ATTESTATION_TOPIC)
    } finally {
      await primary.close()
    }
    const answer = await replica.lookup({ subject: trust.passportId }, ATTESTATION_SERVICE)
    const found = await verifiedOutputs(answer, headers)
    expect([...found.keys()]).toEqual([policy.anchorPoint])
    const anchor = found.get(policy.anchorPoint)!
    const publicBranch = await readPassport(await replica.lookup(), pins, headers)
    expect(publicBranch.report.history).toEqual(states.slice(0, 2))
    const retrieved = { anchor: anchor.toHex(), proof: anchor.merklePath!.toHex() }
    const history = { transactions: publicBranch.history, fundingTransactions: pins.fundingTransactions }
    const absent = await verifyInspection(history, trust, policy, retrieved, { headers })
    expect(absent).toMatchObject({ outcome: 'unknown', checks: { anchor: 'verified', signature: 'unknown' } })
    const checked = await verifyInspection(history, trust, policy, { ...retrieved, ...retained }, { headers })
    expect(checked.outcome).toBe('verified')
    expect((await readPassport(await replica.lookup(), pins, headers)).report.history).toEqual(publicBranch.report.history)
  } finally {
    await replica.close()
  }
})
