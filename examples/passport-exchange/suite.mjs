// Run the complete UN/CEFACT Mocha suite in a separate process with an offline document loader.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [root, cache, input, output] = process.argv.slice(2, 6).map(path => resolve(path));
const require = createRequire(join(root, 'package.json'));
const { UNTPTestRunner, setCredentialData } = require('./dist/index.js');
const Mocha = require('mocha');
const jsonld = require('jsonld');
const read = path => readFileSync(path, 'utf8');
const documents = new Map([
  ['https://untp.unece.org/artefacts/schema/v0.8.0/dia/DigitalIdentityAnchor.json', join(cache, '0.8.0.dia.json')],
  ['https://www.w3.org/ns/credentials/v2', join(input, 'vc.context.jsonld')],
  ['https://raw.githubusercontent.com/w3c/vc-data-model/refs/heads/main/schema/verifiable-credential/verifiable-credential-schema.json', join(cache, 'w3c.schema.json')],
  ...['epcis-context.jsonld', 'epcis-json-schema.json'].map(name => ['https://ref.gs1.org/standards/epcis/2.0.0/' + name, join(cache, name)]),
]);
for (const version of ['0.7.0', '0.8.0']) {
  documents.set('https://vocabulary.uncefact.org/untp/' + version + '/context/', join(cache, version + '.context.json'));
  const schema = 'https://untp.unece.org/artefacts/schema/v' + version + '/';
  for (const [path, suffix] of [['dpp/DigitalProductPassport', 'schema'], ['dcc/ConformityCredential', 'dcc'], ['dte/DigitalTraceabilityEvent', 'dte']]) {
    documents.set(schema + path + '.json', join(cache, version + '.' + suffix + '.json'));
  }
}
function document(url) {
  assert.ok(documents.has(url), 'Unpinned resource ' + url);
  return read(documents.get(url));
}
globalThis.fetch = async url => new Response(document(String(url)), { headers: { 'content-type': 'application/json' } });
jsonld.documentLoader = async url => ({ documentUrl: url, document: JSON.parse(document(url)), contextUrl: null });
const files = readdirSync(input).filter(name => name.endsWith('.json')).sort();
assert.ok(files.length);
setCredentialData(new Map(files.map(name => [name, read(join(input, name))])));
const tiers = join(root, 'untp-tests');
const tests = readdirSync(tiers).filter(f => f.endsWith('.test.js')).sort();
assert.deepEqual(tests, ['tier1.test.js', 'tier2.test.js', 'tier3.test.js']);
const cases = [];
const result = await new UNTPTestRunner().run({
  mochaSetupCallback(options) {
    const mocha = new Mocha(options);
    // Use the runner's injectable Chai setup to preload the draft-07 meta-schema required by GS1.
    // Ajv's asynchronous loader cannot bootstrap a meta-schema that references itself.
    const { setupUNTPChaiAssertions, createAjvInstance } = require('./dist/index.js');
    const ajv = createAjvInstance();
    ajv.addMetaSchema(require('ajv/dist/refs/json-schema-draft-07.json'));
    const chai = require('chai');
    setupUNTPChaiAssertions(chai, jsonld, ajv);
    globalThis.window = { chai, jsonld, ajv };
    try { for (const test of tests) require(join(tiers, test)); }
    finally { delete globalThis.window; }
    mocha.suite.emit('pre-require', globalThis, null, mocha);
    // The same explicit trust anchors as the CLI's --trust-did option, supplied by the operator.
    globalThis.untpTestSuite.trustedDIDs.push(...JSON.parse(read(join(input, 'trusted-dids.txt'))));
    globalThis.untpTestSuite.executeRegisteredTestSuites();
    return mocha;
  },
}, ({ type, data }) => {
  if (['pass', 'pending', 'fail'].includes(type)) cases.push({ type, name: data.fullTitle, error: data.err?.message });
});
assert.ok(cases.length && cases.length === result.stats.tests);
// Mocha ends the final assertion at the first failure. Collect every passport and claim separately as well.
let products;
if (process.argv.includes('--inspect-graph')) {
  const api = globalThis.untpTestSuite;
  const store = api.createN3Store();
  for (const file of files) await api.storeQuads(JSON.parse(read(join(input, file))), file, store);
  products = [];
  for (const product of await api.listAllProducts(store)) {
    const untrusted = await api.getUnattestedIssuersForProduct(product.dppId, store, api.trustedDIDs);
    products.push({ ...product, untrusted });
  }
}
const { duration, ...stats } = result.stats;
writeFileSync(output, JSON.stringify({ files, stats, cases, products }, null, 2) + '\n');
console.log(output, stats);
for (const c of cases.filter(c => c.type !== 'pass')) console.error(c.name, c.error?.slice(0, 380));
if (!result.success || stats.pending) process.exitCode = 1;
