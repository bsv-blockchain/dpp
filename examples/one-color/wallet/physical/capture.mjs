import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { steps, surfaces } from './field.mjs'
import { capture } from './views.mjs'
import { openTrial, save } from './kit.mjs'

const { values: { trial, surface, step } } = parseArgs({ options: {
  trial: { type: 'string' }, surface: { type: 'string' }, step: { type: 'string' },
} })
assert(trial && surfaces.includes(surface) && steps.includes(step), 'Supply --trial, --surface and --step')
const dir = resolve(trial)
const { config } = openTrial(dir)
assert(!process.stdin.isTTY, 'Provide the verified public owner view on standard input')
const chunks = []
let size = 0
for await (const chunk of process.stdin) {
  size += chunk.length
  assert(size <= 1024 * 1024, 'Owner view exceeds 1 MiB')
  chunks.push(chunk)
}
let stamp
try { stamp = capture(config, surface, step, JSON.parse(Buffer.concat(chunks))) }
catch (error) {
  // Never echo user-supplied JSON, keys or document contents in diagnostics.
  throw new Error(error.code === 'ERR_ASSERTION' ? error.message : 'Invalid owner view')
}
save(join(dir, 'views', surface + '-' + step + '.json'), stamp)
console.log('Recorded the %s %s view locally.', surface, step)
