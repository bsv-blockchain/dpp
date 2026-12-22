import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { fixture, fresh, read, save, trialId, validatePlan } from './common.mjs'
import { needsPacket, operations, sites, steps } from './schedule.mjs'
import { commitments, witnesses, worksheet } from './assessment.mjs'
import { exchange, verifyFiles, material } from './inspect.mjs'
import { packets } from './packets.mjs'

const { values } = parseArgs({ options: {
  out: { type: 'string' }, policy: { type: 'string' }, declarations: { type: 'string' }, field: { type: 'boolean' },
} })
assert(values.out && (values.field ? values.policy && values.declarations : !values.declarations),
  'Supply --out. For --field include --policy and --declarations.')
const declarations = values.field ? read(values.declarations) : null
const operators = declarations && commitments(declarations)
const dir = resolve(values.out)
const limits = values.policy ? read(values.policy) : {
  agreementMs: 30000, outageMs: 1, recoveryMs: 30000, observationMs: 2000, pullMs: 1000, clockErrorMs: 250,
}
const nonce = randomBytes(32).toString('hex')
const mode = values.field ? 'field' : 'rehearsal'
const format = 'dpp-two-providers@1'
const trial = trialId({ format, nonce, mode, limits, operators })
const plan = validatePlan({ format, fixture, nonce, mode, limits, operators, trial })
const record = worksheet(plan, declarations)
witnesses(plan, record)
const data = exchange()
const assets = await material(data)
const deliveries = await verifyFiles(data, assets)
assert.equal(data.transactions.length, operations.length)
fresh(dir)
save(join(dir, 'plan.json'), plan)
save(join(dir, 'witness.json'), record)
save(join(dir, 'sequence.json'), steps)
for (const name of ['events', 'inbox', 'public']) fresh(join(dir, name))
for (const name of sites) fresh(join(dir, 'inbox', name))
const input = packets(data)
for (const { id, site } of steps.filter(s => needsPacket(s) && s.action !== 'retry')) {
  save(join(dir, 'inbox', site, id + '.json'), { site, trial, packet: input[id] })
}
const output = join(dir, 'public')
cpSync(join(import.meta.dirname, 'public/NOTICE'), join(output, 'NOTICE'))
for (const [folder, files] of Object.entries(deliveries)) {
  for (const [name, bytes] of Object.entries(files)) {
    const path = join(output, folder, name)
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 })
  }
}
console.log('Prepared %s %s with %d checkpoints. Keep the observer files private.', mode, trial.slice(0, 12), steps.length)
