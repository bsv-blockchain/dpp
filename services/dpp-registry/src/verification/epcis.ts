import { EPCIS_GS1_ARTEFACTS, readGs1Artefact } from '@bsv/dpp-credentials'
import { classifyEpcisIdentifier, EPCIS_CONTEXT_IRI, validateEpcisDocument } from '@bsv/dpp-credentials/epcis-source'
import {
  EPCIS_LIFECYCLE_CONTEXT, EPCIS_LIFECYCLE_EVENT_SCHEMA, type EpcisLifecycleComparisonInput,
} from '@bsv/dpp-credentials/epcis-lifecycle'
import { parseGs1DigitalLinkUri } from '@bsv/dpp-profiles'
import type { PartialCheck } from '@bsv/dpp-protocol'
import type { VerificationContext } from '../model.js'

/** An explicit, offline startup check. Neither the schema nor the context comes from the submitter. */
export async function loadSchema(dir: string): Promise<NonNullable<VerificationContext['schemaCheck']>> {
  if (!dir) throw new Error('A GS1 artefacts directory is required')
  const [schema, context] = EPCIS_GS1_ARTEFACTS
  if (schema.sha256 !== EPCIS_LIFECYCLE_EVENT_SCHEMA.sha256 || context.sha256 !== EPCIS_LIFECYCLE_CONTEXT.sha256) {
    throw new Error('The selected GS1 artefacts do not match the lifecycle profile')
  }
  readGs1Artefact(schema, { dir })
  readGs1Artefact(context, { dir })
  return (event) => {
    // The public validator accepts a document. Its enclosing fields are local
    // validation context and are never included in the signed bytes.
    let result
    try {
      result = validateEpcisDocument({
        type: 'EPCISDocument', '@context': [EPCIS_CONTEXT_IRI], schemaVersion: '2.0',
        creationDate: event.eventTime, epcisBody: { eventList: [event] },
      }, { artefactsDir: dir })
    } catch {
      // The validator compiles on first use. A missing mount must not expose
      // a local path or make the issuer responsible for an operator outage.
      return { status: 'unknown', reasonCode: 'schema-unavailable' }
    }
    const failures = result.findings.filter(f => f.severity === 'error')
    if (result.schema !== 'pass' || failures.length) {
      return { status: 'fail', reasonCode: 'schema-invalid', detail: failures.slice(0, 10).map(({ code, path }) => ({ code, path })) }
    }
    return { status: 'pass', evidenceRefs: ['sha256:' + schema.sha256, 'sha256:' + context.sha256] }
  }
}

type Product = { gtin: string, serial?: string } | { invalid: boolean }

function product(value: string, allowEpc: boolean): Product {
  if (allowEpc && value.startsWith('urn:epc:')) {
    const id = classifyEpcisIdentifier('identifier', value)
    if (!id.gtin || id.problem) return { invalid: false }
    if (id.serial == null) return { gtin: id.gtin }
    try { return { gtin: id.gtin, serial: decodeURIComponent(id.serial) } } catch { return { invalid: false } }
  }
  if (/[\u0000-\u0020\u007f]/u.test(value)) return { invalid: false }
  const link = parseGs1DigitalLinkUri(value)
  if (link.kind !== 'uncompressed') return { invalid: link.kind === 'invalid' && link.reason === 'primary-key-not-a-gtin' }
  if (!link.primaryKey.checkDigitValid) return { invalid: true }
  return { gtin: link.primaryKey.value, serial: link.qualifiers.find(q => q.ai === '21')?.value }
}

/** Compare parsed identities without rewriting the identifiers the issuer signed. */
export function compareProduct({ identifier, passportId, level }: EpcisLifecycleComparisonInput): PartialCheck {
  const passport = product(passportId, false)
  const event = product(identifier, true)
  if (('invalid' in passport && passport.invalid) || ('invalid' in event && event.invalid)) {
    return { status: 'fail', reasonCode: 'x-gtin-invalid' }
  }
  if ('invalid' in passport || 'invalid' in event || !passport.serial) {
    return { status: 'unknown', reasonCode: 'x-comparison-unsupported' }
  }
  if (passport.gtin !== event.gtin) return { status: 'fail', reasonCode: 'subject-mismatch' }
  if (level === 'class') return { status: 'pass', detail: 'Only the class GTIN was compared. Individual participation is unknown.' }
  if (!event.serial) return { status: 'fail', reasonCode: 'x-class-as-item' }
  return event.serial === passport.serial ? { status: 'pass' } : { status: 'fail', reasonCode: 'subject-mismatch' }
}
