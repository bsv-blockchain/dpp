import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { provision } from '../../examples/one-color/wallet/interop/client.mjs'
import { pack } from './pack.mjs'
import { lots } from './lots.mjs'

const [workspace, mode, out] = process.argv.slice(2)
assert(['offline', 'install'].includes(mode))
const reader = join(workspace, 'reader')
mkdirSync(reader, { mode: 0o700 })
provision(reader, mode === 'offline')
// Keep the wallet archive immutable. Install the current allocation reader
// from the companion alongside its earlier counterpart.
cpSync(join(import.meta.dirname, 'allocation.mjs'), join(reader, 'pilot-allocation.mjs'))
const script = join(reader, 'observer.mjs')
cpSync(join(import.meta.dirname, 'observer.mjs'), script)
async function observe(request) {
  const worker = fork(script, [], { cwd: reader, execArgv: [], serialization: 'advanced', env: { PATH: process.env.PATH } })
  const exit = once(worker, 'exit')
  try {
    const reply = once(worker, 'message', { signal: AbortSignal.timeout(20000) })
    worker.send(request)
    const [answer] = await Promise.race([reply, exit.then(() => { throw new Error('Observer stopped') })])
    if (answer.error) throw new Error(answer.error)
    return answer.result
  } finally { worker.kill(); await exit }
}

const report = { pack: await pack(workspace, observe), lots: await lots(observe) }
writeFileSync(out, JSON.stringify(report, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
