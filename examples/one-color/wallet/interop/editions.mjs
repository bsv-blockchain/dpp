import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { ProtoWallet, Transaction, Utils } from '@bsv/sdk'
import { identity, receiver, envelope, sign } from '../../../../packages/dpp-protocol/test/oneColor/bicycle.ts'
import { destination, time } from '../../../../packages/dpp-protocol/test/oneColor/walletJourney.ts'
import { acceptOffer } from '../../../../packages/dpp-protocol/experimental/oneColor/walletReview.ts'
import { local, TestHost } from '../../../../packages/dpp-protocol/test/oneColor/walletHarness.ts'
import { grantDigest, executionProof } from '../../../../packages/dpp-protocol/oneColor/delegation.ts'
import { advanceStatus, appointCareDelegate, signGrantStatus } from '../../../../packages/dpp-protocol/experimental/oneColor/delegation.ts'
import { observer, proposedCare } from '../../../../packages/dpp-protocol/test/oneColor/delegation.ts'
import { approveRecoveryTransfer } from '../../../../packages/dpp-protocol/experimental/oneColor/exceptionalTransfer.ts'
import { authority, pin } from '../../../../packages/dpp-protocol/test/oneColor/exceptionalTransfer.ts'
import { duplicate, reverse, release } from '../../../../packages/dpp-protocol/test/oneColor/findings.ts'
import { signGeneralCorrection, signGeneralDecision, signManagedInstruction } from '../../../../packages/dpp-protocol/experimental/oneColor/issuerUpdate.ts'
import { approve, closure, countersign, decline, deploy, funding, initialTransfer, packet, request, verifySequence, wallet } from './editionFixtures.mjs'
import { openDevice, provision } from './client.mjs'
import { operators } from './operators.mjs'
import { model } from '../../../../packages/dpp-protocol/test/oneColor/model.ts'
import { approval, exampleLot, lotFiles } from '../../../../packages/dpp-protocol/test/oneColor/lot.ts'
import { referenceVersions } from './report.mjs'

const { values } = parseArgs({ options: { offline: { type: 'boolean' }, out: { type: 'string' },
  edition: { type: 'string' }, relationships: { type: 'boolean' }, scenario: { type: 'string' },
  evidence: { type: 'boolean' }, disposition: { type: 'string' } } })
const outcomes = ['conformant', 'non_conformant']
if (values.evidence ? values.relationships || values.edition !== undefined || values.scenario !== undefined ||
  values.disposition !== undefined && !outcomes.includes(values.disposition) : values.disposition !== undefined) {
  throw new Error('Choose an inspection disposition for the evidence exercise.')
}
const scenarios = ['model', 'lot', 'replacement', 'sequence', 'combined', 'partial', 'components']
if (values.relationships ? values.edition !== undefined || values.scenario !== undefined && !scenarios.includes(values.scenario)
  : values.scenario !== undefined) throw new Error('Choose a documented scenario for the relationships exercise.')
if (values.edition !== undefined && !/^[1-8]$/.test(values.edition)) throw new Error('Choose an edition from 1 to 8.')
const versions = values.edition ? [Number(values.edition)] : [1, 2, 3, 4, 5, 6, 7, 8]
const workspace = mkdtempSync(join(tmpdir(), 'dpp-wallet-editions-'))
const startedAt = new Date().toISOString()
try {
  const dependencies = provision(workspace, values.offline)
  const runs = []
  if (values.evidence) {
    for (const disposition of values.disposition ? [values.disposition] : outcomes) {
      const run = await exchange(8, false, undefined, disposition)
      run.expected = verifySequence(run)
      runs.push(run)
    }
  } else if (values.relationships) {
    for (const name of values.scenario ? [values.scenario] : scenarios) {
      if (name === 'model' || name === 'lot') {
        const product = name === 'model' ? model : { ...(await exampleLot()).product,
          edition: { pin: approval, files: Object.fromEntries([...lotFiles()].map(([k, v]) => [k.split('/').at(-1), v])) } }
        const run = await exchange(8, false, product)
        run.expected = verifySequence(run)
        runs.push(run)
      } else {
        const { related } = await import('./related.mjs')
        runs.push(await related(workspace, name))
      }
    }
  } else for (const version of versions) {
    for (const operator of version === 4 ? [false, true] : [false]) {
      const run = await exchange(version, operator)
      run.expected = verifySequence(run)
      runs.push(run)
    }
  }
  const format = values.evidence ? 'dpp-wallet-evidence@1' : values.relationships ?
    'dpp-wallet-relationships@1' : 'dpp-wallet-editions@1'
  const report = { format, startedAt, finishedAt: new Date().toISOString(),
    node: process.version, reference: referenceVersions(), independent: dependencies,
    mode: 'Disposable keys, synthetic proofs and scripted decisions',
    records: runs.reduce((sum, run) => sum + run.states.length, 0),
    refusals: runs.reduce((sum, run) => sum + run.refusals.length, 0), runs }
  if (values.out) writeFileSync(values.out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  if (runs.length > 1) {
    console.log('%d exchanges, %d signed states and %d refusal cases passed.', runs.length, report.records, report.refusals)
  }
} finally { rmSync(workspace, { recursive: true, force: true }) }

async function exchange(version, operator = false, product, disposition) {
  let evidence
  const serial = product?.subject ?? 'BIKE-' + String(version === 1 ? 4 : version + 4).padStart(2, '0')
  const expected = product ? { subject: product.subject, profile: product.profile.edition,
    profileDigest: product.profile.manifestDigest, grams: product.publicProduct.netMassGrams } : serial
  const devices = [], refusals = [], reviews = [], timeline = [], states = []
  const receipts = new Map()
  const device = name => {
    const folder = join(workspace, (disposition ?? (product ? product.edition ? 'lot' : 'model' : serial)) + '-' + name)
    mkdirSync(folder, { mode: 0o700 })
    const handle = openDevice(workspace, reviews, expected, folder)
    devices.push(handle)
    return handle.call
  }
  async function refuse(scenario, promise, pattern) {
    await assert.rejects(promise, error => {
      assert.match(error.message, pattern)
      refusals.push({ scenario, reason: error.message.match(pattern)[0] })
      return true
    })
  }
  const call = device(operator ? 'operator' : 'first')
  let sites
  try {
    const holder = await call('identity')
    const issue = await deploy(version, call, holder, receipts, refuse, product)
    const { trust, confirmation, body: declaration } = issue
    const { assetId } = trust
    const remittance = (from, suffix) => ({ assetId, senderIdentityKey: from, derivationPrefix: 'editions',
      derivationSuffix: suffix })
    const legacy = version < 4 ? await destination(assetId, holder) : undefined
    const retained = legacy?.custody ?? remittance(holder, 'retain')
    trust.destinations[holder] = legacy?.script ??
      await call('destination', { custody: retained, to: holder })
    const config = { trust, declaration, confirmation, retained, edition: product?.edition }
    const delegateDevice = version === 6 ? device('delegate') : undefined
    if (version === 6) {
      trust.delegation = { observer: identity(observer), statusDigests: {}, maxAgeMs: 120000 }
      trust.delegationEvidence = { grants: {}, statuses: {}, executions: {} }
      await delegateDevice('configure', { trust, declaration, confirmation, delegateOnly: true })
    }
    const nextCall = version >= 7 ? device('second') : undefined
    const to = nextCall ? await nextCall('identity') : identity(receiver)
    if (version === 5 || version >= 7) {
      config.recipient = remittance(holder, 'next')
      trust.destinations[to] = await call('destination', { custody: config.recipient, to })
      config.trust = { ...trust, nextHolder: to }
    }
    const incomingConfig = nextCall && { trust, confirmation, declaration, retained: config.recipient, edition: product?.edition }
    if (version === 7) {
      trust.recoveryAuthority = pin
      config.trust.recoveryAuthority = pin
    }
    sites = operators(trust, receipts, timeline, product?.profile)
    if (version === 8) {
      const { payments, incoming } = await funding(call, holder, trust, sites.headers, nextCall, to, !!product?.correction)
      Object.assign(config.trust, { fundingTransactions: trust.fundingTransactions })
      config.payments = payments
      incomingConfig.payments = incoming
    }
    if (nextCall) await nextCall('configure', incomingConfig)
    let currentSite = 'A'
    const observe = (i, minute = '05', who = call, extra = {}) => who('observe', { ...sites.settings(),
      now: time(i, minute), statusDigests: trust.delegation?.statusDigests,
      delegationEvidence: trust.delegationEvidence, recoveryAuthority: trust.recoveryAuthority, ...extra })
    const invalid = structuredClone(config)
    invalid.declaration.req[declaration.profileUri].version = version === 8 ? 1 : version + 1
    await refuse('changed deployment requirements', call('configure', invalid), /unsupported-requirements/)
    await call('configure', config)
    await sites.start(currentSite)
    let last, initialCopy, latestCopy
    const history = sites.expected
    const current = () => history.length
    async function post(tx) {
      const i = current()
      // Keep the complete wallet receipt separate from the provider's proof.
      const proof = Transaction.fromHex(tx.toHex())
      const route = await sites.add(currentSite, proof, 900000 + i)
      last = route.report.history.at(-1)
      assert.equal(last.body.format, declaration.format)
      assert.equal(last.body.previous, states.at(-1)?.recordId)
      const { recordId, body, holds, findings, recordDigest } = last
      const payment = route.report.checks.at(-1)?.funding
      states.push({ recordId, recordDigest, op: body.op, reason: body.event?.changeReason, status: body.status,
        holds: holds.length, findings: findings?.length ?? 0, inputs: tx.inputs.length, outputs: tx.outputs.length,
        satoshis: body.carrierSatoshis, payment })
      return route
    }
    async function compare(who, currentUnit) {
      const view = await who('view')
      assert.equal(view.current, currentUnit)
      assert.equal(view.continuity, operator && !currentUnit ? 'incomplete' : 'verified')
      assert.equal(view.point, last.recordId)
      assert.deepEqual(view.history.map(s => s.recordDigest), states.map(s => s.recordDigest))
      assert.deepEqual(view.history.at(-1).holds, last.holds)
      assert.deepEqual(view.history.at(-1).findings ?? [], last.findings ?? [])
      assert.deepEqual(view.history.at(-1).body, structuredClone(last.body))
    }
    async function credit(who, tx, first = false) {
      const data = { point: last.recordId, packet: packet(tx) }
      if (first) await refuse('cancelled receipt', who('receive', data, decline), /declined/)
      const result = await who('receive', data, approve)
      assert.equal(result.point, last.recordId.replace(':', '.'))
      assert(!result.spent && !result.reserved)
      await refuse('duplicate credit', who('receive', data), /duplicate-credit/)
      await compare(who, true)
      latestCopy = result.sealed
      return result.sealed
    }
    await post(issue.tx)
    await observe(0, '07')
    let received = issue.tx
    if (version < 4) {
      await call('bootstrap', {})
      await observe(1)
      received = await initialTransfer(issue, last, holder, retained, call, receipts, refuse)
      await post(received)
      await observe(1, '07')
    }
    initialCopy = await credit(call, received, true)
    assert.equal(await call('reinstall'), holder)
    await call('configure', config)
    await observe(current() - 1, '08')
    await call('restore', initialCopy, approve)
    await compare(call, true)
    if (version === 1 || version === 2) {
      const close = await closure(trust, last, current())
      const altered = { ...close.body, op: 'UPDATE', findingGrounds: duplicate.grounds, status: 'invalid',
        event: { eventFormat: 'dpp-event@1', changeReason: duplicate.changeReason },
        carrierSatoshis: last.body.carrierSatoshis - 15, units: 1, destinationScript: last.body.destinationScript }
      await observe(current())
      await refuse('later finding on earlier edition', call('prepare', await envelope(altered)), /bad-grounds/)
    }

    async function spend(draft, { who = call, acceptance, witness, expect, receiverCall } = {}) {
      const i = current()
      const send = { unsigned: draft.unsigned, acceptance }
      const before = await who('status')
      if (expect) {
        const changed = Transaction.fromHex(send.unsigned)
        changed.outputs.at(-1).satoshis++
        await refuse('modified ' + expect, who('send', { ...send, unsigned: changed.toHex() }), /changed-offer/)
        await refuse('declined ' + expect, who('send', send, decline), /declined/)
        assert.deepEqual(await who('status'), before)
      }
      const result = await who('send', send, approve)
      if (expect) assert.equal(reviews.at(-1).operation, expect)
      if (version === 5) assert.equal(reviews.at(-1).role, 'custodian')
      assert.equal((await who('status')).signatures, before.signatures + 1)
      assert.equal(await who('retry', last.recordId), result)
      const tx = Transaction.fromAtomicBEEF(Utils.toArray(result, 'hex'))
      if (witness) await witness(tx)
      if (acceptance) receipts.set('step-' + i, acceptance)
      await post(tx)
      await observe(i, '07', who)
      if (last.body.op === 'UPDATE') await credit(who, tx)
      else {
        await compare(who, false)
        if (receiverCall) {
          await observe(i, '07', receiverCall)
          const copy = await credit(receiverCall, tx)
          assert.equal(await receiverCall('reinstall'), to)
          await receiverCall('configure', incomingConfig)
          await observe(i, '08', receiverCall)
          await receiverCall('restore', copy, approve)
          await compare(receiverCall, true)
        }
      }
    }
    const parameters = () => request(current(), last.recordId)
    async function own(operation, extra = {}, expect, minute = '05') {
      await observe(current(), minute)
      const proposal = await call('instruct', { ...parameters(), operation, ...extra }, approve)
      const { publisherSignature } = await countersign(proposal)
      const draft = await call('build', publisherSignature)
      await spend(draft, { expect })
    }
    async function retire(who = call) {
      await observe(current(), '05', who)
      const close = await closure(trust, last, current())
      const unsignedAuthority = await envelope({ ...close.body, actor: identity(receiver) }, receiver)
      await refuse('retirement without issuer', who('prepare', unsignedAuthority), /unauthorised-actor/)
      const draft = await who('prepare', close)
      await spend(draft, { who, expect: 'retire' })
      assert.equal(last.body.status, 'archived')
      await refuse('spent after retirement', who('instruct', { ...parameters(), operation: 'hold' }), /no-control/)
    }

    const args = () => [history, trust, receipts]
    async function decision(change, who = call) {
      await observe(current(), '05', who)
      const record = await signGeneralDecision(...args(), { ...parameters(), ...change, fee: 15 },
        wallet, time(current(), '02'))
      await spend(await who('prepare', await countersign(record)), { who })
      return last.recordId
    }

    async function correct() {
      await observe(current())
      const record = await countersign(await signGeneralCorrection(...args(), { ...parameters(), fee: 15,
        target: states[0].recordId, careNote: product?.correction ?? 'Dry the frame after cleaning.' }, wallet, time(current(), '02')))
      const wrong = await envelope({ ...record.body, actor: identity(receiver) }, receiver)
      await refuse('unappointed correction', call('prepare', wrong), /unauthorised-actor/)
      await spend(await call('prepare', record), { expect: 'update' })
      assert.equal(JSON.parse(last.body.publicJSON).careNote, product?.correction ?? 'Dry the frame after cleaning.')
      assert.equal(last.holds.length, 1)
    }

    async function restricted() {
      const finding = await decision(duplicate)
      assert.equal(last.body.status, 'invalid')
      await observe(current(), '01')
      await refuse('exit while invalid', call('instruct', { ...parameters(), operation: 'recovery', to,
        holds: last.holds }), /open-restriction/)
      const review = await decision(reverse(finding))
      assert.equal(last.holds.length, 2)
      await observe(current(), '01')
      await refuse('holder clears issuer review', call('instruct', { ...parameters(),
        operation: 'release', target: review }), /wrong-hold-originator/)
      await refuse('premature retirement', call('prepare', await closure(trust, last, current())), /wrong-closure/)
      return review
    }

    async function managed() {
      const controller = new ProtoWallet(receiver)
      const instruction = async change => {
        await observe(current())
        const request = { ...parameters(), fee: 15, ...change }
        const signed = await signManagedInstruction(...args(), request, controller, time(current(), '01'))
        return call('prepare', await countersign(signed))
      }
      await observe(1)
      await refuse('custodian acts as controller', call('instruct', { ...parameters(), operation: 'hold' }),
        /not-current-controller/)
      await spend(await instruction({ changeReason: 'hold' }), { expect: 'update' })
      await refuse('exit while held', instruction({ changeReason: 'profile:managed-exit' }), /outstanding-hold/)
      await spend(await instruction({ changeReason: 'release', target: last.recordId }))
      const draft = await instruction({ changeReason: 'profile:managed-exit' })
      const host = new TestHost({ trust, history, acceptances: receipts }, time(current(), '04'), local)
      const acceptance = await acceptOffer(host, controller, { assetId, originator: local,
        requestId: parameters().requestId }, draft.unsigned, draft.custody)
      await refuse('custodian lacks acceptance', call('send', { unsigned: draft.unsigned }), /missing-acceptance/)
      await spend(draft, { acceptance, expect: 'spend' })
      assert.equal(last.body.controller, to)
      assert.equal(last.body.custodian, undefined)
      await refuse('former custodian signs', call('instruct', { ...parameters(), operation: 'hold' }), /no-control/)
    }

    async function delegated() {
      const papers = trust.delegationEvidence
      const signer = await delegateDevice('identity')
      const grant = await appointCareDelegate(...args(), { delegate: signer, nonce: 'ba'.repeat(32),
        validFrom: time(2), validUntil: time(5) }, wallet, time(1, '20'))
      const id = grantDigest(grant.statement)
      papers.grants[id] = grant
      const update = async (at, revoked = null) =>
        advanceStatus(trust, trust.issuer, await signGrantStatus(wallet, trust.issuer, grant, at, revoked))
      const make = async careNote => {
        await observe(current(), '05', delegateDevice)
        await delegateDevice('sync', Object.fromEntries(receipts))
        const proposal = { ...parameters(), grantDigest: id, careNote }
        await refuse('delegate selects another field', delegateDevice('correct', { ...proposal, serialNumber: 'OTHER' }),
          /wrong-scope/)
        await refuse('delegate requests spending', delegateDevice('instruct',
          { ...parameters(), operation: 'release', target: last.holds[0] }), /delegate-cannot-spend/)
        const instruction = await delegateDevice('correct', proposal, p => {
          assert.equal(p.grant.scope.field, '/careNote')
          assert.equal(p.grant.scope.delegate, signer)
          assert.equal(p.grant.scope.canDelegate, false)
          return approve()
        })
        assert.equal(instruction.body.actor, signer)
        return countersign(instruction)
      }
      await update(time(2, '02'))
      const old = structuredClone(trust)
      await update(time(2, '05'))
      const record = await make(proposedCare)
      await observe(2, '05', call, { delegationEvidence: old.delegationEvidence,
        statusDigests: old.delegation.statusDigests })
      await refuse('stale mandate', call('prepare', record), /stale-grant-status/)
      await observe(2, '05', call, { delegationEvidence: undefined })
      await refuse('missing appointment', call('prepare', record), /missing-delegation-evidence/)
      await refuse('conflicting grant status', observe(2, '05', call, {
        statusDigests: old.delegation.statusDigests }), /disputed-status/)
      await observe(2)
      const draft = await call('prepare', record)
      await spend(draft, { expect: 'update', async witness(tx) {
        const recordId = tx.id('hex') + ':0'
        const statement = { grantDigest: id, recordId, approvedAt: time(2, '05'), spentAt: time(2, '06') }
        const signature = Utils.toHex([...await sign(observer, executionProof(statement))])
        papers.executions[recordId] = { statement, signature }
        await update(statement.spentAt)
        // The provider enrolment is immutable. Give a fresh site the signed
        // execution evidence and let it pull its own copy of the prefix.
        await sites.start('B')
        await sites.sync('B', 'A')
        await sites.stop('A')
        currentSite = 'B'
      } })
      assert.equal(last.body.grantDigest, id)
      assert.equal(last.holds.length, 1)
      await observe(2, '08', call, { delegationEvidence: { ...papers, executions: {} } })
      await refuse('missing execution witness', call('view'), /unverified-passport/)
      const altered = structuredClone(papers)
      altered.executions[last.recordId].statement.spentAt = time(2, '05')
      await observe(2, '08', call, { delegationEvidence: altered })
      await refuse('altered execution witness', call('view'), /unverified-passport/)
      await update(time(3, '05'))
      await observe(3)
      const pending = await call('prepare', await make('Keep the bicycle dry.'))
      const earlier = structuredClone(trust)
      await update(time(3, '06'), time(3, '06'))
      await observe(3, '06')
      await observe(3, '06', delegateDevice)
      await refuse('withdrawn delegate instruction', delegateDevice('correct',
        { ...parameters(), grantDigest: id, careNote: 'Keep the bicycle dry.' }), /invalid-grant-time/)
      const before = await call('status')
      await refuse('revoked before signing', call('send', pending), /invalid-grant-time/)
      assert.deepEqual(await call('status'), before)
      assert.equal(await call('restart'), holder)
      await call('configure', config)
      await refuse('revocation rollback after restart', observe(3, '06', call, {
        statusDigests: earlier.delegation.statusDigests, delegationEvidence: earlier.delegationEvidence }), /status-rollback/)
      await observe(3, '06')
      await call('sync', Object.fromEntries(receipts))
      await compare(call, true)
    }

    async function recover(hold) {
      const review = await restricted()
      const holds = [hold, review]
      const i = current()
      await observe(i, '02')
      const step = { ...parameters(), operation: 'recovery', to, holds }
      await refuse('ordinary transfer under hold', call('instruct',
        { ...parameters(), operation: 'transfer', to }), /open-restriction/)
      await refuse('dropped restriction', call('instruct', { ...step, holds: [hold] }), /wrong-holds/)
      await refuse('reordered restrictions', call('instruct', { ...step, holds: [review, hold] }), /wrong-holds/)
      const instruction = await call('instruct', step, approve)
      const authorityRequest = { ...parameters(), recipient: to, holds, fee: instruction.body.feeLimitSatoshis }
      const agreed = await approveRecoveryTransfer(...args(), authorityRequest, instruction,
        new ProtoWallet(authority), () => time(i, '03'))
      const { recoverySignature, publisherSignature } = await countersign(agreed)
      await refuse('missing recovery authority', call('build', { publisherSignature }), /bad-envelope/)
      await refuse('substituted recovery authority', call('build',
        { recoverySignature: instruction.actorSignature, publisherSignature }), /bad-recovery-signature/)
      const draft = await call('build', { recoverySignature, publisherSignature })
      await observe(i, '04', nextCall)
      await nextCall('sync', Object.fromEntries(receipts))
      await observe(i, '04', nextCall, { recoveryAuthority: undefined })
      await refuse('recipient lacks current recovery authority', nextCall('accept', draft), /changed-recovery-authority/)
      await observe(i, '04', nextCall)
      await refuse('recipient refuses inherited holds', nextCall('accept', draft, decline), /declined/)
      const acceptance = await nextCall('accept', draft, prompt => {
        assert.deepEqual(prompt.holds, holds)
        assert.equal(prompt.recoveryAuthority, pin)
        return approve()
      })
      const before = await call('status')
      await observe(i, '05', call, { recoveryAuthority: trust.issuer })
      await refuse('authority changed after acceptance', call('send', { unsigned: draft.unsigned, acceptance }),
        /changed-recovery-authority/)
      assert.deepEqual(await call('status'), before)
      await observe(i)
      await spend(draft, { acceptance, expect: 'spend', receiverCall: nextCall })
      assert.deepEqual(last.holds, holds)
      assert.equal(last.body.controller, to)
      await refuse('old owner spends again', call('instruct', { ...parameters(), operation: 'hold' }), /no-control/)
      await observe(current(), '01', nextCall)
      const request = { ...parameters(), operation: 'release', target: hold }
      await refuse('recipient releases previous hold', nextCall('instruct', request), /wrong-hold-originator/)
      await observe(current(), '02')
      const former = await call('instruct', request, approve)
      await observe(current(), '05', nextCall)
      const releaseDraft = await nextCall('prepare', await countersign(former))
      await spend(releaseDraft, { who: nextCall, expect: 'update' })
      assert.deepEqual(last.holds, [review])
      await decision(release(review), nextCall)
      assert.equal(last.body.status, 'active')
      await retire(nextCall)
    }

    async function rotate() {
      const i = current()
      await observe(i, '01')
      const signed = await call('instruct', { ...parameters(), operation: 'transfer', to }, approve)
      const { publisherSignature } = await countersign(signed)
      const draft = await call('build', publisherSignature)
      const tx = Transaction.fromHex(draft.unsigned)
      assert.equal(tx.inputs.length, 3)
      assert.equal(tx.inputs[1].sourceTXID, states[1].recordId.split(':')[0])
      assert.equal(tx.inputs[1].sourceOutputIndex, 1)
      assert.equal(tx.outputs[0].satoshis, 1)
      await observe(i, '04', nextCall)
      await refuse('new key restores old copy', nextCall('restore', initialCopy), /invalid-backup/)
      await nextCall('sync', Object.fromEntries(receipts))
      const modified = edit => {
        const altered = Transaction.fromHex(draft.unsigned)
        edit(altered)
        return nextCall('accept', { ...draft, unsigned: altered.toHex() })
      }
      await refuse('reused payment input', modified(t => { t.inputs[2] = t.inputs[1] }), /reused-input/)
      await refuse('redirected wallet change', modified(t => {
        t.outputs[1].lockingScript = issue.tx.outputs[1].lockingScript
      }), /wrong-change/)
      await refuse('extra miner fee', modified(t => { t.outputs[1].satoshis-- }), /wrong-change/)
      await refuse('changed output order', modified(t => t.outputs.reverse()), /missing-record/)
      const acceptance = await nextCall('accept', draft, p => {
        assert.equal(p.funding.length, 2)
        assert.equal(p.change.satoshis, tx.outputs[1].satoshis)
        assert.equal(p.change.lockingScript, trust.feeTerms[parameters().requestId].changeScript)
        return approve()
      })
      await observe(i, '05')
      await spend(draft, { acceptance, expect: 'spend', receiverCall: nextCall })
      assert.equal(last.body.controller, to)
      await refuse('old key after transfer', call('instruct', { ...parameters(), operation: 'hold' }), /no-control/)
      if (!evidence) await retire(nextCall)
      assert.equal(states[i - 1].payment.changeSatoshis, 0)
      assert.equal(states[i - 1].outputs, 1)
      for (const state of states.slice(1)) {
        assert.equal(state.satoshis, state.op === 'RETIRE' ? 0 : 1)
        assert(state.inputs > 1 && state.payment.feeSatoshis > 0 && state.payment.signedBytes <= state.payment.draftBytes)
      }
    }

    if (operator) {
      // Only the operator was ever named as the controller. The customer's
      // private account data cannot transfer that authority.
      await own('hold', {}, 'update')
      await own('release', { target: last.recordId })
      await sites.start('B')
      await sites.sync('B', 'A')
      await sites.stop('A')
      await devices.shift().close()
      const customer = device('customer')
      assert.notEqual(await customer('identity'), holder)
      await refuse('account assertion replaces operator', customer('configure',
        { ...config, account: 'restored' }), /wrong-account/)
      await customer('configure', { trust, confirmation, declaration, publicOnly: true })
      await observe(3, '08', customer)
      const publicView = await customer('view')
      assert.equal(publicView.continuity, 'incomplete')
      assert.equal(publicView.history.at(-1).body.controller, holder)
      await compare(customer, false)
      await refuse('public history restores signing', customer('restore', initialCopy), /public-view-only/)
      await refuse('public account spends', customer('instruct',
        { ...parameters(), operation: 'hold' }), /public-view-only/)
      const current = await sites.check()
      assert.equal(current.spendable, last.recordId)
      console.log('Operator key loss passed, public reading only')
      return { version, serial, assetId, role: 'operator', states, reviews, refusals, timeline,
        observations: sites.observations, publicContinuity: publicView.continuity, walletControl: publicView.current }
    }
    if (version === 5) await managed()
    else {
      await own('hold', {}, 'update')
      const hold = last.recordId
      if (disposition) {
        const { inspectionExchange } = await import('./inspection.mjs')
        evidence = await inspectionExchange({ workspace, device, trust, declaration, confirmation, sites, observe, receipts,
          holder: call, recipient: nextCall, to, refuse, reviews, disposition, held: last })
        currentSite = 'B'
      }
      if (version === 4) {
        // Losing the response remains recoverable after a self-update
        // has already replaced the original inventory entry.
        await call('restart')
        await call('configure', config)
        await observe(1, '08')
        const retry = await call('retry', states[0].recordId)
        assert.equal(Transaction.fromAtomicBEEF(Utils.toArray(retry, 'hex')).toHex(), history[1])
        await call('reinstall')
        await call('configure', config)
        await observe(1, '09')
        await refuse('obsolete receipt', call('restore', initialCopy), /wrong-owner/)
        await call('restore', latestCopy, approve)
        await compare(call, true)
      }
      if (version === 6) await delegated()
      if (version === 2 || product?.correction) await correct()
      if (version === 3) {
        const review = await restricted()
        await decision(release(review))
      }
      if (version === 7) await recover(hold)
      else {
        await own('release', { target: hold }, undefined, version === 6 ? '07' : '05')
        if (version === 8) await rotate()
        else await retire()
      }
    }

    if (evidence) {
      const results = await evidence.deliver(last, latestCopy)
      console.log('%s inspection passed, %d records and %d expected refusals', disposition, states.length, refusals.length)
      return { version, serial, assetId, role: 'evidence', disposition, states, reviews, refusals, timeline,
        observations: sites.observations, ...results }
    }
    const otherSite = currentSite === 'A' ? 'B' : 'A'
    await sites.start(otherSite)
    await sites.sync(otherSite, currentSite)
    const reader = nextCall ?? call
    await observe(current() - 1, '08', reader)
    await compare(reader, false)
    const settled = await sites.check()
    assert.equal(settled.spendable, version === 5 ? last.recordId : null)
    if (version !== 5) {
      assert.equal(settled.retirement, 'included')
      assert.equal(states.at(-1).satoshis, 0)
    }
    const role = product ? product.edition ? 'lot' : 'model' : version === 5 ? 'custodian' : 'holder'
    console.log('%s passed, %d records and %d expected refusals', product ? role : 'Edition ' + version,
      states.length, refusals.length)
    return { version, serial, assetId, role,
      states, reviews, refusals, timeline, observations: sites.observations, spendable: settled.spendable, retirement: settled.retirement }
  } finally {
    await Promise.all([sites?.close(), ...devices.map(d => d.close())])
  }
}
