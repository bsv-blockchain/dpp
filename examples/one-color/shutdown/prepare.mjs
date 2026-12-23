import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { fresh, makePlan, read, save, worksheet } from './protocol.mjs'
const { values } = parseArgs({ options: {
  declarations: { type: 'string' }, limits: { type: 'string' }, out: { type: 'string' },
} })
assert(values.declarations && values.limits && values.out, 'Supply --declarations, --limits and a fresh --out')
const plan = makePlan(read(values.declarations), read(values.limits))
const witness = worksheet(plan)
const out = resolve(values.out)
fresh(out)
save(join(out, 'plan.json'), plan)
save(join(out, 'witness.json'), witness)
console.log('Prepared private field trial %s. Verify the full identifier before isolation.', plan.trial)
