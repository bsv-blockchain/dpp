// Run only through the compiled offline example. The children share a private
// SQLite file but have separate wallet instances, memory and request IDs.
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { generalItem } from '../../experimental/oneColor/general.js'
import { Writer } from '../../experimental/oneColor/writer.js'
import { admit, handover, inclusion, issueAttempt, policy, reply, sandbox, secondIssue, start } from './recovery.js'

const interrupted = 23
const marker = 'general-recovery-worker'

type Scenario = 'issue' | 'transfer'

async function compete(file: string, device: string, scenario: Scenario) {
  const second = device === 'mobile'
  const candidate = scenario === 'issue' ? await issueAttempt(second ? secondIssue : {}) : await handover(second)
  const time = 'flow' in candidate ? candidate.flow.host.time : start
  const writer = new Writer(file, device, generalItem, policy, () => time)
  const startSignal = once(process, 'message')
  process.send!('ready')
  await startSignal
  try {
    const { key } = writer.reserve(candidate.draft)
    if (scenario === 'transfer') {
      const point = writer.status(key).point
      writer.observe(key, point, { a: reply(point, time), b: reply(point, time) })
    }
    await writer.sign(key, async () => {
      const beef = await candidate.release()
      // Model a wallet that durably kept its result, followed by process
      // loss before the writer could receive the response or close the DB.
      writeFileSync(file + '.wallet', JSON.stringify({ key, device, time, beef }), { flag: 'wx', mode: 0o600, flush: true })
      process.exit(interrupted)
    })
  } catch (error) {
    if (!(error instanceof Error && error.message === 'writer-pending')) throw error
  }
  assert.equal(candidate.calls(), 0)
  writer.close()
  process.disconnect!()
}

if (process.send && process.argv[2] === marker) {
  const scenario = process.argv[5]
  assert.ok(scenario === 'issue' || scenario === 'transfer')
  await compete(process.argv[3], process.argv[4], scenario)
}

async function race(file: string, scenario: Scenario) {
  const children = ['desktop', 'mobile'].map(device =>
    fork(new URL(import.meta.url), [marker, file, device, scenario], { timeout: 15_000 }))
  const exits = children.map(child => once(child, 'exit').then(([code]) => code))
  try {
    await Promise.all(children.map(async (child, i) => {
      const signal = await Promise.race([once(child, 'message'), exits[i]])
      assert.ok(Array.isArray(signal) && signal[0] === 'ready')
    }))
    children.forEach(child => child.send('start'))
    const codes = await Promise.all(exits)
    assert.deepEqual(codes.slice().sort(), [0, interrupted])
    return codes[0] === interrupted ? 'desktop' : 'mobile'
  } finally {
    for (const child of children) if (child.exitCode === null && !child.signalCode) child.kill()
    await Promise.allSettled(exits)
  }
}

async function recover(scenario: Scenario) {
  const trial = sandbox()
  try {
    const owner = await race(trial.file, scenario)
    const { key, device, time, beef } = JSON.parse(readFileSync(trial.file + '.wallet', 'utf8'))
    assert.equal(device, owner)
    trial.clock.time = time
    const resume = trial.open(owner)
    assert.deepEqual(resume.requests().map(row => ({ ...row })), [key])
    const interruptedAt = resume.status(key).phase
    assert.equal(interruptedAt, 'signing')
    const txid = resume.recover(key, beef)
    const packet = resume.begin(key, 'network')
    assert.equal(packet.atomicBeef, beef)
    resume.answer(key, packet.ticket, 'queued')
    const queued = resume.status(key).visible
    assert.equal(queued, false)
    resume.answer(key, packet.ticket, 'seen')
    if (scenario === 'issue') admit(resume, key, 'discovery')
    const dpp = resume.begin(key, 'passport')
    trial.stop(resume)

    // The DPP operator already received the packet before this restart.
    const retry = trial.open(owner)
    const last = retry.status(key).deliveries.at(-1)!
    assert.equal(last.sequence, dpp.ticket.sequence)
    retry.answer(key, last, 'admitted')
    retry.answer(key, retry.begin(key, 'colour').ticket, 'missing')
    const beforeAdmission = retry.status(key).currentUnit
    assert.equal(beforeAdmission, false)
    if (scenario === 'issue') {
      const repeated = retry.begin(key, 'discovery')
      assert.equal(repeated.atomicBeef, beef)
      retry.answer(key, repeated.ticket, 'admitted')
    }
    admit(retry, key, 'colour')
    const point = retry.status(key).point
    retry.observe(key, point, { a: reply(point, time), b: 'offline' })
    const withOneOperator = retry.status(key).currentUnit
    assert.equal(withOneOperator, true)
    const proof = inclusion(txid)
    assert.equal(await retry.proof(key, proof.path, proof.tracker), true)
    const result = retry.status(key)
    const attempts = result.deliveries.filter(d => d.answer === 'requested').map(d => d.target)
    assert.deepEqual(attempts, scenario === 'issue'
      ? ['network', 'discovery', 'passport', 'colour', 'discovery', 'colour']
      : ['network', 'passport', 'colour', 'colour'])
    return {
      owner, interruptedAt, txid, recoveredExactBytes: packet.atomicBeef === beef, attempts,
      visibleWhileQueued: queued, currentBeforeAssetAdmission: beforeAdmission, withOneOperator,
      network: result.network, passport: result.passport, colour: result.colour, inclusion: result.inclusion,
    }
  } finally {
    trial.dispose()
  }
}

export async function runRecoveryTrial() {
  return {
    scope: 'Each offline race uses two processes, one local journal and simulated network, providers and headers',
    issue: await recover('issue'),
    transfer: await recover('transfer'),
  }
}
