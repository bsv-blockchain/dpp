import { expect, it } from 'vitest';
import { loadUntpExchange, type PublishedUntpLink } from '../src/exchange.js';

const { resolveUntpLinks, UNTP_PROFILE, DCC_PROFILE, DTE_PROFILE, UNTP_RELATIONS } = await loadUntpExchange();
const passportId = 'https://id.example.org/01/09520123456788/21/SERIAL-0001';
const current = { passportId, revision: 'r10' };
const mediaType = 'application/vc+jwt';
const link = (profile: PublishedUntpLink['download']['profile'], name: string, revision = 'r10'): PublishedUntpLink =>
  ({ href: 'https://issuer.example/records/' + name, download: { passportId, revision, mediaType, profile } });
const passport = link(UNTP_PROFILE, 'latest');
const old = link(UNTP_PROFILE, 'old', 'r9');
const event = link(DTE_PROFILE, 'event');
const certificate = link(DCC_PROFILE, 'certificate');
const links = [old, event, passport, certificate];
const resolve = (query = '', accept?: string) => resolveUntpLinks(current, links, { url: passportId + query, accept });

it('redirects to the explicit current revision, including when history is listed first', () => {
  for (const q of ['', '?linkType=dpp', '?linkType=untp:dpp']) {
    expect(resolve(q)).toEqual({ status: 302, vary: 'Accept', location: passport.href });
  }
  expect(resolve('?linkType=untp:dte')).toMatchObject({ location: event.href });
  expect(resolve('?linkType=' + encodeURIComponent(UNTP_RELATIONS[DCC_PROFILE]))).toMatchObject({ location: certificate.href });
  expect(resolve('?17=271231&linkType=dpp')).toMatchObject({ location: passport.href + '?17=271231' });
});

it('returns every relation for either full linkset request and never rewrites older downloads', () => {
  const full = resolve('?linkType=linkset');
  expect(full).toMatchObject({ status: 200, vary: 'Accept', contentType: 'application/linkset+json', body: { linkset: [{
    anchor: passportId,
    dpp: [{ href: old.href, rel: ['predecessor-version'] }, { href: passport.href }],
    [UNTP_RELATIONS[DCC_PROFILE]]: [{ href: certificate.href }],
    [UNTP_RELATIONS[DTE_PROFILE]]: [{ href: event.href }],
  }] } });
  expect(resolve('?linkType=untp:dte&17=271231', 'text/html, application/linkset+json;q=0.8')).toEqual(full);
  expect(resolve('', 'application/linkset+json;q=0').status).toBe(302);
  expect(resolve('?linkType=all')).toEqual(full);
});

it('keeps multiple current events selectable without picking a default event', () => {
  const result = resolveUntpLinks(current, [...links, link(DTE_PROFILE, 'second')], { url: passportId + '?linkType=untp:dte' });
  expect(result.status).toBe(200);
  if (result.status === 200) {
    expect(result.body.linkset[0][UNTP_RELATIONS[DTE_PROFILE]]).toHaveLength(2);
    expect(result.body.linkset[0]).not.toHaveProperty('dpp');
  }
});

it('never inherits a different item, uses a prototype key or forwards private parameters', () => {
  for (const url of [passportId + '2', passportId.split('/21/')[0], passportId.replace('id.', 'other.')]) {
    expect(resolveUntpLinks(current, links, { url }).status).toBe(404);
  }
  for (const kind of ['constructor', '__proto__', 'unknown', 'gs1:dpp']) expect(resolve('?linkType=' + kind).status).toBe(404);
  for (const q of ['?linkType=', '?linkType=dpp&linkType=untp:dte', '?17=abc', '?17=271231&17=271232', '?secret=value', '?linkType=%XX']) {
    expect(resolve(q).status).toBe(400);
  }
});

it('rejects conflicting publications, unsafe targets and stale evidence before answering', () => {
  const bad = (items: PublishedUntpLink[]) => () => resolveUntpLinks(current, items, { url: passportId });
  for (const href of [passportId, passportId + '?x=1', 'http://insecure.example/', 'https://user@issuer.example/', 'https://issuer.example/#fragment']) {
    expect(bad([{ ...passport, href }])).toThrow();
  }
  expect(bad([old])).toThrow(/current/);
  expect(bad([...links, link(UNTP_PROFILE, 'another')])).toThrow(/Ambiguous/);
  expect(bad([...links, link(DCC_PROFILE, 'different', 'r9')])).toThrow(/revision/);
  expect(bad([...links, { ...certificate, href: event.href }])).toThrow(/distinct/);
  expect(bad([{ ...passport, download: { ...passport.download, passportId: passportId + '2' } }])).toThrow(/serial/);
  expect(bad([link('dpp-passport-di@1', 'wrong')])).toThrow(/serial/);
});
