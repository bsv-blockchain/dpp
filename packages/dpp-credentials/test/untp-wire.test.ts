import { expect, it } from 'vitest';
import { coseSign1 } from '../src/passport/cose.js';
import { software } from '../src/passport/untp-claims.js';

const build = {
  id: 'https://software.example/versions/1', name: 'Serial issuer', version: '1',
  vendor: { id: 'did:web:software.example', name: 'Example operator' },
};

it('selects only approved public fields and cannot override a registered vendor', () => {
  expect(software()).toEqual({});
  expect(software(undefined, { ...build, vendor: { ...build.vendor, private: 'hidden' } } as typeof build))
    .toEqual({ issuingSoftware: build });
  expect(software(build, build)).toEqual({ issuingSoftware: build });
  const vendor = { ...build.vendor, id: 'did:web:other.example' };
  expect(() => software({ ...build, vendor }, build)).toThrow(/Conflicting/);
  for (const id of ['did:web:placeholder-domain.com:untp:swi:example', 'did:web:vendor.example#key', 'did:web:', 'invalid']) {
    expect(() => software({ ...build, vendor: { ...vendor, id } })).toThrow();
  }
  for (const id of ['http://example.org/v1', 'https://user@software.example/v1', 'https://software.example/#v1', 'relative']) {
    expect(() => software({ ...build, id })).toThrow();
  }
});

// Definite-length wire values independent of the example's reference encoder.
const hex = (text: string) => Buffer.from(text, 'hex');
const media = Buffer.from('application/vc+cose').toString('hex');
const headers = 'a3012704416b1073' + media;
const wrap = (map = headers, content = 'a0427b7d5840' + '00'.repeat(64)) =>
  hex('d28458' + (map.length / 2).toString(16) + map + content);

it('binds the original COSE headers and payload with empty external AAD', () => {
  for (const [alg, identifier] of [['EdDSA', '27'], ['ES256', '26'], ['ES256K', '382e']]) {
    const map = 'a31073' + media + '04416b01' + identifier;
    const result = coseSign1(wrap(map));
    expect(result.header).toMatchObject({ kid: 'k', alg });
    expect(result.data).toEqual(hex('846a5369676e61747572653158' + (map.length / 2).toString(16) + map + '40427b7d'));
  }
});

it('rejects duplicate, unprotected, truncated and ambiguous COSE fields', () => {
  for (const map of [
    'a40127' + headers.slice(2), headers.replace('04416b', '0441ff'), headers.replace('04416b', '04616b'),
    headers.replace('0127', '012a'), headers + '00', headers.replace('1073', '0373'), headers.replace('1073', '0a73'),
  ]) expect(() => coseSign1(wrap(map))).toThrow();
  const valid = wrap();
  for (let i = 0; i < valid.length; i++) expect(() => coseSign1(valid.subarray(0, i))).toThrow();
  for (const content of ['a10127427b7d40', 'a05affffffff', 'a05f427b7dff40', 'a0427b7d4000']) {
    expect(() => coseSign1(wrap(headers, content))).toThrow();
  }
});
