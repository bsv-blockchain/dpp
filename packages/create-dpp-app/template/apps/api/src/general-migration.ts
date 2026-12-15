import { createHash } from 'node:crypto'
import { Transaction, Utils } from '@bsv/sdk'
import { findDppOutputs, verifyChain, verifyOwnerBlob } from '@bsv/dpp-protocol'
import { parseGs1DigitalLink, parseStrictJson } from '@bsv/dpp-profiles'
import { retainedOutput } from './checked-tip.js'
import { validatePayload } from './profiles.js'
import type { PassportRecord, StateEntry } from './store.js'

/** A trusted operator policy checks the source and target before signing, then the exact unsent outpoint. */
export interface GeneralMigration {
  network: 'main' | 'test'
  passportId: string
  genesis: string
  source: string
  sourceSha256: string
  targetSha256: string
  ownerHash: string
  controllerKey: string
  actorIdentityKey: string
  publisherIdentityKey: string
  update?: string
}
export type MigrationPolicy = (request: Readonly<GeneralMigration>) => Promise<boolean>

export const point = (entry: Pick<StateEntry, 'txid' | 'outputIndex'>) => entry.txid + ':' + entry.outputIndex
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

function document(text: string) {
  const result = parseStrictJson(text)
  if (!result.ok || !result.value || typeof result.value !== 'object' || Array.isArray(result.value)) return
  return result.value as Record<string, unknown>
}

export function declaresOldGeneral(text: string): boolean {
  const value = document(text)
  return value?.profile === 'general' && value.profile_version === 1
}

// Recovery must check the same retained evidence as the original request, including earlier edits.
function retainedHistory(passportId: string, entries: StateEntry[]): Transaction[] | undefined {
  const history: Transaction[] = []
  try {
    for (const [index, entry] of entries.entries()) {
      const output = retainedOutput(entry)
      const state = output?.state
      const previous = entries[index - 1]
      if (
        !output ||
        state?.version !== '2' ||
        state.op === 'RETIRE' ||
        state.op !== entry.op ||
        state.timestamp !== entry.timestamp ||
        state.actorKeyId !== entry.actor ||
        state.ownerIdentityKey !== entry.controllerKey ||
        state.passportId !== passportId ||
        state.payloadPublic !== entry.payloadPublic ||
        state.previousTxid !== (previous?.txid ?? '') ||
        state.previousOutputIndex !== (previous?.outputIndex ?? null) ||
        state.payloadOwnerHash !== (entry.ownerTier?.hash ?? '') ||
        (entry.ownerTier && !verifyOwnerBlob(Utils.toArray(entry.ownerTier.ciphertext, 'base64'), state.payloadOwnerHash)) ||
        !validatePayload('general@1', 'public', document(entry.payloadPublic)).valid
      )
        return
      history.push(output.tx)
    }
    return history
  } catch {
    return
  }
}

export async function migrationSource(record: PassportRecord, target: string, publisher: string) {
  const history = retainedHistory(record.passportId, record.states)
  if (
    !history?.length ||
    !(
      await verifyChain(history, {
        chainTracker: 'scripts only',
        serverIdentityKey: publisher,
        managedAcceptance: true,
      })
    ).valid
  )
    return
  const last = record.states.at(-1)!
  const old = document(last.payloadPublic)!
  const next = document(target)
  if (next == null || !validatePayload('general@2', 'public', next).valid) return
  if (
    next.dataCarrier !== old.dataCarrier ||
    next.notice !== old.notice ||
    next.object_did !== old.object_did ||
    (next.serialNumber !== undefined && next.serialNumber !== parseGs1DigitalLink(record.passportId).serial)
  )
    return 'identity-changed' as const
  return {
    source: point(last),
    genesis: point(record.states[0]),
    sourceSha256: sha(last.payloadPublic),
    targetSha256: sha(target),
  }
}

/** Never switch the journal edition based only on the caller's requested profile or a draft marker. */
export function matchesMigration(record: PassportRecord, draft: StateEntry): boolean {
  const previous = record.states.at(-2)
  const decision = draft.generalMigration
  if (
    decision == null ||
    previous == null ||
    record.profile !== 'general@1' ||
    draft.op !== 'UPDATE' ||
    decision.passportId !== record.passportId ||
    decision.update !== point(draft) ||
    decision.source !== point(previous) ||
    decision.genesis !== point(record.states[0]) ||
    decision.sourceSha256 !== sha(previous.payloadPublic) ||
    decision.targetSha256 !== sha(draft.payloadPublic) ||
    decision.controllerKey !== record.holder.controllerKey ||
    draft.controllerKey !== decision.controllerKey ||
    draft.ownerTier?.ciphertext !== previous.ownerTier?.ciphertext ||
    draft.ownerTier?.senderIdentityKey !== previous.ownerTier?.senderIdentityKey ||
    (draft.ownerTier?.hash ?? '') !== decision.ownerHash ||
    (previous.ownerTier?.hash ?? '') !== decision.ownerHash
  )
    return false
  if (!retainedHistory(record.passportId, record.states.slice(0, -1))) return false
  const tx = Transaction.fromHex(draft.rawTx)
  const outputs = findDppOutputs(tx)
  if (tx.id('hex') !== draft.txid || outputs.length !== 1 || outputs[0].outputIndex !== draft.outputIndex) return false
  const { state, lockingPublicKey } = outputs[0]
  return (
    state.version === '2' &&
    state.op === 'UPDATE' &&
    state.passportId === record.passportId &&
    state.previousTxid === previous.txid &&
    state.previousOutputIndex === previous.outputIndex &&
    state.lineageGenesis != null &&
    point(state.lineageGenesis) === decision.genesis &&
    state.payloadPublic === draft.payloadPublic &&
    state.payloadOwnerHash === decision.ownerHash &&
    state.actorIdentityKey === decision.actorIdentityKey &&
    state.ownerIdentityKey === decision.controllerKey &&
    lockingPublicKey.toString() === decision.controllerKey &&
    state.eventData === JSON.stringify({ source: { txid: previous.txid, outputIndex: previous.outputIndex } })
  )
}
