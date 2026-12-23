// The retention classes are the existing overlay inventory. The fixture
// maps a bounded set of named files into those classes before acknowledgement.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { acknowledgeRetention, assessRecovery, checkRetention, retentionReceiptDigest }
  from '../packages/dpp-overlay/src/retention.js'

export const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const data = value => Buffer.from(JSON.stringify(value))
const privateParts = ['receipts', 'protected']
const map = {
  states: ['manifest.json', 'snapshot.json'],
  transactions: ['history.json'], proofs: ['proofs.json'],
  claims: ['inspection/claim.json', 'inspection/source.json'],
  anchors: ['inspection/anchor.hex', 'inspection/anchor.proof'],
  profiles: ['profiles/general.json', 'profiles/public.schema.json'],
  attachments: ['images/product-v1.webp'],
  authority: ['authority.json'], policies: ['policies.json'], status: ['status.json'],
}
const extra = 'images/promotion.webp'
const route = (root, kind) => join(root, privateParts.includes(kind) ? 'holder' : 'public', kind)
const write = (path, bytes) => writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' })

function read(path) {
  const item = lstatSync(path)
  assert(item.isFile() && item.size > 0 && item.size <= 1048576, 'Invalid retained part')
  return readFileSync(path)
}

export function startCopy(root, entries, receipt, protectedBytes) {
  for (const dir of [root, join(root, 'public'), join(root, 'holder')]) mkdirSync(dir, { mode: 0o700 })
  const required = {}
  function commit(kind, bytes) {
    required[kind] = { sha256: sha(bytes), bytes: bytes.length }
    write(route(root, kind), bytes)
  }
  for (const [kind, allowed] of Object.entries(map)) {
    const files = allowed.filter(name => Object.hasOwn(entries, name))
    assert.equal(files.length, kind === 'states' ? 1 : allowed.length)
    commit(kind, data(Object.fromEntries(files.map(name => [name, Buffer.from(entries[name]).toString('base64')]))))
  }
  commit('receipts', receipt)
  commit('protected', protectedBytes)
  write(route(root, 'optional'), entries[extra])
  return required
}

// Only the public files matched to the independently retained inventory
// are sent to the public reader. Never follow a path supplied by a manifest.
export function readBack(root, inventory, optionalDigest, access) {
  const files = {}, parts = {}, statuses = {}
  for (const [kind, pin] of Object.entries(inventory.required)) {
    assert(Object.hasOwn(map, kind) || privateParts.includes(kind))
    if (privateParts.includes(kind)) {
      if (!access) continue
      access()
    }
    let bytes
    try { bytes = read(route(root, kind)) } catch {
      statuses[kind] = 'missing'
      continue
    }
    if (bytes.length !== pin.bytes || sha(bytes) !== pin.sha256) {
      statuses[kind] = 'invalid'
      continue
    }
    parts[kind] = bytes
    statuses[kind] = 'verified'
    if (privateParts.includes(kind)) { access(); continue }
    for (const [name, encoded] of Object.entries(JSON.parse(bytes))) {
      assert(map[kind].includes(name))
      files[name] = Buffer.from(encoded, 'base64')
    }
  }
  try {
    const optional = read(route(root, 'optional'))
    if (sha(optional) === optionalDigest) files[extra] = optional
  } catch { /* Optional promotion is outside the recovery promise. */ }
  const get = kind => parts[kind] ? { status: 'verified', bytes: parts[kind] } : { status: statuses[kind] ?? 'withheld' }
  return { files, parts, statuses, get }
}

export async function prepareCopy(path, context, entries, receipt, protectedBytes, inspect) {
  const { source, passportId, tip, at, maxMs } = context
  const wallet = new ProtoWallet(PrivateKey.fromRandom())
  const replica = (await wallet.getPublicKey({ identityKey: true })).publicKey
  const required = startCopy(path, entries, receipt, protectedBytes)
  const optional = sha(entries[extra])
  const inventory = { passportId, source, snapshot: tip, purpose: 'holder', required, exclusions: {} }
  const publicInventory = structuredClone(inventory)
  publicInventory.purpose = 'reader'
  for (const name of privateParts) {
    delete publicInventory.required[name]
    publicInventory.exclusions[name] = 'outside-disclosure'
  }
  const copy = readBack(path, inventory, optional, () => {})
  // Exercise public verification and actual authorised decryption from
  // disk before asking the replica to sign either receipt.
  await inspect(copy)
  const day = 86400000
  const terms = { acknowledgedAt: at, service: 'replica.example', renewBy: at + day / 2,
    retainUntil: at + day, maximumRestoreMs: maxMs, maximumLoss: 0 }
  const policy = { service: terms.service, source, replica, earliestReceipt: at,
    maximumRestoreMs: maxMs, minimumUntil: terms.retainUntil,
    // Simulated trust decision, scoped to this disposable exercise only.
    independentlyAdministered: true }
  async function seal(manifest) {
    const signed = await acknowledgeRetention(wallet, manifest, terms, copy.get)
    assert(checkRetention(signed, manifest, policy, at + 1, copy.get).acknowledged)
    const actual = checkRetention(signed, manifest, { ...policy, independentlyAdministered: false }, at + 1, copy.get)
    assert(!actual.acknowledged && actual.findings.includes('independence'))
    const checkpoint = { policy, inspectedAt: at + 1, receiptSha256: retentionReceiptDigest(signed), expiresAt: terms.renewBy }
    return { inventory: manifest, receipts: [signed], checkpoints: [checkpoint] }
  }
  return { reader: await seal(publicInventory), holder: await seal(inventory), optional }
}

export function recover(path, record, purpose, loss, inspect) {
  const signed = record[purpose]
  const clock = () => loss.declaredAt + Math.ceil(performance.now() - loss.start)
  return assessRecovery({ ...signed, declaredAt: loss.declaredAt, accessUntil: loss.accessUntil }, async access => {
    const copy = readBack(path, signed.inventory, record.optional, purpose === 'holder' ? access : undefined)
    if (Object.values(copy.statuses).every(v => v === 'verified')) {
      access()
      await inspect(copy, access)
      access()
    }
    return copy.get
  }, clock)
}
