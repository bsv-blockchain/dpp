import { readFileSync } from 'node:fs'
import { LockingScript, Utils } from '@bsv/sdk'
import { describe, expect, it } from 'vitest'
import { InMemoryUoraAnchorStorage } from '../src/anchorStorage.js'
import { InMemoryAttestationStorage } from '../src/attestationStorage.js'
import { checkSelectors } from '../src/comparisonSelectors.js'
import type { StoredOutput } from '../src/engineStorage.js'
import { AttestationLookupService } from '../src/lsAttestation.js'
import { DppLookupService } from '../src/lsDpp.js'
import { UoraAnchorLookupService, UORA_TOPIC } from '../src/lsUoraDpp.js'
import { InMemoryDppStorage } from '../src/storage.js'
import { ATTESTATION_TOPIC } from '../src/tmAttestation.js'
import { DPP_TOPIC } from '../src/tmDpp.js'

function fixture(name: string) {
  return JSON.parse(readFileSync(new URL('../../../fixtures/' + name + '.json', import.meta.url), 'utf8'))
}

function indexed(topic: string, hex: string, txid = 'ab'.repeat(32), outputIndex = 0) {
  const lockingScript = LockingScript.fromHex(hex)
  const outpoint = { topic, txid, outputIndex, satoshis: 1 }
  const row: StoredOutput = { ...outpoint, spent: false, outputsConsumed: [], consumedBy: [],
    outputScript: Utils.toBase64(lockingScript.toBinary()) }
  return { row, admission: { ...outpoint, mode: 'locking-script' as const, lockingScript } }
}

function refusesChanges(row: StoredOutput, lookup: object, fields: string[], previousIndex?: number) {
  for (const field of ['txid', 'outputIndex', ...fields]) {
    const changed: Record<string, unknown> = { ...lookup, [field]: 'changed' }
    expect(() => checkSelectors(row, changed, previousIndex), field).toThrow()
    delete changed[field]
    expect(() => checkSelectors(row, changed, previousIndex), field).toThrow()
  }
}

describe('lookup selectors bound to indexed scripts', () => {
  it.each(['chain-v1', 'chain-v2'])('checks the actual lookup projection of %s', async name => {
    const records = new InMemoryDppStorage()
    const service = new DppLookupService(records)
    const { states } = fixture(name)
    for (const [i, state] of states.entries()) {
      const { row, admission } = indexed(DPP_TOPIC, state.lockingScript, state.txid, state.outputIndex)
      await service.outputAdmittedByTopic(admission)
      const lookup = (await records.findByPassport(state.data.passportId)).at(-1)!
      const previous = states[i - 1]?.outputIndex
      expect(() => checkSelectors(row, lookup, previous)).not.toThrow()
      refusesChanges(row, lookup, ['passportId', 'op', 'timestamp', 'previousTxid', 'uid', 'gs1Key'], previous)
      if (name === 'chain-v2' && i > 0) {
        expect(() => checkSelectors(row, lookup)).toThrow(/predecessor/)
        expect(() => checkSelectors(row, lookup, previous + 1)).toThrow(/predecessor/)
      }
    }
  })

  it('binds native anchor selectors even after the output is spent', async () => {
    const { lockingScript, digest } = fixture('attestation-anchor-v1')
    const { row, admission } = indexed(ATTESTATION_TOPIC, lockingScript)
    const records = new InMemoryAttestationStorage()
    await new AttestationLookupService(records).outputAdmittedByTopic(admission)
    const [lookup] = await records.find({ digest })
    expect(() => checkSelectors({ ...row, spent: true }, lookup)).not.toThrow()
    refusesChanges(row, lookup, ['digest', 'attestationId', 'issuer', 'subject', 'attestationType',
      'representation', 'mediaType', 'anchoredBy', 'lockingKey'])
    expect(() => checkSelectors({ ...row, topic: UORA_TOPIC }, lookup)).toThrow()
  })

  it('binds historical anchor selectors separately from native attestations', async () => {
    const { lockingScript, digest } = fixture('anchor-v3')
    const { row, admission } = indexed(UORA_TOPIC, lockingScript)
    const records = new InMemoryUoraAnchorStorage()
    await new UoraAnchorLookupService(records).outputAdmittedByTopic(admission)
    const [lookup] = await records.find({ digest })
    expect(() => checkSelectors({ ...row, spent: true }, lookup)).not.toThrow()
    refusesChanges(row, lookup, ['digest', 'attestationId', 'issuer', 'issuerKey', 'subject',
      'uoraType', 'anchoredBy', 'lockingKey'])
    expect(() => checkSelectors({ ...row, topic: ATTESTATION_TOPIC }, lookup)).toThrow()
  })
})
