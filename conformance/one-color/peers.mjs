import { fork } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { MerklePath } from '@bsv/sdk'
import { parseTransaction, requireThat as check, sha } from './wire.mjs'

// The child starts with empty stores. It has its own installation of the
// reference services. Control messages coordinate lifetime and peer pulls.
export async function launch(folder, settings) {
  const child = fork(join(folder, 'provider.mjs'), [], {
    cwd: folder, silent: true, execArgv: [], env: { PATH: process.env.PATH, NODE_PATH: '', NODE_OPTIONS: '' },
  })
  child.stdout.resume()
  child.stderr.resume()
  const exit = once(child, 'exit')
  const call = async task => {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), 30000)
    try {
      const reply = once(child, 'message', { signal: abort.signal })
      child.send(task)
      const [result] = await Promise.race([reply, exit.then(() => { throw new Error('Provider exited') })])
      check(result.ok, result.reason ?? 'provider-failed')
      return result.value
    } finally { clearTimeout(timer); abort.abort() }
  }
  try {
    const routes = await call({ op: 'open', ...settings })
    return {
      ...routes,
      pull: (role, source) => call({ op: role, remote: source[role].url }),
      headers: roots => call({ op: 'headers', roots }),
      async close() {
        try { if (child.connected) await call({ op: 'close' }) }
        finally { child.kill(); await exit }
      },
    }
  } catch (e) { child.kill(); await exit; throw e }
}

export function materials(data) {
  const view = data.example('allocation/sequence')
  const proofs = data.json('fixtures/synthetic-proofs')
  const chain = data.json('fixtures/synthetic-headers')
  const { policy, roots } = data.example('delivery/expectations')
  const txs = new Map()
  const admission = new Map()
  for (const branch of view.evidence.branches) {
    const id = branch.passportId
    const asset = view.pins.find(p => p.passportId === id).assetId
    let parent = parseTransaction(proofs.funding[id], true)
    parent.merklePath = MerklePath.fromHex(proofs.paths[parent.id('hex')])
    for (const [index, raw] of branch.transactions.entries()) {
      const tx = parseTransaction(raw)
      for (const input of tx.inputs) {
        check(input.sourceTXID === parent.id('hex'), 'unrelated-parent')
        input.sourceTransaction = parent
      }
      const txid = tx.id('hex')
      txs.set(txid, { txid, beef: tx.toBEEF(), path: proofs.paths[txid], passportId: id, asset, index })
      parent = tx
    }
    admission.set(id, branch.transactions.map(raw => txs.get(parseTransaction(raw).id('hex'))))
  }
  const anchorDir = 'example/delivery/public/inspection/anchor.'
  const tx = parseTransaction(data.blob(anchorDir + 'hex').toString())
  const path = MerklePath.fromHex(data.blob(anchorDir + 'proof').toString())
  check(!chain.roots[path.blockHeight], 'conflicting-synthetic-heights')
  chain.roots[path.blockHeight] = roots[path.blockHeight]
  tx.merklePath = path
  const anchor = { beef: tx.toBEEF(), txid: tx.id('hex'), subject: policy.passport.passportId }
  const inspection = { passport: policy.passport, service: policy.inspection.anchoredBy,
    manifestDigest: sha(data.blob('example/delivery/public/profiles/general.json')) }
  return { settings: { pins: view.pins, approval: data.example('allocation/approval'), chain, inspection },
    view, anchor, txs, admission }
}

export async function request(endpoint, path, options = {}) {
  const url = new URL(path, endpoint.url)
  check(url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.origin === new URL(endpoint.url).origin,
    'unexpected-origin')
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(10000), redirect: 'error' })
  const raw = await response.text()
  check(response.ok, 'http-' + response.status)
  check(raw.length <= 4_000_000, 'oversize-response')
  return JSON.parse(raw)
}
export const submit = (endpoint, topic, record) => request(endpoint, '/submit', {
  method: 'POST', body: Buffer.from(record.beef), headers: { 'content-type': 'application/octet-stream',
    authorization: 'Bearer ' + endpoint.submitToken, 'x-topics': JSON.stringify([topic]) },
})
export const lookup = (endpoint, service, query) => request(endpoint, '/lookup', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ service, query }),
})
export const proof = (endpoint, { txid, path }) => request(endpoint, '/arc-ingest', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-callback-token': endpoint.proofToken },
  body: JSON.stringify({ txid, merklePath: path }),
})
