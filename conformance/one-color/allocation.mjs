import { Decision, digest, encode, equal, requireThat as check, signature, time } from './wire.mjs'
import { approvalRef, mandate, point, reference } from './relations.mjs'
import { readBranch } from './reader.mjs'

const grams = value => Number.isSafeInteger(value) && value > 0 && value <= 1_000_000_000
const sum = fields => fields.reduce((total, row) => total + row.grams, 0)
const names = fields => fields.map(f => f.passportId)
const format = 'dpp-allocation@1'
const resultFormat = 'dpp-allocation-result@1'

async function signed(document, plan, signers) {
  const kind = document.plan ? 'plan' : 'result'
  check(document.signatures?.length === signers.length, 'missing-approvals')
  for (const [index, { role, passportId, signer }] of signers.entries()) {
    await signature(signer, 'allocation ' + plan.processId + ' ' + index, 'dpp-1color@1/allocation-' + kind,
      [encode({ role, passportId }), encode(document[kind])], document.signatures[index], 'bad-allocation-signature')
  }
}

export async function allocation({ pins, evidence }, rules) {
  const report = { reportVersion: 'dpp-1color-allocation@1', status: 'incomplete', lots: [], processes: [],
    settlement: 'unknown', spendability: 'unknown' }
  const { branches, approvals, receipts } = evidence
  const ids = new Map(pins.map(t => [t.passportId, t]))
  const rows = new Map(), inputs = new Set(), demands = new Set(), produced = new Set()
  const histories = new Map(), balances = new Map(), dependencies = new Set()
  try {
    check(rules.profile === 'example-rice-lot@2' && rules.edition.status === 'verified', 'unknown-edition', true)
    // A plan reserves a different funding coin for each future output.
    // Its asset identifier only exists once the issue has been signed.
    const issued = pins.map(p => p.assetId).filter(id => id !== '')
    check([pins, branches, approvals, receipts].every(a => a.length <= 64) && ids.size === pins.length &&
      pins.length > 0 && issued.every(id => typeof id === 'string' && /^[0-9a-f]{64}_0$/.test(id)) &&
      new Set(issued).size === issued.length &&
      new Set(pins.map(p => p.subject)).size === pins.length, 'duplicate-or-invalid-pin')
    const funding = pins.map(p => p.funding?.outpoint)
    check(funding.every(point => typeof point === 'string' && /^[0-9a-f]{64}:(0|[1-9][0-9]{0,9})$/.test(point)) &&
      new Set(funding).size === funding.length, 'reused-or-invalid-funding')
    for (const branch of branches) {
      const id = branch.passportId
      if (histories.has(id)) {
        check(equal(histories.get(id).raw, branch.transactions), 'competing-history')
        continue
      }
      const trust = ids.get(id)
      check(trust?.assetId, 'missing-origin', true)
      const read = await readBranch({ ...branch, trust, relationship: format }, rules)
      check(read.continuity === 'verified', read.refusal ?? 'missing-branch', read.continuity === 'incomplete')
      for (const step of read.checks) {
        check(!inputs.has(step.spent), 'competing-spend')
        inputs.add(step.spent)
      }
      const history = read.history, tip = history.at(-1), { status, units } = tip.body
      const declaredGrams = JSON.parse(tip.body.publicJSON).netMassGrams
      const row = { passportId: id, recordId: tip.recordId, status, units, declaredGrams,
        sources: [], outputs: [], dependencies: [] }
      for (const entry of history) {
        // Display only references signed in this branch, even if the
        // associated plan later fails. These confer no quantity by themselves.
        const refs = entry.body.event?.references ?? []
        for (const { purpose, passportId, genesis, recordId } of refs) {
          const endpoint = { passportId, genesis, recordId }
          if (purpose === 'successor') row.outputs.push(endpoint)
          if (purpose === 'source') row.sources.push(endpoint)
        }
        const ref = refs.find(r => r.purpose === 'approval')
        if (ref) {
          dependencies.add(ref.digest)
          if (!row.dependencies.includes(ref.digest)) row.dependencies.push(ref.digest)
        }
      }
      rows.set(id, row)
      histories.set(id, { history, raw: branch.transactions })
      balances.set(id, declaredGrams)
    }
    report.lots = [...rows.values()].sort((a, b) => a.passportId.localeCompare(b.passportId, 'en'))
    const plans = new Set(), results = new Map()
    for (const receipt of receipts) {
      const prior = results.get(receipt.result.approval)
      if (prior) {
        check(equal(prior, receipt), 'conflicting-result')
        continue
      }
      results.set(receipt.result.approval, receipt)
    }
    // Two peers can return the same signed document. Only an exact
    // duplicate is redundant. Keep conflicting approvals for rejection.
    const unique = new Map(approvals.map(doc => [digest(doc), doc]))
    const ordered = [...unique.values()].sort((a, b) => a.plan.approvedAt.localeCompare(b.plan.approvedAt))
    for (const doc of ordered) {
      const plan = doc.plan, hash = digest(doc)
      const { sources, outputs, processId, approvedAt, expiresAt, lossGrams } = plan
      check(plan.format === format && plan.network === 'test' && plan.profile === rules.profile &&
        plan.profileDigest === rules.bindingDigest && plan.basis === 'net' && plan.unit === 'GRM' &&
        plan.toleranceGrams === 0 && !plans.has(processId) && time(approvedAt) && time(expiresAt) &&
        approvedAt < expiresAt, 'invalid-plan')
      plans.add(processId)
      const all = [...sources, ...outputs]
      check([sources, outputs].every(group => group.length >= 1 && group.length <= 16) &&
        new Set(names(all)).size === all.length && all.every(x => grams(x.grams)), 'bad-quantities')
      const inputGrams = sum(sources), outputGrams = sum(outputs)
      check((lossGrams === 0 ? plan.lossReason === 'none' : grams(lossGrams) && plan.lossReason !== 'none') &&
        inputGrams === outputGrams + lossGrams, 'mass-imbalance')
      const signers = []
      const holds = [], issues = [], closures = []
      const approval = approvalRef(format, hash)
      const kind = sources.length > 1 ? outputs.length > 1 ? 'combined' : 'merge' :
        outputs.length > 1 ? 'split' : 'conversion'
      const process = { processId, digest: hash, kind, inputs: names(sources), outputs: names(outputs),
        inputGrams, outputGrams, lossGrams, held: 0, issued: 0, decided: 0, confirmed: false }
      report.processes.push(process)
      for (const source of sources) {
        const { passportId, recordId, remainingGrams } = source
        const history = histories.get(passportId)?.history
        check(history, 'missing-source', true)
        const i = history.findIndex(h => h.recordId === recordId)
        const prior = history[i], hold = history[i + 1]
        check(prior && prior.body.status === 'active' && prior.body.timestamp <= approvedAt &&
          prior.recordDigest === source.recordDigest && history[0].recordId === source.genesis &&
          prior.body.controller === source.controller && !demands.has(recordId), 'wrong-source')
        if (history[0].body.event) check(produced.has(passportId), 'allocation-cycle')
        check((remainingGrams === 0 || grams(remainingGrams)) &&
          source.grams + remainingGrams === balances.get(passportId), 'wrong-balance')
        demands.add(recordId)
        signers.push({ role: 'source', passportId, signer: prior.body.issuer },
          { role: 'controller', passportId, signer: source.controller })
        check(hold, 'missing-hold', true)
        check(hold.body.timestamp >= approvedAt && hold.body.timestamp < expiresAt &&
          hold.body.event?.changeReason === 'hold' && equal(hold.body.event.references, [approval]), 'wrong-hold')
        holds.push(point(history, hold))
        process.held++
        closures.push({ hold, decision: history[i + 2], source })
      }
      for (const target of outputs) {
        const { passportId, issuer } = target, trust = ids.get(passportId)
        check(trust && !produced.has(passportId) && trust.issuer === issuer && trust.subject === target.subject &&
          target.destination === trust.issueDestination, 'wrong-output')
        signers.push({ role: 'issuer', passportId, signer: issuer })
      }
      await signed(doc, plan, signers)
      for (const target of outputs) {
        const { passportId } = target
        const history = histories.get(passportId)?.history
        if (!history) continue
        const issue = history[0], row = rows.get(passportId)
        mandate(target, ids.get(passportId), issue)
        check(row.declaredGrams === target.grams && issue.body.timestamp < expiresAt &&
          closures.every(x => x.hold.body.timestamp <= issue.body.timestamp) &&
          equal(issue.body.event?.references, [approval, ...holds.map(p => reference('source', p))]), 'wrong-issue')
        produced.add(passportId)
        issues.push(point(history, issue))
        process.issued++
      }
      check(issues.length === outputs.length, 'missing-issue', true)
      const receipt = results.get(hash)
      check(receipt, 'missing-result', true)
      const result = receipt.result, { measuredAt, confirmedAt } = result
      check(result.format === resultFormat && equal(result.holds, holds) && equal(result.issues, issues) &&
        time(measuredAt) && time(confirmedAt) && measuredAt <= confirmedAt && confirmedAt < expiresAt &&
        closures.every(x => x.hold.body.timestamp <= measuredAt) && issues.every(i => {
          const t = histories.get(i.passportId).history[0].body.timestamp
          return measuredAt <= t && t <= confirmedAt
        }), 'wrong-result')
      await signed(receipt, plan, signers)
      const detail = { purpose: 'detail', representation: resultFormat, digest: digest(receipt) }
      for (const { hold, decision, source } of closures) {
        check(decision, 'missing-closure', true)
        const b = decision.body
        check(b.timestamp >= confirmedAt && b.timestamp < expiresAt &&
          (source.remainingGrams ? b.op === 'UPDATE' && b.event.changeReason === 'profile:allocation' :
            b.op === 'RETIRE' && b.event.changeReason === 'succession') &&
          equal(b.event.references, [approval, detail, ...issues.map(p => reference('successor', p)),
            { purpose: 'target', recordId: hold.recordId }]), 'wrong-closure')
        process.decided++
        balances.set(source.passportId, source.remainingGrams)
        if (!process.completedAt || b.timestamp > process.completedAt) process.completedAt = b.timestamp
      }
      process.confirmed = true
      results.delete(hash)
      dependencies.delete(hash)
    }
    check(!results.size && !dependencies.size && rows.size === ids.size, 'missing-allocation', true)
    report.availableGrams = 0
    report.lossGrams = report.processes.reduce((n, p) => n + p.lossGrams, 0)
    for (const row of report.lots) {
      row.remainingGrams = balances.get(row.passportId)
      row.availableGrams = row.status === 'active' ? row.remainingGrams : 0
      report.availableGrams += row.availableGrams
    }
    report.status = 'verified'
  } catch (e) {
    if (!(e instanceof Decision)) throw e
    report.status = e.incomplete ? 'incomplete' : 'refused'
    report.reason = e.message
  }
  return report
}
