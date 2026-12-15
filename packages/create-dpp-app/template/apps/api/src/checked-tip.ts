import { Beef, Transaction } from '@bsv/sdk'
import { findDppOutputs, verifyChain } from '@bsv/dpp-protocol'
import { BUNDLED_BINDINGS, parseStrictJson } from '@bsv/dpp-profiles'
import type { BoundProfiles } from './bound-profiles.js'
import type { PassportRecord, StateEntry } from './store.js'

/** The funding wallet must preserve the one-satoshi state output the writer requested. */
export function matchesRequestedOutput(tx: Transaction, scriptHex: string): boolean {
  const outputs = findDppOutputs(tx)
  if (outputs.length !== 1) return false
  const output = tx.outputs[outputs[0].outputIndex]
  return output.satoshis === 1 && output.lockingScript.toHex() === scriptHex
}

/** The exact signed output must be recoverable from the BEEF the next spend will read. */
export function retainedOutput(entry: StateEntry) {
  const bytes = Buffer.from(entry.beef, 'base64')
  if (bytes.toString('base64') !== entry.beef) return
  Beef.fromBinaryStrict(bytes)
  const tx = Transaction.fromAtomicBEEF(bytes)
  if (tx.id('hex') !== entry.txid || tx.toHex() !== entry.rawTx) return
  const outputs = findDppOutputs(tx)
  if (outputs.length !== 1 || outputs[0].outputIndex !== entry.outputIndex) return
  return { ...outputs[0], tx }
}

/** Apply the managed destination rule to a new or interrupted write. Historical tips may use a treasury lock. */
export function matchesManagedDestination(entry: StateEntry, destination: string): boolean {
  try {
    const output = retainedOutput(entry)
    return output?.state.ownerIdentityKey === destination && output.lockingPublicKey.toString() === destination &&
      entry.controllerKey === destination
  } catch {
    return false
  }
}

/** An UPDATE carries the same party as well as the same controller key. */
export function retainedUpdateMatches(record: PassportRecord, draft: StateEntry): boolean {
  try {
    const state = retainedOutput(draft)?.state
    const holder = record.holder
    return (
      state?.version === '2' &&
      state.op === 'UPDATE' &&
      state.passportId === record.passportId &&
      draft.nextHolder?.party === holder.party &&
      draft.nextHolder.controllerKey === holder.controllerKey &&
      draft.actor === holder.party &&
      state.actorKeyId === draft.actor &&
      draft.controllerKey === holder.controllerKey &&
      state.ownerIdentityKey === holder.controllerKey &&
      draft.payloadPublic === state.payloadPublic
    )
  } catch {
    return false
  }
}

/** Check the signed edition before allowing another state or signing a new acceptance. No historical data is rewritten. */
export async function supportsSignedTip(
  record: PassportRecord,
  profiles: BoundProfiles,
  publisher: string
): Promise<boolean> {
  try {
    const entry = record.states.at(-1)
    if (!entry) return false
    const state = retainedOutput(entry)?.state
    if (
      !state ||
      state.passportId !== record.passportId ||
      state.payloadPublic !== entry.payloadPublic ||
      state.ownerIdentityKey !== record.holder.controllerKey ||
      (state.version === '2' && state.op === 'RETIRE')
    )
      return false
    const parsed = parseStrictJson(state.payloadPublic)
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) return false
    const document = parsed.value as Record<string, unknown>
    const profile = document.profile
    const version = document.profile_version
    if (
      typeof profile !== 'string' ||
      typeof version !== 'number' ||
      !Number.isSafeInteger(version) ||
      profile + '@' + version !== record.profile
    )
      return false
    if (record.profile === 'general@2') {
      if (Object.hasOwn(document, 'profile_binding_sha256')) return false
    } else {
      const bundled = BUNDLED_BINDINGS.find((item) => item.profile === record.profile)
      if (!bundled && ['battery', 'textile', 'general', 'eu-battery', 'eu-textile'].includes(profile)) return false
      const binding = profiles.get(record.profile)
      if (
        !binding ||
        binding.id !== profile ||
        binding.version !== version ||
        binding.profile !== record.profile ||
        (bundled && bundled.bindingDigest !== binding.bindingDigest) ||
        document.profile_binding_sha256 !== binding.bindingDigest
      )
        return false
    }
    const history = record.states.map((item) => Transaction.fromHex(item.rawTx))
    return (
      await verifyChain(history, {
        chainTracker: 'scripts only',
        serverIdentityKey: publisher,
        managedAcceptance: true,
      })
    ).valid
  } catch {
    return false
  }
}
