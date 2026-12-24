// Run the pinned schema utilities and the actual enveloping-proof function, without starting any external service.
import assert from 'node:assert/strict';
import { createPublicKey } from 'node:crypto';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import * as jose from 'jose';
import * as jose6 from 'jose6';
import jsonld from 'jsonld';
import ts from 'typescript';
import { independentStatus } from './independent.mjs';

// Select complete declarations by name from the digest-checked sources. Leave their bodies intact.
// This isolates the provider's JOSE check from its server, wallet, resolver and database plugins.
export async function loadTools(files) {
  function declarations(file, names) {
    const source = ts.createSourceFile(file, files[file].toString(), ts.ScriptTarget.Latest, true);
    const statements = source.statements.filter(node => {
      if (ts.isImportDeclaration(node)) return false;
      const name = ts.isVariableStatement(node) ? node.declarationList.declarations[0].name : node.name;
      return names === undefined || (name && names.includes(name.getText(source)));
    });
    if (names) assert.equal(statements.length, names.length, file);
    return statements.map(node => node.getText(source)).join('\n');
  }
  const handler = ts.createSourceFile('action-handler.ts', files['action-handler.ts'].toString(), ts.ScriptTarget.Latest, true);
  const methods = handler.statements.filter(ts.isClassDeclaration).flatMap(node => [...node.members])
    .filter(node => ts.isMethodDeclaration(node) && node.name.getText(handler) === 'createVerifiableCredential');
  assert.equal(methods.length, 1);
  const source = [
    declarations('types.ts'), declarations('test-utils.ts'),
    declarations('type-utils.ts', ['isDefined', 'asArray']),
    declarations('credential-utils.ts', ['extractIssuer', 'removeDIDParameters', 'normalizeContext', 'processEntryToArray',
      'MANDATORY_CREDENTIAL_CONTEXTS', 'MANDATORY_CREDENTIAL_CONTEXT', 'ENVELOPED_CREDENTIAL_CONTEXT']),
    declarations('jwk-did-utils.ts', ['isString', 'validateHeaderJOSE', 'resolveDidAndGetVerificationMethods', 'findMatchingVerificationMethod']),
    'export function issuer(jose, debug = () => {}) { return new class {', methods[0].getText(handler), '}; }',
    'export function bind(jose, createPublicKey) {',
    declarations('action-handler.ts', ['verifyJWT']),
    'return verifyJWT; }',
  ].join('\n');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
}

export async function independentUntpTools(files) {
  const tools = await loadTools(files);
  const verifyJWT = tools.bind(jose, createPublicKey);
  const mappings = JSON.parse(files['default-mappings.json']).mappings;

  async function schemaCheck(value) {
    const version = tools.extractUNTPVersion(value);
    const type = tools.getUNTPCredentialType(value);
    assert.equal(type, 'DigitalProductPassport');
    assert.ok(['0.7.0', '0.8.0'].includes(version));
    const mapping = mappings.find(m => m.credentialType === type && new RegExp(m.versionRegex).test(value['@context'][1]));
    const url = mapping.schemaUrlPattern.replace('{version}', version);
    const ajv = new Ajv2020({
      strict: false, allErrors: true,
      async loadSchema(uri) {
        assert.equal(uri, 'https://untp.unece.org/artefacts/schema/v' + version + '/dpp/DigitalProductPassport.json');
        return JSON.parse(files[version + '.schema.json']);
      },
    });
    addFormats(ajv);
    return tools.validateJsonAgainstSchema(value, url, ajv);
  }

  // Compare schema behaviour on unsigned copies only. Never coerce a signed status entry.
  async function compare(value) {
    const prior = structuredClone(value);
    prior['@context'][1] = 'https://vocabulary.uncefact.org/untp/0.7.0/context/';
    prior.issuer.type = ['CredentialIssuer'];
    const [category] = prior.credentialSubject.productCategory;
    prior.credentialSubject.productCategory = [{
      code: category.code, name: category.name, schemeId: category.idScheme.id, schemeName: category.idScheme.name,
    }];
    const refusal = await schemaCheck(prior);
    assert.equal(refusal.valid, false);
    assert.equal(refusal.errors.length, 1, JSON.stringify(refusal.errors));
    assert.match(refusal.errors[0].message, /statusListIndex.*integer/);
    prior.credentialStatus.statusListIndex = Number(prior.credentialStatus.statusListIndex);
    assert.ok((await schemaCheck(prior)).valid);
  }

  return async (bytes, did, documentLoader, list, now) => {
    const jwt = Buffer.from(bytes).toString('ascii');
    const verified = await verifyJWT(jwt, { agent: {
      async resolveDid({ didUrl }) { assert.equal(didUrl, did.id); return { didDocument: did }; },
    } });
    const { kid, alg, typ } = verified.protectedHeader;
    assert.equal(alg, 'ES256K');
    assert.equal(typ, 'vc+jwt');
    assert.ok(did.assertionMethod.includes(kid));
    const key = did.verificationMethod.find(m => m.id === kid);
    assert.equal(key.controller, did.id);
    const publicKey = await jose.importJWK(key.publicKeyJwk, alg);
    const checked = await jose.compactVerify(jwt, publicKey, { algorithms: ['ES256K'] });
    assert.deepEqual(verified.payload, checked.payload);
    await assert.rejects(jose6.importJWK(key.publicKeyJwk, alg), { code: 'ERR_JOSE_NOT_SUPPORTED' });
    const value = JSON.parse(Buffer.from(verified.payload).toString());
    const edited = Buffer.from(JSON.stringify({ ...value, name: 'Altered' })).toString('base64url');
    const [header, , signature] = jwt.split('.');
    await assert.rejects(jose.compactVerify([header, edited, signature].join('.'), publicKey), { code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' });
    const schema = await schemaCheck(value);
    assert.ok(schema.valid, JSON.stringify(schema.errors));
    await compare(value);
    const expanded = await tools.validateJSONLD(value, {
      expand: (doc, options) => jsonld.expand(doc, {
        ...options, documentLoader: async url => url === 'https://vocabulary.uncefact.org/untp/0.8.0/context/'
          ? { documentUrl: url, document: JSON.parse(files['0.8.0.context.json']) } : documentLoader(url),
      }),
    });
    assert.ok(expanded.valid, JSON.stringify(expanded.errors));
    const status = await independentStatus(value, list, documentLoader, now);
    return { proof: true, schema: true, jsonld: true, status };
  };
}
