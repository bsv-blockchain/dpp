import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { assessRehearsal } from './assessment.mjs'
import { assessField, read, save, validate } from './protocol.mjs'

const { values } = parseArgs({ options: { trial: { type: 'string' }, out: { type: 'string' } } })
assert(values.trial, 'Supply --trial')
const at = name => join(resolve(values.trial), name + '.json')
assert(!existsSync(at('failure')), 'Preserve the failed trial and restart with a new plan')
const plan = validate(read(at('plan')))
const field = plan.mode === 'field'
assert(!existsSync(at(field ? 'observations' : 'witness')), 'Mixed field and rehearsal data')
const result = field ? assessField(plan, read(at('witness'))) : assessRehearsal(plan, read(at('observations')))
if (values.out) save(resolve(values.out), result)
console.log(JSON.stringify(result, null, 2))
if (result.gaps?.length) process.exitCode = 2
