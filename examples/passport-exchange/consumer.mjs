import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadPassportExchange, loadUntpExchange } from '@bsv/dpp-credentials/exchange';
import { independentUntpTools } from './tooling.mjs';
import { production, testKeys, policy, passports, issuedAt, evaluationTime, revokedAt, validUntil } from './fixture.mjs';
import { independentW3c } from './independent.mjs';

const { SqlitePassportStore, issuePassport, readPassport, readStatusList, revokePassport, verifyPassport } = await loadPassportExchange();
const { exportUntp, importUntp } = await loadUntpExchange();

export async function generate(dir, { artefacts }) {
  const keys = await testKeys();
  const store = new SqlitePassportStore(new DatabaseSync(':memory:'));
  const config = { ...policy(keys.did), statusSigner: keys.di, store };
  const save = (name, data) => writeFileSync(join(dir, name), data);
  try {
    save('issuer.json', JSON.stringify(keys.did, null, 2) + '\n');
    const w3c = [], untp = [];
    for (const passport of passports) {
      const options = { signer: keys.di, validFrom: issuedAt, validUntil };
      const result = await issuePassport(config, passport, options);
      save(passport.revision + '.vc.json', result.bytes);
      w3c.push(result);
      const optionsJwt = { ...options, signer: keys.jose, production, artefacts };
      const exported = await exportUntp(config, passport, optionsJwt);
      assert.deepEqual((await exportUntp(config, passport, optionsJwt)).bytes, exported.bytes);
      save(passport.revision + '.jwt', exported.bytes);
      untp.push(exported);
    }
    const before = await readStatusList(config);
    save('active.json', before.bytes);
    assert.equal(new Set([...w3c, ...untp].map(item => item.statusListIndex)).size, 4);
    const firstRevocation = await revokePassport(config, w3c[0], revokedAt);
    const reader = { ...policy(keys.did), expected: passports[0], evaluationTime, readStatusList: async () => firstRevocation.bytes };
    assert.equal((await verifyPassport(reader, w3c[0].bytes)).status, 'revoked');
    assert.equal((await importUntp(reader, untp[0].bytes, artefacts)).status, 'active');
    const after = await revokePassport(config, untp[0], revokedAt);
    save('revoked.json', after.bytes);
    for (const result of [...w3c, ...untp]) {
      const saved = await readPassport(config, result.profile, result);
      assert.deepEqual(saved, result);
    }
  } finally { store.close(); }
}

export async function consume(dir, { artefacts, files }) {
  const independentUntp = await independentUntpTools(files);
  const read = name => readFileSync(join(dir, name));
  const did = JSON.parse(read('issuer.json'));
  const config = policy(did);
  const results = [];
  for (const expected of passports) {
    const original = read(expected.revision + '.vc.json');
    for (const stage of ['active', 'revoked']) {
      const statusList = read(stage + '.json');
      const wanted = expected.revision === 'r1' ? stage : 'active';
      const reader = {
        ...config, expected, evaluationTime, readStatusList: async () => statusList,
        nativeHistory: { currentRevision: 'r2', retired: false },
      };
      const result = await verifyPassport(reader, original);
      assert.equal(result.status, wanted);
      for (const [name, check] of Object.entries(result.checks)) {
        if (name !== 'status') assert.equal(check.outcome, 'verified', JSON.stringify(check.issues));
      }
      const independent = await independentW3c(original, JSON.parse(statusList), config.documentLoader, evaluationTime);
      assert.deepEqual(independent, { proof: true, status: wanted });
      const tampered = Buffer.from(original.toString().replace('Demonstration', 'Changed'));
      assert.equal((await independentW3c(tampered, JSON.parse(statusList), config.documentLoader, evaluationTime)).proof, false);
      results.push({ revision: expected.revision, stage, format: 'W3C', ...independent, sha256: result.digest });

      const jwt = read(expected.revision + '.jwt');
      const external = await independentUntp(jwt, did, config.documentLoader, JSON.parse(statusList), evaluationTime);
      assert.equal(external.status, wanted);
      const imported = await importUntp(reader, jwt, artefacts);
      assert.ok(jwt.equals(imported.bytes));
      assert.equal(imported.status, wanted);
      assert.equal(imported.passportId, expected.passportId);
      assert.equal(imported.revision, expected.revision);
      assert.equal(imported.issuer, did.id);
      for (const [name, check] of Object.entries(imported.checks)) {
        if (name !== 'status') assert.equal(check.outcome, 'verified', JSON.stringify(check.issues));
      }
      if (wanted === 'active') assert.deepEqual(imported.projection, { passport: expected, production });
      else assert.equal(imported.projection, undefined);
      results.push({ revision: expected.revision, stage, format: 'UNTP', ...external, sha256: imported.sha256 });
    }
  }
  return results;
}
