import { Transaction, type ChainTracker, type LookupAnswer } from '@bsv/sdk'
import type { ColorOverlayProvider } from '@bsv/color-permission-module'
import { generalFor } from '../../../dpp-protocol/experimental/oneColor/general.js'
import { readHistory, type Expectations } from '../../../dpp-protocol/experimental/oneColor/reader.js'
import { check, type Acceptance } from '../../../dpp-protocol/experimental/oneColor/record.js'
import { MAX_LOOKUP_RESULTS } from '../../src/lsDpp.js'

// Reconstruct the actual outpoint. A service label or a separately supplied
// display ID cannot establish which output the returned bytes contain.
export async function verifiedOutputs(answer: LookupAnswer, headers: ChainTracker) {
  check(answer?.type === 'output-list' && Array.isArray(answer.outputs) &&
    answer.outputs.length <= MAX_LOOKUP_RESULTS, 'bad-output-list')
  const result = new Map<string, Transaction>()
  for (const item of answer.outputs) {
    const tx = Transaction.fromBEEF(item.beef)
    const { outputIndex } = item
    const id = tx.id('hex') + ':' + outputIndex
    check((item.txid === undefined || item.txid === tx.id('hex')) &&
      Number.isSafeInteger(outputIndex) && tx.outputs[outputIndex] && !result.has(id), 'bad-outpoint')
    check(await tx.verify(headers), 'unverified-beef')
    result.set(id, tx)
  }
  return result
}

/** A public history can be valid with private acceptance still undisclosed.
 * Verify the ordered bytes before relying on any index or wallet metadata. */
export async function readPassport(
  answer: LookupAnswer, trust: Expectations, headers: ChainTracker,
  acceptances?: ReadonlyMap<string, Acceptance>, profile = generalFor(trust.subject),
) {
  return replayPassport(await verifiedOutputs(answer, headers), trust, acceptances, profile)
}

/** Use the same verified transactions for evidence retrieval and replay. */
export function replayPassport(
  records: ReadonlyMap<string, Transaction>, trust: Expectations, acceptances?: ReadonlyMap<string, Acceptance>, profile = generalFor(trust.subject),
) {
  const history = [...records.values()].map(tx => tx.toHex())
  const report = readHistory(history, trust, profile, acceptances)
  check(!report.refusal && report.history.length === records.size, report.refusal ?? 'incomplete-history')
  const ids = [...records.keys()]
  check(report.history.every((s, i) => s.recordId === ids[i] && !s.link), 'wrong-record')
  // Verifying an unmined transaction back to a proven ancestor does not
  // establish inclusion of the transaction itself.
  const included = ids.filter(id => records.get(id)!.merklePath !== undefined)
  return { history, report, included }
}

/** Query a separately selected colour provider. Missing admission, an absent
 * current output and an unreachable service are different observations. */
export async function readRoute(
  answer: LookupAnswer, trust: Expectations, headers: ChainTracker,
  provider: Pick<ColorOverlayProvider, 'admission' | 'spendability'>,
  acceptances?: ReadonlyMap<string, Acceptance>, profile = generalFor(trust.subject),
) {
  const { history, report, included } = await readPassport(answer, trust, headers, acceptances, profile)
  const records = new Map<string, string>()
  for (const [i, state] of report.history.entries()) {
    if (state.body.op !== 'RETIRE') records.set(state.recordId, history[i])
  }
  const points = [...records.keys()].map(id => id.replace(':', '.'))
  const admitted = await verifiedOutputs(await provider.admission(trust.assetId, points), headers)
  const live = await verifiedOutputs(await provider.spendability(trust.assetId, points), headers)
  for (const [id, tx] of admitted) check(records.get(id) === tx.toHex(), 'wrong-admission')
  for (const [id, tx] of live) check(admitted.get(id)?.toHex() === tx.toHex(), 'wrong-spendability')
  check(live.size <= 1, 'conflicting-units')
  const last = report.history.at(-1)!
  const admissionComplete = admitted.size === records.size
  const receipt = last.body.op === 'RETIRE'
  const spendable = live.keys().next().value ?? null
  let retirement: 'none' | 'unresolved' | 'pending' | 'included' = 'none'
  if (receipt) {
    retirement = included.includes(last.recordId) ? 'included' : 'pending'
    if (!admissionComplete || spendable !== null) retirement = 'unresolved'
  }
  return {
    history, report, included, admissionComplete, spendable, passport: last.recordId, retirement,
    currentUnit: admissionComplete && !receipt && spendable === last.recordId,
  }
}

/** A proven record can be a complete public proof while its BEEF stops
 * before the input the wallet needs to check. Match the retained receipt
 * to the verified record without modifying either packet. Membership and
 * permission remain separate wallet checks. */
export async function walletReceipt(
  answer: LookupAnswer, trust: Expectations, headers: ChainTracker, original: number[],
  profile = generalFor(trust.subject),
) {
  const { history, report } = await readPassport(answer, trust, headers, undefined, profile)
  const wallet = Transaction.fromAtomicBEEF(original)
  check(report.history.at(-1)?.body.op !== 'RETIRE' && wallet.toHex() === history.at(-1), 'wrong-receipt')
  check(wallet.inputs.every(input => input.sourceTransaction &&
    input.sourceTransaction.id('hex') === input.sourceTXID && input.sourceTransaction.outputs[input.sourceOutputIndex]),
  'missing-source')
  check(await wallet.verify(headers), 'unverified-receipt')
  return wallet
}
