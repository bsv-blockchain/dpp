import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { assess } from './assessment.mjs'
import { read, save, validatePlan } from './common.mjs'
import { exchange, expected } from './inspect.mjs'

const { values } = parseArgs({ options: { trial: { type: 'string' }, out: { type: 'string' } } })
assert(values.trial, 'Supply --trial')
const dir = resolve(values.trial)
assert(!existsSync(join(dir, 'failure.json')), 'This observer recorded a failure. Preserve the trial and repeat.')
const file = name => read(join(dir, name + '.json'))
const plan = validatePlan(file('plan'))
const data = exchange()
const report = assess(plan, read(join(import.meta.dirname, 'enrolment.json')), { A: file('A'), B: file('B') },
  file('observer'), file('witness'), view => expected(data, view))
if (values.out) save(resolve(values.out), report)
console.log(JSON.stringify(report, null, 2))
if (report.gaps.length) process.exitCode = 2
