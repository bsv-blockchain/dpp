// Must also run before npm ci. Exercise the original wire bytes and the one-file distribution.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { linkedFiles, replayRecorded, verifyLinked } from './offline-verifier.mjs';

const source = path => new URL(path, import.meta.url);
const original = Object.fromEntries(linkedFiles.map(name => [name, readFileSync(source('fixtures/linked/' + name), 'utf8')]));
const expected = JSON.parse(readFileSync(source('fixtures/offline-results.json')));
const trust = () => ({
  issuer: JSON.parse(original['issuer.json']),
  assessor: JSON.parse(original['assessor.jsonl']).state,
  downloads: JSON.parse(original['downloads.json']),
});

test('builds with just the two modules and public inputs, then replays with read access only to the single file', t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'untp-replay-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'fixtures/linked'), { recursive: true });
  const inputs = ['offline.mjs', 'offline-verifier.mjs', ...linkedFiles.map(name => 'fixtures/linked/' + name)];
  for (const path of inputs) copyFileSync(source(path), join(dir, path));
  const options = { cwd: dir, env: { HOME: dir }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };
  const build = () => execFileSync(process.execPath, ['--permission', '--allow-fs-read=' + dir,
    '--allow-fs-write=' + dir, 'offline.mjs', '--standalone', '--json'], options);
  assert.deepEqual(JSON.parse(build()), expected);
  const portable = join(dir, 'dist/untp-offline.mjs');
  const first = readFileSync(portable);
  build();
  assert.deepEqual(readFileSync(portable), first);
  for (const path of ['fixtures', 'offline.mjs', 'offline-verifier.mjs']) rmSync(join(dir, path), { recursive: true });
  const args = ['--permission', '--allow-fs-read=' + portable, portable];
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, [...args, '--json'], options)), expected);
  const unexpected = spawnSync(process.execPath, [...args, 'another-passport.jwt'], options);
  assert.equal(unexpected.status, 1);
  assert.match(unexpected.stderr, /only accepts --json/);
});

test('pins all ten archived inputs, including the DID snapshots and operator receipts', () => {
  assert.equal(linkedFiles.length, 10);
  assert.deepEqual(replayRecorded(original), expected);
  for (const name of linkedFiles) {
    assert.throws(() => replayRecorded({ ...original, [name]: original[name] + ' ' }), /Changed replay archive/);
  }
});

test('requires a unique issuer-controlled assertion key for each role', () => {
  for (const who of ['issuer', 'assessor']) {
    for (const fragment of ['#di', '#jose']) {
      const inputs = trust();
      const doc = inputs[who];
      doc.assertionMethod = doc.assertionMethod.filter(id => !id.endsWith(fragment));
      assert.throws(() => verifyLinked(original, inputs), /lacks assertion authority/);
    }
  }
  const { issuer } = trust();
  issuer.verificationMethod[0].controller = 'did:web:another.example';
  assert.throws(() => verifyLinked(original, { ...trust(), issuer }), /Wrong key controller/);
  issuer.verificationMethod.push(issuer.verificationMethod[0]);
  assert.throws(() => verifyLinked(original, { ...trust(), issuer }), /ambiguous key/);
});

test('checks every JWT signature and the proof carried by each original status list', () => {
  for (const name of ['passport.jwt', 'certificate.jwt', 'event.jwt']) {
    const parts = original[name].split('.');
    const signature = Buffer.from(parts[2], 'base64url');
    signature[0] ^= 1;
    parts[2] = signature.toString('base64url');
    assert.throws(() => verifyLinked({ ...original, [name]: parts.join('.') }, trust()), /Signature rejected/);
  }
  for (const role of ['issuer', 'assessor']) {
    for (const phase of ['active', 'revoked']) {
      const name = role + '-' + phase + '.json';
      const other = role + '-' + (phase === 'active' ? 'revoked' : 'active') + '.json';
      const list = JSON.parse(original[name]);
      list.proof.proofValue = JSON.parse(original[other]).proof.proofValue;
      assert.throws(() => verifyLinked({ ...original, [name]: JSON.stringify(list) }, trust()), /Signature rejected/);
    }
  }
});

test('rejects unsupported status fields and separates evidence revocation from event revocation', () => {
  const list = JSON.parse(original['issuer-active.json']);
  list.credentialSubject.statusSize = 2;
  const run = change => verifyLinked({ ...original, ...change }, trust()).active;
  assert.throws(() => run({ 'issuer-active.json': JSON.stringify(list) }), /Unexpected status list/);
  assert.deepEqual(run({ 'issuer-active.json': original['issuer-revoked.json'] }),
    { passport: 'active', assessment: 'active', event: 'revoked', supportedClaims: 2 });
  assert.deepEqual(run({ 'assessor-active.json': original['assessor-revoked.json'] }),
    { passport: 'active', assessment: 'revoked', event: 'active', supportedClaims: 0 });
  assert.deepEqual(run({ 'issuer-active.json': undefined }),
    { passport: 'unknown', assessment: 'active', event: 'unknown', supportedClaims: 0 });
});

// The replacement test key is generated in memory, used for two signatures and discarded.
test('requires both operator approval and matching evidence even after a new issuer key signs the passport', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
  const files = { ...original };
  const inputs = trust();
  const issuerKey = inputs.issuer.verificationMethod.find(method => method.id.endsWith('#jose'));
  issuerKey.publicKeyJwk = publicKey.export({ format: 'jwk' });
  for (const role of ['passport', 'event']) {
    const [header, payload] = original[role + '.jwt'].split('.');
    const document = JSON.parse(Buffer.from(payload, 'base64url'));
    if (role === 'passport') document.credentialSubject.performanceClaim[0].claimedPerformance[0].measure.value = 3;
    const data = header + '.' + Buffer.from(JSON.stringify(document)).toString('base64url');
    const signature = sign('sha256', Buffer.from(data), { key: privateKey, dsaEncoding: 'ieee-p1363' });
    files[role + '.jwt'] = data + '.' + signature.toString('base64url');
  }
  assert.throws(() => verifyLinked(files, inputs), /Unexpected delivery/);
  for (const role of ['passport', 'event']) {
    inputs.downloads[role].sha256 = createHash('sha256').update(files[role + '.jwt']).digest('hex');
  }
  assert.deepEqual(verifyLinked(files, inputs).active,
    { passport: 'active', assessment: 'active', event: 'active', supportedClaims: 1 });
});
