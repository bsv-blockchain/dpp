// Node.js only. This checks the serialised item, direct assessment and event in the r3 exercise.
// Trust comes from the recorded fixture pin or the test operator. No live identity resolution.
import assert from 'node:assert/strict';
import { createHash, createPublicKey, ECDH, verify } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';

const evaluationTime = '2026-12-01T12:15:00Z';
const productId = 'https://id.example.org/01/09520123456788/21/SERIAL-0001';
const vcContext = 'https://www.w3.org/ns/credentials/v2';
const untpContext = 'https://vocabulary.uncefact.org/untp/0.8.0/context/';
const epcisContext = 'https://ref.gs1.org/standards/epcis/2.0.0/epcis-context.jsonld';
const hash = data => createHash('sha256').update(data).digest();
const inDate = (vc, time) => Date.parse(vc.validFrom) <= time && time < Date.parse(vc.validUntil);

function base64url(text) {
  const bytes = Buffer.from(text, 'base64url');
  assert.equal(bytes.toString('base64url'), text, 'Non-canonical base64url');
  return bytes;
}

// Decode the two fixed-length base58btc values used by the status proof and Multikey.
function multibase(text, length) {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  assert.ok(typeof text === 'string' && text.startsWith('z') && text.length <= 90, 'Expected base58btc');
  const bytes = Buffer.alloc(length);
  let n = 0n;
  for (const char of text.slice(1)) {
    const digit = alphabet.indexOf(char);
    assert.ok(digit >= 0, 'Invalid base58btc character');
    n = n * 58n + BigInt(digit);
  }
  let offset = length;
  while (n && offset) {
    bytes[--offset] = Number(n & 255n);
    n >>= 8n;
  }
  const leadingZeroes = text.match(/^z(1*)/)[1].length;
  assert.ok(n === 0n && offset === leadingZeroes, 'Invalid multibase length');
  return bytes;
}

function method(document, id, type) {
  const keys = document.verificationMethod.filter(k => k.id === id);
  assert.equal(keys.length, 1, 'Missing or ambiguous key');
  assert.equal(keys[0].controller, document.id, 'Wrong key controller');
  assert.equal(keys[0].type, type);
  assert.ok(Array.isArray(document.assertionMethod) && document.assertionMethod.includes(id), 'Key lacks assertion authority');
  return keys[0];
}

function verifySignature(jwk, input, signature) {
  assert.equal(signature.length, 64);
  assert.equal(jwk.kty, 'EC');
  const key = createPublicKey({ format: 'jwk', key: jwk });
  assert.ok(verify('sha256', input, { key, dsaEncoding: 'ieee-p1363' }, signature), 'Signature rejected');
}

function signedCredential(jwt, document, expected, kind, time) {
  const parts = jwt.split('.');
  assert.equal(parts.length, 3);
  const [encodedHeader, payload, signature] = parts;
  const kid = document.id + '#jose';
  assert.deepEqual(JSON.parse(base64url(encodedHeader)), { alg: 'ES256K', kid, typ: 'vc+jwt', cty: 'vc' });
  const key = method(document, kid, 'JsonWebKey').publicKeyJwk;
  assert.equal(key.crv, 'secp256k1');
  verifySignature(key, Buffer.from(encodedHeader + '.' + payload), base64url(signature));
  const vc = JSON.parse(base64url(payload));
  assert.deepEqual(expected, {
    credentialId: vc.id, sha256: hash(jwt).toString('hex'), issuer: document.id, mediaType: 'application/vc+jwt', keyId: kid,
  }, 'Unexpected delivery');
  const event = kind === 'DigitalTraceabilityEvent';
  assert.deepEqual(vc['@context'], event ? [vcContext, untpContext, epcisContext] : [vcContext, untpContext]);
  assert.deepEqual(vc.type, [kind, 'VerifiableCredential']);
  assert.equal(vc.issuer.id, document.id);
  assert.ok(inDate(vc, time), 'Credential outside its validity window');
  const scope = kind === 'DigitalProductPassport' ? vc.credentialSubject : vc;
  assert.equal(scope['urn:bsv:dpp:passport:revision'], 'r3');
  assert.equal(scope['urn:bsv:dpp:passport:network'], 'testnet');
  return vc;
}

// Exact VC v2 status-list shape below. All document nodes have IRIs, and the proof
// options contain just one blank node. Reject other shapes before producing N-Quads.
function statusProofInput({ id, issuer, validFrom, validUntil, credentialSubject, proof }) {
  const rdfType = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
  const dateTime = 'http://www.w3.org/2001/XMLSchema#dateTime';
  const sec = 'https://w3id.org/security#';
  const vc = 'https://www.w3.org/2018/credentials#';
  const status = 'https://www.w3.org/ns/credentials/status#';
  const digest = triples => hash(triples.map(([s, p, o]) => s + ' <' + p + '> ' + o + ' .\n').sort().join(''));
  const iri = value => '<' + value + '>';
  const literal = (value, type) => JSON.stringify(value) + '^^' + iri(type);
  const options = digest([
    ['_:c14n0', 'http://purl.org/dc/terms/created', literal(proof.created, dateTime)],
    ['_:c14n0', rdfType, iri(sec + 'DataIntegrityProof')],
    ['_:c14n0', sec + 'cryptosuite', literal(proof.cryptosuite, sec + 'cryptosuiteString')],
    ['_:c14n0', sec + 'proofPurpose', iri(sec + proof.proofPurpose)],
    ['_:c14n0', sec + 'verificationMethod', iri(proof.verificationMethod)],
  ]);
  const root = iri(id);
  const subject = iri(credentialSubject.id);
  const body = digest([
    [root, rdfType, iri(vc + 'VerifiableCredential')],
    [root, rdfType, iri(status + 'BitstringStatusListCredential')],
    [root, vc + 'credentialSubject', subject],
    [root, vc + 'issuer', iri(issuer)],
    [root, vc + 'validFrom', literal(validFrom, dateTime)],
    [root, vc + 'validUntil', literal(validUntil, dateTime)],
    [subject, rdfType, iri(status + 'BitstringStatusList')],
    [subject, status + 'encodedList', literal(credentialSubject.encodedList, sec + 'multibase')],
    [subject, status + 'statusPurpose', '"revocation"'],
  ]);
  return Buffer.concat([options, body]);
}

function listBits(text, document, id, time) {
  if (text == null) return undefined;
  const list = JSON.parse(text);
  assert.equal(JSON.stringify(list), text, 'Expected a compact status list');
  const { validFrom, validUntil, credentialSubject: { encodedList }, proof: { proofValue } } = list;
  const keyId = document.id + '#di';
  for (const date of [validFrom, validUntil]) assert.match(date, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/);
  assert.deepEqual(list, {
    '@context': [vcContext], type: ['VerifiableCredential', 'BitstringStatusListCredential'], id, issuer: document.id,
    validFrom, validUntil,
    credentialSubject: { id: id + '#list', type: 'BitstringStatusList', statusPurpose: 'revocation', encodedList },
    proof: { type: 'DataIntegrityProof', created: validFrom, verificationMethod: keyId,
      cryptosuite: 'ecdsa-rdfc-2019', proofPurpose: 'assertionMethod', proofValue },
  }, 'Unexpected status list or proof');
  assert.match(encodedList, /^u[A-Za-z0-9_-]+$/);
  const compressed = multibase(method(document, keyId, 'Multikey').publicKeyMultibase, 35);
  assert.equal(compressed.readUInt16BE(), 0x8024, 'Expected P-256 Multikey');
  const point = ECDH.convertKey(compressed.subarray(2), 'prime256v1');
  const key = {
    kty: 'EC', crv: 'P-256',
    x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url'),
  };
  verifySignature(key, statusProofInput(list), multibase(proofValue, 64));
  const lifetime = Date.parse(validUntil) - Date.parse(validFrom);
  assert.ok(lifetime > 0 && lifetime <= 86400000, 'Invalid status lifetime');
  if (!inDate(list, time)) return undefined;
  const bits = gunzipSync(base64url(encodedList.slice(1)), { maxOutputLength: 16384 });
  assert.equal(bits.length, 16384);
  return bits;
}

function status(vc, url, bits) {
  const entry = vc.credentialStatus;
  const index = entry.statusListIndex;
  assert.deepEqual(entry, { id: url + '#' + index, type: 'BitstringStatusListEntry', statusPurpose: 'revocation',
    statusListIndex: index, statusListCredential: url }, 'Wrong status list binding');
  assert.match(index, /^(0|[1-9][0-9]*)$/);
  assert.ok(Number(index) < 131072, 'Invalid status index');
  if (!bits) return 'unknown';
  return bits[index >> 3] & (0x80 >> (index % 8)) ? 'revoked' : 'active';
}

function supportedClaims(passport, certificate) {
  const product = passport.credentialSubject;
  const attestation = certificate.credentialSubject;
  assert.equal(product.id, productId);
  assert.equal(attestation.id, 'https://assessor.example/attestations/1');
  assert.equal(attestation.issuedToParty.id, passport.issuer.id);
  assert.notEqual(certificate.issuer.id, passport.issuer.id);
  assert.equal(attestation.assessorLevel, 'third-party');
  const claims = product.performanceClaim;
  assert.deepEqual(claims.map(c => c.id).sort(), ['https://issuer.example/claims/1', 'https://issuer.example/claims/1b']);
  return claims.filter(c => c.evidence.some(e => e.linkURL === certificate.id) &&
    c.referenceCriteria.length && c.claimedPerformance.length &&
    attestation.conformityAssessment.some(a =>
      a.assessedProduct.some(p => p.product.id === product.id) &&
      isDeepStrictEqual(a.assessmentCriteria, c.referenceCriteria) &&
      isDeepStrictEqual(a.assessedPerformance, c.claimedPerformance)
    )).length;
}

// The caller supplies reviewed public DID documents and approved delivery digests independently.
export function verifyLinked(files, { issuer, assessor, downloads }, time = Date.parse(evaluationTime)) {
  assert.equal(issuer.id, 'did:web:issuer.example');
  assert.match(assessor.id, /^did:webvh:[A-Za-z0-9]+:assessor\.example$/);
  const passport = signedCredential(files['passport.jwt'], issuer, downloads.passport, 'DigitalProductPassport', time);
  const certificate = signedCredential(files['certificate.jwt'], assessor, downloads.certificate, 'DigitalConformityCredential', time);
  const event = signedCredential(files['event.jwt'], issuer, downloads.event, 'DigitalTraceabilityEvent', time);
  assert.notEqual(passport.credentialStatus.statusListIndex, event.credentialStatus.statusListIndex);
  assert.equal(event.credentialSubject.length, 1);
  assert.equal(event.credentialSubject[0].eventID, 'https://issuer.example/events/1');
  assert.deepEqual(event.credentialSubject[0].epcList, [productId]);
  const linked = supportedClaims(passport, certificate);
  const issuerUrl = 'https://issuer.example/status/passports';
  const assessorUrl = 'https://assessor.example/status/passports';
  const snapshots = {};
  for (const stage of ['active', 'revoked']) {
    const manufacturer = listBits(files['issuer-' + stage + '.json'], issuer, issuerUrl, time);
    const lab = listBits(files['assessor-' + stage + '.json'], assessor, assessorUrl, time);
    const current = {
      passport: status(passport, issuerUrl, manufacturer),
      assessment: status(certificate, assessorUrl, lab),
      event: status(event, issuerUrl, manufacturer),
    };
    snapshots[stage] = { ...current, supportedClaims: current.passport === 'active' && current.assessment === 'active' ? linked : 0 };
  }
  return snapshots;
}

// Only these public files can enter the portable replay. Pin the ordered archive before
// reading the recorded DID snapshots and manifest as the test operator's trusted inputs.
export const linkedFiles = [
  'assessor-active.json', 'assessor-revoked.json', 'assessor.jsonl', 'certificate.jwt', 'downloads.json',
  'event.jwt', 'issuer-active.json', 'issuer-revoked.json', 'issuer.json', 'passport.jwt',
];

function checkControls(files, trust) {
  const [header, payload, signature] = files['passport.jwt'].split('.');
  const altered = JSON.parse(base64url(payload));
  altered.credentialSubject.name = 'Altered product';
  const jwt = [header, Buffer.from(JSON.stringify(altered)).toString('base64url'), signature].join('.');
  assert.throws(() => verifyLinked({ ...files, 'passport.jwt': jwt }, trust), /Signature rejected/);

  const list = JSON.parse(files['issuer-active.json']);
  list.credentialSubject.encodedList = JSON.parse(files['issuer-revoked.json']).credentialSubject.encodedList;
  assert.throws(() => verifyLinked({ ...files, 'issuer-active.json': JSON.stringify(list) }, trust), /Signature rejected/);
  assert.throws(() => verifyLinked({ ...files, 'issuer-active.json': files['assessor-active.json'] }, trust), /Unexpected status list/);

  const missing = verifyLinked({ ...files, 'assessor-active.json': undefined }, trust);
  assert.deepEqual(missing.active, { passport: 'active', assessment: 'unknown', event: 'active', supportedClaims: 0 });
  const expired = verifyLinked(files, trust, Date.parse('2026-12-02T12:15:00Z'));
  for (const stage of Object.values(expired)) {
    assert.deepEqual(stage, { passport: 'unknown', assessment: 'unknown', event: 'unknown', supportedClaims: 0 });
  }

  const passport = JSON.parse(base64url(payload));
  const certificate = JSON.parse(base64url(files['certificate.jwt'].split('.')[1]));
  certificate.credentialSubject.conformityAssessment[0].assessedPerformance[0].measure.value = 3;
  assert.equal(supportedClaims(passport, certificate), 1);
}

export function replayRecorded(files) {
  const archiveSha256 = hash(JSON.stringify(files)).toString('hex');
  assert.equal(archiveSha256, '64962c9b875e6edbfaa5391214ae2c65a2c9266b2ddf0a5cae02f42bd3c7ed55', 'Changed replay archive');
  const trust = {
    issuer: JSON.parse(files['issuer.json']),
    assessor: JSON.parse(files['assessor.jsonl']).state,
    downloads: JSON.parse(files['downloads.json']),
  };
  const snapshots = verifyLinked(files, trust);
  assert.deepEqual(snapshots, {
    active: { passport: 'active', assessment: 'active', event: 'active', supportedClaims: 2 },
    revoked: { passport: 'active', assessment: 'revoked', event: 'revoked', supportedClaims: 0 },
  });
  checkControls(files, trust);
  return { version: '0.8.0', productId, revision: 'r3', evaluationTime, archiveSha256, snapshots };
}

export function printRecorded(files, args = process.argv.slice(2)) {
  assert.ok(args.every(arg => arg === '--json'), 'This replay only accepts --json and checks the recorded example');
  const report = replayRecorded(files);
  if (args.includes('--json')) return console.log(JSON.stringify(report, null, 2));
  console.log('Historical UNTP ' + report.version + ' replay at ' + report.evaluationTime);
  console.log('Verified three JWT signatures and four signed status lists with pinned public DID documents.');
  console.table(report.snapshots);
  console.log('Rejected tampering, a misdirected list and a conflicting measurement. Missing or expired lists gave unknown status.');
}
