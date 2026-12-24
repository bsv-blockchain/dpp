// Reference implementation components, isolated from DPP package imports. Only ephemeral keys are used.
import assert from 'node:assert/strict';
import { createHash, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { encode } from 'base58-universal';
import cbor from 'cbor';
import { createDID, resolveDIDFromLog, prepareDataForSigning, defaultVerifier } from 'didwebvh-ts';
import * as jose from 'jose';
import { independentStatus } from './independent.mjs';
import { loadTools } from './tooling.mjs';

const vc = 'https://www.w3.org/ns/credentials/v2';
const context = version => [vc, 'https://vocabulary.uncefact.org/untp/' + version + '/context/'];
const json = value => Buffer.from(JSON.stringify(value));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const typed = (type, fields) => ({ type: [type], ...fields });
const type = ['DigitalProductPassport', 'VerifiableCredential'];
const kid = did => did + '#assertion';
const didDoc = (id, jwk) => ({
  '@context': ['https://www.w3.org/ns/did/v1'], id,
  verificationMethod: [{ id: kid(id), type: 'JsonWebKey', controller: id, publicKeyJwk: jwk }],
  assertionMethod: [kid(id)],
});

export async function history(didDocument, address) {
  const update = generateKeyPairSync('ed25519');
  const x = update.publicKey.export({ format: 'jwk' }).x;
  const key = 'z' + encode(Buffer.concat([Buffer.from([0xed, 1]), Buffer.from(x, 'base64url')]));
  const signer = {
    getVerificationMethodId: () => 'did:key:' + key + '#' + key,
    async sign({ document, proof }) {
      const input = await prepareDataForSigning(document, proof);
      return { proofValue: 'z' + encode(sign(null, input, update.privateKey)) };
    },
  };
  const { log } = await createDID({
    signer, verifier: defaultVerifier, updateKeys: [key], created: '2026-11-29T12:00:00Z', address, didDocument,
  });
  const changed = structuredClone(log);
  changed[0].state.assertionMethod = [];
  await assert.rejects(resolveLog(changed));
  return { log, ...(await resolveLog(log)), resolveHistory: () => resolveLog(log), rejectHistory: () => resolveLog(changed) };
}

export async function resolveLog(entries) {
  const result = await resolveDIDFromLog(entries, { witnessProofs: [], verifier: defaultVerifier });
  if (!result.didDocument || result.didDocumentMetadata.deactivated) throw new Error('DID history rejected');
  return { document: result.didDocument, versionId: result.didDocumentMetadata.versionId };
}

function signCose(value, keyId, key) {
  const headers = cbor.encode(new Map([[1, -8], [4, Buffer.from(keyId)], [16, 'application/vc+cose'], [3, 'application/vc']]));
  const payload = json(value);
  const signature = sign(null, cbor.encode(['Signature1', headers, Buffer.alloc(0), payload]), key);
  return cbor.encode(new cbor.Tagged(18, [headers, new Map(), payload, signature]));
}

async function inbound({ tools, doc, privateKey, resolveHistory, rejectHistory, product, subject, issuedAt, validUntil, evaluationTime, check, verified, artefacts, verifyUntpCredential }) {
  const issuer = doc.id;
  const keyId = kid(issuer);
  const url = 'https://peer.example/status/1';
  const signJwt = async credential => {
    const envelope = await tools.issuer(jose).createVerifiableCredential({ credential, proofFormat: 'EnvelopingProofJose' }, { agent: {
      async resolveDid({ didUrl }) { assert.equal(didUrl, issuer); return { didDocument: doc }; },
      async didManagerGet({ did }) { assert.equal(did, issuer); return { did, controllerKeyId: keyId }; },
      async keyManagerSignJOSE({ kid, data, keyIdHeader }) {
        assert.equal(kid, keyId);
        assert.equal(keyIdHeader, keyId);
        return new jose.CompactSign(Buffer.from(data)).setProtectedHeader({ kid, alg: 'EdDSA', typ: 'vc+jwt', cty: 'vc' }).sign(privateKey);
      },
    } });
    assert.equal(envelope.type, 'EnvelopedVerifiableCredential');
    assert.ok(envelope.id.startsWith('data:application/vc+jwt,'));
    return Buffer.from(envelope.id.split(',')[1]);
  };
  const list = (purpose, bit) => {
    const bits = Buffer.alloc(16384);
    if (bit) bits[0] = 1;
    const id = purpose === 'revocation' ? url : url + 's';
    return { '@context': [vc], type: ['VerifiableCredential', 'BitstringStatusListCredential'], id, issuer,
      validFrom: issuedAt, validUntil, credentialSubject: { id: id + '#list', type: 'BitstringStatusList',
        statusPurpose: purpose, encodedList: 'u' + gzipSync(bits).toString('base64url') } };
  };
  const status = { id: url + '#7', type: 'BitstringStatusListEntry', statusPurpose: 'revocation', statusListIndex: '7', statusListCredential: url };
  const credential = { '@context': context('0.8.0'), id: 'https://peer.example/credentials/1', type, validFrom: issuedAt, validUntil,
    issuer: typed('Party', { id: issuer, name: 'Example supplier' }), name: 'Foreign item passport', credentialStatus: status, credentialSubject: subject };
  const jwt = await signJwt(credential);
  const cose = signCose(credential, keyId, privateKey);
  const approved = new Set([digest(jwt), digest(cose)]);
  let signed = await signJwt(list('revocation', false));
  const reader = {
    issuer, expected: { kind: type[0], version: '0.8.0', subjectIds: [product.passportId] }, evaluationTime,
    async documentLoader(url) { assert.equal(url, issuer); return { document: doc }; },
    requireHistory: !!resolveHistory, resolveHistory,
    statusLists: [{ url, keyId, read: async () => signed }],
    async authorise(q) {
      if (q.issuer === issuer && q.keyId === keyId && q.credentialId === credential.id && approved.has(q.sha256)) {
        return { sha256: q.sha256, evidenceRef: 'urn:example:peer:review' };
      }
    },
  };
  for (const bytes of [jwt, cose]) {
    const result = await check({ reader, bytes });
    verified(result.checks);
    assert.equal(result.accepted, true);
    assert.equal(result.projection, undefined);
    assert.deepEqual(result.subjectIds, [product.passportId]);
    assert.deepEqual(Buffer.from(result.bytes), bytes);
    assert.equal(result.mediaType, bytes === jwt ? 'application/vc+jwt' : 'application/vc+cose');
    const edited = Buffer.from(bytes);
    edited[edited.length - 3] ^= 1;
    assert.equal((await check({ reader, bytes: edited })).accepted, false);
  }
  const reject = async (override, bytes = jwt) => {
    const result = await check({ reader: { ...reader, ...override }, bytes });
    assert.equal(result.accepted, false);
    return result;
  };
  await reject({ statusLists: [] });
  await reject({ maxAgeMs: 10 });
  await reject({ authorise: async () => undefined });
  await reject({ expected: { ...reader.expected, subjectIds: ['urn:example:other'] } });
  await reject({ requireHistory: true, resolveHistory: rejectHistory });
  await reject({ statusLists: [{ ...reader.statusLists[0], keyId: issuer + '#other' }] });
  await reject({}, json(credential));
  await reject({}, Buffer.concat([cose, Buffer.from([0])]));
  const bad = await verifyUntpCredential(reader, jwt, { ...artefacts, schema: Buffer.from('{}') });
  assert.equal(bad.accepted, false);
  assert.equal(bad.checks.schema.issues[0].code, 'artefact_mismatch');
  const other = { ...status, id: url + 's#7', statusPurpose: 'suspension', statusListCredential: url + 's' };
  const two = await signJwt({ ...credential, credentialStatus: [status, other] });
  approved.add(digest(two));
  const both = [...reader.statusLists, { url: url + 's', keyId, read: async () => signCose(list('suspension', true), keyId, privateKey) }];
  assert.equal((await reject({ statusLists: both }, two)).status, 'suspended');
  signed = await signJwt(list('revocation', true));
  assert.equal((await reject({})).status, 'revoked');
  signed[signed.length - 3] ^= 1;
  assert.equal((await reject({})).status, 'unknown');
}

export async function exchange(args) {
  const { files, suite, product, party, production, manufacturer, dpp, evaluationTime, criterion } = args;
  const bridge = name => import(pathToFileURL(join(suite, 'data-model-bridges/data-models/dpp/versions/v070', name + '.js')));
  const { buildDppSubject } = await bridge('builder');
  const { extractDppRefs } = await bridge('extractor');
  const tools = await loadTools(files);
  const { did } = manufacturer.keys;
  const checked = await tools.bind(jose, createPublicKey)(Buffer.from(dpp.bytes).toString('ascii'), { agent: {
    async resolveDid({ didUrl }) { assert.equal(didUrl, did.id); return { didDocument: did }; },
  } });
  assert.ok(did.assertionMethod.includes(checked.protectedHeader.kid));
  const outgoing = JSON.parse(Buffer.from(checked.payload));
  const list = JSON.parse(Buffer.from(await dpp.reader.statusLists[0].read()));
  assert.equal(await independentStatus(outgoing, list, dpp.reader.documentLoader, new Date(evaluationTime)), 'active');
  const refs = extractDppRefs(outgoing.credentialSubject);
  assert.deepEqual(refs.products, [{ id: '09520123456788', serialNumber: 'SERIAL-0001' }]);
  assert.ok(refs.conformity.criteriaUrls.includes(criterion.id));
  const subject = buildDppSubject({
    organisation: party, facility: production.facility,
    product: { id: product.passportId, name: product.productName, level: 'ITEM', serialNumber: 'SERIAL-0001',
      primaryIdentifier: { value: '09520123456788', scheme: { id: 'https://id.gs1.org/01/', name: 'GS1' } } },
  });
  // The RI bridge maps identifiers. Supply the remaining public production facts for each version.
  subject.countryOfProduction = { countryCode: production.countryCode };
  const c = production.category;
  // Neither pinned PartyRole schema allows the optional type emitted by this bridge. Adapt before signing.
  subject.relatedParty = subject.relatedParty.map(({ role, party }) => ({ role, party }));
  await pilotControl(args, { ...subject, productCategory: [{ ...c }] });
  subject.productCategory = [typed('Classification', { name: c.name, code: c.code, idScheme: typed('IdentifierScheme', { id: c.schemeId, name: c.schemeName }) })];
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const jwk = publicKey.export({ format: 'jwk' });
  const base = { ...args, subject, tools, privateKey };
  await inbound({ ...base, doc: didDoc('did:web:peer.example', jwk) });
  const { document, resolveHistory, rejectHistory } = await history(didDoc('did:webvh:{SCID}:peer.example', jwk), 'peer.example');
  await inbound({ ...base, doc: document, resolveHistory, rejectHistory });
  console.log('UN/CEFACT reference bridge and VCKit provider exercised in both directions, including did:webvh and COSE');
}

async function pilotControl({ party, assessor, criterion, metric, result, topic, product, issuedAt, validUntil, save, pilot, verified, inspectUntpDocument }, subject) {
  const base = { '@context': context('0.7.0'), validFrom: issuedAt, validUntil };
  const criteria = [typed('Criterion', { id: criterion.id, name: criterion.name })];
  const performance = [{ metric: typed('PerformanceMetric', metric), measure: result.measure }];
  const conformityTopic = [typed('ConformityTopic', topic)];
  const dpp = { ...base, type, id: 'https://issuer.example/pilot/1', issuer: typed('CredentialIssuer', party), name: 'Pilot product',
    credentialSubject: { ...subject, performanceClaim: [typed('Claim', {
      id: 'https://issuer.example/pilot/claim', name: 'Mass', claimDate: '2026-12-01', conformityTopic,
      referenceCriteria: criteria, claimedPerformance: performance,
    })] } };
  const dcc = { ...base, type: ['DigitalConformityCredential', 'VerifiableCredential'], id: 'https://assessor.example/pilot/1',
    issuer: typed('CredentialIssuer', { id: assessor, name: 'Example laboratory' }), name: 'Pilot assessment',
    credentialSubject: typed('ConformityAttestation', {
      id: 'https://assessor.example/pilot/result', name: 'Test report', assessorLevel: '3rdParty', assessmentLevel: 'no-endorsement',
      attestationType: 'testing', issuedToParty: typed('Party', party), referenceScheme: typed('ConformityScheme', { id: 'https://assessor.example/scheme', name: 'Example' }),
      conformityAssessment: [typed('ConformityAssessment', {
        id: 'https://assessor.example/pilot/assessment', name: 'Mass', assessmentDate: '2026-11-30', assessmentCriteria: criteria,
        assessedProduct: [{ product: typed('Product', { id: product.passportId, name: product.productName }) }],
        assessedPerformance: performance, conformityTopic, conformance: true,
      })],
    }) };
  for (const doc of [dpp, dcc]) {
    save('legacy', doc.type[0] + '.json', json(doc));
    verified((await inspectUntpDocument(json(doc), pilot)).checks);
  }
}
