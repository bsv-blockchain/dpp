// The observer has a separate dependency tree without any DPP packages.
// It sees only public URLs, public evidence and independently supplied pins.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { contracts, readHistories } from './remote.mjs'
import { general } from './profiles.mjs'

const file = name => readFileSync(new URL('../reference/' + name, import.meta.url))
const validate = contracts({ json: name => JSON.parse(file(name + '.json')) })
const profile = name => file('packages/dpp-protocol/test/oneColor/delivery/public/profiles/' + name)
const rules = general(profile('general.json'), profile('public.schema.json'))

export async function observe(peer, pins, chain) {
  const fundingTransactions = Object.assign({}, ...pins.map(pin => pin.fundingTransactions))
  const { recovered, readings } = await readHistories(peer, pins, rules, chain, validate, { fundingTransactions }, true)
  return recovered.map(({ assetId, records, heights, admitted, spendable }, index) => {
    const reading = readings[index]
    assert.equal(reading.continuity, 'incomplete')
    assert(reading.checks.some(c => c.acceptance === 'undisclosed'))
    return { assetId, records, heights, admitted, spendable, fees: reading.checks.map(c => c.funding.feeSatoshis) }
  })
}
