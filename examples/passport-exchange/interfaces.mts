// Compile this against the installed archives. The application supplies trusted grants, public facts and signers.
import type { DatabaseSync } from 'node:sqlite';
import {
  type ConformityOptions, type EventOptions, type UntpReader, type UntpVerification,
  loadPassportExchange, loadUntpExchange, type IssuedPassport, type PassportInspection, type PassportIssuer,
  type PassportReader, type PassportSigner, type PublicPassport, type PublishedUntpLink, type UntpInspection, type UntpOptions,
} from '@bsv/dpp-credentials/exchange';

export async function discover(
  current: PublicPassport, published: PublishedUntpLink[], url: string, accept?: string,
) {
  const { resolveUntpLinks } = await loadUntpExchange();
  return resolveUntpLinks(current, published, { url, accept });
}

export async function issueDownloads(
  db: DatabaseSync, policy: Omit<PassportIssuer, 'store'>, passport: PublicPassport,
  signer: PassportSigner<'P-256'>, options: UntpOptions,
): Promise<{ w3c: IssuedPassport; untp: IssuedPassport }> {
  const vc = await loadPassportExchange();
  const exchange = await loadUntpExchange();
  const issuer: PassportIssuer = { ...policy, store: new vc.SqlitePassportStore(db) };
  const { validFrom, validUntil } = options;
  const w3c = await vc.issuePassport(issuer, passport, { signer, validFrom, validUntil });
  const untp = await exchange.exportUntp(issuer, passport, options);
  return { w3c, untp };
}

export async function checkDownloads(
  reader: PassportReader, w3c: Uint8Array, jwt: Uint8Array, artefacts: UntpOptions['artefacts'],
): Promise<{ w3c: PassportInspection; untp: UntpInspection }> {
  const vc = await loadPassportExchange();
  const exchange = await loadUntpExchange();
  return { w3c: await vc.verifyPassport(reader, w3c), untp: await exchange.importUntp(reader, jwt, artefacts) };
}

export async function issueEvidence(
  assessor: PassportIssuer, publisher: PassportIssuer, passport: PublicPassport,
  assessment: ConformityOptions, event: EventOptions,
) {
  const untp = await loadUntpExchange();
  const certificate = await untp.exportConformityCredential(assessor, passport, assessment);
  const trace = await untp.exportTraceabilityEvent(publisher, passport, event);
  return { certificate, trace };
}

export async function readExternal(
  policy: UntpReader, original: Uint8Array, artefacts: UntpOptions['artefacts'],
): Promise<UntpVerification> {
  const untp = await loadUntpExchange();
  return untp.verifyUntpCredential(policy, original, artefacts);
}
