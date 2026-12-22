import { bytes, equal, keys, parseTransaction, requireThat as check, sha, signature, time } from './wire.mjs'
import { canonical } from './profiles.mjs'
import { inclusion, inspect, jsonBytes, verifyData } from './inspection.mjs'
import { readBranch } from './reader.mjs'

const all = states => states.includes('failed') ? 'failed' : states.includes('unknown') ? 'unknown' : 'verified'
const yes = bool => bool ? 'verified' : 'failed'
export function photo(data) {
  return data && data.length >= 30 && data.length <= 262144 &&
    data.toString('latin1', 0, 4) === 'RIFF' && data.readUInt32LE(4) + 8 === data.length &&
    data.toString('latin1', 8, 16) === 'WEBPVP8 ' &&
    20 + data.readUInt32LE(16) + data.readUInt32LE(16) % 2 === data.length && data.toString('hex', 23, 26) === '9d012a'
}

async function recoverDocument(recipient, policy, verifiedAt, claimDigest, controller) {
  const { wallet, grant, allowed } = recipient
  const { permit, ciphertext } = grant
  const { transfer, grantor, passport } = policy
  check(keys(grant, 'permit ciphertext signature') &&
    keys(permit, 'format assetId transfer recipient claimDigest validFrom validUntil ciphertextDigest') &&
    permit.format === 'dpp-inspection-grant@1' && permit.transfer === transfer &&
    permit.recipient === controller && permit.assetId === passport.assetId && permit.claimDigest === claimDigest &&
    time(permit.validFrom) && time(permit.validUntil) && permit.validFrom < permit.validUntil && time(verifiedAt) &&
    typeof ciphertext === 'string' && ciphertext.length > 0 && ciphertext.length <= 800000, 'wrong-permit')
  await signature(grantor, 'grant ' + claimDigest, 'dpp-1color@1/inspection-grant',
    [Buffer.from(canonical(permit))], grant.signature, 'bad-permit-signature')
  const encrypted = bytes(ciphertext)
  check(encrypted.length <= 410000 && encrypted.toString('hex') === ciphertext &&
    sha(encrypted) === permit.ciphertextDigest, 'wrong-ciphertext')
  if (allowed !== true || !wallet || verifiedAt < permit.validFrom || verifiedAt >= permit.validUntil ||
    (await wallet.getPublicKey({ identityKey: true })).publicKey !== controller) return 'denied'
  const request = { protocolID: [1, 'dpp 1color trial 1'], counterparty: grantor,
    keyID: 'inspection ' + transfer + ' ' + claimDigest, ciphertext: [...encrypted] }
  await recipient.authorise?.(permit, request)
  const { plaintext } = await wallet.decrypt(request)
  check(plaintext.length <= 400000, 'bad-document')
  const doc = jsonBytes(Buffer.from(plaintext))
  check(typeof doc.note === 'string' && doc.note.trim() && typeof doc.photo === 'string', 'bad-document')
  const image = Buffer.from(doc.photo, 'base64')
  check(keys(doc, 'format mediaType claimDigest note photo') && doc.format === 'dpp-inspection-document@1' &&
    doc.mediaType === 'image/webp' && doc.claimDigest === claimDigest && doc.photo === image.toString('base64') &&
    doc.note.length <= 2048 && photo(image), 'bad-document')
  // Earlier fixtures have fixed expected bytes. A new recipient can pin
  // its own expectations through the separate trusted channel.
  const expected = recipient.document ?? {
    note: '009730f8e55a075610d98c4eeaabb9dbea2a6599d86b961697fb56fe315fd462',
    closeUp: '33f25d89654846fed6c5664f1853cf173f4f5185ab7be526859092233b021c0d',
  }
  check(sha(doc.note) === expected.note && sha(image) === expected.closeUp, 'wrong-document')
  recipient.present?.(plaintext)
  return 'granted'
}

const json = 'application/json'
const extra = 'images/promotion.webp'
const product = version => 'images/product-v' + version + '.webp'

function contents(version) {
  check(Number.isSafeInteger(version) && version > 0, 'bad-photo-version')
  return new Map([
    ['history.json', ['transactions', json]],
    ['proofs.json', ['proofs', json]],
    ['profiles/general.json', ['schemas', json]],
    ['profiles/public.schema.json', ['schemas', 'application/schema+json']],
    ['inspection/claim.json', ['external-credentials', json]],
    ['inspection/source.json', ['evidence', json]],
    ['inspection/anchor.hex', ['transactions', 'text/plain']],
    ['inspection/anchor.proof', ['proofs', 'text/plain']],
    [product(version), ['evidence', 'image/webp']],
    [extra, ['evidence', 'image/webp']],
  ])
}

export function bounded(files, version) {
  const known = contents(version)
  let size = 0
  for (const [path, data] of Object.entries(files)) {
    check(path === 'manifest.json' || known.has(path), 'unlisted-file')
    check(data instanceof Uint8Array && data.length <= (path === 'manifest.json' ? 65536 : 524288) &&
      (size += data.length) <= 2097152, 'package-limit')
  }
  return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Buffer.from(v)]))
}

const description = (path, [category, mediaType]) => ({ path, category, mediaType,
  ...(path === 'inspection/claim.json' && { representation: 'dpp-epcis-lifecycle-json@1' }) })

export function publicInventory(policy, files, signer) {
  const { transfer, exporter, passport, cutoff, photoVersion } = policy
  const known = contents(photoVersion)
  check(Object.keys(files).length === known.size, 'unlisted-file')
  const inventory = [...known].map(([path, type]) => {
    const data = files[path]
    check(data && (type[1] !== 'image/webp' || photo(data)), 'missing-evidence')
    return { ...description(path, type), byteLength: data.length, sha256: sha(data) }
  })
  return { format: 'dpp-evidence-package', version: '1', passportId: passport.passportId,
    genesis: { txid: passport.assetId.split('_')[0], outputIndex: 0 },
    selectedTip: { txid: transfer.split(':')[0], outputIndex: 0 },
    exportedAt: cutoff, exporter: { id: exporter, role: 'writer' }, profiles: ['general@2'],
    policyId: 'general-inspected-transfer@1', disclosure: { scope: 'public', recoveryBackup: false },
    completeness: { absent: [], withheld: [], snapshots: [
      { source: 'holder-copy', snapshotId: transfer, scope: 'public', completeForSnapshot: true },
    ] }, sources: [], inventory, signature: { signer, suite: 'bsv-ecdsa-der' } }
}

// Private receipts, wallet recovery data and unrelated payment parents
// cannot travel inside an otherwise correctly signed public history.
function historyOf(raw) {
  const history = jsonBytes(raw)
  const { transactions, fundingTransactions } = history
  check(keys(history, fundingTransactions ? 'transactions fundingTransactions' : 'transactions') &&
    Array.isArray(transactions) && transactions.length > 0 && transactions.length <= 64, 'bad-history')
  if (fundingTransactions) {
    const ids = new Set(transactions.flatMap(tx => parseTransaction(tx).inputs.slice(1).map(i => i.sourceTXID)))
    check(typeof fundingTransactions === 'object' && !Array.isArray(fundingTransactions) &&
      Object.entries(fundingTransactions).every(([id, tx]) => ids.has(id) && parseTransaction(tx, true).id('hex') === id),
    'wrong-funding-parent')
  }
  return history
}

export async function handover(kit, acceptances, recipient) {
  const { policy, passport, verifiedAt, roots, rules } = kit
  check(equal(policy.passport, passport) && equal(policy.inspection, kit.pin) && time(verifiedAt) &&
    time(policy.cutoff) && policy.cutoff <= verifiedAt, 'wrong-snapshot')
  const files = bounded(kit.files, policy.photoVersion)
  const raw = files['manifest.json']
  check(raw && sha(raw) === policy.manifestDigest, 'wrong-manifest')
  const manifest = jsonBytes(raw)
  const { signature: { signer, suite, value }, exporter, passportId, selectedTip, inventory } = manifest
  const covered = Buffer.from(canonical({ ...manifest, signature: { signer, suite } }))
  const known = contents(policy.photoVersion)
  check(manifest.format === 'dpp-evidence-package' && manifest.version === '1' &&
    manifest.policyId === 'general-inspected-transfer@1' && equal(manifest.profiles, ['general@2']) &&
    equal(manifest.disclosure, { scope: 'public', recoveryBackup: false }) &&
    keys(manifest.signature, 'signer suite value') && Array.isArray(inventory) && inventory.length === known.size &&
    passportId === passport.passportId && exporter.id === policy.exporter &&
    suite === 'bsv-ecdsa-der' && manifest.exportedAt === policy.cutoff &&
    selectedTip.txid + ':' + selectedTip.outputIndex === policy.transfer &&
    manifest.genesis.txid + '_' + manifest.genesis.outputIndex === passport.assetId &&
    await verifyData('dpp evidence package v1', passportId, policy.exporter, covered, value, signer), 'invalid-manifest')
  const items = new Map()
  for (const item of inventory) {
    const { path, byteLength, sha256 } = item
    check(known.has(path) && !items.has(path) && Number.isSafeInteger(byteLength) && byteLength >= 0 &&
      /^[0-9a-f]{64}$/.test(sha256) && equal(item, { ...description(path, known.get(path)), byteLength, sha256 }),
    'invalid-inventory')
    const blob = files[path]
    items.set(path, !blob ? 'unknown' : yes(blob.length === byteLength && sha(blob) === sha256))
  }
  const image = product(policy.photoVersion)
  const photograph = name => items.get(name) === 'verified' ? yes(photo(files[name])) : items.get(name)
  const requiredFiles = all([...items.entries()].filter(([path]) => path !== extra).map(([, status]) => status))
  const match = (path, hash) => files[path] ? yes(sha(files[path]) === hash) : 'unknown'
  const profile = all([match('profiles/general.json', rules.bindingDigest),
    match('profiles/public.schema.json', rules.schemaDigest)])
  const report = { reportVersion: 'dpp-1color-handover@1', verifiedAt, cutoff: policy.cutoff,
    delivery: 'incomplete', current: 'unknown', spendability: 'unknown', manifest: 'verified', requiredFiles, profile,
    history: 'unknown', inclusion: 'unknown', transfer: 'unknown', photo: photograph(image),
    optionalPhoto: photograph(extra), access: 'unavailable', acceptedRecords: 0 }
  if (!files['history.json']) return report
  const history = historyOf(files['history.json'])
  const read = await readBranch({ ...history, trust: passport }, rules)
  report.acceptedRecords = read.history.length
  report.history = read.refusal ? read.continuity === 'broken' ? 'failed' : 'unknown' : 'verified'
  if (report.history !== 'verified') return report
  const last = read.history.at(-1)
  report.snapshot = { recordId: last.recordId, status: last.body.status }
  const selected = last.recordId === policy.transfer && last.body.op === 'TRANSFER' &&
    last.body.status === 'active' && last.body.timestamp <= policy.cutoff
  const confirmed = acceptances ? await readBranch({ ...history, trust: passport, acceptances }, rules) : read
  report.transfer = !selected || confirmed.continuity === 'broken' ? 'failed' :
    confirmed.continuity === 'verified' ? 'verified' : 'unknown'
  if (files['proofs.json']) {
    try {
      const proofs = jsonBytes(files['proofs.json'])
      report.inclusion = Array.isArray(proofs) && proofs.length === read.checks.length
        ? all(read.checks.map((s, i) => inclusion(s.txid, proofs[i], roots))) : 'failed'
    } catch { report.inclusion = 'failed' }
  }
  report.inspection = await inspect({ ...kit, files, history })
  if (report.inspection.issuedAt > policy.cutoff) {
    report.inspection.checks.event = report.inspection.outcome = 'failed'
    delete report.inspection.disposition
  }
  if (recipient && all([requiredFiles, profile, report.history, report.inclusion, report.transfer,
    report.photo, report.inspection.outcome]) === 'verified') {
    report.access = await recoverDocument(recipient, policy, verifiedAt, report.inspection.claimDigest, last.body.controller)
    if (report.access === 'granted') report.delivery = 'complete'
  }
  return report
}
