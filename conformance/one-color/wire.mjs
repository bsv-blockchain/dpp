// Independent interpretation of the published trial format. Use the SDK
// for transaction parsing, script evaluation and BRC-100 verification.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { LockingScript, ProtoWallet, Spend, Transaction, Utils } from '@bsv/sdk'
import { decodeStrictCbor, encodeStrictCbor } from '@bsv/templates'

export class Decision extends Error {
  constructor(reason, incomplete = false) {
    super(reason)
    this.incomplete = incomplete
  }
}
export function requireThat(ok, reason, incomplete = false) {
  if (!ok) throw new Decision(reason, incomplete)
}
export const equal = isDeepStrictEqual
export const bytes = hex => Buffer.from(hex, 'hex')
export const sha = data => createHash('sha256').update(data).digest('hex')
export const encode = object => Buffer.from(encodeStrictCbor(object))
export const digest = object => sha(encode(object))
export const uri = 'https://dpp.example/wallet'
export const outpoint = input => input.sourceTXID + ':' + input.sourceOutputIndex
export const p2pkh = script => /^76a914[\da-f]{40}88ac$/.test(script)
export const time = t => typeof t === 'string' && Number.isFinite(Date.parse(t)) && new Date(t).toISOString() === t
export const keys = (x, set) => x != null && equal(Object.keys(x).sort(), set.split(' ').sort())

function decode(raw) {
  const value = decodeStrictCbor([...raw])
  requireThat(encode(value).equals(raw), 'bad-payload')
  // Convert only safe integers, retaining byte strings for wallet verification.
  function convert(v) {
    if (typeof v === 'bigint') {
      requireThat(Number.isSafeInteger(Number(v)), 'bad-payload')
      return Number(v)
    }
    if (Array.isArray(v)) return v.map(convert)
    if (v && typeof v === 'object' && !(v instanceof Uint8Array)) {
      return Object.fromEntries(Object.entries(v).map(([k, item]) => [k, convert(item)]))
    }
    return v
  }
  return convert(value)
}

const verifier = new ProtoWallet('anyone')
export async function signature(signer, keyID, tag, fields, sig, failure) {
  const writer = new Utils.Writer()
  for (const v of [Buffer.from(tag), ...fields]) {
    writer.writeVarIntNum(v.length)
    writer.write([...v])
  }
  try {
    requireThat(sig instanceof Uint8Array || /^(?:[0-9a-f]{2}){8,72}$/.test(sig), failure)
    const { valid } = await verifier.verifySignature({
      protocolID: [1, 'dpp 1color trial 1'], counterparty: signer, keyID,
      data: writer.toArray(), signature: [...(typeof sig === 'string' ? bytes(sig) : sig)],
    })
    requireThat(valid, failure)
  } catch { throw new Decision(failure) }
}

export function parseTransaction(raw, fundingParent = false) {
  requireThat(typeof raw === 'string' && raw.length <= 131072 && /^(?:[0-9a-f]{2})+$/.test(raw), 'bad-transaction')
  try {
    const tx = Transaction.fromHex(raw)
    const rebuilt = new Transaction(tx.version, tx.inputs, tx.outputs, tx.lockTime)
    requireThat(rebuilt.toHex() === raw && (fundingParent || tx.inputs.length) && tx.outputs.length &&
      tx.outputs.every(o => Number.isSafeInteger(o.satoshis) && o.satoshis >= 0), 'bad-transaction')
    return rebuilt
  } catch { throw new Decision('bad-transaction') }
}

export function verifyInput(tx, i, coin) {
  const input = tx.inputs[i]
  requireThat(outpoint(input) === coin.outpoint, 'wrong-input')
  const { unlockingScript, sourceTXID, sourceOutputIndex, sequence } = input
  try {
    const [sig, pub] = unlockingScript.chunks
    requireThat(unlockingScript.chunks.length === 2 && sig.data.at(-1) === 0x41 &&
      sig.op === sig.data.length && pub.op === 33 && pub.data.length === 33, 'bad-spend')
    const spend = new Spend({
      sourceTXID, sourceOutputIndex, sourceSatoshis: coin.satoshis,
      lockingScript: LockingScript.fromHex(coin.lockingScript),
      transactionVersion: tx.version, inputIndex: i, inputSequence: sequence, unlockingScript,
      otherInputs: tx.inputs.filter((_, j) => j !== i), outputs: tx.outputs, lockTime: tx.lockTime,
    })
    requireThat(spend.validate(), 'bad-spend')
  } catch { throw new Decision('bad-spend') }
}

// Only minimal pushes in the fixed-supply P2PKH and receipt subsets.
// No native token decoder is used here. A separate check compares it below
// the passport layer with the upstream template.
function push(data) {
  const n = data.length
  requireThat(n > 0 && n <= 65535, 'bad-push')
  const prefix = n < 76 ? [n] : n <= 255 ? [76, n] : [77, n & 255, n >>> 8]
  return Buffer.concat([Buffer.from(prefix), data])
}
function take(raw, at) {
  const op = raw[at]
  const start = at + (op === 77 ? 3 : op === 76 ? 2 : 1)
  const size = op === 77 ? raw[at + 1] + 256 * raw[at + 2] : op === 76 ? raw[at + 1] : op
  requireThat(op > 0 && op <= 77 && size > 0 && start + size <= raw.length, 'bad-push')
  const value = raw.subarray(start, start + size)
  requireThat(push(value).equals(raw.subarray(at, start + size)), 'bad-push')
  return { value, next: start + size }
}

export function native(script) {
  requireThat(typeof script === 'string' && /^(?:[a-f0-9]{2})+$/.test(script), 'bad-token')
  if (p2pkh(script)) return { role: 'absent', units: 0 }
  const raw = bytes(script)
  if (raw[0] === 0 && raw[1] === 106) {
    const tag = take(raw, 2), receipt = take(raw, tag.next)
    requireThat(receipt.next === raw.length, 'bad-receipt')
    return { role: 'receipt', units: 0, tag: tag.value, data: receipt.value, destination: '' }
  }
  requireThat(raw[0] === 0 || raw[0] === 32, 'bad-token')
  const id = raw[0] ? Buffer.from(raw.subarray(1, 33)).reverse().toString('hex') + '_0' : undefined
  const amount = raw[1 + raw[0]]
  requireThat((amount === 0 || (amount >= 81 && amount <= 96)) && raw[2 + raw[0]] === 109, 'bad-token')
  const units = amount === 0 ? 0 : amount - 80
  let pos = 3 + raw[0], data
  if (raw[pos] !== 118) {
    const part = take(raw, pos)
    requireThat(raw[part.next] === 117, 'bad-token')
    data = part.value
    pos = part.next + 1
  }
  const destination = raw.subarray(pos).toString('hex')
  requireThat(p2pkh(destination), 'bad-token')
  return { id, role: units === 0 ? 'authority' : id ? 'value' : 'deploy', units, data, destination }
}

export function envelope(token) {
  requireThat(token.data, 'missing-record')
  let value
  try { value = decode(token.data) } catch { throw new Decision('bad-payload') }
  if (token.role === 'receipt') {
    requireThat(token.tag.equals(Buffer.from(value?.body?.format + '/retirement')), 'bad-receipt')
    return value
  }
  const deploy = token.role === 'deploy'
  requireThat(keys(value, deploy ? 'dec req ext' : 'ext') && keys(value.ext, uri), 'bad-payload')
  const item = value.ext[uri]
  if (deploy) requireThat(value.dec === 0 && equal(value.req, item?.body?.req), 'wrong-processor')
  return item
}
