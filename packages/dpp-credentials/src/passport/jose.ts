import { createPublicKey, verify } from 'node:crypto';
import { EXTERNAL_CREDENTIAL_LIMIT_BYTES, parseExternalCredentialBytes } from '../exchange.js';
import type { JsonObject } from '../types.js';
import { fail, good, object, pending, type PassportPolicy, type PassportSigner } from './model.js';

const encode = (value: JsonObject): string => Buffer.from(JSON.stringify(value)).toString('base64url');
function decode(value: string): Buffer {
  const bytes = Buffer.from(value, 'base64url');
  if (!value || bytes.toString('base64url') !== value) throw new Error('Expected canonical unpadded base64url');
  return bytes;
}

function segmentsOf(bytes: Uint8Array) {
  if (bytes.length > EXTERNAL_CREDENTIAL_LIMIT_BYTES) throw new Error('Oversized JWS');
  const segments = Buffer.from(bytes).toString('latin1').split('.');
  if (segments.length !== 3) throw new Error('Expected one compact JWS');
  const [header, payload, signature] = segments;
  return {
    header: parseExternalCredentialBytes(decode(header)).credential,
    payload: decode(payload),
    signature: decode(signature), data: Buffer.from(header + '.' + payload),
  };
}

export async function verifyJws(policy: PassportPolicy, jws: ReturnType<typeof parseJws>) {
  const { header } = jws;
  if (header.alg !== 'ES256K' || header.typ !== 'vc+jwt' || header.cty !== 'vc' || Object.keys(header).length !== 4) {
    return { proof: fail('suite_unsupported', 'Expected the ES256K passport header', 'unsupported'), issuerBinding: pending() };
  }
  return verifySignature(policy, jws, false);
}

export function parseJws(bytes: Uint8Array) {
  const parts = segmentsOf(bytes);
  return { ...parts, credential: parseExternalCredentialBytes(parts.payload).credential };
}

export async function verifySignature(policy: Pick<PassportPolicy, 'issuer' | 'documentLoader'>, jws: ReturnType<typeof parseJws>, external: boolean) {
  const { header, data, signature, credential } = jws;
  const { kid, alg } = header;
  const curve = alg === 'ES256K' ? 'secp256k1' : alg === 'ES256' ? 'P-256' : alg === 'EdDSA' ? 'Ed25519' : undefined;
  if (!curve || (external && (!['vc+jwt', 'application/vc+jwt'].includes(header.typ as string) ||
      ![undefined, 'vc', 'application/vc'].includes(header.cty as string | undefined) ||
      Object.keys(header).some(name => !['alg', 'kid', 'typ', 'cty'].includes(name))))) {
    return { proof: fail('suite_unsupported', 'Unsupported credential header', 'unsupported'), issuerBinding: pending() };
  }
  const issuer = typeof credential.issuer === 'string' ? credential.issuer : object(credential.issuer).id;
  if (typeof kid !== 'string' || !kid.startsWith(policy.issuer + '#') || kid.length <= policy.issuer.length + 1 || issuer !== policy.issuer) {
    return { proof: pending(), issuerBinding: fail('issuer_mismatch', 'Issuer or key outside the configured DID') };
  }
  let doc: JsonObject;
  try { doc = (await policy.documentLoader(policy.issuer)).document; }
  catch { return { proof: pending(), issuerBinding: fail('issuer_unavailable', 'Issuer document unavailable', 'indeterminate') }; }
  const assertions = Array.isArray(doc.assertionMethod) ? doc.assertionMethod : [];
  const methods = [...(Array.isArray(doc.verificationMethod) ? doc.verificationMethod : []), ...(external ? assertions : [])]
    .filter(m => object(m).id === kid);
  const method = object(methods[0]);
  const jwk = object(method.publicKeyJwk);
  if (doc.id !== policy.issuer || methods.length !== 1 || method.controller !== policy.issuer || (method.type !== 'JsonWebKey' && !(external && method.type === 'JsonWebKey2020')) ||
      jwk.kty !== (alg === 'EdDSA' ? 'OKP' : 'EC') || jwk.crv !== curve || 'd' in jwk || (jwk.alg !== undefined && jwk.alg !== header.alg) ||
      (jwk.use !== undefined && jwk.use !== 'sig') || (jwk.key_ops !== undefined && (!Array.isArray(jwk.key_ops) || !jwk.key_ops.includes('verify')))) {
    return { proof: pending(), issuerBinding: fail('key_invalid', 'Expected one matching public credential key for this issuer') };
  }
  const issuerBinding = assertions.some(m => m === kid || (external && object(m).id === kid))
    ? good(kid) : fail('key_not_authorised', 'Key is not an assertion method');
  try {
    const key = createPublicKey({ format: 'jwk', key: jwk });
    const valid = signature.length === 64 && (alg === 'EdDSA' ? verify(null, data, key, signature)
      : verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, signature));
    return { proof: valid ? good(kid) : fail('proof_failed', 'Credential signature invalid'), issuerBinding };
  } catch {
    return { proof: fail('key_invalid', 'Invalid verification key'), issuerBinding };
  }
}

export async function signJws(policy: PassportPolicy, signer: PassportSigner<'ES256K'>, credential: JsonObject) {
  if (signer.algorithm !== 'ES256K') throw new Error('This mapping requires an ES256K signer');
  const header = { alg: 'ES256K', kid: signer.id, typ: 'vc+jwt', cty: 'vc' };
  const input = encode(header) + '.' + encode(credential);
  const signature = await signer.sign({ data: Buffer.from(input) });
  const bytes = Buffer.from(input + '.' + Buffer.from(signature).toString('base64url'));
  const { proof, issuerBinding } = await verifyJws(policy, parseJws(bytes));
  if (proof.outcome !== 'verified' || issuerBinding.outcome !== 'verified') throw new Error('Invalid or unauthorised JWS signer');
  return Uint8Array.from(bytes);
}
