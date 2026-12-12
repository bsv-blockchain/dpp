import { once } from 'node:events'
import { isIP } from 'node:net'
import { createRegistry } from './http.js'
import { demoPolicy, operatorPolicy } from './policy.js'
import { MemoryStore, MongoStore } from './store.js'
import { loadSchema } from './verify.js'

async function start() {
  const mode = process.env.REGISTRY_MODE ?? 'demo'
  const host = process.env.REGISTRY_HOST ?? '127.0.0.1'
  const port = process.env.REGISTRY_PORT ?? '4000'
  const dir = process.env.REGISTRY_CONFIG_DIR
  const gs1 = process.env.DPP_GS1_ARTEFACTS_DIR
  if (!isIP(host) || !/^(?:0|[1-9][0-9]{0,4})$/.test(port) || Number(port) > 65535) throw new Error('Address')
  if (mode !== 'persistent' && mode !== 'demo') throw new Error('Mode')
  if (mode === 'persistent' ? !dir : dir !== undefined) throw new Error('Configuration')

  const schemaCheck = gs1 === undefined ? undefined : await loadSchema(gs1)
  const operator = dir ? operatorPolicy(dir) : undefined
  const policy = operator?.policy ?? demoPolicy()
  const store = operator ? await MongoStore.open(operator.uri, operator.database, policy.anchorKeys) : new MemoryStore()
  const server = createRegistry({ policy, store, schemaCheck })
  try {
    server.listen({ host, port: Number(port) })
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Expected TCP address')
    console.info(JSON.stringify({ event: 'ready', mode, host, port: address.port, epcis: !!schemaCheck,
      exporter: policy.signer?.toPublicKey().toString(), policy: policy.id, spending: false }))
    const stop = () => {
      server.close()
      const timeout = setTimeout(() => server.closeAllConnections(), 15_000)
      timeout.unref()
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    await once(server, 'close')
  } finally {
    await store.close()
  }
}

start().catch((error: unknown) => {
  // Driver and parser messages can contain connection strings or source material.
  console.error(JSON.stringify({ event: 'startup-failed', type: error instanceof Error ? error.name : 'unknown',
    detail: 'Check bind address, mode, policy files, configured GS1 artefacts and MongoDB replica set.' }))
  process.exitCode = 1
})
