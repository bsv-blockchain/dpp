import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { assess, discovery, freeze, fresh, read, review, save, witness } from './field.mjs'
import { replay } from './replay.mjs'

const [action, ...args] = process.argv.slice(2)
const commands = { init: ['out'], review: ['file', 'out'], freeze: ['file', 'out'], check: ['trial', 'out'], replay: ['trial', 'out'] }
assert(Object.hasOwn(commands, action), 'Choose init, review, freeze, check or replay')
const options = Object.fromEntries(commands[action].map(k => [k, { type: 'string' }]))
const { values } = parseArgs({ args, options })
const out = values.out && resolve(values.out)
if (action === 'init') {
  assert(out, 'Choose a fresh --out file')
  save(out, discovery())
} else if (action === 'freeze') {
  assert(out && values.file, 'Supply --file and a fresh --out directory')
  const plan = freeze(read(values.file))
  const form = witness(plan)
  fresh(out)
  save(join(out, 'plan.json'), plan)
  save(join(out, 'witness.json'), form)
  console.log('Compare the complete trial identifier independently before testing.\n%s', plan.trial)
} else {
  let assessment
  if (action === 'review') {
    assert(values.file, 'Supply --file')
    assessment = review(read(values.file))
  } else {
    assert(values.trial, 'Supply --trial')
    const path = name => join(resolve(values.trial), name + '.json')
    assert(!existsSync(path('failure')), 'Preserve the failed trial')
    if (action === 'check') {
      assert(!existsSync(path('observations')), 'Mixed field and rehearsal results')
      assessment = assess(read(path('plan')), read(path('witness')))
    } else {
      assert(!existsSync(path('witness')) && !existsSync(path('plan')), 'Mixed field and rehearsal results')
      assessment = replay(read(path('observations')))
    }
  }
  if (out) save(out, assessment)
  console.log(JSON.stringify(assessment, null, 2))
  if (assessment.gaps?.length) process.exitCode = 2
}
