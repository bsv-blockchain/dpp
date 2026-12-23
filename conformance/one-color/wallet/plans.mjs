// Rebuild each decision from the participating wallets' enrolled products
// and verified outpoints. Proposed roles and messages are never signing inputs.
import { digest, encode, equal, keys, requireThat as check, signature, time } from '../wire.mjs'
import { approvalRef, point, proofOfProduct, reference } from '../relations.mjs'

const event = (changeReason, references) => ({ eventFormat: 'dpp-event@1', changeReason, references })
const mandated = (member, grams) => {
  const { passportId, subject, issuer, publisher, funding, issueDestination } = member.pin
  return { passportId, subject, issuer, publisher, funding, destination: issueDestination,
    evidenceDigest: proofOfProduct(member), grams }
}
const validMass = n => Number.isSafeInteger(n) && n > 0 && n <= 1_000_000_000
const sum = rows => rows.reduce((n, row) => n + row.grams, 0)
const ids = group => group.map(r => r.passportId)
const end = entry => point(entry.history, entry.tip)
const gramsOf = entry => JSON.parse(entry.publicJSON).netMassGrams

function planFor(plan, members, rules) {
  const { processId, approvedAt, expiresAt } = plan
  const allocation = rules.profile === 'example-rice-lot@2'
  const common = { format: allocation ? 'dpp-allocation@1' : 'dpp-replacement@1', network: 'test',
    profile: rules.profile, profileDigest: rules.bindingDigest, processId, approvedAt, expiresAt }
  check(typeof processId === 'string' && /^[a-z0-9-]{1,64}$/.test(processId) &&
    time(approvedAt) && time(expiresAt) && approvedAt < expiresAt, 'bad-window')
  const sources = allocation ? plan.sources : [plan.source]
  const outputs = allocation ? plan.outputs : [plan.result]
  check([sources, outputs].every(list => Array.isArray(list) && list.length >= 1 && list.length <= 16),
    'bad-participant-count')
  const all = [...ids(sources), ...ids(outputs)]
  check(new Set(all).size === all.length, 'cyclic-relationship')
  check(all.every(id => members.has(id) && !members.get(id).work &&
    (!members.get(id).released || members.get(id).released < approvedAt)), 'double-allocation')
  const roles = []
  const inputs = sources.map(source => {
    const id = source.passportId
    const member = members.get(id)
    const prior = member.tip
    check(prior?.body.status === 'active' && prior.body.timestamp < approvedAt && prior.recordId === source.recordId,
      'wrong-source')
    const { issuer, controller } = prior.body
    roles.push({ role: 'source', passportId: id, signer: issuer })
    const from = { ...end(member), recordDigest: prior.recordDigest, controller }
    if (!allocation) return { ...from, issuer, outcome: 'retire' }
    roles.push({ role: 'controller', passportId: id, signer: controller })
    const { grams, remainingGrams } = source
    check(validMass(grams) && (remainingGrams === 0 || validMass(remainingGrams)) &&
      grams + remainingGrams === member.balance, 'wrong-balance')
    return { ...from, grams, remainingGrams }
  })
  const results = outputs.map(({ passportId }) => {
    const member = members.get(passportId)
    check(!member.tip && !member.root, 'reused-result')
    const { issuer, publisher, funding, destinations } = member.pin
    roles.push({ role: 'issuer', passportId, signer: issuer })
    if (allocation) return mandated(member, gramsOf(member))
    return { position: 0, passportId, issuer, publisher, funding, destination: destinations[issuer] }
  })
  if (allocation) {
    const { lossGrams } = plan
    check(results.every(o => validMass(o.grams)) && (lossGrams === 0 || validMass(lossGrams)) &&
      sum(inputs) === sum(results) + lossGrams, 'mass-imbalance')
    check(equal(plan, { ...common, unit: 'GRM', basis: 'net', toleranceGrams: 0,
      sources: inputs, outputs: results, lossGrams, lossReason: lossGrams ? 'milling' : 'none' }), 'wrong-plan')
  } else {
    const source = members.get(inputs[0].passportId), target = members.get(results[0].passportId)
    const subject = source.pin.subject, evidenceDigest = proofOfProduct(source)
    check(subject === target.pin.subject && evidenceDigest === proofOfProduct(target) &&
      equal(plan, { ...common, subject, evidenceDigest, source: inputs[0], result: results[0] }), 'wrong-plan')
  }
  return { plan, allocation, inputs, results, roles, holds: new Map(), issues: new Map(), decisions: new Set() }
}

const ordered = (entries, map) => ids(entries).map(id => map.get(id).point)

function checkResult(work, result) {
  check(work?.allocation && !work.receipt, 'unexpected-result')
  const { holds, issues, inputs, results, plan } = work
  check(issues.size === results.length && holds.size === inputs.length, 'missing-issue')
  const { measuredAt, confirmedAt } = result
  check(time(measuredAt) && time(confirmedAt) && confirmedAt < plan.expiresAt &&
    [...holds.values()].every(h => h.at < measuredAt) &&
    [...issues.values()].every(h => measuredAt <= h.at && h.at < confirmedAt), 'wrong-measurement-window')
  check(equal(result, { format: 'dpp-allocation-result@1', approval: work.hash, measuredAt, confirmedAt,
    holds: ordered(inputs, holds), issues: ordered(results, issues) }), 'wrong-result')
}

function proof(work, i, result) {
  const { role, passportId, signer } = work.roles[i]
  const { plan, allocation } = work
  const domain = allocation ? result ? 'allocation-result' : 'allocation-plan' : 'replacement-' + role
  const key = allocation ? 'allocation ' + plan.processId + ' ' + i : role + ' ' + plan.processId
  const parts = allocation ? [encode({ role, passportId }), encode(result ?? plan)] : [encode(plan)]
  return { signer, role, passportId, key, domain, parts }
}

async function verify(work, doc) {
  const { allocation, roles } = work
  const signatures = allocation ? doc.signatures : [doc.sourceSignature, doc.issuerSignature]
  check(keys(doc, allocation ? doc.result ? 'result signatures' : 'plan signatures' :
    'plan sourceSignature issuerSignature') && Array.isArray(signatures) && signatures.length === roles.length,
  'missing-approvals')
  for (let i = 0; i < roles.length; i++) {
    const { signer, key, domain, parts } = proof(work, i, doc.result)
    await signature(signer, key, 'dpp-1color@1/' + domain, parts, signatures[i], 'bad-plan-signature')
  }
}

function required(work, id, at) {
  const { plan, holds, issues, inputs, results, decisions, allocation, receipt } = work
  check(at > plan.approvedAt && at < plan.expiresAt, 'outside-plan')
  const approval = approvalRef(plan.format, work.hash)
  const source = inputs.find(s => s.passportId === id)
  if (source && !holds.has(id)) return { op: 'UPDATE', event: event('hold', [approval]) }
  check(holds.size === inputs.length, 'missing-reservation')
  if (!source) {
    check(!issues.has(id), 'pending-closure')
    check([...holds.values()].every(h => h.at < at), 'wrong-issue-window')
    return { op: 'ISSUE', event: event('succession',
      [approval, ...ordered(inputs, holds).map(p => reference('source', p))]) }
  }
  check(issues.size === results.length, 'missing-issue')
  check(!decisions.has(id), 'pending-closure')
  const refs = [approval]
  if (allocation) {
    check(receipt, 'missing-result')
    check(receipt.result.confirmedAt < at, 'premature-closure')
    refs.push({ purpose: 'detail', representation: receipt.result.format, digest: digest(receipt) })
  } else check([...issues.values()][0].at < at, 'premature-closure')
  refs.push(...ordered(results, issues).map(p => reference('successor', p)),
    { purpose: 'target', recordId: holds.get(id).point.recordId })
  return source.remainingGrams
    ? { op: 'UPDATE', event: event('profile:allocation', refs) }
    : { op: 'RETIRE', event: event('succession', refs) }
}

// A plan takes effect across all participants at once. Until every decision
// is present, only the next named action can advance a reserved branch.
export async function replay(entries, documents, rules, now) {
  const { approvals, receipts } = documents
  const members = new Map(entries.map(e => [e.pin.passportId, { ...e }]))
  const processes = new Map(), seen = new Set()
  const stream = [
    ...entries.flatMap(e => e.history.map(state => ({ at: state.body.timestamp, state }))),
    ...approvals.map(doc => ({ at: doc.plan.approvedAt, doc })),
    ...receipts.map(doc => ({ at: doc.result.confirmedAt, doc })),
  ]
  check(stream.every(e => time(e.at) && e.at <= now), 'future-evidence')
  stream.sort((a, b) => a.at.localeCompare(b.at))
  for (const { at, doc, state } of stream) {
    if (doc?.plan) {
      const work = planFor(doc.plan, members, rules)
      check(!seen.has(work.plan.processId), 'replayed-process')
      seen.add(work.plan.processId)
      await verify(work, doc)
      work.hash = digest(doc)
      processes.set(work.hash, work)
      for (const id of [...ids(work.inputs), ...ids(work.results)]) members.get(id).work = work
    } else if (doc) {
      const work = processes.get(doc.result.approval)
      checkResult(work, doc.result)
      await verify(work, doc)
      work.receipt = doc
    } else {
      const { body } = state
      const id = body.passportId
      const member = members.get(id)
      const { work, released } = member
      check(!released || released < at, 'premature-continuation')
      if (!work) {
        check(!body.event?.references?.some(r => r.purpose === 'approval') && (member.tip || member.root),
          'missing-approval')
        check(rules.profile !== 'example-rice-lot@2' || body.op !== 'RETIRE', 'allocation-decision-required')
        if (!member.tip) member.balance = gramsOf(member)
      } else {
        const expected = required(work, id, at)
        check(body.op === expected.op && equal(body.event, expected.event), 'wrong-links')
        const item = { point: point(member.history, state), at }
        if (body.event.changeReason === 'hold') work.holds.set(id, item)
        else if (body.op === 'ISSUE') work.issues.set(id, item)
        else {
          work.decisions.add(id)
          if (work.decisions.size === work.inputs.length) {
            work.completedAt = at
            for (const entry of [...work.inputs, ...work.results]) {
              const m = members.get(entry.passportId)
              m.work = undefined
              m.released = at
              m.balance = entry.remainingGrams ?? entry.grams
            }
          }
        }
      }
      member.tip = state
    }
  }
  function mandate(id, identity, request) {
    const { plan, result, position } = request
    check(keys(request, result ? 'position result' : 'position plan'), 'wrong-mandate')
    const work = result ? processes.get(result.approval) : planFor(plan, members, rules)
    if (result) checkResult(work, result)
    else check(!seen.has(plan.processId), 'replayed-process')
    check((result?.confirmedAt ?? plan.approvedAt) === now && Number.isInteger(position) &&
      work.roles[position], 'wrong-mandate')
    const message = proof(work, position, result)
    check(message.passportId === id && message.signer === identity, 'wrong-signer')
    const source = work.inputs.find(i => i.passportId === id)
    const point = source?.recordId ?? members.get(id).pin.funding.outpoint
    const slot = [result ? 'result' : 'plan', message.role, point].join(' ')
    return { ...message, slot, plan: work.plan, result: result ?? null }
  }

  const pending = [...processes.values()].find(w => !w.completedAt)
  const reason = !pending ? null : pending.holds.size < pending.inputs.length ? 'missing-reservation' :
    pending.issues.size < pending.results.length ? 'missing-issue' :
      pending.allocation && !pending.receipt ? 'missing-result' : 'missing-closure'
  const remaining = [...members.values()].filter(m => m.tip).map(m => ({ passportId: m.pin.passportId,
    recordId: m.tip.recordId, status: m.tip.body.status, units: m.tip.body.units,
    ...(!pending && m.balance !== undefined && { remainingGrams: m.balance,
      availableGrams: m.tip.body.status === 'active' ? m.balance : 0 }) }))
  const report = { status: pending ? 'incomplete' : 'verified', reason, lots: remaining,
    processes: [...processes.values()].map(w => ({
      processId: w.plan.processId, held: w.holds.size, issued: w.issues.size, decided: w.decisions.size,
      confirmed: !!w.receipt, completedAt: w.completedAt ?? null,
      missing: ids(w.results).filter(id => !w.issues.has(id)),
    })) }
  if (!pending && rules.profile === 'example-rice-lot@2') {
    report.availableGrams = remaining.reduce((n, m) => n + m.availableGrams, 0)
    report.lossGrams = [...processes.values()].reduce((n, w) => n + w.plan.lossGrams, 0)
  }
  function expected(id, timestamp) {
    const { tip, work, root, released } = members.get(id)
    check(!released || released < timestamp, 'premature-continuation')
    if (!work) {
      check(!tip && root, tip ? 'no-pending-action' : 'missing-approval')
      return { op: 'ISSUE' }
    }
    check(now < work.plan.expiresAt, 'outside-plan')
    return required(work, id, timestamp)
  }
  return { members, report, expected, mandate }
}
