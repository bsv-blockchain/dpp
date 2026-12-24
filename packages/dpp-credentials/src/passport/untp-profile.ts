import { claims, dimensions, type Dimensions, type PublicClaim } from './untp-claims.js';
import { field, serialOf, type PublicPassport } from './model.js';
import { contextsFor, contextFor, DPP } from './untp-documents.js';

export { validateUntp, type UntpArtefacts } from './untp-documents.js';
export const UNTP_CONTEXT = contextFor('0.8.0');
export const CONTEXTS = contextsFor(DPP, '0.8.0');
export const REVISION = 'urn:bsv:dpp:passport:revision';
export const NETWORK = 'urn:bsv:dpp:passport:network';
export const LOSSES = ['native-signatures', 'native-history', 'unmapped-native-fields'] as const;
export interface ProductionFacts {
  modelNumber?: string;
  dimensions?: Dimensions;
  performanceClaim?: PublicClaim[];
  issuerName: string;
  category: { code: string; name: string; schemeId: string; schemeName: string };
  facility: { id: string; name: string };
  countryCode: string;
}

/** Construct a fresh object at each level so extra properties cannot cross the public boundary. */
export function mapProduct(passport: PublicPassport, facts: ProductionFacts, network: string) {
  const { category: c, facility: f } = facts;
  const itemNumber = serialOf(passport.passportId);
  if (!/^[A-Z]{2}$/.test(field(facts.countryCode, 'countryCode'))) throw new Error('Expected a two-letter country code');
  return {
    type: ['Product'], id: passport.passportId, name: passport.productName,
    idScheme: { type: ['IdentifierScheme'], id: 'https://id.gs1.org/01/', name: 'GS1 GTIN with serial number' },
    idGranularity: 'item', itemNumber,
    ...(facts.modelNumber && { modelNumber: field(facts.modelNumber, 'model number') }),
    ...(facts.dimensions && { dimensions: dimensions(facts.dimensions) }),
    ...(facts.performanceClaim && { performanceClaim: claims(facts.performanceClaim) }),
    productCategory: [{
      code: field(c.code, 'category code'), name: field(c.name, 'category name'),
      type: ['Classification'], idScheme: { type: ['IdentifierScheme'], id: field(c.schemeId, 'category scheme'), name: field(c.schemeName, 'category scheme name') },
    }],
    producedAtFacility: { type: ['Facility'], id: field(f.id, 'facility id'), name: field(f.name, 'facility name') },
    countryOfProduction: { countryCode: facts.countryCode },
    [REVISION]: passport.revision, [NETWORK]: network,
  };
}
