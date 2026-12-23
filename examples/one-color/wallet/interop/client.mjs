import assert from 'node:assert/strict'
import { execFileSync, fork } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { cpSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gs1ArtefactsDir, verifyGs1Artefacts } from '@bsv/dpp-credentials'
import { pins, readerFiles, walletFiles } from './sources.mjs'

const entry = process.env.DPP_WALLET_ENTRY
const root = resolve(import.meta.dirname, '../../../..')
export function provision(dir, offline) {
  for (const [name, path] of Object.entries(pins)) {
    cpSync(join(root, path), join(dir, 'data', name))
  }
  assert(verifyGs1Artefacts().ok, 'Verify pinned GS1 files first')
  for (const name of ['epcis-json-schema-2.0.1.json', 'epcis-context-2.0.1.jsonld']) {
    cpSync(join(gs1ArtefactsDir(), name), join(dir, 'data', name))
  }
  if (entry) return { adapterSha256: createHash('sha256').update(readFileSync(entry)).digest('hex') }

  const src = join(root, 'conformance/one-color')
  for (const path of [...readerFiles, ...walletFiles]) cpSync(join(src, path), join(dir, path))
  for (const name of ['package.json', 'package-lock.json']) cpSync(join(src, 'wallet', name), join(dir, name))
  const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json')))
  assert(!Object.keys(lock.packages).some(p => p.includes('dpp-') || p.includes('workspace')))
  execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', ...(offline ? ['--offline'] : [])],
    { cwd: dir, env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' } })
  return JSON.parse(readFileSync(join(dir, 'package.json'))).dependencies
}

// The scenario supplies scripted responses over the trusted test channel.
// A request to the wallet carries no permission, transaction key or prompt.
export function openDevice(dir, reviews, serial = 'BIKE-09', cwd = dir) {
  const worker = fork(entry || join(dir, 'wallet/device.mjs'), [], {
    cwd, serialization: 'advanced', execArgv: [],
    env: { PATH: process.env.PATH, NODE_PATH: '', NODE_OPTIONS: '', DPP_WALLET_DATA: join(dir, 'data') },
  })
  const exit = once(worker, 'exit')
  const challenges = new Set()
  let busy = false
  async function call(op, data, decide) {
    assert(!busy)
    busy = true
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 20000)
    try {
      let next = { op, data }
      for (;;) {
        const response = once(worker, 'message', { signal: controller.signal })
        worker.send(next)
        const [reply] = await Promise.race([response, exit.then(() => { throw new Error('Wallet process exited') })])
        assert(reply && ['result', 'error', 'prompt'].filter(k => Object.hasOwn(reply, k)).length === 1,
          'Expected one wallet result, error or prompt')
        if ('error' in reply) throw new Error(reply.error)
        if ('result' in reply) return reply.result
        const p = reply.prompt
        assert.equal(p.network, 'test')
        assert.equal(p.origin, 'holder.example')
        assert(p.effect && p.role)
        assert(typeof p.challenge === 'string' && p.challenge && !challenges.has(p.challenge), 'Missing or reused challenge')
        assert(/^[0-9a-f]{64}$/.test(p.digest), 'Expected a review digest')
        challenges.add(p.challenge)
        assert.equal(p.dataAccess, ['open-document', 'present-document', 'share-evidence'].includes(p.operation) ? 'workshop-document' : 'public-only')
        if (['open-document', 'present-document'].includes(p.operation)) {
          assert.equal(p.permission.recipient, p.signer)
          assert.equal(p.permission.transfer, p.recordId)
          assert.equal(p.feeSatoshis, 0)
        }
        if (typeof serial === 'string') assert.equal(p.product.serialNumber, serial)
        else {
          assert.equal(p.subject, serial.subject)
          assert.equal(p.profile, serial.profile)
          assert.equal(p.profileDigest, serial.profileDigest)
          if (p.subject.startsWith('model:')) assert(!('serialNumber' in p.product))
          if (p.subject.startsWith('lot:')) assert.equal(p.product.netMassGrams, serial.grams)
        }
        assert.equal(typeof decide, 'function', 'Unexpected prompt for ' + p.operation)
        const decision = await decide(p)
        const { challenge, digest } = p
        reviews.push({ ...(typeof serial === 'object' && { subject: p.subject, passportId: p.passportId,
          processId: p.relationship?.plan?.processId ?? null }), operation: p.operation, action: p.action, reason: p.reason, role: p.role, dataAccess: p.dataAccess,
          recordId: p.recordId, feeSatoshis: p.feeSatoshis, answer: decision.answer,
          matchingReview: (decision.digest ?? digest) === digest })
        next = { op: 'decision', data: { challenge, digest, ...decision } }
      }
    } finally { busy = false; clearTimeout(timer); controller.abort() }
  }
  return { call, async close() {
    worker.kill()
    const force = setTimeout(() => worker.kill('SIGKILL'), 1000)
    try { await exit } finally { clearTimeout(force) }
  } }
}
