/** Read the attached COSE_Sign1 profile (RFC 9052 §§4.2, 4.4). Only fixed fields
 * with definite lengths are admitted. No recursion or arbitrary CBOR tag handling. */
import { EXTERNAL_CREDENTIAL_LIMIT_BYTES, parseExternalCredentialBytes } from '../exchange.js';
import type { parseJws } from './jose.js';

class Cursor {
  private at = 0;
  constructor(private readonly bytes: Buffer) {}

  argument(major: number): number {
    const initial = this.bytes.readUInt8(this.at++);
    if (initial >> 5 !== major) throw new Error('Unexpected COSE field type');
    const info = initial & 31;
    if (info < 24) return info;
    if (info > 26) throw new Error('Expected bounded definite-length COSE field');
    const width = 1 << (info - 24);
    const n = this.bytes.readUIntBE(this.at, width);
    this.at += width;
    return n;
  }

  string(major: 2 | 3): Buffer {
    const size = this.argument(major);
    const end = this.at + size;
    if (end > this.bytes.length) throw new Error('Truncated COSE field');
    const value = this.bytes.subarray(this.at, end);
    this.at = end;
    return value;
  }

  end() {
    if (this.at !== this.bytes.length) throw new Error('Trailing COSE data');
  }
}

/** RFC 9052 §9 requires minimal lengths for the byte strings in Sig_structure. */
function byteString(bytes: Buffer) {
  const n = bytes.length;
  if (n < 24) return Buffer.concat([Buffer.from([0x40 + n]), bytes]);
  const width = n <= 0xff ? 1 : n <= 0xffff ? 2 : 4;
  const head = Buffer.alloc(1 + width);
  head[0] = width === 1 ? 0x58 : width === 2 ? 0x59 : 0x5a;
  head.writeUIntBE(n, 1, width);
  return Buffer.concat([head, bytes]);
}

export function coseSign1(bytes: Uint8Array): ReturnType<typeof parseJws> {
  if (bytes.length > EXTERNAL_CREDENTIAL_LIMIT_BYTES) throw new Error('Oversized COSE credential');
  const input = new Cursor(Buffer.from(bytes));
  if (input.argument(6) !== 18 || input.argument(4) !== 4) throw new Error('Expected tagged COSE_Sign1');
  const protectedBytes = input.string(2);
  if (input.argument(5) !== 0) throw new Error('Unprotected headers are unsupported');
  const payload = input.string(2);
  const signature = input.string(2);
  input.end();

  const headers = new Cursor(protectedBytes);
  const count = headers.argument(5);
  if (count !== 3 && count !== 4) throw new Error('Invalid COSE credential headers');
  const seen = new Set<number>();
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let alg: string | undefined;
  let kid: string | undefined;
  for (let i = 0; i < count; i++) {
    const label = headers.argument(0);
    if (seen.has(label)) throw new Error('Duplicate COSE header');
    seen.add(label);
    if (label === 1) alg = new Map([[-7, 'ES256'], [-8, 'EdDSA'], [-47, 'ES256K']]).get(-1 - headers.argument(1));
    else if (label === 4) kid = utf8.decode(headers.string(2));
    else if (label === 3 || label === 16) {
      const expected = label === 3 ? 'application/vc' : 'application/vc+cose';
      if (utf8.decode(headers.string(3)) !== expected) throw new Error('Unexpected COSE media type');
    } else throw new Error('Unsupported COSE header');
  }
  headers.end();
  if (!alg || !kid || !seen.has(16)) throw new Error('Expected algorithm, key identifier and credential type');
  // Sign the exact protected map and payload with empty external AAD. Never re-encode either document.
  const data = Buffer.concat([
    Buffer.from([0x84, 0x6a]), Buffer.from('Signature1'), byteString(protectedBytes), Buffer.from([0x40]), byteString(payload),
  ]);
  return { header: { alg, kid, typ: 'vc+jwt' }, payload, credential: parseExternalCredentialBytes(payload).credential, signature, data };
}
