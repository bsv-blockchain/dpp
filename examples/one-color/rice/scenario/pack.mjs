import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ProtoWallet, SymmetricKey } from '@bsv/sdk'
import { canonicalJson } from '../../packages/dpp-protocol/src/canonicalJson.js'
import { PROTOCOL } from '../../packages/dpp-protocol/oneColor/record.js'
import { confirmOrigin } from '../../packages/dpp-protocol/oneColor/branch.js'
import { readHistory } from '../../packages/dpp-protocol/oneColor/reader.js'
import { identity, issuer, receiver } from '../../packages/dpp-protocol/test/oneColor/bicycle.js'
import { photo } from '../../packages/dpp-protocol/test/oneColor/photos.js'
import { allowed, canIssue, publicFiles, domesticFiles, restricted, source, statement, optional } from '../routes.mjs'
import { buyer, handover } from './history.mjs'
import { prepare, restore } from './profile.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const bytes = value => Buffer.from(canonicalJson(value))
const policy = {
  publicProfile: 'allowed', transaction: 'allowed', links: 'allowed', anchor: 'allowed',
  domesticReplica: 'allowed', signedResult: 'allowed', destination: 'B', purpose: 'inspect',
  recipient: 'verifier', current: true,
}
const keyId = pins => 'rice receipt ' + pins.tip
const settings = { current: true, location: 'A', purpose: 'receive', now: '2026-12-19T12:10:00.000Z' }

function save(dir, files) {
  mkdirSync(dir, { mode: 0o700 })
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, content, { mode: 0o600, flag: 'wx' })
  }
}
function inventory(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
    .map(e => join(e.parentPath, e.name).slice(dir.length + 1)).sort()
}
function read(dir, names) {
  return Object.fromEntries(names.map(name => [name, readFileSync(join(dir, name))]))
}

async function recover(dir, pins, wallet, context) {
  const { current, location, purpose, now } = context
  const subject = (await wallet.getPublicKey({ identityKey: true })).publicKey
  if (current !== true || purpose !== 'receive' || location !== 'A' || subject !== identity(buyer) ||
    typeof now !== 'string' || !Number.isFinite(Date.parse(now)) || new Date(now).toISOString() !== now ||
    now < '2026-12-19T12:07:00.000Z' || now >= '2026-12-20T12:00:00.000Z') return { status: 'denied' }
  if (domesticFiles.some(name => name !== optional && !existsSync(join(dir, name)))) return { status: 'incomplete' }
  const { plaintext } = await wallet.decrypt({ protocolID: PROTOCOL, keyID: keyId(pins),
    counterparty: pins.trust.issuer, ciphertext: [...readFileSync(join(dir, 'receipt.bin'))] })
  const delivery = JSON.parse(Buffer.from(plaintext))
  assert.equal(delivery.tip, pins.tip)
  assert.equal(delivery.recipient, subject)
  const files = read(dir, [...publicFiles, statement, source])
  const branch = JSON.parse(files['history.json'])
  const restored = await restore(new Map(Object.entries(files).filter(([k]) => k.startsWith('profiles/'))))
  const trust = { ...pins.trust, fundingTransactions: branch.fundingTransactions }
  const { transactions } = branch
  confirmOrigin(transactions[0], trust, pins.confirmation, expected => readHistory([transactions[0]], expected, restored.profile))
  const report = readHistory(transactions, trust, restored.profile, new Map(Object.entries(delivery.receipt.acceptances)))
  assert.equal(report.continuity, 'verified', report.refusal)
  const last = report.history.at(-1)
  assert.equal(last.recordId, pins.tip)
  assert.equal(last.body.controller, subject)
  const encrypted = readFileSync(join(dir, 'lot.bin'))
  assert.equal(sha(encrypted), last.body.protectedDigest, 'Changed restricted evidence')
  const key = new SymmetricKey(delivery.key, 16)
  const product = JSON.parse(last.body.publicJSON)
  const privatePart = JSON.parse(Buffer.from(key.decrypt([...encrypted])))
  assert.equal(await restored.validate(product), 'unknown')
  assert.equal(await restored.validate(product, privatePart), 'pass')
  return { status: 'verified', files, privatePart, profile: restored.profile, branch, receipt: delivery.receipt }
}

export async function pack(root, observe) {
  const product = await prepare()
  const secret = product.restrictedProduct.supplierLot
  const key = SymmetricKey.fromRandom()
  const encrypted = Buffer.from(key.encrypt([...bytes(product.restrictedProduct)]))
  let issues = 0
  const create = async settings => {
    if (!canIssue(settings)) return undefined
    issues++
    return handover(product, sha(encrypted))
  }
  for (const field of ['transaction', 'links', 'anchor', 'publicProfile']) {
    assert.equal(await create({ ...policy, [field]: 'undecided' }), undefined)
  }
  assert.equal(issues, 0)
  const { branch, pins, inspection, receipt, proofs, continueFrom } = await create(policy)
  const { ciphertext } = await new ProtoWallet(issuer).encrypt({ protocolID: PROTOCOL, keyID: keyId(pins),
    counterparty: identity(buyer), plaintext: [...bytes({ key: key.toString(16), tip: pins.tip,
      recipient: identity(buyer), receipt })] })
  const files = {
    ...Object.fromEntries(product.files), 'history.json': bytes(branch), 'proofs.json': bytes(proofs),
    'inspection/anchor.hex': Buffer.from(inspection.anchor), 'inspection/anchor.proof': Buffer.from(inspection.proof),
    [source]: inspection.source, [statement]: inspection.claim, [optional]: photo('randonneur'),
    'lot.bin': encrypted, 'receipt.bin': Buffer.from(ciphertext),
  }
  assert.deepEqual(Object.keys(files).sort(), [...domesticFiles].sort())
  const origin = join(root, 'origin')
  save(origin, files)
  const copy = (route, rule, name = route) => {
    const list = allowed(route, rule)
    if (!list.length) return false
    const dir = join(root, name)
    save(dir, read(origin, list))
    return true
  }
  const audiences = ['public-one', 'public-two', 'named-abroad', 'domestic-recovery']
  for (const name of audiences) assert(copy(name, policy))
  for (const intent of [{ signedResult: 'denied' }, { current: false }, { purpose: 'backup' },
    { destination: 'unknown' }, { recipient: 'buyer' }]) {
    assert(!copy('named-abroad', { ...policy, ...intent }, 'blocked'))
    assert(!existsSync(join(root, 'blocked')))
  }
  // The second country and the two public indexes receive no restricted
  // bytes, even as ciphertext. Check files, transaction bytes and metadata.
  for (const name of audiences) {
    const dir = join(root, name)
    const expected = name === 'domestic-recovery' ? domesticFiles :
      name === 'named-abroad' ? [...publicFiles, statement] : publicFiles
    assert.deepEqual(inventory(dir), [...expected].sort())
    for (const [file, content] of Object.entries(read(dir, expected))) {
      assert(content.equals(Buffer.from(files[file])))
      assert(!content.includes(secret))
      if (name !== 'domestic-recovery') for (const privateName of restricted) {
        assert(!content.includes(files[privateName]))
      }
    }
  }
  for (const tx of [...branch.transactions, inspection.anchor]) {
    const raw = Buffer.from(tx, 'hex')
    assert(!raw.includes(secret) && !raw.includes('supplierLot') && !raw.includes(encrypted))
  }
  const domestic = join(root, 'domestic-recovery')
  const buyerWallet = () => new ProtoWallet(buyer)
  const open = (changes = {}) => recover(domestic, pins, buyerWallet(), { ...settings, ...changes })
  const before = await open()
  assert.equal(before.status, 'verified')
  assert.deepEqual(before.privatePart, product.restrictedProduct)
  rmSync(origin, { recursive: true })
  assert(!existsSync(origin))
  const check = (files, receipt, expectations = pins) => observe({ kind: 'pack', files, pins: expectations, receipt })
  const first = await check(read(join(root, 'public-one'), publicFiles))
  const second = await check(read(join(root, 'public-two'), publicFiles))
  assert.deepEqual(first, second)
  assert(first.inspection === 'unknown' && first.anchor === 'verified' && first.acceptance === 'undisclosed')
  const abroad = join(root, 'named-abroad')
  const named = await check(read(abroad, [...publicFiles, statement]))
  assert(named.claimSignature === 'verified' && named.commitment === 'verified' && named.state === 'verified' &&
    named.inspection === 'unknown' && named.source === 'unknown')
  assert.deepEqual(allowed('named-abroad', { ...policy, current: false }), [])
  assert(readFileSync(join(abroad, statement)).equals(Buffer.from(inspection.claim)))

  for (const attempt of [{ current: false }, { current: 'unknown' }, { now: null }, { location: 'B' }, { purpose: 'support' },
    { now: '2026-12-20T12:00:00.000Z' }]) assert.equal((await open(attempt)).status, 'denied')
  assert.equal((await recover(domestic, pins, new ProtoWallet(receiver), settings)).status, 'denied')
  for (const file of ['lot.bin', 'receipt.bin', source, statement, 'proofs.json']) {
    const path = join(domestic, file)
    rmSync(path)
    assert.equal((await open()).status, 'incomplete')
    writeFileSync(path, files[file], { mode: 0o600, flag: 'wx' })
  }
  const lot = join(domestic, 'lot.bin')
  writeFileSync(lot, Buffer.alloc(encrypted.length))
  await assert.rejects(open(), /Changed restricted/)
  writeFileSync(lot, encrypted)
  rmSync(join(domestic, optional))
  const restored = await open()
  assert.deepEqual(restored.privatePart, product.restrictedProduct)
  const complete = await check(restored.files, restored.receipt.acceptances)
  assert(complete.inspection === 'verified' && complete.acceptance === 'verified')
  assert.deepEqual(complete, await check(before.files, before.receipt.acceptances))
  const wrongSource = await check({ ...restored.files, [source]: Buffer.from('{}') })
  assert.equal(wrongSource.inspection, 'failed')
  await assert.rejects(check(restored.files, undefined, { ...pins, roots: {} }))
  await assert.rejects(check(restored.files, undefined, { ...pins, trust: { ...pins.trust,
    passportId: pins.trust.passportId.replace('DEMO-01', 'DEMO-02') } }))
  const next = await continueFrom(restored.receipt, restored.branch, restored.profile)
  return {
    edition: product.profile.edition, label: pins.trust.passportId, asset: pins.trust.assetId,
    kilograms: product.publicProduct.netMassKg, lastCheckedAt: settings.now, publicProfile: 'unknown',
    publicIndexes: [first, second], namedRecipient: named, entitledBuyer: complete, origin: 'removed',
    buyerProfile: 'pass', next, buyerAction: 'hold', optionalPhoto: 'unavailable',
    audienceFiles: Object.fromEntries(audiences.map(n => [n, inventory(join(root, n))])),
    controls: { wrongRecipient: 'denied', travel: 'denied', expired: 'denied', revoked: 'denied',
      oldCopyAfterWithdrawal: 'retained', missingRequired: 5, changedLot: 'refused', changedSource: wrongSource.inspection,
      wrongLabel: 'refused', noHeaders: 'refused', unapprovedIssue: 'blocked', declinedTransfer: 'blocked' },
  }
}
