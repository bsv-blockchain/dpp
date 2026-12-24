// Assemble a clean copy of the pinned UN/CEFACT source, then test both the original and the proposed graph rules.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pins } from './provision.mjs';
import { checkProducts, prepareEvidence } from './evidence.mjs';

const [cache, ...options] = process.argv.slice(2);
const offline = process.env.DPP_UNTP_OFFLINE === '1';
const { repository, commit, lockSha256, package: location, pnpm } = pins.suite;
const git = process.env.DPP_UNTP_SUITE_DIR ? resolve(process.env.DPP_UNTP_SUITE_DIR) : join(cache, 'tests-untp.git');
const root = resolve('tests-untp');
const bridge = resolve('bridge');
const output = resolve('exchange');
const run = (cmd, args, cwd = process.cwd()) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });
const hasCommit = () => spawnSync('git', ['-C', git, 'cat-file', '-e', commit + '^{commit}'], { stdio: 'ignore' }).status === 0;
if (!hasCommit()) {
  assert.ok(!offline && !process.env.DPP_UNTP_SUITE_DIR, 'Missing cached UN/CEFACT revision ' + commit);
  if (!existsSync(git)) run('git', ['init', '--bare', '--quiet', git]);
  run('git', ['-C', git, 'fetch', '--quiet', '--depth=1', '--no-tags', repository, commit]);
}
assert.ok(hasCommit());
mkdirSync(root);
const archive = execFileSync('git', ['-C', git, 'archive', '--format=tar', commit], { maxBuffer: 64 * 1024 * 1024 });
execFileSync('tar', ['-xf', '-', '-C', root], { input: archive });
assert.equal(createHash('sha256').update(readFileSync(join(root, 'pnpm-lock.yaml'))).digest('hex'), lockSha256);
const suite = join(root, location);
const manager = 'pnpm@' + pnpm;
assert.equal(JSON.parse(readFileSync(join(root, 'package.json'))).packageManager, manager);
if (offline) process.env.COREPACK_ENABLE_NETWORK = '0';
run('corepack', [manager, '--filter', '@uncefact/untp-test-suite', 'install', '--ignore-scripts', '--frozen-lockfile', ...(offline ? ['--offline'] : [])], root);
for (const script of ['generate-test-list', 'generate-inference-bundle']) run(process.execPath, ['scripts/' + script + '.js'], suite);
// The upstream lock lacks declarations for jsonld. This changes only the compiler's diagnostics.
const tsc = join(suite, 'node_modules/typescript/bin/tsc');
run(process.execPath, [tsc, '--noImplicitAny', 'false'], suite);
mkdirSync(bridge);
writeFileSync(join(bridge, 'package.json'), '{"type":"module"}');
run(process.execPath, [tsc, '--noCheck', '--target', 'es2022', '--module', 'nodeNext', '--moduleResolution', 'nodeNext',
  '--rootDir', 'src', '--outDir', bridge, ...['builder', 'extractor'].map(name => 'src/data-model-bridges/data-models/dpp/versions/v070/' + name + '.ts')],
join(root, 'packages/services'));
run(process.execPath, ['extended.mjs', cache, output, bridge]);

function check(dataset, proposed = false) {
  const report = join(output, (proposed ? 'proposed-' : 'upstream-') + dataset + '.report');
  const inspect = proposed && dataset !== 'legacy';
  const args = ['suite.mjs', suite, cache, join(output, dataset), report];
  if (inspect) args.push('--inspect-graph');
  const child = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (child.error) throw child.error;
  const { files, stats, cases, products } = JSON.parse(readFileSync(report));
  assert.equal(child.status, stats.failures ? 1 : 0);
  assert.equal(stats.pending, 0);
  assert.equal(stats.tests, stats.passes + stats.failures);
  assert.equal(cases.filter(c => c.type === 'pass').length, stats.passes);
  const result = { documents: files.length, ...stats, exceptions: cases.filter(c => c.type !== 'pass') };
  if (inspect) Object.assign(result, checkProducts(dataset, products));
  return result;
}

// Keep the upstream comparison independent of the proposed implementation.
const observed = {};
for (const dataset of ['legacy', 'main', 'samples']) observed[dataset] = check(dataset);
assert.deepEqual(observed, JSON.parse(readFileSync('fixtures/compatibility.json')));
if (Object.values(observed).some(r => r.failures)) {
  console.warn('The unmodified UN/CEFACT revision fails both 0.8.0 graph checks. See fixtures/compatibility.json.');
  if (options.includes('--require-full-suite')) process.exitCode = 1;
}

const expected = JSON.parse(readFileSync('fixtures/graph-results.json'));
const patch = resolve('upstream/untp-0.8.0-graph.patch');
assert.equal(expected.upstream, commit);
assert.equal(expected.patchSha256, createHash('sha256').update(readFileSync(patch)).digest('hex'));
const tiers = () => [1, 2, 3].map(i => readFileSync(join(suite, 'untp-tests', 'tier' + i + '.test.js')));
const originalTests = tiers();
run('git', ['apply', '--check', '--whitespace=error-all', patch], root);
run('git', ['apply', '--whitespace=error-all', patch], root);
assert.deepEqual(tiers(), originalTests);
run(process.execPath, [tsc, '--noImplicitAny', 'false'], suite);
run(process.execPath, ['--test', 'test/graph-080.test.cjs'], suite);
prepareEvidence(output, cache, pins);
const proposed = {};
for (const dataset of ['legacy', 'main', 'recorded', 'complete']) {
  const result = check(dataset, true);
  assert.equal(result.failures, 0, dataset + ' must pass every assertion');
  proposed[dataset] = result;
}
for (const dataset of ['samples', 'missing', 'untrusted', 'mismatch']) {
  const result = check(dataset, true);
  assert.equal(result.failures, 1, dataset + ' must fail only the Tier 3 evidence check');
  assert.equal(result.exceptions[0].name, observed.samples.exceptions[0].name);
  const reason = ['missing', 'mismatch'].includes(dataset) ? /should be verified/ : /all issuers should be attested/;
  assert.match(result.exceptions[0].error, reason);
  proposed[dataset] = result;
}
assert.deepEqual(proposed, expected.datasets);
console.log('Proposed UNTP 0.8.0 checks passed for fresh and recorded credentials, all eight sample claims and four negative controls.');
