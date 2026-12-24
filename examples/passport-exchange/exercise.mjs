import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { consume, generate } from './consumer.mjs';
import { provision } from './provision.mjs';
import { evaluationTime, passports, policy, production, issuedAt, testKeys } from './fixture.mjs';
import { DatabaseSync } from 'node:sqlite';
import { loadPassportExchange, loadUntpExchange } from '@bsv/dpp-credentials/exchange';

const { SqlitePassportStore } = await loadPassportExchange();
const { exportUntp, importUntp } = await loadUntpExchange();

const inputs = await provision(process.argv[2]);
const { artefacts } = inputs;
const fixed = await consume('fixtures', inputs);
assert.deepEqual(fixed, JSON.parse(readFileSync('fixtures/results.json')));
mkdirSync('fresh');
await generate('fresh', inputs);
const live = await consume('fresh', inputs);
const findings = results => results.map(({ sha256, ...checks }) => checks);
assert.deepEqual(findings(live), findings(fixed));

const did = JSON.parse(readFileSync('fixtures/issuer.json'));
const jwt = readFileSync('fixtures/r1.jwt');
const expected = passports[0];
const reader = { ...policy(did), evaluationTime, expected, readStatusList: async () => readFileSync('fixtures/active.json') };
const [header, body, signature] = jwt.toString().split('.');
const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
const parsed = JSON.parse(Buffer.from(body, 'base64url'));
const altered = Buffer.from([header, encode({ ...parsed, name: 'Edited' }), signature].join('.'));
const otherAlg = Buffer.from([encode({ ...JSON.parse(Buffer.from(header, 'base64url')), alg: 'ES256' }), body, signature].join('.'));
const failures = [
  ['proof', 'invalid', {}, altered],
  ['proof', 'unsupported', {}, otherAlg],
  ['parse', 'invalid', {}, Buffer.concat([jwt, Buffer.from('\n')])],
  ['subjectBinding', 'invalid', { expected: { ...expected, passportId: expected.passportId + '2' } }],
  ['revisionBinding', 'invalid', { expected: passports[1] }],
  ['authority', 'invalid', { network: 'mainnet' }],
  ['authority', 'invalid', { authorise: async () => undefined }],
  ['issuerBinding', 'invalid', policy({ ...did, assertionMethod: [reader.statusKeyId] })],
  ['temporal', 'invalid', { evaluationTime: '2028-01-01T00:00:00Z' }],
  ['status', 'indeterminate', { readStatusList: async () => undefined }],
  ['status', 'indeterminate', { maxAgeMs: 60000 }],
];
for (const [name, outcome, overrides, bytes = jwt] of failures) {
  const report = await importUntp({ ...reader, ...overrides }, bytes, artefacts);
  assert.equal(report.checks[name].outcome, outcome, name);
  assert.equal(report.projection, undefined);
  if (name === 'status') assert.equal(report.status, 'unknown');
}
const keys = await testKeys();
const store = new SqlitePassportStore(new DatabaseSync(':memory:'));
const issuer = { ...policy(keys.did), statusSigner: keys.di, store };
try {
  for (const key of ['schema', 'context']) {
    for (const bytes of [undefined, Buffer.from('altered')]) {
      const bad = { ...artefacts, [key]: bytes };
      const report = await importUntp(reader, jwt, bad);
      const check = report.checks[key === 'context' ? 'contexts' : 'schema'];
      assert.equal(check.outcome, bytes ? 'invalid' : 'indeterminate');
      assert.equal(report.checks.proof.outcome, 'verified');
      assert.equal(report.projection, undefined);
      await assert.rejects(exportUntp(issuer, expected, { production, signer: keys.jose, validFrom: issuedAt, artefacts: bad }), /required|mismatch/);
    }
  }
  const privateInput = { ...expected, owner: 'private', lot: 'private', registration: 'private' };
  const extra = { ...production, facility: { ...production.facility, restricted: 'private' } };
  const issued = await exportUntp(issuer, privateInput, { production: extra, signer: keys.jose, validFrom: issuedAt, artefacts });
  assert.ok(!Buffer.from(Buffer.from(issued.bytes).toString().split('.')[1], 'base64url').includes('private'));
} finally { store.close(); }

console.table(findings(fixed));
console.log('Recorded and fresh credentials passed the same checks. Tampering and invalid inputs were rejected.');
console.log('0.7.0 requires a numeric index. 0.8.0 accepted the W3C string. ES256K passed the VCKit verifier function and jose 5.8.0. jose 6.3.1 refused the key.');
