// Local console only. Peers can read the public overlay protocols. The
// write and proof credentials never enter a file or an operator message.
import assert from 'node:assert/strict'
import { createInterface } from 'node:readline'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { MerklePath } from '@bsv/sdk'
import { colourHost, generalItem, passportHost, Provider, pullColours, pullPassports } from './examples/one-color/providers/runtime.mjs'
import { fields, fresh, hashOf, interval, nextStep, ports, read, save, validatePlan } from './common.mjs'
import { needsPacket, packetId, roles, sites, workFor } from './schedule.mjs'

const { values } = parseArgs({ options: {
  site: { type: 'string' }, plan: { type: 'string' }, out: { type: 'string' },
} })
const { site } = values
assert(sites.includes(site) && values.plan && values.out, 'Supply --site=A or B, --plan and --out')
const plan = validatePlan(read(values.plan))
const pins = read(join(import.meta.dirname, 'enrolment.json'))
const dir = resolve(values.out)
fresh(dir)
fresh(join(dir, 'inbox'))
const steps = workFor(site)
const events = []
const headers = { currentHeight: async () => 900100, isValidRootForHeight: async (root, h) => pins.roots[h] === root }
const local = {}, clients = {}, listeners = {}
let listening = false

async function start(label, blank) {
  assert(!listening)
  if (blank) {
    const entries = [pins.trust, pins.secondary].map(trust => ({ trust, profile: generalItem }))
    local.passport = passportHost(entries, headers, [pins.anchorKey])
    local.colour = colourHost(entries.map(e => e.trust.assetId), headers)
  }
  const endpoints = {}
  for (const role of roles) {
    const node = await local[role].listen()
    listeners[role] = node
    clients[role] = new Provider({ ...node.writer, ...node.proofs })
    endpoints[role] = Number(new URL(node.public.url).port)
  }
  listening = true
  save(join(dir, label + '.json'), endpoints)
}

async function stop() {
  await Promise.all(Object.values(listeners).map(node => node.close()))
  listening = false
}

async function receive(step) {
  const id = packetId(step)
  const envelope = read(join(dir, 'inbox', id + '.json'))
  fields(envelope, ['site', 'trial', 'packet'])
  assert(envelope.trial === plan.trial && envelope.site === site &&
    hashOf(envelope.packet) === pins.packets[id], 'Wrong packet')
  const { beef, txid, proof } = envelope.packet
  if (proof) {
    const role = step.action === 'passport-proof' ? 'passport' : 'colour'
    await clients[role].proof(txid, MerklePath.fromHex(proof))
  } else {
    const bytes = [...Buffer.from(beef, 'hex')]
    if (step.action === 'anchor') await clients.passport.submit(['tm_attestation'], bytes)
    else {
      const response = await clients.passport.submit(['tm_dpp'], bytes)
      const outside = step.source === 'outside'
      if (step.action !== 'retry') assert.deepEqual(response.tm_dpp.outputsToAdmit, outside ? [] : [0])
      const asset = outside ? pins.secondary.assetId : pins.trust.assetId
      const genesis = step.source === 0 || step.source === 'second'
      await clients.colour.submit([genesis ? 'tm_color' : 'tm_color_' + asset], bytes)
    }
  }
  return pins.packets[id]
}

async function pull(action) {
  const peer = ports(read(join(dir, 'peer.json')))
  for (const role of roles) assert(!Object.values(clients).some(c => c.origin === peer[role].url), 'Self pull')
  if (action === 'scope') {
    // A separate, narrower enrolment must fail before importing any data.
    const single = passportHost([{ trust: pins.trust, profile: generalItem }], headers, [pins.anchorKey])
    const asset = colourHost([pins.trust.assetId], headers)
    await assert.rejects(pullPassports(single, new Provider(peer.passport)), /^Error: incompatible-provider$/)
    await assert.rejects(pullColours(asset, new Provider(peer.colour)), /^Error: incompatible-provider$/)
    assert.equal(asset.engine.history(pins.trust.assetId).length, 0)
    return { passport: 'scope-refused', colour: 'scope-refused' }
  }
  const dpp = await pullPassports(local.passport, new Provider(peer.passport))
  assert.equal(dpp.behind.length, 0)
  if (action === 'passport') return { records: dpp.records, anchors: dpp.anchors, colour: null }
  const native = await pullColours(local.colour, new Provider(peer.colour))
  assert.equal(native.behind.length, 0)
  return { records: dpp.records, anchors: dpp.anchors, colour: native.admitted,
    proofs: dpp.proofs + native.proofs, repairs: dpp.repaired }
}

async function perform(step) {
  if (step.action === 'down') {
    assert(listening)
    await stop()
  } else if (['blank', 'resume'].includes(step.action)) {
    await start(step.id, step.action === 'blank')
  } else {
    assert(listening)
    if (step.action === 'steady') return interval(plan.limits, async () => {
      const result = await pull('pull')
      assert(result.records === 9 && result.anchors === 1 && !result.colour && !result.proofs && !result.repairs)
    })
    return needsPacket(step) ? receive(step) : pull(step.action)
  }
  return null
}

const lines = createInterface({ input: process.stdin, terminal: false })
try {
  await start('open', true)
  console.log('READY %s %s', site, plan.trial.slice(0, 12))
  for await (const line of lines) {
    if (line === 'quit') break
    if (line === 'finish') {
      assert.equal(events.length, steps.length, 'Unfinished operator sequence')
      save(join(dir, site + '.json'), { format: 'dpp-operator-log@1', trial: plan.trial, site, events })
      console.log('FINISHED %s', site)
      break
    }
    const step = nextStep(steps, events, line)
    const started = Date.now()
    const result = await perform(step)
    const event = { id: step.id, started, finished: Date.now(), result }
    save(join(dir, 'event-' + step.id + '.json'), event)
    events.push(event)
    console.log('OK %s', step.id)
  }
} catch {
  process.exitCode = 1
  console.error('Stopped at %s. Preserve the log and check input, peer and service state before restarting.',
    steps[events.length]?.id ?? 'finish')
} finally {
  lines.close()
  if (listening) await stop()
}
