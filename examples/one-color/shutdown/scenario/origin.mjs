import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { getBytes, unreachable } from './transport.mjs'

const paths = ['/registry', '/passport', '/product']

export function origin(work) {
  const dir = mkdtempSync(join(work, 'origin-'))
  const worker = fork(join(import.meta.dirname, 'platform.mjs'), [], {
    cwd: dir, execArgv: [], serialization: 'advanced', env: { PATH: process.env.PATH },
  })
  const exit = once(worker, 'exit')
  let endpoint, stopped = false
  async function action(op, data = {}) {
    assert(!stopped, 'Original platform is offline')
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), 20000)
    try {
      const reply = once(worker, 'message', { signal: abort.signal })
      worker.send({ op, ...data })
      const [message] = await Promise.race([reply, exit.then(() => { throw new Error('Original platform exited') })])
      if (message.error) throw new Error(message.error)
      const result = message.value
      if (op === 'issue') endpoint = { url: 'http://127.0.0.1:' + result.port }
      if (result.raw) assert.equal((await getBytes(endpoint, '/passport')).toString(), result.raw)
      return result
    } finally { clearTimeout(timer); abort.abort() }
  }
  async function stop() {
    if (stopped) return
    stopped = true
    worker.kill('SIGKILL')
    await exit
    rmSync(dir, { recursive: true, force: true })
  }
  async function offline(original) {
    assert(stopped && !existsSync(dir))
    await Promise.all([...paths.map(path => unreachable(endpoint, path)),
      ...['passport', 'colour'].map(role => unreachable(original[role], '/capabilities'))])
  }
  return { action, stop, offline, read: path => getBytes(endpoint, path) }
}
