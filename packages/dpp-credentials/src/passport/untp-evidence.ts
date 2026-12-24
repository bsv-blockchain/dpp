/** Standalone evidence with its own issuer, authority grant, immutable bytes and status slot. */
import { resolveIssuer } from './issuer.js';
import { isDeepStrictEqual } from 'node:util';
import { verifyTemporal } from '../temporal.js';
import type { Check, Credential, JsonObject } from '../types.js';
import { issueOnce } from './issuance.js';
import { signJws } from './jose.js';
import {
  DCC_PROFILE, DTE_PROFILE, digest, fail, field, good, object, publicFields,
  type IssueOptions, type PassportIssuer, type PassportSigner, type PublicPassport,
} from './model.js';
import { criteria, named, performance, software, type IssuingSoftware, type Criterion, type NamedReference, type Performance } from './untp-claims.js';
import { contextsFor, DCC, DPP, DTE, inspectUntpDocument, type UntpArtefacts } from './untp-documents.js';
import { LOSSES, NETWORK, REVISION } from './untp-profile.js';
import { verifyUntpCredential, type UntpReader } from './untp-reader.js';

interface EvidenceOptions extends IssueOptions, NamedReference {
  issuerName: string;
  issuingSoftware?: IssuingSoftware;
  signer: PassportSigner<'ES256K'>;
  artefacts: UntpArtefacts;
}
export interface EventOptions extends EvidenceOptions {
  eventTime: string;
  eventTimeZoneOffset: string;
  action: 'ADD' | 'OBSERVE' | 'DELETE';
  bizStep: string;
  disposition: string;
  readPoint: string;
}
export interface ConformityOptions extends EvidenceOptions {
  assessorLevel: 'first-party' | 'second-party' | 'third-party' | 'unspecified';
  assessmentLevel: 'authority-derived' | 'scheme-derived' | 'unspecified';
  evidenceSelection: 'self-declared' | 'cab-controlled' | 'independent-source' | 'mixed-source';
  attestationType: 'certification' | 'declaration' | 'audit' | 'peer' | 'inspection' | 'testing' | 'verification' | 'validation' | 'calibration';
  issuedToParty: NamedReference;
  assessments: (NamedReference & { assessmentDate: string; assessmentCriteria: Criterion[]; assessedPerformance: Performance[] })[];
}

async function issueEvidence(
  config: PassportIssuer, passport: PublicPassport, kind: typeof DCC | typeof DTE, credentialSubject: unknown, options: EvidenceOptions,
) {
  config = await resolveIssuer(config);
  const profile = kind === DCC ? DCC_PROFILE : DTE_PROFILE;
  const ref = { ...passport, evidenceId: field(options.id, 'evidence id') };
  const { validFrom, validUntil, signer, artefacts } = options;
  const issuer = named('Party', { id: config.issuer, name: options.issuerName });
  const claims = { issuer, name: field(options.name, 'name'), credentialSubject, ...software(options.issuingSoftware, config.registeredSoftware) };
  return issueOnce(config, profile, ref, claims, options, signer.id, LOSSES, async (id, credentialStatus) => {
    const value = {
      '@context': contextsFor(kind, '0.8.0'), type: [kind, 'VerifiableCredential'], id, ...claims,
      validFrom, ...(validUntil === undefined ? {} : { validUntil }), credentialStatus,
      [REVISION]: ref.revision, [NETWORK]: config.network,
    };
    const doc = await inspectUntpDocument(Buffer.from(JSON.stringify(value)), artefacts);
    for (const check of [...Object.values(doc.checks), verifyTemporal(value as unknown as Credential, validFrom)]) {
      if (check.outcome !== 'verified') throw new Error(check.issues[0].message);
    }
    const bytes = await signJws(config, signer, value as JsonObject);
    return { bytes, mediaType: 'application/vc+jwt', sha256: digest(bytes), credentialId: id, issuer: config.issuer };
  });
}

/** One EPCIS ObjectEvent for this serial. An event is never a new passport revision. */
export function exportTraceabilityEvent(config: PassportIssuer, input: PublicPassport, options: EventOptions) {
  const passport = publicFields(input);
  return issueEvidence(config, passport, DTE, [{
    type: 'ObjectEvent', eventID: field(options.id, 'event id'), epcList: [passport.passportId],
    eventTime: field(options.eventTime, 'event time'), eventTimeZoneOffset: field(options.eventTimeZoneOffset, 'event offset'),
    action: field(options.action, 'action'), bizStep: field(options.bizStep, 'business step'),
    disposition: field(options.disposition, 'disposition'), readPoint: { id: field(options.readPoint, 'read point') },
  }], options);
}

export function exportConformityCredential(config: PassportIssuer, input: PublicPassport, options: ConformityOptions) {
  const passport = publicFields(input);
  return issueEvidence(config, passport, DCC, {
    ...named('ConformityAttestation', options), issuedToParty: named('Party', options.issuedToParty),
    assessorLevel: field(options.assessorLevel, 'assessor level'), assessmentLevel: field(options.assessmentLevel, 'assessment level'),
    evidenceSelection: field(options.evidenceSelection, 'evidence selection'), attestationType: field(options.attestationType, 'attestation type'),
    conformityAssessment: options.assessments.map(a => ({
      ...named('ConformityAssessment', a), assessmentDate: field(a.assessmentDate, 'assessment date'),
      assessmentCriteria: criteria(a.assessmentCriteria), assessedPerformance: performance(a.assessedPerformance),
      assessedProduct: [{ product: named('Product', { id: passport.passportId, name: passport.productName }) }],
    })),
  }, options);
}

const rows = (input: unknown) => Array.isArray(input) ? input.map(object) : [];

/** Verify both originals afresh. Only a direct link and exact assessment of the same claim count as support. */
export async function verifyClaimEvidence(
  passport: { reader: UntpReader; bytes: Uint8Array }, conformity: { reader: UntpReader; bytes: Uint8Array },
  claimId: string, artefacts: UntpArtefacts,
): Promise<Check> {
  const [dpp, dcc] = await Promise.all([passport, conformity].map(x => verifyUntpCredential(x.reader, x.bytes, artefacts)));
  if (!dpp.accepted || !dcc.accepted || dpp.kind !== DPP || dcc.kind !== DCC || dpp.version !== '0.8.0' || dcc.version !== dpp.version ||
      passport.reader.evaluationTime !== conformity.reader.evaluationTime) return fail('evidence_unverified', 'Both credentials must verify at the same time');
  const product = object(dpp.decoded?.credentialSubject);
  const attestation = object(dcc.decoded?.credentialSubject);
  if (attestation.assessorLevel !== 'third-party' || passport.reader.issuer === conformity.reader.issuer ||
      (dcc.decoded?.[REVISION] !== undefined && dcc.decoded[REVISION] !== product[REVISION]) ||
      (dcc.decoded?.[NETWORK] !== undefined && dcc.decoded[NETWORK] !== product[NETWORK])) {
    return fail('evidence_mismatch', 'Expected an independent assessment for this product revision and network');
  }
  const claims = rows(product.performanceClaim).filter(c => c.id === claimId);
  if (claims.length !== 1 || !rows(claims[0].evidence).some(e => e.linkURL === dcc.decoded?.id) ||
      object(attestation.issuedToParty).id !== passport.reader.issuer) return fail('evidence_mismatch', 'Claim, evidence link or recipient mismatch');
  const assessment = rows(attestation.conformityAssessment).find(a =>
    rows(a.assessedProduct).some(item => object(item.product).id === product.id) &&
    isDeepStrictEqual(a.assessmentCriteria, claims[0].referenceCriteria) && isDeepStrictEqual(a.assessedPerformance, claims[0].claimedPerformance));
  return assessment ? good(dpp.sha256, dcc.sha256, claimId) : fail('assessment_mismatch', 'Product, criteria or performance mismatch');
}
