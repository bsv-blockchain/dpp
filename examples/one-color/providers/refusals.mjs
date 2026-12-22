// Exercise the packaged assessor against corrupt copies of an actual run.
// Discard every mutation. Never complete the real witness record here.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { json } from './integrity.mjs'
import { steps } from './schedule.mjs'

export async function checkRefusals(app, trial) {
  const module = name => import(pathToFileURL(join(app, name + '.mjs')))
  const { assess } = await module('assessment')
  const { exchange, expected } = await module('inspect')
  const pins = json(join(app, 'enrolment.json')), data = exchange()
  const names = ['plan', 'A', 'B', 'observer', 'witness']
  const original = Object.fromEntries(names.map(name => [name, json(join(trial, name + '.json'))]))
  const assessCopy = edit => {
    const copy = structuredClone(original)
    edit(copy)
    return assess(copy.plan, pins, copy, copy.observer, copy.witness, view => expected(data, view))
  }
  const at = (log, id) => log.events.find(e => e.id === id)
  const bad = [
    [({ B }) => { B.trial = '0'.repeat(64) }, /operator log/],
    [({ A }) => { A.site = 'B' }, /operator log/],
    [({ A }) => { A.events.pop() }, /operator log/],
    [({ B }) => { B.events.reverse() }, /operator sequence/],
    [({ A }) => { at(A, 'retry-exit').result = at(A, 'issue').result }, /Substituted/],
    [({ A }) => { at(A, 'scope-a').result.colour = 'accepted' }, /scope/],
    [({ B }) => { at(B, 'repeat-b').result.colour = 1 }, /pull result/],
    [({ observer }) => { at(observer, 'copy-claim').views.A.anchor = null }, /copy-claim/],
    [({ observer }) => { at(observer, 'transfer').views.A = at(observer, 'exit').views.A }, /transfer/],
    [({ observer }) => { at(observer, 'passport-proof').views.B.colour[4].height = 1 }, /passport-proof/],
    [({ observer }) => { at(observer, 'buyer-hold').views.B.evidence = null }, /buyer-hold/],
    [({ observer }) => { at(observer, 'interrupt').views.A.colour.pop() }, /interrupt/],
    [({ observer }) => { at(observer, 'copy-outside').views.B.secondary.consumption = null }, /copy-outside/],
    [({ observer }) => {
      const other = at(observer, 'rebuild-a').views.A.secondary
      other.spendable = other.admitted
    }, /rebuild-a/],
    [({ observer }) => { at(observer, 'blank-b').views.B = at(observer, 'repeat-a').views.A }, /blank-b/],
    [({ B }) => { at(B, 'steady').result.pop() }, /observation interval/],
    [({ observer }) => { at(observer, 'copy-exit').finished = 1 }, /Non-monotonic/],
  ]
  for (const [edit, reason] of bad) assert.throws(() => assessCopy(edit), reason)
  // Move the rest of each log together to simulate a long interruption.
  function pauseAfter(id) {
    const later = new Set(steps.slice(steps.findIndex(s => s.id === id) + 1).map(s => s.id))
    const shift = n => n + 60000
    return ({ A, B, observer }) => {
      for (const log of [A, B, observer]) for (const event of log.events) {
        if (!later.has(event.id)) continue
        event.started = shift(event.started)
        event.finished = shift(event.finished)
        for (const times of Object.values(event.times ?? {})) {
          for (const name of Object.keys(times)) times[name] = shift(times[name])
        }
        if (event.id === 'steady') {
          const key = log === observer ? 'samples' : 'result'
          event[key] = event[key].map(pair => pair.map(shift))
        }
      }
    }
  }
  for (const [id, check] of [['issue', 'issue/lag'], ['return-b', 'B/recovery'], ['blank-a', 'A/rebuild']]) {
    const report = assessCopy(pauseAfter(id))
    assert.equal(report.status, 'failed')
    assert(report.gaps.some(g => g.check === check && g.state === 'failed'))
  }
  for (const state of ['failed', 'blocked', 'unsupported']) {
    const report = assessCopy(({ witness }) => { witness.checks['independent-wallet'] = state })
    assert.equal(report.status, state === 'failed' ? 'failed' : 'blocked')
  }
  console.log('Checked %d invalid reports, three timing breaches and three witness outcomes.', bad.length)
}
