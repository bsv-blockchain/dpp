import { PAYLOAD_DATA_CARRIER_KEY, tryParseDppOutput } from '@bsv/dpp-protocol'
import { LockingScript, Utils } from '@bsv/sdk'
import { decodeAttestationAnchor } from './attestationAnchor.js'
import type { StoredOutput } from './engineStorage.js'
import { passportGs1Key } from './gs1Key.js'
import { UORA_TOPIC } from './lsUoraDpp.js'
import { ATTESTATION_TOPIC } from './tmAttestation.js'
import { DPP_TOPIC } from './tmDpp.js'
import { tryParseUoraAnchor } from './uoraAnchor.js'

/** Check what the script actually names, even when both peers have the same lookup row. */
export function checkSelectors(row: StoredOutput, lookup: object, previousIndex?: number): void {
  const script = LockingScript.fromBinary(Utils.toArray(row.outputScript, 'base64'))
  const matches = (fields: object) => {
    const stored = lookup as Record<string, unknown>
    for (const [key, value] of Object.entries(fields)) {
      if (!Object.hasOwn(stored, key) || stored[key] !== value) throw new Error('Lookup differs from indexed output')
    }
  }
  matches({ txid: row.txid, outputIndex: row.outputIndex })
  if (row.topic === DPP_TOPIC) {
    const parsed = tryParseDppOutput(script)
    if (!parsed) throw new Error('Invalid indexed passport script')
    const { state } = parsed
    if (state.version === '2' && state.previousTxid !== '' && state.previousOutputIndex !== previousIndex) {
      throw new Error('Wrong predecessor output index')
    }
    const { passportId, previousTxid, op, timestamp } = state
    const payload = JSON.parse(state.payloadPublic) as Record<string, unknown> | null
    const carrier = payload?.[PAYLOAD_DATA_CARRIER_KEY]
    matches({ passportId, previousTxid, op, timestamp, gs1Key: passportGs1Key(passportId),
      uid: typeof carrier === 'string' ? carrier : '' })
    return
  }
  if (row.topic === ATTESTATION_TOPIC) {
    const anchor = decodeAttestationAnchor(script)
    if (!anchor) throw new Error('Invalid indexed attestation script')
    const { signature: _signature, ...metadata } = anchor
    matches(metadata)
    return
  }
  if (row.topic === UORA_TOPIC) {
    const anchor = tryParseUoraAnchor(script)
    if (!anchor) throw new Error('Invalid indexed historical anchor script')
    matches(anchor)
    return
  }
  throw new Error('Unsupported indexed topic')
}
