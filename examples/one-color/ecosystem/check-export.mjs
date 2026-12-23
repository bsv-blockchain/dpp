// The operator names the expected checkpoint and sample independently.
// Never select a passport, proof root or file path from the downloaded JSON.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { resolve } from 'node:path'
import { checkHistory, publicBundle, readSnapshot } from '../../../packages/create-dpp-app/template/apps/api/src/one-color/snapshot.ts'

const [snapshot, id, file] = process.argv.slice(2)
assert(process.argv.length === 5 && snapshot && id && file, 'Usage: node check-export.mjs <snapshot> <sample-id> <export>')
const data = await readSnapshot(resolve(snapshot))
const passport = data.passports.find(p => p.id === id)
assert(passport, 'Unknown sample')
const bundle = publicBundle(data, passport)
const expected = Buffer.from(JSON.stringify(bundle))
const saved = await open(file, 'r')
try {
  const stat = await saved.stat()
  assert(stat.isFile() && stat.size === expected.length && expected.equals(await saved.readFile()), 'A different public export was supplied')
} finally {
  await saved.close()
}
assert(checkHistory(passport, bundle.roots), 'History or synthetic proof mismatch')
const { assetId, continuity, settlement, spendability, current, states } = passport
console.log(JSON.stringify({
  id, assetId, checkpoint: data.checkpoint, records: states.length, sha256: createHash('sha256').update(expected).digest('hex'),
  links: 'verified', inclusion: 'synthetic', signatures: 'verified-at-import', continuity, settlement, spendability, current,
}, null, 2))
