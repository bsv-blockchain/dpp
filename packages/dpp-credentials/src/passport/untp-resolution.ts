/** Public GET resolution for one serial. The host selects the current revision and public downloads.
 * Discovery neither verifies a target nor grants access to any private data. No URL is fetched here. */
import { LINKSET_MEDIA_TYPE, parseAcceptHeader, parseGs1DigitalLinkUri, type LinksetDocument } from '@bsv/dpp-profiles';
import { DCC_PROFILE, DTE_PROFILE, UNTP_PROFILE, field, serialOf, type IssuedPassport, type PassportRef } from './model.js';

export const UNTP_RELATIONS = {
  [UNTP_PROFILE]: 'dpp',
  [DCC_PROFILE]: 'https://test.uncefact.org/vocabulary/link-type/dcc',
  [DTE_PROFILE]: 'https://test.uncefact.org/vocabulary/link-type/dte',
} as const;

export interface PublishedUntpLink {
  href: string;
  download: Pick<IssuedPassport, 'profile' | 'passportId' | 'revision' | 'mediaType'>;
}

export type UntpResolution =
  | { status: 200; vary: 'Accept'; contentType: typeof LINKSET_MEDIA_TYPE; body: LinksetDocument }
  | { status: 302; vary: 'Accept'; location: string }
  | { status: 400 | 404; vary: 'Accept' };

const aliases = new Map([
  ['untp:dpp', 'dpp'], ['untp:dcc', UNTP_RELATIONS[DCC_PROFILE]], ['untp:dte', UNTP_RELATIONS[DTE_PROFILE]],
]);
const titles = { [UNTP_PROFILE]: 'Digital Product Passport', [DCC_PROFILE]: 'Digital Conformity Credential', [DTE_PROFILE]: 'Digital Traceability Event' };

/** Never infer the latest revision from array order, a lexicographic sort or a request parameter. */
export function resolveUntpLinks(
  current: PassportRef, published: readonly PublishedUntpLink[], request: { url: string; accept?: string },
): UntpResolution {
  const { passportId: anchor, revision } = current;
  serialOf(anchor);
  field(revision, 'current revision');
  const vary = 'Accept' as const;
  if (request.url.split('?', 1)[0] !== anchor || !published.length) return { status: 404, vary };
  if (request.url.includes('#') || /%(?![0-9a-f]{2})/i.test(request.url)) return { status: 400, vary };
  const query = new URL(request.url).searchParams;
  const types = query.getAll('linkType');
  if (types.length > 1 || types[0] === '') return { status: 400, vary };
  const requested = types[0] ?? 'dpp';
  const wanted = aliases.get(requested) ?? requested;
  const all = wanted === 'linkset' || wanted === 'all' || parseAcceptHeader(request.accept).includes(LINKSET_MEDIA_TYPE);

  const targets = new Set<string>();
  const revisions = new Set<string>();
  const links: Record<string, { href: string; title: string; type: string; rel?: string[] }[]> = {};
  for (const { href, download } of published) {
    const { profile, mediaType } = download;
    if (download.passportId !== anchor || mediaType !== 'application/vc+jwt' ||
        (profile !== UNTP_PROFILE && profile !== DCC_PROFILE && profile !== DTE_PROFILE)) {
      throw new Error('Unexpected UNTP download for this serial');
    }
    const target = new URL(href);
    if (target.protocol !== 'https:' || target.username || target.password || target.href !== href ||
        href.includes('#') || href.split('?', 1)[0] === anchor || targets.has(href)) {
      throw new Error('Expected a distinct public HTTPS download');
    }
    targets.add(href);
    const previous = field(download.revision, 'download revision') !== revision;
    if (profile === UNTP_PROFILE) {
      if (revisions.has(download.revision)) throw new Error('Ambiguous passport revision');
      revisions.add(download.revision);
    } else if (previous) throw new Error('Evidence belongs to another revision');
    const relation = UNTP_RELATIONS[profile];
    (links[relation] ??= []).push({
      href, title: titles[profile], type: mediaType, ...(previous && { rel: ['predecessor-version'] }),
    });
  }
  if (!revisions.has(revision)) throw new Error('Missing current passport');
  const matches = Object.hasOwn(links, wanted) ? links[wanted].filter(link => !link.rel) : [];
  if (all || matches.length > 1) {
    const entry = all ? links : { [wanted]: matches };
    return { status: 200, vary, contentType: LINKSET_MEDIA_TYPE, body: { linkset: [{ anchor, ...entry }] } };
  }
  if (!matches.length) return { status: 404, vary };

  // Only forward recognised GS1 data attributes. Preserve the registered URL's own query bytes.
  query.delete('linkType');
  let location = matches[0].href;
  if (query.size) {
    const parsed = parseGs1DigitalLinkUri(anchor + '?' + query);
    const registered = new URL(location).searchParams;
    if (parsed.kind !== 'uncompressed' || parsed.dataAttributes.length !== query.size ||
        parsed.dataAttributes.some(a => !a.validated || registered.has(a.ai) || query.getAll(a.ai).length !== 1)) {
      return { status: 400, vary };
    }
    location += (location.includes('?') ? '&' : '?') + query;
  }
  return { status: 302, vary, location };
}
