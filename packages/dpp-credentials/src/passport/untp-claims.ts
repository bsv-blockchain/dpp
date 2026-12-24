import { isDeepStrictEqual } from 'node:util';
import { field } from './model.js';

export interface NamedReference { id: string; name: string }
export interface Measure { value: number; unit: string; upperTolerance?: number; lowerTolerance?: number }
export type Dimensions = Partial<Record<'weight' | 'length' | 'width' | 'height' | 'volume', Measure>>;
export interface Criterion extends NamedReference {
  criteriaType: 'scheme-criterion' | 'scheme-profile' | 'published-standard' | 'regulation' | 'other-published-document';
  conformityTopic: NamedReference[];
}
export interface Performance {
  metric?: NamedReference;
  measure?: Measure;
  score?: { code: string; rank?: number };
  determination?: 'pass' | 'fail' | 'conditional' | 'indeterminate';
  qualitativeFinding?: string;
}
export interface PublicClaim extends NamedReference {
  claimDate: string;
  referenceCriteria: Criterion[];
  referenceStandard?: NamedReference[];
  referenceRegulation?: NamedReference[];
  claimedPerformance: Performance[];
  evidence?: { linkURL: string; linkName: string }[];
}

export function named(type: string, value: NamedReference) {
  return { type: [type], id: field(value.id, type + ' id'), name: field(value.name, type + ' name') };
}
function measure(m: Measure) {
  if (!Number.isFinite(m.value)) throw new Error('Expected a finite measure');
  const result: Measure = { value: m.value, unit: field(m.unit, 'measure unit') };
  for (const key of ['lowerTolerance', 'upperTolerance'] as const) {
    if (m[key] === undefined) continue;
    if (!Number.isFinite(m[key]) || m[key] < 0) throw new Error('Invalid measure tolerance');
    result[key] = m[key];
  }
  return result;
}
export function dimensions(input: Dimensions): Dimensions {
  const result: Dimensions = {};
  for (const key of ['weight', 'length', 'width', 'height', 'volume'] as const) {
    if (input[key]) result[key] = measure(input[key]);
  }
  if (!Object.keys(result).length) throw new Error('Empty dimensions');
  return result;
}
export function criteria(input: Criterion[]) {
  if (!input.length) throw new Error('At least one criterion is required');
  return input.map(c => {
    if (!c.conformityTopic.length) throw new Error('Missing criterion topic');
    return { ...named('Criterion', c), criteriaType: field(c.criteriaType, 'criteria type'), conformityTopic: c.conformityTopic.map(t => named('ConformityTopic', t)) };
  });
}
export function performance(input: Performance[]) {
  if (!input.length) throw new Error('At least one performance result is required');
  return input.map(p => {
    if (!p.measure && !p.score && !p.determination && !p.qualitativeFinding) throw new Error('Missing performance result');
    if (p.score?.rank !== undefined && !Number.isSafeInteger(p.score.rank)) throw new Error('Invalid score rank');
    return {
      ...(p.metric && { metric: named('PerformanceMetric', p.metric) }),
      ...(p.measure && { measure: measure(p.measure) }),
      ...(p.score && { score: { code: field(p.score.code, 'score'), ...(p.score.rank !== undefined && { rank: p.score.rank }) } }),
      ...(p.determination && { determination: field(p.determination, 'determination') }),
      ...(p.qualitativeFinding && { qualitativeFinding: field(p.qualitativeFinding, 'finding') }),
    };
  });
}
export function claims(input: PublicClaim[]) {
  return input.map(c => ({
    ...named('Claim', c), claimDate: field(c.claimDate, 'claim date'),
    referenceCriteria: criteria(c.referenceCriteria), claimedPerformance: performance(c.claimedPerformance),
    ...(c.referenceStandard && { referenceStandard: c.referenceStandard.map(r => named('Standard', r)) }),
    ...(c.referenceRegulation && { referenceRegulation: c.referenceRegulation.map(r => named('Regulation', r)) }),
    ...(c.evidence && { evidence: c.evidence.map(e => ({ linkURL: field(e.linkURL, 'evidence link'), linkName: field(e.linkName, 'link name') })) }),
  }));
}

export interface IssuingSoftware extends NamedReference {
  version: string;
  vendor: NamedReference;
}

function publicBuild(input: IssuingSoftware) {
  const vendor = field(input.vendor.id, 'software vendor id');
  if (!/^did:[a-z0-9]+:(?:[a-zA-Z0-9._:-]|%[0-9a-fA-F]{2})+$/.test(vendor) || vendor.endsWith(':') ||
      /^did:web:placeholder-domain\.com(?:$|:)/i.test(vendor)) throw new Error('Expected the registered software vendor DID');
  const id = field(input.id, 'software version id');
  const url = new URL(id);
  if (url.protocol !== 'https:' || url.username || url.password || id.includes('#') || url.href !== id) {
    throw new Error('Expected a stable HTTPS software build URI');
  }
  return {
    id, name: field(input.name, 'software name'), version: field(input.version, 'software version'),
    vendor: { id: vendor, name: field(input.vendor.name, 'software vendor name') },
  };
}

/** The registration comes from the operator, independently of the per-credential options. */
export function software(input?: IssuingSoftware, registration?: IssuingSoftware) {
  const source = registration ?? input;
  if (source === undefined) return {};
  const issuingSoftware = publicBuild(source);
  if (registration !== undefined && input !== undefined && !isDeepStrictEqual(issuingSoftware, publicBuild(input))) {
    throw new Error('Conflicting registered software build');
  }
  return { issuingSoftware };
}
