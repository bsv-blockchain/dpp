import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readExchangeProfile } from '@bsv/dpp-profiles';

export const pins = JSON.parse(readFileSync(new URL(import.meta.resolve('@bsv/dpp-profiles/manifests/passport/interop-v1.json'))));

async function retrieve(url) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(url + ' HTTP ' + response.status);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 262144) throw new Error('Oversized artefact ' + url);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function provision(dir) {
  mkdirSync(dir, { recursive: true });
  const files = {};
  for (const [name, { url, sha256 }] of Object.entries({ ...pins.files, ...pins.samples, ...pins.identityAnchors })) {
    const path = join(dir, name);
    const cached = existsSync(path);
    if (!cached && process.env.DPP_UNTP_OFFLINE === '1') throw new Error('Missing pinned file ' + name);
    const bytes = cached ? readFileSync(path) : await retrieve(url);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, 'Digest mismatch for ' + name);
    if (!cached) writeFileSync(path, bytes, { flag: 'wx' });
    files[name] = bytes;
  }
  for (const profile of [pins.profile, pins.comparison]) {
    for (const { id, version, digest } of readExchangeProfile(profile).artefacts.filter(a => a.id.startsWith('untp-dpp-'))) {
      assert.equal(pins.files[version + '.' + id.slice('untp-dpp-'.length) + '.json'].sha256, digest);
    }
  }
  assert.equal(JSON.parse(files['version.json']).version, pins.tooling['tests-untp']);
  assert.ok(JSON.parse(files['version.json']).dependencies.vckit.versions.includes(pins.tooling.vckit));
  assert.ok(JSON.parse(files['vckit.json']).scripts.postinstall.includes('SHA=' + pins.tooling.veramo));
  const bundle = version => ({
    schema: files[version + '.schema.json'], context: files[version + '.context.json'],
    dcc: files[version + '.dcc.json'], dte: files[version + '.dte.json'],
    epcisSchema: files['epcis-json-schema.json'], epcisContext: files['epcis-context.jsonld'],
    vcSchema: files['w3c.schema.json'],
  });
  return { files, artefacts: bundle('0.8.0'), pilot: bundle('0.7.0') };
}
