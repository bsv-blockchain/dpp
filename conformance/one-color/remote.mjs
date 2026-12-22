// Read the HTTP extension directly. No reference Provider or DPP package.
import { Transaction } from '@bsv/sdk'
import { schemaValidator } from './profiles.mjs'
import { equal, requireThat as check } from './wire.mjs'
import { request, lookup } from './peers.mjs'
import { readBranch } from './reader.mjs'
import { allocation } from './allocation.mjs'

export function contracts(data) {
  const schema = data.json('contracts/one-color/overlay.schema')
  const ajv = schemaValidator()
  ajv.addSchema(schema)
  const page = ajv.compile(data.json('contracts/paginated-history.schema'))
  return (id, body) => {
    const verify = id === 'page' ? page : ajv.getSchema(schema.$id + '#/$defs/' + id)
    check(verify(body), 'invalid-' + id)
  }
}

export function tracker(chain) {
  return {
    currentHeight: async () => chain.height,
    isValidRootForHeight: async (root, h) => chain.roots[h] === root,
  }
}
export async function verified(beef, headers) {
  check(Array.isArray(beef) && beef.length < 1_000_000 &&
    beef.every(b => Number.isInteger(b) && b >= 0 && b < 256), 'invalid-beef')
  let tx
  try {
    tx = Transaction.fromBEEF(beef)
    if (await tx.verify(headers)) return tx
  } catch { /* The SDK can also throw on a withdrawn Merkle root. */ }
  check(false, 'unverified-beef')
}

export async function discover(endpoint, role, validate) {
  const reply = await request(endpoint, '/capabilities')
  validate('capabilities', reply)
  check(reply.role === role && reply.network === 'test' && reply.coverage === endpoint.coverage, 'wrong-coverage')
  return reply
}

export async function pages(endpoint, passportId, validate, pageSize = 1, get = request) {
  const query = new URLSearchParams({ passportId, limit: String(pageSize) })
  const seen = new Set(), points = new Set(), rows = []
  let snapshot
  for (let i = 0; i < 64; i++) {
    const reply = await get(endpoint, '/history?' + query)
    validate('page', reply)
    snapshot ??= reply.snapshotId
    check(snapshot === reply.snapshotId && reply.scope.source === 'ls_dpp' &&
      equal(reply.scope.query, { passportId }), 'changed-snapshot')
    check(reply.pageSize === pageSize && reply.items.length <= pageSize &&
      reply.completeForSnapshot === !reply.truncated && reply.truncated === (reply.nextCursor !== null), 'broken-page')
    for (const item of reply.items) {
      check(/^[a-f0-9]{64}$/.test(item.txid) && item.outputIndex === 0 && !points.has(item.txid) &&
        item.previousTxid === (rows.at(-1)?.txid ?? ''), 'broken-history')
      points.add(item.txid)
      rows.push(item)
    }
    if (reply.completeForSnapshot) return rows
    check(reply.items.length > 0 && reply.nextCursor && !seen.has(reply.nextCursor), 'repeated-cursor')
    seen.add(reply.nextCursor)
    query.set('cursor', reply.nextCursor)
  }
  throw new Error('History exceeds exercise limit')
}

export async function outputs(endpoint, service, query, headers) {
  const answer = await lookup(endpoint, service, query)
  check(answer.type === 'output-list' && Array.isArray(answer.outputs) && answer.outputs.length <= 500, 'wrong-answer')
  const found = new Map()
  for (const { beef, outputIndex } of answer.outputs) {
    const tx = await verified(beef, headers)
    const key = tx.id('hex') + ':' + outputIndex
    check(outputIndex === 0 && !found.has(key), 'wrong-outpoint')
    found.set(key, tx)
  }
  return found
}

export function requiredRecord(outputsAtPoint, recordId) {
  const tx = outputsAtPoint.get(recordId)
  check(outputsAtPoint.size === 1 && tx, 'missing-spent-history')
  return tx
}

// Check both public histories independently. Callers supply their own
// private evidence and decide whether inclusion of every record is needed.
export async function readHistories(peer, pins, rules, chain, validate, evidence = {}, publicOnly = false) {
  const headers = tracker(chain)
  const caps = await discover(peer.colour, 'colour', validate)
  const dpp = await discover(peer.passport, 'passport', validate)
  check(dpp.profiles.includes(rules.profile), 'unknown-profile')
  const branches = [], recovered = [], readings = [], packets = []
  let totalBytes = 0, transactionCount = 0
  for (const trust of pins) {
    const { passportId, assetId } = trust
    const service = 'ls_color_' + assetId, topic = 'tm_color_' + assetId
    check(caps.topics.includes(topic) && caps.services.includes(service), 'missing-discovery')
    const records = await pages(peer.passport, passportId, validate)
    check(records.length, 'missing-history', true)
    const log = await request(peer.colour, '/one-color/history?assetId=' + assetId)
    validate('colourHistory', log)
    check(log.assetId === assetId && records.length === log.transactions.length, 'missing-colour-history')
    const transactions = [], heights = [], points = [], ids = [], proofs = []
    for (const [i, row] of records.entries()) {
      const recordId = row.txid + ':' + row.outputIndex
      const outputsAtPoint = await outputs(peer.passport, 'ls_dpp', { recordId }, headers)
      const tx = requiredRecord(outputsAtPoint, recordId)
      const native = await verified(log.transactions[i], headers)
      check(tx.toHex() === native.toHex() && tx.id('hex') === row.txid &&
        tx.merklePath?.blockHeight === native.merklePath?.blockHeight, 'disagreement')
      check(row.spent === (i + 1 < records.length) && row.spendingTxid === (records[i + 1]?.txid ?? ''), 'wrong-spend')
      proofs.push(tx)
      ids.push(row.txid)
      transactions.push(tx.toHex())
      totalBytes += tx.toHex().length / 2
      transactionCount++
      points.push(recordId)
      heights.push(tx.merklePath?.blockHeight ?? null)
    }
    const branch = { passportId, transactions }
    branches.push(branch)
    const review = await readBranch({ ...evidence, ...branch, trust }, rules)
    readings.push(review)
    packets.push(proofs)
    // A public view can lack a private acceptance. Never waive a refusal,
    // a missing authority or the verification of any transaction.
    const undisclosed = publicOnly && review.continuity === 'incomplete' && !review.refusal &&
      review.checks.some(step => step.acceptance === 'undisclosed')
    check((review.continuity === 'verified' || undisclosed) && review.history.length === records.length &&
      review.history.every((state, i) => state.body.op === records[i].op &&
        state.body.timestamp === records[i].timestamp), 'unverified-passport')
    const membership = async type => {
      const query = { type, version: 1, topic, assetId, outpoints: ids.map(id => id + '.0') }
      validate('colourLookup', { service, query })
      const members = await outputs(peer.colour, service, query, headers)
      for (const [point, tx] of members) check(tx.toHex() === transactions[points.indexOf(point)], 'wrong-member')
      return points.filter(point => members.has(point))
    }
    const admitted = await membership('color-admission'), spendable = await membership('color-spendability')
    const live = review.history.at(-1).body.units === 1
    check(equal(admitted, live ? points : points.slice(0, -1)) &&
      equal(spendable, live ? points.slice(-1) : []), 'wrong-membership')
    recovered.push({ passportId, assetId, records: ids, heights, admitted, spendable })
  }
  return { recovered, branches, readings, packets, totalBytes, transactionCount }
}

export async function recover(peer, pins, documents, rules, chain, validate, expectedAnchor) {
  const headers = tracker(chain)
  const { recovered, branches, totalBytes, transactionCount } = await readHistories(
    peer, pins, rules, chain, validate, { relationship: 'dpp-allocation@1' })
  const anchorSet = await outputs(peer.passport, 'ls_attestation', { subject: expectedAnchor.subject }, headers)
  const anchor = anchorSet.get(expectedAnchor.txid + ':0')
  check(anchor && anchorSet.size === 1, 'missing-anchor')
  const joint = await allocation({ pins, evidence: { ...documents, branches } }, rules)
  check(joint.status === 'verified', 'unverified-joint-history:' + joint.reason)
  return { recovered, allocation: joint, totalBytes, transactionCount, anchor: anchor.id('hex') }
}
