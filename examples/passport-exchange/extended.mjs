// Exercise signed, independently revocable credentials and the complete unsigned UNTP sample corpus.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { createExternalDocumentLoader, loadPassportExchange, loadUntpExchange, MULTIKEY_V1_CONTEXT, VC_V2_CONTEXT } from '@bsv/dpp-credentials/exchange';
import { issuedAt, evaluationTime, revokedAt, validUntil, issuer, passports, production, testKeys, scope } from './fixture.mjs';
import { exchange, history, resolveLog } from './peer.mjs';
import { linkedFiles, replayRecorded, verifyLinked } from './offline-verifier.mjs';
import { pins, provision } from './provision.mjs';

const [cache, output, suite] = process.argv.slice(2);
const { artefacts, files, pilot } = await provision(cache);
const { SqlitePassportStore, readPassport, readStatusList, revokePassport } = await loadPassportExchange();
const untp = await loadUntpExchange();
const { DPP, DCC, DTE, DCC_PROFILE, DTE_PROFILE, UNTP_PROFILE, inspectUntpDocument, verifyUntpCredential, verifyClaimEvidence } = untp;
const product = { ...passports[0], revision: 'r3' };
const assessor = 'did:web:assessor.example';
const attestationId = 'https://assessor.example/attestations/1';
const eventId = 'https://issuer.example/events/1';
const party = { id: issuer, name: production.issuerName };
const topic = { id: 'https://issuer.example/topics/mass', name: 'Product mass' };
const criterion = { id: 'https://issuer.example/criteria/1', name: 'Mass at dispatch', criteriaType: 'published-standard', conformityTopic: [topic] };
const metric = { id: 'https://issuer.example/metrics/1', name: 'Measured mass' };
const result = { metric, measure: { value: 2, unit: 'KGM', lowerTolerance: 0.02, upperTolerance: 0.02 }, score: { code: 'A', rank: 1 }, determination: 'pass' };
const grade = { metric: { id: 'https://issuer.example/metrics/2', name: 'Inspection grade' }, score: { code: 'A', rank: 1 } };
const gradeCriterion = { ...criterion, id: 'https://issuer.example/criteria/2', name: 'Mass grade' };
const claimId = 'https://issuer.example/claims/1';
const build = {
  id: 'https://software.example/builds/1', name: 'Example build', version: '1',
  vendor: { id: 'did:web:software.example', name: 'Example vendor' },
};
const changedBuild = { ...build, id: 'https://software.example/builds/2', version: '2' };
const save = (folder, name, data) => writeFileSync(join(output, folder, name), data);
for (const name of ['main', 'samples', 'legacy', 'recorded']) {
  mkdirSync(join(output, name), { recursive: true });
  const { document } = await createExternalDocumentLoader(new Map())(VC_V2_CONTEXT);
  save(name, 'vc.context.jsonld', JSON.stringify(document));
  save(name, 'trusted-dids.txt', JSON.stringify([issuer, assessor]));
}
function verified(checks) {
  for (const [name, check] of Object.entries(checks)) assert.equal(check.outcome, 'verified', name + ' ' + JSON.stringify(check.issues));
}
const counts = { [DPP]: 0, [DCC]: 0, [DTE]: 0 };
for (const name of Object.keys(pins.samples)) {
  const sample = await inspectUntpDocument(files[name], artefacts);
  verified(sample.checks);
  assert.equal(sample.version, '0.8.0');
  assert.equal(sample.accepted, undefined);
  counts[sample.kind]++;
  save('samples', name, files[name]);
}
assert.deepEqual(counts, { [DPP]: 3, [DCC]: 1, [DTE]: 20 });
console.log('Unsigned UNTP samples validated', counts);

async function operator(did, grants) {
  const keys = await testKeys(did);
  const audited = did.includes('{SCID}') ? await history(keys.did, did.split(':').at(-1)) : undefined;
  if (audited) {
    keys.did = audited.document;
    did = keys.did.id;
    keys.jose.id = did + '#jose';
    keys.di = { id: did + '#di', algorithm: 'P-256', sign: keys.di.sign.bind(keys.di) };
  }
  const documents = new Map([[did, keys.did]]);
  for (const key of keys.did.verificationMethod) documents.set(key.id, { '@context': MULTIKEY_V1_CONTEXT, ...key });
  const store = new SqlitePassportStore(new DatabaseSync(':memory:'));
  const statusListUrl = 'https://' + did.split(':').at(-1) + '/status/passports';
  const statusKeyId = keys.di.id;
  const config = {
    ...scope, issuer: did, statusListUrl, statusKeyId, documentLoader: createExternalDocumentLoader(documents),
    store, statusSigner: keys.di, requireHistory: !!audited, resolveHistory: audited?.resolveHistory,
    async authorise(q) {
      if (q.network !== scope.network || q.issuer !== did || q.statusListUrl !== statusListUrl ||
          q.nativeIssuer !== scope.nativeIssuer || q.statusKeyId !== statusKeyId) return;
      if (q.operation === 'publish' ? q.keyId !== statusKeyId :
        q.keyId !== keys.jose.id || q.passportId !== product.passportId || q.revision !== product.revision ||
        !grants.some(([profile, id]) => q.profile === profile && q.evidenceId === id)) return;
      return { ...q, evidenceRef: 'urn:example:operator:' + did };
    },
  };
  config.registeredSoftware = { ...build, vendor: { ...build.vendor, privateNote: 'must stay private' } };
  return { keys, config, log: audited?.log, options: { signer: keys.jose, validFrom: issuedAt, validUntil, artefacts } };
}

// Exercise the public GET contract in memory. Route only to known exact downloads and check them separately.
function discover(downloads) {
  const api = JSON.parse(files['0.8.0.idr-api.json']);
  const route = api.paths['/{namespace}/{identifierKeyType}/{identifierKey}/{secondaryIdentifiersPath}'].get;
  const ajv = addFormats(new Ajv({ strict: false }));
  const schema = ajv.compile(JSON.parse(files['0.8.0.linkset.json']));
  const published = downloads.map(([name, download]) => ({ href: 'https://archive.example/r3/' + name + '.jwt', download }));
  const get = (query, accept) => {
    const result = untp.resolveUntpLinks(product, published, { url: product.passportId + query, accept });
    assert.ok(route.responses[result.status]);
    return result;
  };
  const full = get('', 'application/linkset+json');
  assert.equal(full.status, 200);
  assert.deepEqual(get('?linkType=linkset'), full);
  assert.deepEqual(get('?linkType=dpp', 'application/linkset+json'), full);
  assert.ok(ajv.validate(route.responses[200].content[full.contentType].schema, full.body));
  assert.ok(schema(full.body), JSON.stringify(schema.errors));
  assert.deepEqual(full.body, JSON.parse(readFileSync(new URL('fixtures/discovery.json', import.meta.url))));
  assert.equal(get('').location, published[0].href);
  assert.equal(get('?linkType=unknown').status, 404);
  assert.equal(get('?linkType=dpp&linkType=dpp').status, 400);
  const routes = new Map(published.map(link => [link.href, link.download]));
  return published.map(({ href, download }) => {
    const relation = untp.UNTP_RELATIONS[download.profile];
    const selected = get('?linkType=' + encodeURIComponent(relation));
    assert.equal(selected.status, 302);
    assert.equal(selected.location, href);
    assert.equal(full.body.linkset[0][relation][0].href, href);
    return routes.get(selected.location);
  });
}

function input(operator, item, kind, id) {
  const { config, keys } = operator;
  const reader = {
    issuer: config.issuer, requireHistory: config.requireHistory, resolveHistory: config.resolveHistory, evaluationTime, documentLoader: config.documentLoader,
    expected: { kind, version: '0.8.0', subjectIds: [id], productId: product.passportId },
    async authorise(q) {
      if (q.issuer === config.issuer && q.keyId === keys.jose.id && q.kind === kind && q.subjectIds[0] === id &&
          q.credentialId === item.credentialId && q.sha256 === item.sha256) return { sha256: q.sha256, evidenceRef: 'urn:example:review:1' };
    },
    statusLists: [{ url: config.statusListUrl, keyId: config.statusKeyId, read: async () => (await readStatusList(config)).bytes }],
  };
  return { reader, bytes: item.bytes };
}

const manufacturer = await operator(issuer, [[UNTP_PROFILE], [DTE_PROFILE, eventId], [DTE_PROFILE, eventId + 'b']]);
const lab = await operator('did:webvh:{SCID}:assessor.example', [[DCC_PROFILE, attestationId]]);
save('main', 'trusted-dids.txt', JSON.stringify([issuer, lab.config.issuer]));
try {
  const assessment = {
    ...lab.options, id: attestationId, name: 'Independent mass test', issuerName: 'Synthetic assessment laboratory',
    assessorLevel: 'third-party', assessmentLevel: 'unspecified', evidenceSelection: 'cab-controlled', attestationType: 'testing',
    issuedToParty: party, assessments: [{ id: attestationId + '/1', name: 'Weighing', assessmentDate: '2026-11-30',
      assessmentCriteria: [criterion], assessedPerformance: [result] },
    { id: attestationId + '/2', name: 'Grading', assessmentDate: '2026-11-30',
      assessmentCriteria: [gradeCriterion], assessedPerformance: [grade] }],
  };
  await assert.rejects(untp.exportConformityCredential(manufacturer.config, product, { ...assessment, ...manufacturer.options }), /grant/);
  await assert.rejects(untp.exportConformityCredential({ ...lab.config, resolveHistory: undefined }, product, assessment), /history/);
  const certificate = await untp.exportConformityCredential(lab.config, product, assessment);
  const claim = {
    id: claimId, name: 'Mass declaration', claimDate: '2026-12-01', referenceCriteria: [criterion],
    referenceStandard: [{ id: 'https://issuer.example/standards/1', name: 'Example method' }],
    referenceRegulation: [{ id: 'https://issuer.example/rules/1', name: 'Example rule' }],
    claimedPerformance: [result], evidence: [{ linkURL: certificate.credentialId, linkName: assessment.name }],
  };
  const facts = { ...production, modelNumber: '09520123456788', dimensions: {
    weight: result.measure, length: { value: 5, unit: 'CMT' }, width: { value: 5, unit: 'CMT' },
    height: { value: 8, unit: 'CMT' }, volume: { value: 200, unit: 'CMQ' },
  }, performanceClaim: [
    { ...claim, privateNote: 'must stay private' },
    { ...claim, id: claimId + 'b', name: 'Grade', referenceCriteria: [gradeCriterion], claimedPerformance: [grade] },
  ] };
  const passport = await untp.exportUntp(manufacturer.config, product, { ...manufacturer.options, production: facts });
  const eventOptions = { ...manufacturer.options, id: eventId, name: 'Inspection', issuerName: party.name,
    eventTime: '2026-12-01T11:00:00Z', eventTimeZoneOffset: '+00:00', action: 'OBSERVE', bizStep: 'inspecting',
    disposition: 'active', readPoint: production.facility.id };
  const event = await untp.exportTraceabilityEvent(manufacturer.config, product, eventOptions);
  const next = await untp.exportTraceabilityEvent(manufacturer.config, product, { ...eventOptions, id: eventId + 'b' });
  assert.deepEqual(await untp.exportTraceabilityEvent(manufacturer.config, product, eventOptions), event);
  assert.notEqual(next.credentialId, event.credentialId);
  assert.notEqual(next.statusListIndex, event.statusListIndex);
  await assert.rejects(untp.exportTraceabilityEvent(manufacturer.config, product, { ...eventOptions, name: 'Edited' }), /Conflicting/);
  for (const [issue, config, options] of [
    [untp.exportUntp, manufacturer.config, { ...manufacturer.options, production: facts }],
    [untp.exportConformityCredential, lab.config, assessment],
    [untp.exportTraceabilityEvent, manufacturer.config, eventOptions],
  ]) {
    await assert.rejects(issue(config, product, { ...options, issuingSoftware: changedBuild }), /Conflicting registered software/);
  }
  const [presented, assessed, observed] = discover([['passport', passport], ['certificate', certificate], ['event', event]]);
  const dpp = input(manufacturer, presented, DPP, product.passportId);
  const dcc = input(lab, assessed, DCC, attestationId);
  const dte = input(manufacturer, observed, DTE, eventId);
  const check = ({ reader, bytes }) => verifyUntpCredential(reader, bytes, artefacts);
  for (const record of [dpp, dcc, dte]) {
    const current = await check(record);
    verified(current.checks);
    assert.equal(current.accepted, true);
    assert.equal(current.status, 'active');
    const wrong = { ...record.reader, expected: { ...record.reader.expected, productId: 'urn:example:unrelated' } };
    const mismatch = await check({ ...record, reader: wrong });
    assert.equal(mismatch.checks.subjectBinding.outcome, 'invalid');
    assert.equal(mismatch.accepted, false);
    assert.equal(current.projection, undefined);
    assert.deepEqual(current.decoded.issuingSoftware, build);
    const withSoftware = issuingSoftware => check({ ...record, reader: {
      ...record.reader, expected: { ...record.reader.expected, issuingSoftware },
    } });
    assert.equal((await withSoftware(build)).accepted, true);
    const wrongSoftware = await withSoftware(changedBuild);
    assert.equal(wrongSoftware.accepted, false);
    assert.equal(wrongSoftware.checks.softwareBinding.outcome, 'invalid');
    assert.ok(!JSON.stringify(current.decoded).includes('must stay private'));
    save('main', current.kind + '.json', JSON.stringify(current.decoded, null, 2));
  }
  save('', 'discovery.report', JSON.stringify({
    version: '0.8.0', productId: product.passportId, revision: product.revision, transport: 'in-memory',
    schemaSha256: pins.files['0.8.0.linkset.json'].sha256, apiSha256: pins.files['0.8.0.idr-api.json'].sha256,
    syntheticBuild: build, resolvedAndVerified: [DPP, DCC, DTE], rejectedConflictingBuild: [DPP, DCC, DTE],
  }, null, 2) + '\n');
  console.log('IDR linkset and registered software policy checked on the signed passport, assessment and event');
  const mapped = await untp.importUntp({ ...manufacturer.config, expected: product, evaluationTime,
    readStatusList: dpp.reader.statusLists[0].read }, dpp.bytes, artefacts);
  verified(mapped.checks);
  assert.equal(mapped.projection.production.performanceClaim.length, 2);
  assert.equal((await verifyClaimEvidence(dpp, dcc, claimId, artefacts)).outcome, 'verified');
  assert.equal((await verifyClaimEvidence(dpp, dcc, claimId + 'b', artefacts)).outcome, 'verified');
  // A verifier can trust both signatures and still find that the measurements disagree.
  const edited = structuredClone(mapped.decoded);
  edited.credentialSubject.performanceClaim[0].claimedPerformance[0].measure.value = 3;
  const header = Buffer.from(passport.bytes).toString().split('.')[0];
  const data = Buffer.from(header + '.' + Buffer.from(JSON.stringify(edited)).toString('base64url'));
  const signature = await manufacturer.keys.jose.sign({ data });
  const bytes = Buffer.from(data + '.' + signature.toString('base64url'));
  const conflicting = input(manufacturer, { ...passport, bytes, sha256: createHash('sha256').update(bytes).digest('hex') }, DPP, product.passportId);
  assert.equal((await verifyClaimEvidence(conflicting, dcc, claimId, artefacts)).issues[0].code, 'assessment_mismatch');
  assert.equal((await verifyClaimEvidence(dpp, dcc, 'absent', artefacts)).outcome, 'invalid');
  // Only the public deliveries are saved. No signers, authority records or private keys leave the process.
  mkdirSync(join(output, 'linked'), { recursive: true });
  const records = { passport, certificate, event };
  const manifest = {};
  for (const [name, item] of Object.entries(records)) {
    const { bytes, credentialId, sha256, issuer, mediaType, keyId } = item;
    save('linked', name + '.jwt', bytes);
    manifest[name] = { credentialId, sha256, issuer, mediaType, keyId };
  }
  save('linked', 'downloads.json', JSON.stringify(manifest, null, 2) + '\n');
  save('linked', 'issuer.json', JSON.stringify(manufacturer.keys.did, null, 2) + '\n');
  save('linked', 'assessor.jsonl', lab.log.map(v => JSON.stringify(v)).join('\n') + '\n');
  save('linked', 'issuer-active.json', await dpp.reader.statusLists[0].read());
  save('linked', 'assessor-active.json', await dcc.reader.statusLists[0].read());
  if (suite) {
    await exchange({ files, pilot, artefacts, suite, save, product, party, assessor, production, topic, criterion, metric, result,
      issuedAt, evaluationTime, validUntil, manufacturer, dpp, check, verified, inspectUntpDocument, verifyUntpCredential });
  }
  await assert.rejects(revokePassport({ ...lab.config, resolveHistory: undefined }, certificate, revokedAt), /history/);
  await revokePassport(lab.config, certificate, revokedAt);
  assert.equal((await check(dcc)).status, 'revoked');
  assert.equal((await verifyClaimEvidence(dpp, dcc, claimId, artefacts)).outcome, 'invalid');
  assert.ok((await check(dpp)).accepted && (await check(dte)).accepted);
  await revokePassport(manufacturer.config, event, revokedAt);
  assert.equal((await check(dte)).status, 'revoked');
  assert.ok((await check(input(manufacturer, next, DTE, eventId + 'b'))).accepted);
  assert.ok((await check(dpp)).accepted);
  assert.deepEqual(await readPassport(manufacturer.config, DTE_PROFILE, event), event);
  save('linked', 'issuer-revoked.json', await dpp.reader.statusLists[0].read());
  save('linked', 'assessor-revoked.json', await dcc.reader.statusLists[0].read());
  // Cross-check the new signatures with a reader that imports only Node built-ins.
  // Give it the operators' public documents and the actual issuance receipts separately.
  const load = dir => Object.fromEntries(linkedFiles.map(name => [name, readFileSync(join(dir, name), 'utf8')]));
  const freshDir = join(output, 'linked');
  const recordedDir = join(import.meta.dirname, 'fixtures/linked');
  const deliveries = load(freshDir);
  const trust = { issuer: manufacturer.keys.did, assessor: lab.keys.did, downloads: manifest };
  const fresh = verifyLinked(deliveries, trust);
  const recorded = replayRecorded(load(recordedDir));
  assert.deepEqual(fresh, recorded.snapshots);
  const changed = { ...deliveries, 'passport.jwt': bytes.toString('utf8') };
  const downloads = { ...manifest, passport: { ...manifest.passport, sha256: createHash('sha256').update(bytes).digest('hex') } };
  assert.equal(verifyLinked(changed, { ...trust, downloads }).active.supportedClaims, 1);
  await replay(freshDir, fresh);
  await replay(recordedDir, recorded.snapshots, true);
  console.log('The Node-only reader matched the package on fresh and recorded signatures, claims and status changes');
  console.log('Linked DPP, DCC and EPCIS event verified, including separate authority, evidence matching and revocation');
} finally {
  manufacturer.config.store.close();
  lab.config.store.close();
}

// Trust the pinned fixture manifest only for this offline replay. Production grants come from the operator.
async function replay(path, independent, recorded = false) {
  const read = name => readFileSync(join(path, name));
  const manifest = JSON.parse(read('downloads.json'));
  const did = JSON.parse(read('issuer.json'));
  const log = read('assessor.jsonl').toString().trim().split('\n').map(line => JSON.parse(line));
  const lab = await resolveLog(log);
  if (recorded) save('recorded', 'trusted-dids.txt', JSON.stringify([issuer, lab.document.id]));
  const documents = new Map([[did.id, did]]);
  for (const key of did.verificationMethod) documents.set(key.id, { '@context': MULTIKEY_V1_CONTEXT, ...key });
  for (const stage of ['active', 'revoked']) {
    const from = (name, kind, id) => {
      const { sha256, keyId, credentialId } = manifest[name];
      const host = kind === DCC ? 'assessor' : 'issuer';
      const expectedIssuer = kind === DCC ? lab.document.id : issuer;
      const reader = {
        issuer: expectedIssuer, documentLoader: createExternalDocumentLoader(documents), evaluationTime,
        requireHistory: kind === DCC, resolveHistory: () => resolveLog(log),
        expected: { kind, version: '0.8.0', subjectIds: [id], productId: product.passportId },
        statusLists: [{ url: 'https://' + host + '.example/status/passports', keyId: expectedIssuer + '#di',
          read: async () => read(host + '-' + stage + '.json') }],
        async authorise(q) {
          if (q.keyId === keyId && q.sha256 === sha256 && q.credentialId === credentialId) return { sha256, evidenceRef: 'urn:example:recorded' };
        },
      };
      return { reader, bytes: read(name + '.jwt') };
    };
    const dpp = from('passport', DPP, product.passportId);
    const dcc = from('certificate', DCC, attestationId);
    const dte = from('event', DTE, eventId);
    for (const [role, record] of Object.entries({ passport: dpp, assessment: dcc, event: dte })) {
      const result = await verifyUntpCredential(record.reader, record.bytes, artefacts);
      const { status, ...other } = result.checks;
      verified(other);
      assert.equal(result.status, record === dpp ? 'active' : stage);
      assert.equal(result.status, independent[stage][role]);
      assert.equal(result.accepted, record === dpp || stage === 'active');
      if (recorded && stage === 'active' && !result.decoded.issuingSoftware) {
        const expected = { ...record.reader.expected, issuingSoftware: build };
        const required = await verifyUntpCredential({ ...record.reader, expected }, record.bytes, artefacts);
        assert.equal(required.accepted, false);
        assert.equal(required.checks.softwareBinding.outcome, 'invalid');
      }
      if (recorded && stage === 'active') save('recorded', result.kind + '.json', JSON.stringify(result.decoded, null, 2));
    }
    let supported = 0;
    for (const id of [claimId, claimId + 'b']) {
      const { outcome } = await verifyClaimEvidence(dpp, dcc, id, artefacts);
      assert.equal(outcome, stage === 'active' ? 'verified' : 'invalid');
      if (outcome === 'verified') supported++;
    }
    assert.equal(supported, independent[stage].supportedClaims);
  }
}
