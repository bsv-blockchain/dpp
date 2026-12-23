// Optional stand-alone companion for each file custodian. Keep this root
// separate from the provider, observer and all private trial records.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { realpathSync, statSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const inspection = ['claim.json', 'source.json', 'anchor.hex', 'anchor.proof'].map(name => 'inspection/' + name)
const inventory = ['manifest.json', 'history.json', 'proofs.json', 'profiles/general.json',
  'profiles/public.schema.json', 'images/product-v1.webp', 'images/promotion.webp', ...inspection]
const paths = new Set(['NOTICE', ...inspection, ...['exit', 'onward'].flatMap(dir => inventory.map(p => dir + '/' + p))])

export async function fileHost(root) {
  const base = realpathSync(root)
  assert(statSync(base).isDirectory())
  const server = createServer((req, res) => {
    res.setHeader('cache-control', 'no-store')
    res.setHeader('content-type', 'application/octet-stream')
    const name = req.url.slice(1)
    if (req.method === 'GET' && req.url.startsWith('/') && paths.has(name)) {
      try {
        const path = join(base, name)
        if (realpathSync(path) === path) {
          const file = statSync(path)
          if (file.isFile() && file.size <= 524288) return res.end(readFileSync(path))
        }
      } catch { /* Absent or inaccessible evidence stays unavailable. */ }
    }
    res.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  const { values } = parseArgs({ options: { root: { type: 'string' } } })
  assert(values.root, 'Supply --root pointing to the public evidence directory')
  const server = await fileHost(values.root)
  console.log('READY files %d', server.address().port)
}
