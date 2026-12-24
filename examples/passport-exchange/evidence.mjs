// Assemble unsigned graphs in the disposable consumer project. Never rewrite a sample or a signed credential.
import assert from 'node:assert/strict';
import { copyFileSync, cpSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const assessorRoot = 'did:web:sample-accreditation.example.com';
const producerRoots = [
  'did:web:sample-ip-office.example.com',
  'did:web:sample-mining-cadastre.example.com',
  'did:web:sample-business-register.example.com',
];
const fixtures = join(import.meta.dirname, 'fixtures');
const read = file => JSON.parse(readFileSync(file));
const write = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
export const links = read(join(fixtures, 'claim-evidence.json'));

export function prepareEvidence(output, cache, pins) {
  const source = join(output, 'samples');
  const missing = join(output, 'missing');
  const complete = join(output, 'complete');
  cpSync(source, missing, { recursive: true });
  assert.equal(Object.keys(pins.identityAnchors).length, 4);
  for (const name of Object.keys(pins.identityAnchors)) copyFileSync(join(cache, name), join(missing, name));
  write(join(missing, 'trusted-dids.txt'), [...producerRoots, assessorRoot]);
  cpSync(missing, complete, { recursive: true });

  const certificates = join(fixtures, 'assessments');
  assert.equal(Object.keys(links).length, 8);
  assert.deepEqual(readdirSync(certificates).sort(), Object.values(links).sort());
  const seen = [];
  let added = 0;
  for (const name of Object.keys(pins.samples)) {
    const original = readFileSync(join(cache, name));
    assert.ok(original.equals(readFileSync(join(source, name))) && original.equals(readFileSync(join(missing, name))));
    const dpp = JSON.parse(original);
    if (!dpp.type.includes('DigitalProductPassport')) continue;
    assert.equal(dpp.proof, undefined);
    for (const claim of dpp.credentialSubject.performanceClaim) {
      const file = links[claim.id];
      assert.ok(file, 'Missing test assessment for ' + claim.id);
      seen.push(claim.id);
      const path = join(certificates, file);
      const dcc = read(path);
      copyFileSync(path, join(complete, file));
      if (claim.evidence) {
        assert.deepEqual(claim.evidence.map(e => e.linkURL), [dcc.id]);
      } else {
        claim.evidence = [{ linkURL: dcc.id, linkName: dcc.name, mediaType: 'application/ld+json',
          linkType: 'https://test.uncefact.org/vocabulary/link-type/dcc' }];
        added++;
      }
    }
    write(join(complete, name), dpp);
  }
  assert.deepEqual(seen.sort(), Object.keys(links).sort());
  assert.equal(added, 6);

  // Remove only the assessor root in one control and change only one assessment in the other.
  const untrusted = join(output, 'untrusted');
  cpSync(complete, untrusted, { recursive: true });
  write(join(untrusted, 'trusted-dids.txt'), producerRoots);
  const mismatch = join(output, 'mismatch');
  cpSync(complete, mismatch, { recursive: true });
  const target = join(mismatch, 'concentrate-carbon.json');
  const dcc = read(target);
  const measurement = dcc.credentialSubject.conformityAssessment[0].assessedPerformance[0].measure;
  assert.equal(measurement.value, 2.1);
  measurement.value = 3.8;
  write(target, dcc);
}

// Verify coverage independently of the single, early-exit Tier 3 assertion.
export function checkProducts(dataset, products) {
  const signed = ['main', 'recorded'].includes(dataset);
  const expectedClaims = signed ? ['https://issuer.example/claims/1', 'https://issuer.example/claims/1b'] : Object.keys(links);
  assert.equal(products.length, signed ? 1 : 3);
  const claims = products.flatMap(p => p.claims);
  assert.deepEqual(claims.map(c => c.id).sort(), expectedClaims.sort());
  for (const product of products) {
    let untrusted = [];
    if (dataset === 'samples') {
      const producer = new URL(product.id).host.replace(/^id\./, '');
      untrusted = ['did:web:' + producer];
    }
    if (dataset === 'untrusted') untrusted = ['did:web:sample-cab.example.com'];
    assert.deepEqual(product.untrusted, untrusted);
    for (const claim of product.claims) {
      const changed = dataset === 'mismatch' && links[claim.id] === 'concentrate-carbon.json';
      const verified = !changed && !['samples', 'missing'].includes(dataset);
      assert.equal(claim.verified, verified, dataset + ' ' + claim.id);
      assert.equal(claim.criteria.length, 1);
      const criterion = claim.criteria[0];
      if (!verified) assert.equal(criterion.verifiedBy, undefined);
      else if (signed) assert.match(criterion.verifiedBy, /^did:webvh:[^:]+:assessor\.example$/);
      else assert.equal(criterion.verifiedBy, 'did:web:sample-cab.example.com');
    }
  }
  return {
    products: products.length,
    claims: claims.length,
    supported: claims.filter(c => c.verified).length,
    untrustedIssuers: [...new Set(products.flatMap(p => p.untrusted))].sort(),
  };
}
