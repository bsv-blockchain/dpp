// Runs only in a throwaway consumer. Published test identities never hold funds.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { recoverHandover } from '@bsv/dpp-protocol/one-color/portable'
import { retainedCopy } from './example/handover.mjs'

const { files, policy, options } = retainedCopy()
const { acceptances } = JSON.parse(readFileSync('example/funded.json'))
const grant = JSON.parse(readFileSync('grant.json'))
const wallet = new ProtoWallet(PrivateKey.fromHex('12'.repeat(32)))
const recipient = { grant, wallet, entitled: async () => 'allow' }
const read = () => recoverHandover(files, policy, { ...options, acceptances, recipient })
const { report, document } = await read()
assert.equal(report.delivery, 'complete')
assert.equal(document.photo.length, 123154)
assert(document.note.includes('Workshop reading 12'))
assert(!JSON.stringify(report).includes(document.note))
files.delete('images/promotion.webp')
assert.equal((await read()).report.delivery, 'complete')
files.delete('inspection/claim.json')
const missing = await read()
assert.equal(missing.report.inspection.outcome, 'unknown')
assert.equal(missing.report.transfer, 'verified')
assert.equal(missing.report.delivery, 'incomplete')
assert(!missing.document)
console.log(JSON.stringify(report, null, 2))
