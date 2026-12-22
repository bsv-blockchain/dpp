// Fictional pins and synthetic header roots, supplied separately for this example.
// In use the recipient obtains both independently of the evidence provider.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { recoverHandover } from '@bsv/dpp-protocol/one-color/portable'

export function retainedCopy() {
  const base = new URL('./delivery/', import.meta.url)
  const { policy, verifiedAt, roots } = JSON.parse(readFileSync(new URL('expectations.json', base)))
  const headers = {
    currentHeight: async () => 900100,
    isValidRootForHeight: async (root, height) => roots[height] === root,
  }
  const files = new Map()
  // Never turn an untrusted inventory into file system paths.
  for (const path of [
    'manifest.json', 'history.json', 'proofs.json', 'profiles/general.json', 'profiles/public.schema.json',
    'inspection/anchor.hex', 'inspection/anchor.proof', 'inspection/claim.json', 'inspection/source.json',
    'images/product-v1.webp', 'images/promotion.webp',
  ]) {
    try { files.set(path, readFileSync(new URL('public/' + path, base))) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  return { policy, files, options: { headers, verifiedAt } }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { files, policy, options } = retainedCopy()
  const { report } = await recoverHandover(files, policy, options)
  console.log(JSON.stringify(process.argv.includes('--inspection') ? report.inspection ?? null : report, null, 2))
}
