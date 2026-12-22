import { fork } from 'node:child_process'
import { on, once } from 'node:events'
import { readFileSync } from 'node:fs'
import { Transaction } from '@bsv/sdk'
import { expect } from 'vitest'
import { readHead } from '../../../dpp-protocol/experimental/oneColor/millCheckpoint.js'
import { device } from '../../../dpp-protocol/experimental/oneColor/millPermit.js'
import { replicaHead, type MillReplica } from '../../../dpp-protocol/experimental/oneColor/millReplica.js'
import { replicaIdentity } from '../../../dpp-protocol/test/oneColor/millStore.js'
import { id } from '../../../dpp-protocol/test/oneColor/rice.js'
import type { interrupted } from './allocationTrial.js'
import type { Result, Start } from './millReplacement.js'
import { serve, storePort } from './millStorePort.js'
import type { Transfer } from './millTransferWorker.js'

type Trial = Awaited<ReturnType<typeof interrupted>>
type Archive = Pick<MillReplica, 'get'>

export async function separateStore(cwd: string, name = 'mill replica') {
  const child = fork(new URL('./millWorker.mjs', import.meta.url), ['store', name], {
    cwd, env: { TMPDIR: cwd }, serialization: 'advanced', execArgv: ['--experimental-transform-types'], timeout: 90000,
  })
  const exit = once(child, 'exit')
  const replies = on(child, 'message', { close: ['disconnect'] })
  async function answer() {
    const result = await replies.next()
    if (result.done) throw Error('mill-store-exited')
    const [reply] = result.value
    if (reply.error) throw Error(reply.error)
    return reply
  }
  const { signer } = await answer()
  expect(signer).toBe(replicaIdentity(name))
  const confirmations: number[] = []
  const replica = storePort(signer, async request => {
    child.send(request)
    const { bytes } = await answer()
    if (request.op === 'confirm') confirmations.push(request.changes.length)
    return bytes
  })
  async function close() {
    if (child.connected) child.disconnect()
    expect(await exit).toEqual([0, null])
  }
  return { replica, confirmations, close }
}

// Stop the worker after the store has acted, before it receives the reply.
// A fresh worker must read the decision back from the protected device.
export async function transfer(cwd: string, start: Transfer, store: MillReplica, stop?: 'put' | 'confirm',
  archive?: Archive) {
  const child = fork(new URL('./millWorker.mjs', import.meta.url), ['transfer'], {
    cwd, env: { TMPDIR: cwd }, serialization: 'advanced', execArgv: ['--experimental-transform-types'], timeout: 30000,
  })
  const exit = once(child, 'exit')
  const writes = new Set<string>()
  const reads = new Set<string>()
  let result: { through: number, later: number } | undefined
  try {
    for await (const [message] of on(child, 'message', { close: ['disconnect'] })) {
      if (message.ready) { child.send({ ...start, mirror: !!archive }); continue }
      if (message.archive && archive) { child.send(await archive.get(message.archive) ?? false); continue }
      if (message.result) { result = message.result; break }
      const { request } = message
      const answer = await serve(store, request)
      if (request.op === 'put') writes.add(request.name)
      if (request.op === 'get') reads.add(request.name)
      if (request.op === 'confirm') expect(reads).toEqual(new Set([request.manifest, ...request.changes]))
      if (stop === request.op) { child.kill('SIGTERM'); break }
      child.send(answer ?? false)
    }
  } finally {
    if (!stop && child.connected) child.disconnect()
    expect(await exit).toEqual(stop ? [null, 'SIGTERM'] : [0, null])
  }
  return { writes: writes.size, reads: reads.size, result }
}

export async function replace(f: Trial, cwd: string, start: Start, walletFile?: string, unknown?: string,
  service?: { replica: MillReplica, loseConfirmation?: number }, archive?: Archive) {
  const child = fork(new URL('./millWorker.mjs', import.meta.url), [], {
    cwd, env: { TMPDIR: cwd }, serialization: 'advanced', execArgv: ['--experimental-transform-types'], timeout: 30000,
  })
  const exit = once(child, 'exit')
  const queries: string[] = []
  const requests: string[] = []
  let confirmations = 0
  let result: Result | undefined
  let previous: string | undefined
  let closing: { previous: string, selected: string, count: number, names: string[] } | undefined
  try {
    for await (const [message] of on(child, 'message', { close: ['disconnect'] })) {
      const { op, value } = message
      if (op === 'result') { result = value; break }
      if (start.closure === 'restore' && ['wallet', 'fund', 'send', 'sync'].includes(op)) {
        throw Error('unexpected-request-after-closure')
      }
      if (op === 'closing' && start.closure === 'stop' && service && previous && !closing) {
        const { checkpoint, settings } = start
        const head = device(checkpoint, false, db => readHead(db, settings.slot, settings.owner))
        const selected = replicaHead(checkpoint, service.replica.signer)
        expect(selected).not.toBe(previous)
        result = value
        closing = { previous, selected, count: head.seq - value.recovered.through, names: [] }
        child.send('copy')
        continue
      }
      if (closing && service) {
        expect(op).toBe('replica')
        expect(value.op).toBe('put')
        expect(value.name).not.toBe(closing.selected)
        expect(closing.names).not.toContain(value.name)
        await serve(service.replica, value)
        const bytes = await service.replica.get(value.name)
        expect(bytes && Buffer.from(bytes).equals(value.bytes)).toBe(true)
        closing.names.push(value.name)
        if (closing.names.length === closing.count) {
          child.kill('SIGTERM')
          break
        }
        child.send(false)
        continue
      }
      let reply: object | string | false = false
      if (op === 'start') reply = { ...start, mirror: !!archive }
      else if (op === 'archive' && archive) reply = await archive.get(value) ?? false
      else if (op === 'replica' && service) {
        reply = await serve(service.replica, value) ?? false
        if (value.op === 'confirm') {
          previous = value.manifest
          if (++confirmations === service.loseConfirmation) reply = false
        }
      } else if (op === 'wallet') {
        requests.push(value)
        if (walletFile) reply = readFileSync(walletFile, 'utf8')
      } else if (op === 'status') {
        f.network.state = queries.length && value !== unknown ? 'SEEN_ON_NETWORK' : 'UNKNOWN'
        queries.push(value)
        reply = await f.network.status(value)
      } else if (op === 'send') await f.network.send(value)
      else if (op === 'fund') {
        const next = Math.max(...Object.keys(f.headers.roots).map(Number)) + 1
        f.headers.include(Transaction.fromHex(value), next)
      } else if (op === 'sync') await f.sync()
      else throw Error('Unexpected replacement request')
      child.send(reply)
    }
    expect(await exit).toEqual(closing ? [null, 'SIGTERM'] : [0, null])
    expect(requests).toEqual(result?.phase === 'signed' ? [] : ['x2-13'])
    if (!result) throw Error('No replacement report')
    return { ...result, queries, closing }
  } finally {
    if (child.exitCode === null && !child.signalCode) child.kill()
    await exit
  }
}

export function checkCompletion({ mill, network }: Trial, restored: Result) {
  const complete = restored.complete!
  const actions = complete.actions.map(action => ({
    ...action, signatures: action.signatures + (mill.signatures.get(action.request) ?? 0),
    fundingCalls: action.fundingCalls + (mill.fundingCalls.get(action.request) ?? 0),
    sends: network.sent.get(action.txid),
  }))
  expect(actions).toHaveLength(12)
  expect(actions.every(a => a.signatures === 1 && a.fundingCalls === 1 && a.sends === 1)).toBe(true)
  expect(actions.map(a => a.txid)).toEqual([...network.sent.keys()])
  expect(complete.live).toEqual([id('X1'), id('X2'), id('D')])
  expect(complete).toMatchObject({ availableGrams: 2700000, lossGrams: 300000 })
  return { ...complete, actions }
}
