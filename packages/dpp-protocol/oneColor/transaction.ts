import { LockingScript, OP, P2PKH, Spend, Transaction, Utils } from '@bsv/sdk'
import {
  decodeStrictCbor, encodeStrictCbor, OneColor, readOneColorAttributes, type OneColorDecoded,
} from '@bsv/templates'
import { check, FORMAT, PROCESSOR, readEnvelope, Refusal, type Format, type ProofBody, type RecordEnvelope } from './record.js'

export type Source = { outpoint: string, lockingScript: string, satoshis: number }
export const plainLock = (script: string) => /^76a914[0-9a-f]{40}88ac$/.test(script)

export function parseTransaction(hex: string): Transaction {
  check(typeof hex === 'string' && /^(?:[0-9a-f]{2})+$/.test(hex), 'bad-transaction')
  // fromHex caches its original bytes. Re-serialise a parsed transaction so
  // trailing data or non-minimal lengths cannot masquerade as the same spend.
  const tx = Transaction.fromReader(new Utils.Reader(Utils.toArray(hex, 'hex')))
  check(tx.toHex() === hex, 'bad-transaction')
  return tx
}

export const inputPoint = (input: Transaction['inputs'][number]) =>
  input.sourceTXID + ':' + input.sourceOutputIndex

/** The first input is the expected deployment coin or the exact predecessor.
 * Each additional input must resolve to an ordinary wallet output. */
export function resolveSources(
  tx: Transaction, first: Source, parentFor: (txid: string) => Transaction | undefined,
  spent: ReadonlySet<string> = new Set(),
): Source[] {
  check(tx.inputs.length > 0 && inputPoint(tx.inputs[0]) === first.outpoint, 'wrong-predecessor')
  const seen = new Set<string>()
  return tx.inputs.map((input, index) => {
    const outpoint = inputPoint(input)
    check(!seen.has(outpoint) && !spent.has(outpoint), 'reused-input')
    seen.add(outpoint)
    if (index === 0) return first
    const parent = parentFor(input.sourceTXID!)
    check(parent, 'missing-funding-parent')
    check(parent.id('hex') === input.sourceTXID, 'wrong-funding-parent')
    const output = parent.outputs[input.sourceOutputIndex]
    check(output && plainLock(output.lockingScript.toHex()), 'not-ordinary-funding')
    return { outpoint, satoshis: output.satoshis!, lockingScript: output.lockingScript.toHex() }
  })
}

export function attachedSources(tx: Transaction) {
  return tx.inputs.map(input => {
    const parent = input.sourceTransaction
    const output = parent?.outputs[input.sourceOutputIndex]
    check(parent && output && parent.id('hex') === input.sourceTXID, 'missing-source')
    return { outpoint: inputPoint(input), satoshis: output.satoshis!, lockingScript: output.lockingScript.toHex() }
  })
}

export function verifyLayout(tx: Transaction, sources: readonly Source[]): number {
  check(tx.version === 1 && tx.lockTime === 0 && tx.inputs.length > 0 && tx.inputs.length === sources.length &&
    tx.inputs.every(i => i.sequence === 0xffffffff) && tx.outputs.length > 0, 'unsupported-layout')
  const inputs = sources.reduce((sum, source, i) => {
    check(inputPoint(tx.inputs[i]) === source.outpoint, 'wrong-predecessor')
    check(Number.isSafeInteger(source.satoshis) && source.satoshis > 0, 'bad-funding')
    return sum + source.satoshis
  }, 0)
  const outputs = tx.outputs.reduce((sum, out) => {
    check(Number.isSafeInteger(out.satoshis) && out.satoshis! >= 0, 'bad-funding')
    return sum + out.satoshis!
  }, 0)
  check(Number.isSafeInteger(inputs) && Number.isSafeInteger(outputs) && outputs <= inputs, 'bad-funding')
  return inputs - outputs
}

export function verifySpend(tx: Transaction, sources: readonly Source[]): number {
  const fee = verifyLayout(tx, sources)
  for (const [inputIndex, source] of sources.entries()) {
    const input = tx.inputs[inputIndex]
    const unlockingScript = input.unlockingScript
    check(unlockingScript && unlockingScript.chunks.length === 2 &&
      unlockingScript.chunks[0].data?.at(-1) === 0x41, 'bad-spend')
    try {
      const spend = new Spend({
        sourceTXID: input.sourceTXID!, sourceOutputIndex: input.sourceOutputIndex,
        sourceSatoshis: source.satoshis, lockingScript: LockingScript.fromHex(source.lockingScript),
        transactionVersion: tx.version, otherInputs: tx.inputs.filter((_, i) => i !== inputIndex),
        outputs: tx.outputs, inputIndex, inputSequence: input.sequence!, unlockingScript, lockTime: tx.lockTime,
      })
      check(spend.validate(), 'bad-spend')
    } catch {
      throw new Refusal('bad-spend')
    }
  }
  return fee
}

export function livePayload(record: RecordEnvelope<ProofBody>): number[] {
  const ext = { [PROCESSOR]: record }
  return encodeStrictCbor(record.body.op === 'ISSUE' ? { dec: 0, req: record.body.req, ext } : { ext })
}

export function terminalScript(bytes: number[], format: Format = FORMAT): LockingScript {
  return new LockingScript().writeOpCode(OP.OP_FALSE).writeOpCode(OP.OP_RETURN)
    .writeBin(Utils.toArray(format + '/retirement', 'utf8')).writeBin(bytes)
}

export type Candidate = {
  index: number
  destinationScript: string
  token?: OneColorDecoded
  receipt?: { bytes: number[], script: string }
}

/** Classify the native effect independently of the signed application data.
 * A sole missing successor might be an accidental burn. */
export function candidate(tx: Transaction, assetId: string | undefined, treasuryIssue = false): Candidate {
  const positions = tx.outputs.flatMap((o, i) => plainLock(o.lockingScript.toHex()) ? [] : [i])
  check(positions.length !== 0, assetId ? 'unexpected-spend' : 'missing-deploy')
  check(positions.length === 1, 'competing-outputs')
  const [index] = positions
  check((tx.outputs.length <= 2 || (treasuryIssue && !assetId)) && tx.outputs.every((o, i) => i === index || o.satoshis! > 0), 'unexpected-change')
  const output = tx.outputs[index]
  const script = output.lockingScript
  if (script.toHex().startsWith('006a')) {
    // The SDK preserves everything after a top-level OP_RETURN as raw
    // bytes. Parse those pushes separately and require the exact framing.
    const receipt = LockingScript.fromBinary(script.toBinary().slice(2)).chunks[1]?.data
    check(assetId && output.satoshis === 0 && receipt, 'unexpected-spend')
    return { index, destinationScript: '', receipt: { bytes: receipt, script: script.toHex() } }
  }

  let token: OneColorDecoded
  try { token = OneColor.decode(script) } catch { throw new Refusal('bad-token') }
  check(token.amount === 1n && token.restPubKeyHash && output.satoshis! > 0, 'bad-token')
  if (!assetId) check(index === 0 && token.role === 'deploy', 'bad-deploy')
  else check(token.role === 'value' && token.tokenId && OneColor.tokenIdToString(token.tokenId) === assetId, 'wrong-asset')
  check(token.payloadCanonical && new OneColor().lock(assetId ?? null, 1n, token.restPubKeyHash, token.payload)
    .toHex() === script.toHex(), 'noncanonical-token')
  return { index, token, destinationScript: new P2PKH().lock(token.restPubKeyHash).toHex() }
}

export function recordFrom(effect: Candidate, issue: boolean): RecordEnvelope {
  if (effect.receipt) {
    let map
    const { bytes, script } = effect.receipt
    try { map = decodeStrictCbor(bytes) } catch { throw new Refusal('bad-receipt') }
    const record = readEnvelope(map)
    check(terminalScript(bytes, record.body.format).toHex() === script, 'unexpected-spend')
    check(record.body.op === 'RETIRE' && Utils.toHex(encodeStrictCbor(record)) === Utils.toHex(bytes),
      'bad-receipt')
    return record
  }
  const payload = effect.token!.payload
  check(payload, 'missing-record')
  const fields = readOneColorAttributes(payload)
  check(fields.payload === 'map', 'bad-payload')
  check(issue ? fields.req.status === 'valid' && fields.dec.status === 'valid' && fields.dec.value === 0
    : fields.req.status === 'absent' && fields.dec.status === 'absent', 'wrong-processor')
  check(fields.ext.status === 'valid' && fields.ext.value.has(PROCESSOR), 'missing-record')
  const record = readEnvelope(fields.ext.value.get(PROCESSOR))
  if (issue) check(fields.req.status === 'valid' &&
    fields.req.value.get(PROCESSOR)?.version === record.body.req[PROCESSOR].version, 'wrong-processor')
  check(record.body.op !== 'RETIRE' && (record.body.op === 'ISSUE') === issue, 'wrong-operation')
  check(Utils.toHex(livePayload(record)) === Utils.toHex(payload), 'bad-payload')
  return record
}
