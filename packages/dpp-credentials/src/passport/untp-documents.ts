import { readFileSync } from 'node:fs';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import jsonld from 'jsonld';
import { createExternalDocumentLoader, parseExternalCredentialBytes, VC_V2_CONTEXT } from '../exchange.js';
import type { Check, JsonObject } from '../types.js';
import { digest, fail, good, object, pending } from './model.js';

export const DPP = 'DigitalProductPassport';
export const DTE = 'DigitalTraceabilityEvent';
export const DCC = 'DigitalConformityCredential';
export const EPCIS_CONTEXT = 'https://ref.gs1.org/standards/epcis/2.0.0/epcis-context.jsonld';
export type UntpType = typeof DPP | typeof DTE | typeof DCC;
export type UntpVersion = '0.7.0' | '0.8.0';
export interface UntpArtefacts {
  schema?: Uint8Array;
  context?: Uint8Array;
  dte?: Uint8Array;
  dcc?: Uint8Array;
  epcisSchema?: Uint8Array;
  epcisContext?: Uint8Array;
  vcSchema?: Uint8Array;
}
export const contextFor = (version: UntpVersion) => 'https://vocabulary.uncefact.org/untp/' + version + '/context/';
export const contextsFor = (kind: UntpType, version: UntpVersion) =>
  [VC_V2_CONTEXT, contextFor(version), ...(kind === DTE && version === '0.8.0' ? [EPCIS_CONTEXT] : [])];
const read = (path: string) => JSON.parse(readFileSync(new URL(import.meta.resolve(path)), 'utf8'));
const { files } = read('@bsv/dpp-profiles/manifests/passport/interop-v1.json') as { files: Record<string, { sha256: string }> };
const validators = new Map<string, ValidateFunction>();

function pin(name: string, bytes?: Uint8Array): Check {
  if (!bytes || !files[name]) return fail('artefact_unavailable', name + ' is required', 'indeterminate');
  return bytes.byteLength <= 262144 && digest(bytes) === files[name].sha256
    ? good(name, files[name].sha256) : fail('artefact_mismatch', name + ' digest mismatch');
}
function validate(value: JsonObject, name: string, bytes?: Uint8Array, epcis?: Uint8Array): Check {
  const check = pin(name, bytes);
  if (check.outcome !== 'verified') return check;
  let validate = validators.get(name);
  if (!validate) {
    const ajv = new Ajv2020({ strict: false, validateFormats: true });
    (addFormats as unknown as (a: Ajv2020) => void)(ajv);
    if (epcis) {
      ajv.addMetaSchema(read('ajv/dist/refs/json-schema-draft-07.json'));
      ajv.addSchema(JSON.parse(Buffer.from(epcis).toString('utf8')));
    }
    validate = ajv.compile(JSON.parse(Buffer.from(bytes!).toString('utf8')));
    validators.set(name, validate);
  }
  return validate(value) ? check : fail('schema_invalid', name + ' ' + JSON.stringify(validate.errors));
}

// Verify pins on every call, including when the compiled schema is cached.
export function validateUntp(value: JsonObject, artefacts: UntpArtefacts, kind: UntpType = DPP, version: UntpVersion = '0.8.0') {
  const epcis = kind === DTE && version === '0.8.0';
  const key = kind === DTE ? 'dte' : kind === DCC ? 'dcc' : 'schema';
  let contexts = JSON.stringify(value['@context']) === JSON.stringify(contextsFor(kind, version))
    ? pin(version + '.context.json', artefacts.context)
    : fail('context_unsupported', 'Expected the pinned contexts in order', 'unsupported');
  if (epcis && contexts.outcome === 'verified') contexts = pin('epcis-context.jsonld', artefacts.epcisContext);
  const dependency = epcis ? pin('epcis-json-schema.json', artefacts.epcisSchema) : good();
  const schema = dependency.outcome === 'verified'
    ? validate(value, version + '.' + key + '.json', artefacts[key], epcis ? artefacts.epcisSchema : undefined)
    : dependency;
  return { contexts, schema };
}

function safeTerms(value: unknown): boolean {
  if (!value || typeof value !== 'object') return true;
  return Object.entries(value).every(([name, item]) => !name.startsWith('@') && safeTerms(item));
}
async function expansion(value: JsonObject, version: UntpVersion, kind: UntpType, files: UntpArtefacts): Promise<Check> {
  const { '@context': contexts, ...terms } = value;
  if (!safeTerms(terms)) return fail('context_unsupported', 'Nested JSON-LD keywords are outside the profile', 'unsupported');
  const documents = new Map([[contextFor(version), JSON.parse(Buffer.from(files.context!).toString())]]);
  if (kind === DTE && version === '0.8.0') documents.set(EPCIS_CONTEXT, JSON.parse(Buffer.from(files.epcisContext!).toString()));
  try {
    const expanded = await jsonld.expand(value, { safe: true, documentLoader: createExternalDocumentLoader(documents) });
    if (expanded.length === 1 && expanded[0]['@id'] === value.id) return good(contextFor(version));
  } catch { /* Never fetch a missing context. */ }
  return fail('jsonld_invalid', 'Safe JSON-LD expansion failed');
}

export interface UntpDocument {
  kind?: UntpType;
  version?: UntpVersion;
  decoded?: JsonObject;
  subjectIds: string[];
  checks: Record<'parse' | 'type' | 'contexts' | 'schema' | 'vcSchema' | 'jsonld' | 'semantics', Check>;
}

function semantics(value: JsonObject, kind: UntpType, version: UntpVersion, ids: string[]): Check {
  const subject = object(value.credentialSubject);
  if (!ids.length || ids.some(id => !/^[a-z][a-z0-9+.-]*:\S+$/i.test(id)) || new Set(ids).size !== ids.length) {
    return fail('subject_invalid', 'Expected distinct subject identifiers');
  }
  if (kind === DTE) return good(...ids);
  if (!Array.isArray(subject.type) || !subject.type.includes(kind === DPP ? 'Product' : 'ConformityAttestation')) {
    return fail('subject_invalid', 'The subject type must match its credential');
  }
  const statements = kind === DPP ? subject.performanceClaim : subject.conformityAssessment;
  if (kind === DCC && (!Array.isArray(statements) || !statements.length)) return fail('assessment_missing', 'An assessment is required');
  if (Array.isArray(statements)) for (const statement of statements) {
    const row = object(statement);
    const criteria = kind === DPP ? row.referenceCriteria : row.assessmentCriteria;
    const results = kind === DPP ? row.claimedPerformance : row.assessedPerformance;
    const topics = (source: JsonObject) => Array.isArray(source.conformityTopic) && source.conformityTopic.length > 0;
    if (!Array.isArray(criteria) || !criteria.length || (version === '0.8.0' ? criteria.some(c => !topics(object(c))) : !topics(row))) {
      return fail('criteria_missing', 'Each claim or assessment needs criteria and conformity topics');
    }
    if (!Array.isArray(results) || !results.length || results.some(item => {
      const r = object(item);
      return !r.measure && !r.score && !r.determination && !r.qualitativeFinding;
    })) return fail('performance_missing', 'Empty performance result');
    if (kind === DCC && ![row.assessedFacility, row.assessedProduct, row.assessedOrganisation].some(v =>
      Array.isArray(v) ? v.length > 0 : typeof object(v).id === 'string')) return fail('assessment_object_missing', 'The assessed object is required');
  }
  return good(kind);
}

/** Untrusted structure only. This routine never grants authority or accepts an unsigned sample. */
export async function inspectUntpDocument(bytes: Uint8Array, artefacts: UntpArtefacts): Promise<UntpDocument> {
  const checks: UntpDocument['checks'] = {
    parse: pending(), type: pending(), contexts: pending(), schema: pending(), vcSchema: pending(), jsonld: pending(), semantics: pending(),
  };
  let decoded: JsonObject;
  try {
    const parsed = parseExternalCredentialBytes(bytes);
    decoded = parsed.credential;
    checks.parse = good(parsed.digest);
  } catch (error) {
    return { checks: { ...checks, parse: fail('parse', String(error)) }, subjectIds: [] };
  }
  const types = decoded.type;
  const kinds = [DPP, DTE, DCC].filter(k => Array.isArray(types) && types.includes(k));
  const version = (['0.7.0', '0.8.0'] as const).find(v => Array.isArray(decoded['@context']) && decoded['@context'][1] === contextFor(v));
  checks.vcSchema = validate(decoded, 'w3c.schema.json', artefacts.vcSchema);
  if (kinds.length !== 1 || !version || !Array.isArray(types) || !types.includes('VerifiableCredential')) {
    checks.type = fail('profile_unsupported', 'Expected one recognised version and credential type', 'unsupported');
    return { decoded, subjectIds: [], checks };
  }
  const kind = kinds[0] as UntpType;
  checks.type = good(kind, version);
  Object.assign(checks, validateUntp(decoded, artefacts, kind, version));
  const subjects = Array.isArray(decoded.credentialSubject) ? decoded.credentialSubject : [decoded.credentialSubject];
  const subjectIds = subjects.map(s => object(s)[kind === DTE && version === '0.8.0' ? 'eventID' : 'id']).map(id => typeof id === 'string' ? id : '');
  if (checks.schema.outcome === 'verified') {
    checks.semantics = semantics(decoded, kind, version, subjectIds);
    if (checks.contexts.outcome === 'verified') checks.jsonld = await expansion(decoded, version, kind, artefacts);
  }
  return { decoded, kind, version, subjectIds, checks };
}
