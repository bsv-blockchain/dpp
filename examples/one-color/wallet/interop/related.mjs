import assert from 'node:assert/strict'
import { Transaction, Utils } from '@bsv/sdk'
import { identity, issuer, envelope, sign } from '../../../../packages/dpp-protocol/test/oneColor/bicycle.ts'
import { TestHeaders } from '../../../../packages/dpp-protocol/test/oneColor/inspection.ts'
import { evidenceDigest } from '../../../../packages/dpp-protocol/oneColor/reader.ts'
import { checkAllocationAction } from '../../../../packages/dpp-protocol/oneColor/allocation.ts'
import { commitment, endpoint, mandates, outputFor } from '../../../../packages/dpp-protocol/oneColor/allocationPlan.ts'
import { planProof, replacementPlan, reviewReplacements } from '../../../../packages/dpp-protocol/oneColor/replacement.ts'
import { replacementEvent } from '../../../../packages/dpp-protocol/oneColor/links.ts'
import { componentProof, reviewComponents } from '../../../../packages/dpp-protocol/oneColor/components.ts'
import { verifies } from '../../../../packages/dpp-protocol/oneColor/record.ts'
import { quantities } from '../../../../packages/dpp-protocol/test/oneColor/rice.ts'
import { approve, countersign, decline, packet } from './editionFixtures.mjs'
import { at, hash, participants } from './participants.mjs'

const journeys = {
  components: ['Bicycle', 'Wheel-1', 'Wheel-2'],
  replacement: ['original', 'successor'],
  sequence: ['A', 'B', 'M', 'X1', 'X2', 'D'],
  combined: ['A', 'B', 'X1', 'X2', 'D'],
  partial: ['A', 'P', 'Q'],
}
const decode = raw => Transaction.fromAtomicBEEF(Utils.toArray(raw, 'hex'))
const tip = p => p.history.at(-1)

export async function related(workspace, name) {
  const states = [], reviews = [], refusals = [], timeline = [], checks = [], devices = []
  const headers = new TestHeaders()
  const approvals = [], receipts = []
  const changes = []
  const assembly = name === 'components'
  const allocation = !assembly && name !== 'replacement'
  async function refuse(scenario, promise, pattern) {
    await assert.rejects(promise, error => {
      assert.match(error.message, pattern)
      refusals.push({ scenario, reason: error.message.match(pattern)[0] })
      return true
    })
  }
  try {
    const { all, group, profile, edition, reader, eventIds } = await participants({
      name, workspace, reviews, headers, devices, refuse, timeline,
    }, journeys[name])
    let minute = 10
    const tick = () => at(++minute)
    const pinMap = () => new Map(all.map(p => [p.pin.passportId, p.pin]))
    const reference = () => ({ pins: all.map(p => p.pin), evidence: { approvals, receipts,
      branches: all.filter(p => p.history.length).map(p => ({
        passportId: p.pin.passportId, transactions: p.sites.expected,
      })) } })
    function inventory() {
      const routes = {}
      for (const p of all) if (p.history.length) {
        routes[p.pin.passportId] = { sites: p.sites.settings().sites, pin: p.pin,
          acceptances: Object.fromEntries(p.acceptances), confirmation: p.config.confirmation }
      }
      return { routes, approvals, receipts, changes }
    }
    const observe = (p, joint = inventory()) => p.call('observe',
      { ...p.sites.settings(), now: at(minute), joint })
    const request = p => {
      const requestId = p.requestId(p.history.length)
      return { requestId, nonce: hash(name + '-' + requestId), timestamp: at(minute), expiresAt: at(minute + 6) }
    }
    const instruction = (p, operation, fields = {}) => ({
      ...request(p), previous: tip(p).recordId, operation, ...fields,
    })

    async function compare(p, reason = null) {
      await observe(p)
      const joint = await p.call('joint')
      assert.equal(joint.reason, reason)
      const expected = reason ? 'incomplete' : 'verified'
      assert.equal(joint.status, expected)
      if (allocation) {
        const other = reader.review(reference())
        assert.equal(other.status, expected, other.reason)
        assert.equal(other.reason ?? null, reason === 'missing-result' ? 'missing-confirmation' : reason)
        if (reason) assert(!('availableGrams' in joint) && joint.lots.every(l => !('remainingGrams' in l)))
        else {
          assert.equal(joint.availableGrams, other.availableGrams)
          assert.equal(joint.lossGrams, other.lossGrams)
          for (const lot of joint.lots) {
            const row = other.lots.find(x => x.passportId === lot.passportId)
            for (const field of Object.keys(lot)) assert.equal(row[field], lot[field])
          }
        }
      } else if (assembly) {
        const policy = { eventIds, items: all.map(p => p.pin) }
        const other = reviewComponents(policy, reference().evidence.branches, changes)
        assert.equal(other.status, 'verified', other.reason)
        assert(joint.assembly.complete)
        assert.deepEqual(joint.assembly.intervals, other.intervals)
      } else {
        const { original, successor } = group
        const [other] = reviewReplacements([{ trust: { source: original.pin, successor: successor.pin },
          evidence: { approval: approvals[0], source: original.sites.expected, successor: successor.sites.expected,
            sourceAcceptances: original.acceptances } }], profile)
        assert.equal(other.status, expected, other.reason)
        assert.equal(other.reason ?? null, reason)
      }
      checks.push({ code: p.code, after: states.length, ...joint })
      return joint
    }

    async function configure(p, body) {
      const { assetId } = p.pin
      let retained
      if (allocation || p.original) {
        retained = { ...p.first, assetId }
        p.pin.destinations[p.owner] = await p.call('destination', { custody: retained, to: p.owner })
      }
      p.config = { trust: p.pin, declaration: body, retained, payments: p.payments, edition,
        confirmation: p.original?.confirmation }
      await p.call('configure', p.config)
    }
    async function restart(p, empty = false) {
      assert.equal(await p.call(empty ? 'reinstall' : 'restart'), p.owner)
      await p.call('portfolio', p.setup)
      if (p.config) await p.call('configure', p.config)
      await observe(p)
      if (p.acceptances.size && !empty) await p.call('sync', Object.fromEntries(p.acceptances))
    }
    async function credit(p, restore = false) {
      await observe(p)
      const data = { point: tip(p).recordId, packet: p.packets.at(-1) }
      const receipt = await p.call(restore ? 'restore' : 'receive', restore ? p.sealed : data, approve)
      assert.equal(receipt.point, data.point.replace(':', '.'))
      p.sealed = receipt.sealed
      await refuse('duplicate ' + p.code, p.call('receive', data), /duplicate-credit/)
    }
    async function post(p, raw, body) {
      const tx = decode(raw)
      if (!p.history.length) {
        p.pin.assetId = tx.id('hex') + '_0'
        await configure(p, body)
        await p.sites.start('A')
      }
      const route = await p.sites.add('A', Transaction.fromHex(tx.toHex()), 900000 + states.length)
      const before = tip(p)
      p.history = route.report.history
      const state = tip(p)
      assert.deepEqual(structuredClone(state.body), structuredClone(body))
      assert.equal(state.body.previous, before?.recordId)
      assert.equal(state.recordId, tx.id('hex') + ':0')
      const payment = route.report.checks.at(-1).funding
      assert(payment.feeSatoshis > 0 && payment.signedBytes <= payment.draftBytes)
      if (before) assert.equal(tx.inputs[0].sourceTXID, before.recordId.split(':')[0])
      p.packets.push(raw)
      states.push({ code: p.code, op: body.op, reason: body.event?.changeReason ?? null, status: body.status,
        recordId: state.recordId, recordDigest: state.recordDigest, holds: state.holds.length,
        units: body.units, satoshis: body.carrierSatoshis, inputs: tx.inputs.length, outputs: tx.outputs.length, payment })
      if (body.op === 'UPDATE' || body.op === 'ISSUE' && p.root) await credit(p)
    }
    function checkAction(p, body) {
      if (allocation) checkAllocationAction(profile, reference(), {
        body, history: p.sites.expected, now: at(minute), trust: p.pin,
      })
    }
    async function issue(p, interrupt = false) {
      tick()
      await observe(p)
      const record = await countersign(await p.call('linked', request(p), approve))
      checkAction(p, record.body)
      await refuse('declined issue funding', p.call('issue', record, decline), /declined/)
      const raw = await p.call('issue', record, approve)
      const coin = p.pin.funding.outpoint
      if (interrupt) {
        await restart(p)
        await refuse('repeat issue after restart', p.call('issue', record), /already-funded/)
      }
      assert.equal(await p.call('retry', coin), raw)
      await post(p, raw, record.body)
    }

    async function prepare(p, release = false) {
      tick()
      await observe(p)
      const before = tip(p)
      let record
      if (p.original && before.holds.length) {
        record = await envelope({ ...before.body, ...request(p), op: 'RETIRE', actor: identity(issuer),
          units: 0, status: 'archived', carrierSatoshis: 0, destinationScript: '',
          previous: before.recordId, previousDigest: before.recordDigest,
          event: replacementEvent({ role: 'closure', digest: commitment(approvals[0]), target: before.recordId,
            successor: endpoint(tip(group.successor)) }, before.body.format) })
      } else {
        const signed = release
          ? await p.call('instruct', instruction(p, 'release', { target: before.holds[0] }), approve)
          : await p.call('linked', request(p), approve)
        record = await countersign(signed)
      }
      checkAction(p, record.body)
      const draft = await p.call('prepare', record)
      if (allocation && !release && before.holds.length) {
        await observe(p, { ...inventory(), receipts: receipts.slice(0, -1) })
        await refuse('withdrawn confirmation before spending', p.call('send', draft), /stale-decisions/)
        await observe(p)
      }
      await refuse('declined ' + p.code + ' spend', p.call('send', draft, decline), /declined/)
      const raw = await p.call('send', draft, approve)
      assert.equal(await p.call('retry', before.recordId), raw)
      return { raw, body: record.body }
    }
    async function advance(p, release) {
      const { raw, body } = await prepare(p, release)
      await post(p, raw, body)
    }

    async function replace() {
      const { original, successor } = group
      await post(original, packet(original.original.tx), original.original.body)
      const plan = replacementPlan({ processId: 'new-passport', approvedAt: tick(), expiresAt: at(80) },
        tip(original), { source: original.pin, successor: successor.pin })
      const sourceSignature = Utils.toHex([...await sign(issuer, planProof(plan, 'source'))])
      await observe(successor)
      const choose = (plan, position = 1, decide) => successor.call('endorse', { plan, position }, decide)
      await refuse('wrong replacement role', choose(plan, 0), /wrong-signer/)
      const altered = structuredClone(plan)
      altered.result.funding.satoshis++
      await refuse('substituted funding', choose(altered), /wrong-plan/)
      await refuse('declined successor mandate', choose(plan, 1, decline), /declined/)
      const issuerSignature = await choose(plan, 1, approve)
      assert(verifies(successor.owner, planProof(plan, 'issuer'), Utils.toArray(issuerSignature, 'hex')))
      await refuse('competing replacement', choose({ ...plan, processId: 'other' }), /conflicting-decision/)
      approvals.push({ plan, sourceSignature, issuerSignature })
      tick()
      await observe(successor)
      await refuse('issue before reservation', successor.call('linked', request(successor)), /missing-reservation/)
      await advance(original)
      await compare(original, 'missing-issue')
      await issue(successor, true)
      await compare(successor, 'missing-closure')
      await blocked(successor)
      await advance(original)
      await compare(successor)
      await credit(successor)
    }
    async function blocked(p) {
      await observe(p)
      const data = { point: tip(p).recordId, packet: p.packets.at(-1) }
      await refuse('premature ' + p.code + ' credit', p.call('receive', data), /pending-closure/)
      await refuse('premature ' + p.code + ' action', p.call('instruct', instruction(p, 'hold')), /pending-closure/)
      await refuse('premature ' + p.code + ' transfer', p.call('instruct', instruction(p, 'transfer')), /pending-closure/)
      const view = await p.call('view')
      assert(!view.current && view.continuity === 'incomplete')
      assert(!(await p.call('status')).stored)
    }

    async function signatures(plan, result) {
      const list = mandates(plan, pinMap(), result)
      const signed = []
      for (const [position, { proof, key }] of list.entries()) {
        const p = all.find(q => q.owner === key)
        await observe(p)
        const data = result ? { result, position } : { plan, position }
        if (!position) {
          await refuse('declined ' + (result ? 'result' : 'plan'), p.call('endorse', data, decline), /declined/)
          await refuse('other issuer position', p.call('endorse', { ...data, position: list.length - 1 }), /wrong-signer/)
        }
        const signature = await p.call('endorse', data, prompt => {
          assert.deepEqual(prompt.relationship.plan, plan)
          assert.deepEqual(prompt.relationship.result, result ?? null)
          assert.equal(prompt.relationship.position, position)
          return approve()
        })
        assert(verifies(key, proof, Uint8Array.from(Utils.toArray(signature, 'hex'))))
        assert.equal(await p.call('endorse', data), signature)
        signed.push(signature)
      }
      return signed
    }
    async function transform(processId, inputs, outputs, lossGrams = 0, remainingGrams = 0) {
      const plan = {
        format: 'dpp-allocation@1', network: 'test', processId, approvedAt: tick(), expiresAt: at(minute + 60),
        profile: profile.edition, profileDigest: profile.manifestDigest, unit: 'GRM', basis: 'net', toleranceGrams: 0,
        lossGrams, lossReason: lossGrams ? 'milling' : 'none',
        sources: inputs.map(p => ({ ...endpoint(tip(p)), recordDigest: tip(p).recordDigest, controller: p.owner,
          grams: quantities[p.code] - remainingGrams, remainingGrams })),
        outputs: outputs.map(p => outputFor(p.pin, quantities[p.code], evidenceDigest(p.product))),
      }
      const a = inputs[0], x = outputs[0]
      await observe(a)
      const offer = plan => a.call('endorse', { plan, position: 0 })
      await refuse('unapproved tolerance', offer({ ...plan, toleranceGrams: 1 }), /wrong-plan/)
      await refuse('unbalanced loss', offer({ ...plan, lossGrams: lossGrams + 1 }), /mass-imbalance/)
      const wrong = structuredClone(plan)
      wrong.sources[0].remainingGrams++
      await refuse('overdrawn source', offer(wrong), /wrong-balance/)
      const altered = structuredClone(plan)
      altered.outputs[0].evidenceDigest = '00'.repeat(32)
      await refuse('substituted product', offer(altered), /wrong-plan/)
      const approved = { plan, signatures: await signatures(plan) }
      await refuse('second plan on same source', offer({ ...plan, processId: 'competing' }), /conflicting-decision/)
      const swapped = structuredClone(approved)
      swapped.signatures.reverse()
      await observe(a, { ...inventory(), approvals: [...approvals, swapped] })
      await refuse('misordered mandates', a.call('joint'), /bad-plan-signature/)
      approvals.push(approved)
      for (const p of inputs) {
        await advance(p)
        if (p !== inputs.at(-1)) {
          await compare(p, 'missing-reservation')
          tick()
          await observe(x)
          await refuse('missing second source hold', x.call('linked', request(x)), /missing-reservation/)
        }
      }
      await compare(a, 'missing-issue')
      const measuredAt = tick()
      for (const p of outputs) {
        await issue(p, p === x)
        if (p === x && outputs.length > 1) {
          await restart(p)
          const pending = await compare(p, 'missing-issue')
          assert.deepEqual(pending.processes.at(-1).missing, outputs.slice(1).map(o => o.pin.passportId))
          assert.equal(await p.call('retry', p.pin.funding.outpoint), p.packets[0])
          await blocked(p)
          await observe(a)
          await refuse('early source release', a.call('instruct', instruction(a, 'release',
            { target: tip(a).recordId })), /pending-closure/)
          await refuse('early closure', a.call('linked', request(a)), /missing-issue/)
        }
      }
      await compare(a, 'missing-result')
      const result = { format: 'dpp-allocation-result@1', approval: commitment(approved),
        measuredAt, confirmedAt: tick(), holds: inputs.map(p => endpoint(tip(p))), issues: outputs.map(p => endpoint(tip(p))) }
      await observe(a)
      const confirm = result => a.call('endorse', { result, position: 0 })
      await refuse('measurement before holds', confirm({ ...result, measuredAt: plan.approvedAt }), /wrong-measurement-window/)
      await refuse('substituted result', confirm({ ...result, issues: [] }), /wrong-result/)
      await refuse('missing confirmation', a.call('linked', request(a)), /missing-result/)
      const signed = { result, signatures: await signatures(plan, result) }
      const invalid = { result, signatures: [...signed.signatures].reverse() }
      await observe(a, { ...inventory(), receipts: [...receipts, invalid] })
      await refuse('misordered confirmations', a.call('joint'), /bad-plan-signature/)
      receipts.push(signed)
      const decisions = []
      for (const p of inputs) decisions.push(await prepare(p))
      for (const [index, p] of inputs.entries()) {
        const { raw, body } = decisions[index]
        if (index) {
          await restart(p)
          assert.equal(await p.call('retry', tip(p).recordId), raw)
        }
        await post(p, raw, body)
        if (index < inputs.length - 1) {
          await compare(x, 'missing-closure')
          await blocked(x)
        }
      }
      const done = await compare(x)
      for (const p of outputs) await credit(p)
      return done
    }

    async function components() {
      const [bike, first, second] = all
      for (const p of all) await issue(p)
      const before = await Promise.all(all.map(p => p.call('status')))
      const proposal = (parent, child, installation) => ({
        format: 'dpp-component@1', network: 'test', parent: endpoint(tip(parent)), component: endpoint(tip(child)),
        ...(installation && { installation }),
        event: { type: 'AssociationEvent', eventID: eventIds[changes.length], eventTime: at(minute),
          eventTimeZoneOffset: '+00:00', action: installation ? 'DELETE' : 'ADD',
          parentID: parent.pin.subject, childEPCs: [child.pin.subject] },
      })
      const decide = async (p, change, role) => {
        await observe(p)
        const hex = await p.call('associate', { role, change }, prompt => {
          assert.equal(prompt.feeSatoshis, 0)
          assert.deepEqual(prompt.relationship, { role, change })
          return approve()
        })
        assert(verifies(p.owner, componentProof(change, role), Uint8Array.from(Utils.toArray(hex, 'hex'))))
        return hex
      }
      const add = async (child, installation) => {
        const change = proposal(bike, child, installation)
        const parentSignature = await decide(bike, change, 'parent')
        const componentSignature = await decide(child, change, 'component')
        changes.push({ change, parentSignature, componentSignature })
      }
      tick()
      await observe(bike)
      const attempt = change => bike.call('associate', { role: 'parent', change })
      await refuse('declined association', bike.call('associate',
        { role: 'parent', change: proposal(bike, first) }, decline), /declined/)
      const stale = proposal(bike, first)
      stale.component.recordId = tip(second).recordId
      await refuse('wrong component state', attempt(stale), /wrong-component/)
      await add(first)
      await observe(bike)
      const progress = await bike.call('joint')
      assert.equal(progress.status, 'incomplete')
      assert.equal(progress.reason, 'missing-events')
      assert(!progress.assembly.complete && progress.assembly.intervals.length === 1)
      tick()
      await observe(bike)
      await refuse('duplicate installation', attempt(proposal(bike, first)), /already-installed/)
      await refuse('wrong installation', attempt(proposal(bike, first, 'other')), /unknown-association/)
      await observe(first)
      await refuse('assembly cycle', first.call('associate', { role: 'parent', change: proposal(first, bike) }),
        /component-cycle/)
      await add(first, eventIds[0])
      tick()
      await add(second)
      const forged = structuredClone(inventory())
      forged.changes.at(-1).componentSignature = forged.changes.at(-1).parentSignature
      await observe(first, forged)
      await refuse('wrong component signer', first.call('joint'), /unsigned-association/)
      const report = await compare(bike)
      assert.equal(report.assembly.intervals.length, 2)
      assert.equal(report.assembly.intervals[0].removal, eventIds[1])
      assert(!report.assembly.intervals[1].until)
      assert.deepEqual(await Promise.all(all.map(p => p.call('status'))), before)
    }

    if (assembly) await components()
    else if (!allocation) await replace()
    else {
      const { A, B, M, X1, X2, D, P, Q } = group
      await issue(A)
      if (B) await issue(B)
      if (name === 'partial') {
        const drawn = await transform('draw', [A], [P, Q], 0, 400000)
        assert.equal(drawn.availableGrams, 600000)
        assert.equal(tip(A).holds.length, 1)
        await advance(A, true)
        const released = await compare(A)
        assert.equal(released.availableGrams, 1000000)
        assert.equal(released.lots.find(l => l.passportId === A.pin.passportId).availableGrams, 400000)
        const old = structuredClone(approvals[0].plan)
        old.processId = 'overdraw'
        old.approvedAt = tick()
        old.sources[0] = { ...old.sources[0], ...endpoint(tip(A)), recordDigest: tip(A).recordDigest, remainingGrams: 0 }
        await observe(A)
        await refuse('draw beyond released remainder', A.call('endorse', { plan: old, position: 0 }), /wrong-balance/)
      } else {
        if (M) {
          const merged = await transform('merge', [A, B], [M])
          assert.equal(merged.availableGrams, 3000000)
        }
        const final = await transform(M ? 'split' : 'combined', M ? [M] : [A, B], [X1, X2, D], 300000)
        assert.equal(final.availableGrams, 2700000)
        assert.equal(final.lossGrams, 300000)
      }
    }
    const owner = all.at(-1)
    assert.equal(Object.keys(inventory().routes).length, all.length)
    for (const p of all) {
      await p.sites.start('B')
      await p.sites.sync('B', 'A')
      await p.sites.stop('A')
    }
    await restart(owner)
    await observe(owner, assembly ? { ...inventory(), changes: [] } : { ...inventory(), approvals: [] })
    await refuse('omitted decision after restart', owner.call('joint'), /stale-decisions/)
    const missing = inventory()
    delete missing.routes[all[0].pin.passportId]
    await observe(owner, missing)
    await refuse('dropped ancestor', owner.call('joint'), /stale-history/)
    const changed = inventory()
    const firstId = all[0].pin.passportId
    const different = structuredClone(changed.routes[firstId].pin)
    different.destinations[owner.owner] = owner.pin.destinations[owner.owner]
    changed.routes[firstId].pin = different
    await observe(owner, changed)
    await refuse('changed participant destinations', owner.call('joint'), /changed-participant/)
    await restart(owner, true)
    if (!assembly) {
      await observe(owner, { ...inventory(), approvals: [] })
      await refuse('omitted decision on clean restore', owner.call('restore', owner.sealed), /stale-decisions/)
    }
    await observe(owner, missing)
    await refuse('dropped ancestor on clean restore', owner.call('restore', owner.sealed), /stale-history/)
    assert(!(await owner.call('status')).stored)
    await credit(owner, true)
    const final = await compare(owner)
    for (const p of all) {
      await observe(p)
      const view = await p.call('view')
      assert.equal(view.current, !!tip(p).body.units)
      assert.deepEqual(view.history.map(s => s.recordDigest), p.history.map(s => s.recordDigest))
      assert.deepEqual(view.history.at(-1).holds, tip(p).holds)
    }
    assert.equal(new Set(states.map(s => s.recordId)).size, states.length)
    assert.equal(states.filter(s => s.op === 'ISSUE').length, all.length)
    assert.equal(reviews.filter(r => r.answer === 'approve' && ['update', 'retire', 'fund-issue'].includes(r.operation))
      .length, states.length - (name === 'replacement' ? 1 : 0))
    console.log('%s passed, %d records and %d expected refusals', name, states.length, refusals.length)
    return { role: name, states, reviews, refusals, timeline, checks, final }
  } finally { await Promise.all(devices.map(d => d.close())) }
}
