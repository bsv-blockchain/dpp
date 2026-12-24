import { ECDH } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseStrictJsonBytes } from './strict-json.js';
import type { JsonObject } from './types.js';

// Type-only dependency. The credential and EPCIS readers never load signing code.
export type TransactionReader = Pick<typeof import('@bsv/sdk'), 'LockingScript' | 'OP' | 'Transaction'>;

function invalid(): never {
  throw new Error('Invalid did:bsv transaction evidence');
}

/** Check the selected output locally. The resolver still supplies chain history and confirmation. */
export function checkTransaction({ Transaction, LockingScript, OP }: TransactionReader, raw: unknown, txid: string, document: JsonObject, revokedVersion?: string): string | undefined {
  if (typeof raw !== 'string' || raw.length % 2 || !/^[0-9a-f]+$/i.test(raw)) invalid();
  const tx = Transaction.fromHex(raw);
  const rebuilt = new Transaction(tx.version, tx.inputs, tx.outputs, tx.lockTime);
  if (rebuilt.toHex() !== raw.toLowerCase() || rebuilt.id('hex') !== txid || tx.inputs[0]?.sourceOutputIndex !== 0) invalid();

  const output = tx.outputs[0];
  if (!output) invalid();
  const script = output.lockingScript;
  const chunks = script.chunks;
  // The SDK keeps everything following OP_RETURN on that chunk when parsing wire bytes.
  const tail = chunks[revokedVersion ? 1 : 5];
  if (tail?.op !== OP.OP_RETURN || !tail.data) invalid();
  const [, identity, payload] = LockingScript.fromBinary(tail.data).chunks;
  if (!identity?.data?.length || !payload) invalid();
  new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(identity.data));

  // Re-encode the complete script to check the marker, push lengths and absence of trailing data.
  const expected = new LockingScript();
  if (revokedVersion) {
    if (tx.inputs[0].sourceTXID !== revokedVersion || output.satoshis !== 0) invalid();
    expected.writeOpCode(OP.OP_0);
  } else {
    expected.writeOpCode(OP.OP_1);
    for (const key of [chunks[1]?.data, chunks[2]?.data]) {
      if (key?.length !== 33 || ![2, 3].includes(key[0])) invalid();
      ECDH.convertKey(Buffer.from(key), 'secp256k1');
      expected.writeBin(key);
    }
    expected.writeOpCode(OP.OP_2).writeOpCode(OP.OP_CHECKMULTISIG);
  }
  expected.writeOpCode(OP.OP_RETURN).writeBin([...Buffer.from('BSVDID')]).writeBin(identity.data);
  if (revokedVersion) {
    expected.writeOpCode(OP.OP_3);
  } else {
    if (!payload.data || !isDeepStrictEqual(parseStrictJsonBytes(Uint8Array.from(payload.data)), document)) invalid();
    expected.writeBin(payload.data);
  }
  if (expected.toHex() !== script.toHex()) invalid();
  return revokedVersion ? undefined : Buffer.from(chunks[1].data!).toString('hex');
}
