// Disposable origin. The original issuer, managed wallet and private
// record store live in this process. There is no emergency export command.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { Utils } from '@bsv/sdk'
import { makeDisclosure } from '../packages/dpp-protocol/test/oneColor/bicycle.js'
import { instruction, managedDeployment } from '../packages/dpp-protocol/test/oneColor/managed.js'
import { local } from '../packages/dpp-protocol/test/oneColor/walletHarness.js'
import { photo } from '../packages/dpp-protocol/test/oneColor/photos.js'
import { digest } from '../packages/dpp-protocol/oneColor/record.js'

const db = new DatabaseSync('origin.sqlite')
db.exec('CREATE TABLE passport(id TEXT PRIMARY KEY, record TEXT, product BLOB)')
const http = createServer((req, res) => {
  res.setHeader('cache-control', 'no-store')
  const saved = db.prepare('SELECT * FROM passport').get()
  if (req.method === 'GET' && saved) {
    if (req.url === '/registry') return res.end(JSON.stringify({ passportId: saved.id }))
    if (req.url === '/passport') return res.end(saved.record)
    if (req.url === '/product') return res.end(saved.product)
  }
  res.writeHead(404).end()
})
let managed, pending
function state() {
  const { pins, provider, receipts } = managed
  db.prepare('INSERT OR REPLACE INTO passport VALUES (?, ?, ?)').run(
    pins.passportId, provider.current.toHex(), photo('bicycle'))
  return { raw: provider.current.toHex(), receipts: Object.fromEntries(receipts) }
}

async function act({ op, holder, signed, decision }) {
  if (op === 'issue') {
    assert(!managed)
    const disclosure = holder ? undefined : await makeDisclosure('https://passports.example/bikes/009')
    const commitment = disclosure && digest(Utils.toArray(disclosure.ciphertext, 'hex'))
    managed = await managedDeployment(local, commitment, undefined, holder)
    const { pins, body, confirmation, personal } = managed
    assert(body.network === 'test' && body.custodian && pins.assetId)
    http.listen(0, '127.0.0.1')
    await once(http, 'listening')
    return { ...state(), trust: pins, declaration: body, confirmation, disclosure,
      custody: personal.custody, port: http.address().port }
  }
  if (op === 'accept') {
    assert(pending)
    await pending.accept(decision)
    await pending.commit(false)
    pending = undefined
    return { ...state(), packet: Utils.toHex(managed.provider.current.toAtomicBEEF()) }
  }
  assert(['hold', 'release', 'exit'].includes(op) && !pending)
  const current = managed.current()
  const change = signed ? await managed.prepareSigned(signed) : await managed.prepare({
    ...instruction(managed.history.length, current.recordId), changeReason: op,
    ...(op === 'release' && { target: current.recordId }),
  })
  assert.equal(change.body.event.changeReason, op === 'exit' ? 'profile:managed-exit' : op)
  if (op === 'exit') {
    pending = change
    return { unsigned: change.unsigned }
  }
  await change.commit(false)
  return state()
}

process.on('message', async message => {
  try { process.send({ value: await act(message) }) }
  catch (error) { process.send({ error: error.message }) }
})
process.on('disconnect', () => process.exit())
