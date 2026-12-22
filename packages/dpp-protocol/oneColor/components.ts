/** General item associations have an effective interval. Installing or
 * removing a component neither consumes stock nor spends a passport. */
import { Utils } from '@bsv/sdk'
import { encodeStrictCbor } from '@bsv/templates'
import { EPCIS_LIFECYCLE_CONTEXT } from '@bsv/dpp-credentials/epcis-lifecycle'
import { validateEpcisDocument } from '@bsv/dpp-credentials/epcis-source'
import { readGeneralPassport, type GeneralExpectations } from './index.js'
import { checkAncestry, endpoint } from './allocationPlan.js'
import { check, digest, message, Refusal, sameMap, utc, verifies, type Endpoint } from './record.js'
import type { Branch } from './inspection.js'
import type { State } from './reader.js'

export type ComponentChange = {
  format: 'dpp-component@1', network: 'test', parent: Endpoint, component: Endpoint, installation?: string,
  event: {
    type: 'AssociationEvent', eventID: string, eventTime: string, eventTimeZoneOffset: '+00:00',
    action: 'ADD' | 'DELETE', parentID: string, childEPCs: [string],
  }
}
export type Association = { change: ComponentChange, parentSignature: string, componentSignature: string }
export type ComponentPolicy = { items: GeneralExpectations[], eventIds: string[] }
export type ComponentReport = {
  reportVersion: 'dpp-1color-components@1'
  status: 'verified' | 'incomplete' | 'refused'
  reason?: string
  intervals: { parent: string, component: string, installation: string, from: string, removal?: string, until?: string }[]
}
export function componentProof(change: ComponentChange, role: 'parent' | 'component') {
  return message('component-' + role, 'association ' + digest(encodeStrictCbor(change)), encodeStrictCbor(change))
}

class Missing extends Refusal {}
function need(value: unknown, reason: string): asserts value {
  if (!value) throw new Missing(reason)
}

/** The verifier supplies the expected events and items independently.
 * Rebuild the two endpoints and direction before using any lookup result. */
export function reviewComponents(
  policy: ComponentPolicy, histories: (Branch & { passportId: string })[], changes: Association[], artefactsDir?: string,
): ComponentReport {
  const report: ComponentReport = { reportVersion: 'dpp-1color-components@1', status: 'incomplete', intervals: [] }
  try {
    check(policy.items.length <= 64 && policy.eventIds.length <= 256 && changes.length <= 512 &&
      new Set(policy.eventIds).size === policy.eventIds.length, 'bad-component-policy')
    const branches = new Map<string, State[]>()
    const subjects = new Set<string>()
    for (const pin of policy.items) {
      check(!branches.has(pin.passportId) && !subjects.has(pin.subject) && pin.subject.startsWith('item:'), 'duplicate-item')
      subjects.add(pin.subject)
      const branch = histories.find(b => b.passportId === pin.passportId)
      need(branch, 'missing-item')
      const read = readGeneralPassport(branch.transactions, pin, branch.acceptances, undefined, branch.fundingTransactions)
      check(read.continuity !== 'broken', read.refusal ?? 'broken-item')
      need(read.continuity === 'verified', 'incomplete-item')
      branches.set(pin.passportId, read.history)
    }
    check(histories.length === branches.size, 'competing-history')
    const events = new Map<string, Association>()
    for (const decision of changes) {
      const id = decision.change.event.eventID
      const previous = events.get(id)
      check(policy.eventIds.includes(id) && (!previous || sameMap(previous, decision)), 'conflicting-event')
      events.set(id, decision)
    }
    const edges = new Map<string, Set<string>>()
    let last = ''
    for (const id of policy.eventIds) {
      const decision = events.get(id)
      need(decision, 'missing-association')
      const { change, componentSignature, parentSignature } = decision
      const { event, installation } = change
      const { action, eventTime } = event
      check(utc(eventTime) && eventTime > last && (action === 'ADD' || action === 'DELETE'), 'bad-event-order')
      last = eventTime
      const item = (role: 'parent' | 'component', signature: string) => {
        const history = branches.get(change[role].passportId)
        need(history, 'missing-item')
        const state = history.filter(s => s.body.timestamp <= eventTime).at(-1)
        check(state && state.body.status === 'active' && sameMap(change[role], endpoint(state)), 'wrong-component-state')
        check(typeof signature === 'string' && /^(?:[0-9a-f]{2}){1,72}$/.test(signature) &&
          verifies(state.body.controller, componentProof(change, role), Uint8Array.from(Utils.toArray(signature, 'hex'))),
        'bad-component-signature')
        return state.body
      }
      const parent = item('parent', parentSignature)
      const component = item('component', componentSignature)
      check(Object.keys(decision).length === 3 && sameMap(change, {
        format: 'dpp-component@1', network: 'test', parent: change.parent, component: change.component,
        ...(action === 'DELETE' && { installation }),
        event: { type: 'AssociationEvent', eventID: id, eventTime, eventTimeZoneOffset: '+00:00',
          action, parentID: parent.subject, childEPCs: [component.subject] },
      }), 'wrong-association')
      let schema: string
      try {
        schema = validateEpcisDocument({
          '@context': [EPCIS_LIFECYCLE_CONTEXT.iri], type: 'EPCISDocument', schemaVersion: '2.0',
          creationDate: eventTime, epcisBody: { eventList: [event] },
        }, { artefactsDir }).schema
      } catch { throw new Missing('schema-unavailable') }
      check(schema === 'pass', 'bad-association-event')
      const from = parent.passportId, to = component.passportId
      const current = report.intervals.find(i => i.component === to && !i.until)
      if (action === 'ADD') {
        check(!current, 'already-installed')
        const children = edges.get(from) ?? new Set<string>()
        children.add(to)
        edges.set(from, children)
        checkAncestry(edges)
        report.intervals.push({ parent: from, component: to, installation: id, from: eventTime })
      } else {
        check(current && current.parent === from && current.installation === installation, 'wrong-installation')
        edges.get(from)!.delete(to)
        Object.assign(current, { removal: id, until: eventTime })
      }
    }
    need(report.intervals.length, 'missing-association')
    report.status = 'verified'
  } catch (error) {
    report.status = error instanceof Missing ? 'incomplete' : 'refused'
    report.reason = error instanceof Refusal ? error.message : 'bad-association'
    report.intervals = []
  }
  return report
}
