import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createTrial, trialId, validConfig, verifyKit } from './kit.mjs'
import { worksheet } from './field.mjs'

const { values } = parseArgs({ options: {
  origin: { type: 'string' }, out: { type: 'string' }, physical: { type: 'boolean' },
  'minimum-outage': { type: 'string' }, 'maximum-recovery': { type: 'string' },
} })
assert(values.out && values.origin, 'Supply --origin=https://your-host and --out=NEW_DIRECTORY')
const { kit, cases } = verifyKit()
const config = { nonce: randomBytes(16).toString('hex'), kit,
  origin: values.origin, mode: values.physical ? 'physical' : 'rehearsal',
  minimumOutage: values['minimum-outage'] === undefined ? null : Number(values['minimum-outage']),
  maximumRecovery: values['maximum-recovery'] === undefined ? null : Number(values['maximum-recovery']),
}
config.trial = trialId(config)
validConfig(config, kit)
createTrial(resolve(values.out), config, worksheet(config, cases))
console.log('Prepared %s %s. Keep the worksheet and device observations outside the site.', config.mode, config.trial.slice(0, 8))
if (!config.minimumOutage || !config.maximumRecovery) console.log('Operator timings are unset. Outage assessment will remain incomplete.')
