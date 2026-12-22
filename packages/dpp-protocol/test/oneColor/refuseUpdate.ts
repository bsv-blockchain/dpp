import { CachedKeyDeriver, LockingScript } from '@bsv/sdk'
import { COLOR_KEY_ID, colorProtocolID } from '@bsv/color-permission-module'
import { expect } from 'vitest'
import { readGeneralPassport } from '../../oneColor/index.js'
import type { DelegationInputs } from '../../oneColor/delegation.js'
import type { Body, RecordEnvelope } from '../../oneColor/record.js'
import { unsignedLayout } from '../../experimental/oneColor/walletReview.js'
import { envelope, issuer, publisher, proposedSpend, receiver, recordScript } from './bicycle.js'
import { sandbox } from './recovery.js'
import { time, type transferred } from './walletJourney.js'

type Flow = Pick<Awaited<ReturnType<typeof transferred>>, 'history' | 'receipts' | 'next' | 'provider'> &
  { pins: Awaited<ReturnType<typeof transferred>>['pins'] & DelegationInputs }

export async function refuse(
  f: Flow, body: Body, reason: string, signer = issuer, countersigner = publisher, spender = receiver,
) {
  return refuseRecord(f, await envelope(body, signer, countersigner), reason, spender)
}

// Build a genuinely signed alternative using the fictional holder key.
// The reader and writer must enforce the policy independently of the UI.
export async function refuseRecord(f: Flow, record: RecordEnvelope, reason: string, spender = receiver) {
  const { body } = record
  const { assetId, derivationPrefix, derivationSuffix, senderIdentityKey } = f.next.custody
  const key = new CachedKeyDeriver(spender).derivePrivateKey(
    colorProtocolID(assetId, derivationPrefix, derivationSuffix), COLOR_KEY_ID, senderIdentityKey,
  )
  const outputs = [{ satoshis: body.carrierSatoshis, lockingScript: recordScript(record) }]
  if (body.op === 'RETIRE') outputs.push({
    satoshis: f.provider.current.outputs[0].satoshis! - body.feeLimitSatoshis,
    lockingScript: LockingScript.fromHex(f.next.script),
  })
  const tx = proposedSpend({ tx: f.provider.current, index: 0 }, key, outputs)
  const trial = sandbox()
  try {
    trial.clock.time = time(f.history.length, '05')
    const writer = trial.open()
    expect(() => writer.reserve({
      trust: f.pins, history: f.history, acceptances: [...f.receipts], unsigned: unsignedLayout(tx),
      custody: body.op === 'RETIRE' ? null : f.next.custody,
    })).toThrow(reason)
  } finally {
    trial.dispose()
  }
  await tx.sign()
  const { delegationEvidence, ...trust } = f.pins
  const read = (history: string[]) => readGeneralPassport(history, trust, Object.fromEntries(f.receipts), delegationEvidence)
  const report = read([...f.history, tx.toHex()])
  expect(report).toMatchObject({ continuity: 'broken', refusal: reason })
  expect(report.checks.at(-1)?.spent).toBe(f.provider.current.id('hex') + ':0')
  expect(report.history).toEqual(read(f.history).history)
}
