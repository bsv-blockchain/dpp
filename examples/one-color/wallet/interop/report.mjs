// Publish nothing. A requested local report is created once and contains
// observations, public identifiers and results from the scripted checks.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createHash } from 'node:crypto'

const root = resolve(import.meta.dirname, '../../../..')
export const limits = { pullMs: 15000, replacementMs: 30000, stableMs: 1000 }
const expected = ['ISSUE', 'hold', 'release', 'profile:managed-exit', 'TRANSFER', 'hold', 'release', 'hold', 'release']
const reference = ['sdk', 'templates', 'color-permission-module', 'wallet-toolbox-client', 'overlay']
const sha = file => createHash('sha256').update(readFileSync(resolve(root, file))).digest('hex')

export function referenceVersions() {
  return Object.fromEntries(reference.map(name => {
    const id = '@bsv/' + name
    return [id, JSON.parse(readFileSync(resolve(root, 'node_modules', id, 'package.json'))).version]
  }))
}

export function trial() {
  const { values: { offline, out } } = parseArgs({ options: { offline: { type: 'boolean' }, out: { type: 'string' } } })
  const startedAt = new Date().toISOString()
  const refusals = [], recovery = []
  async function refuse(scenario, promise, match) {
    await assert.rejects(promise, error => {
      assert.match(error.message, match)
      refusals.push({ scenario, expected: match.source, observed: error.message.match(match)[0] })
      return true
    })
  }
  function measure(name) {
    const start = performance.now()
    return () => {
      const ms = Math.ceil(performance.now() - start)
      assert(ms <= limits.replacementMs, 'Recovery exceeded the local deadline')
      recovery.push({ name, ms })
    }
  }
  function finish({ dependencies, sites, trust, history, timeline, reviews, decisions, issuer, manager, evidence, stableMs }) {
    const states = history.map(({ recordId, body, recordDigest }, i) => ({
      recordId, recordDigest, operation: body.event?.changeReason ?? body.op,
      previous: body.previous ?? null, status: body.status,
      satoshis: body.carrierSatoshis, fee: i ? history[i - 1].body.carrierSatoshis - body.carrierSatoshis : null,
    }))
    assert.deepEqual(states.map(s => s.operation), expected)
    assert.equal(new Set(states.map(s => s.recordId)).size, expected.length)
    assert.equal(states[0].recordId.replace(':', '_'), trust.assetId)
    for (const [i, state] of states.entries()) {
      assert.equal(state.previous, states[i - 1]?.recordId ?? null)
      if (i) assert(state.fee > 0 && state.fee <= history[i].body.feeLimitSatoshis)
    }
    for (const observation of sites.observations) {
      assert.equal(observation.last, states[observation.records - 1].recordId)
      assert.equal(observation.spendable, observation.last)
      assert(observation.admitted && observation.included === observation.records)
    }
    const report = {
      format: 'dpp-wallet-interoperability@1', startedAt, finishedAt: new Date().toISOString(),
      mode: 'loopback, simulated network and headers, scripted decisions, one administrator',
      node: process.version, reference: referenceVersions(), independent: dependencies,
      locks: { reference: sha('package-lock.json'), wallet: dependencies.adapterSha256 ? null : sha('conformance/one-color/wallet/package-lock.json') },
      passportId: trust.passportId, assetId: trust.assetId, providers: ['A', 'B'],
      discovery: ['/capabilities', '/history', '/one-color/history', 'ls_dpp', 'ls_attestation', 'ls_color_' + trust.assetId],
      limits, expected, states, stableMs, recovery, maxPullMs: Math.max(...timeline.map(t => t.ms)),
      timeline, observations: sites.observations, consent: { issuer, manager, independent: reviews, secondOwner: decisions },
      evidence, refusals, outcome: 'passed',
    }
    if (out) writeFileSync(out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    console.log('Verified %d states, %d expected refusals and %d provider pulls. Longest pull %d ms.',
      states.length, refusals.length, timeline.length, report.maxPullMs)
  }
  return { offline, refuse, measure, finish }
}
