import assert from 'node:assert/strict'
import { createInterface } from 'node:readline'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { interval, nextStep, read, routes, save, validatePlan } from './common.mjs'
import { sites, steps } from './schedule.mjs'
import { exchange, material, observe, withdraw } from './inspect.mjs'

const { values } = parseArgs({ options: { trial: { type: 'string' } } })
assert(values.trial, 'Supply --trial')
const dir = resolve(values.trial)
const plan = validatePlan(read(join(dir, 'plan.json')))
const data = exchange(), assets = await material(data)
const events = []
let prior, failedSite = null
async function atSite(site, check) {
  try { return await check() } catch (error) {
    failedSite ??= site
    throw error
  }
}
const lines = createInterface({ input: process.stdin, terminal: false })
console.log('READY observer %s', plan.trial.slice(0, 12))
try {
  for await (const line of lines) {
    if (line === 'quit') break
    if (line === 'finish') {
      assert.equal(events.length, steps.length, 'Unfinished observations')
      save(join(dir, 'observer.json'), { format: 'dpp-observer-log@1', trial: plan.trial, events })
      console.log('FINISHED observer')
      break
    }
    const step = nextStep(steps, events, line)
    const started = Date.now()
    const pair = routes(read(join(dir, 'routes.json')))
    if (prior) for (const site of sites) {
      if (site === step.site && ['blank', 'resume'].includes(step.action)) continue
      assert.deepEqual(pair[site], prior[site], 'Route changed outside a restart')
    }
    prior = pair
    if (step.action === 'withdraw') await Promise.all(sites.map(site => atSite(site, () => withdraw(pair[site], data))))
    let views
    const times = { A: {}, B: {} }
    async function check() {
      const seen = await Promise.all(sites.map(site =>
        atSite(site, () => observe(pair[site], step.expect[site], data, assets, times[site]))))
      views = { A: seen[0], B: seen[1] }
    }
    let samples = null
    if (step.action === 'steady') samples = await interval(plan.limits, check)
    else await check()
    const event = { id: step.id, started, finished: Date.now(), views, times, samples }
    save(join(dir, 'events', step.id + '.json'), event)
    events.push(event)
    console.log('OK %s', step.id)
  }
} catch (error) {
  const id = steps[events.length]?.id ?? 'finish'
  const reason = error.code === 'ERR_ASSERTION' ? 'mismatch' : 'unverified'
  save(join(dir, 'failure.json'), { trial: plan.trial, id, site: failedSite, at: Date.now(), reason })
  console.error('Stopped at %s (%s, %s). Preserve this run and use a fresh trial for the retest.', id, failedSite ?? 'observer', reason)
  process.exitCode = 1
} finally { lines.close() }
