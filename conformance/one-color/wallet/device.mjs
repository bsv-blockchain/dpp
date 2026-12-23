// An ephemeral key device survives installation loss. Only this process and
// the current private worker know the disposable key. No seed is written.
import { Worker } from 'node:worker_threads'
import { mkdirSync } from 'node:fs'
import { PrivateKey } from '@bsv/sdk'

const key = PrivateKey.fromRandom()
let worker, folder, busy = false, prompt
let generation = 0
async function start(fresh) {
  if (worker) await worker.terminate()
  if (fresh) {
    folder = 'installation-' + ++generation
    mkdirSync(folder, { mode: 0o700 })
  }
  worker = new Worker(new URL('./installation.mjs', import.meta.url), {
    workerData: { key: key.toHex(), path: folder + '/wallet.sqlite' },
  })
  worker.on('message', response => {
    prompt = response.prompt
    busy = !!prompt
    process.send(response)
  })
  worker.on('error', error => {
    console.error(error.message)
    process.exit(1)
  })
}
await start(true)
process.on('message', async request => {
  if (prompt && request.op === 'decision') {
    prompt = undefined
    worker.postMessage(request.data)
    return
  }
  if (busy) return process.send({ error: 'busy' })
  busy = true
  if (request.op === 'reinstall' || request.op === 'restart') {
    await start(request.op === 'reinstall')
    worker.postMessage({ op: 'identity' })
  } else worker.postMessage(request)
})
process.on('disconnect', () => process.exit())
