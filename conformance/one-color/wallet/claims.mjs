// These devices are readers of the public passport. An appointment gives
// one of them a specific signing role. It gives none of them the unit.
import { bounded, handover, photo, publicInventory } from '../handover.mjs'
import { inspect, observation, verifyData } from '../inspection.mjs'
import { canonical } from '../profiles.mjs'
import { outputs, tracker } from '../remote.mjs'
import { digest, equal, keys, requireThat as check, sha, time } from '../wire.mjs'
import { protocolID, sign } from './proposal.mjs'

const json = value => Buffer.from(canonical(value))
const hex = data => Buffer.from(data).toString('hex')
const grantKey = scope => 'inspection ' + scope.transfer + ' ' + scope.claimDigest

export function enrolEvidence(roles, identity, pin) {
  if (!roles) return
  const { observer, exporter, grantor, eventId, anchoredBy } = roles
  const participants = [observer.identityKey, exporter, grantor]
  check(keys(roles, 'observer exporter grantor eventId anchoredBy') &&
    keys(observer, 'identityKey validFrom validUntil') && time(observer.validFrom) &&
    time(observer.validUntil) && observer.validFrom < observer.validUntil &&
    typeof eventId === 'string' && /^https:\/\//.test(eventId) && eventId.length <= 256 &&
    participants.includes(identity) && new Set([...participants, anchoredBy]).size === 4 &&
    [...participants, anchoredBy].every(k => /^(02|03)[a-f0-9]{64}$/.test(k) &&
      ![pin.issuer, pin.publisher, pin.initialHolder?.controller].includes(k)), 'invalid-evidence-roles')
}

// A service supplies the proved output, never the trusted appointment,
// retained claim or original capture. All selected services must agree.
export async function liveAnchor({ sites, chain, trust }, pin) {
  check(sites?.length, 'offline')
  const results = await Promise.all(sites.map(async site => {
    const found = await outputs(site.passport, 'ls_attestation', { subject: trust.passportId }, tracker(chain))
    const tx = found.get(pin.anchorPoint)
    if (!tx) return
    check(tx.merklePath, 'missing-anchor-proof')
    return { 'inspection/anchor.hex': Buffer.from(tx.toHex()),
      'inspection/anchor.proof': Buffer.from(tx.merklePath.toHex()) }
  }))
  check(results.every(item => equal(item, results[0])), 'anchor-disagreement')
  return results[0]
}

function bodyFiles(data) {
  check(Object.keys(data).every(k => ['claim', 'source'].includes(k)), 'unexpected-inspection-fields')
  const files = {}
  for (const [key, bytes] of Object.entries(data)) {
    check(bytes instanceof Uint8Array && bytes.length <= 65536, 'inspection-limit')
    files['inspection/' + key + '.json'] = Buffer.from(bytes)
  }
  return files
}

export async function reviewClaim(ctx, view, data) {
  const { inventory, chain, trust, validateEvent } = ctx
  const pin = inventory?.inspection
  check(pin, 'no-inspection-policy')
  const anchor = await liveAnchor(ctx, pin)
  const files = { ...bodyFiles(data), ...anchor }
  const report = await inspect({ history: { transactions: view.transactions, fundingTransactions: trust.fundingTransactions },
    passport: trust, pin, files, roots: chain.roots, rules: view.rules, validateEvent })
  if (report.issuedAt > view.now) {
    report.checks.event = report.outcome = 'failed'
    delete report.disposition
  }
  return { report, files }
}

async function issueClaim(ctx, view, request) {
  const { identity, wallet, store, approve, roles, validateEvent } = ctx
  const pin = ctx.inventory?.inspection
  check(identity === roles.observer.identityKey && equal(pin?.observer, roles.observer) &&
    pin.eventId === roles.eventId, 'wrong-observer')
  const { statement, source } = observation(view.last, view.asset, identity, pin, view.now, request, validateEvent)
  const data = json(statement)
  const decision = { role: 'observer', statement, recordDigest: view.last.recordDigest, validUntil: roles.observer.validUntil }
  const signature = await store.decide('observation ' + roles.eventId, sha(data), async () => {
    const fresh = await approve({ ...view, decision }, 'sign-inspection', view.last.body)
    check(equal(observation(fresh.last, fresh.asset, identity, pin, fresh.now, request, validateEvent).statement,
      statement), 'changed-evidence')
    const signed = await wallet.createSignature({ protocolID: [1, 'dpp epcis lifecycle v1'],
      keyID: 'event', counterparty: 'anyone', data: [...data] })
    const value = hex(signed.signature)
    check(await verifyData('dpp epcis lifecycle v1', 'event', identity, data, value), 'bad-claim-signature')
    return value
  })
  return { source, claim: json({ ...statement, signature }) }
}

function transferPolicy(ctx, view) {
  const { roles, inventory, trust } = ctx
  const { last, now } = view
  const policy = inventory?.policy
  const pin = policy?.inspection
  const { fundingTransactions, ...passport } = trust
  check(policy && equal(policy.passport, passport) && policy.exporter === roles.exporter &&
    policy.grantor === roles.grantor && equal(pin.observer, roles.observer) && pin.eventId === roles.eventId &&
    pin.anchoredBy === roles.anchoredBy && time(policy.cutoff) && last.body.timestamp <= policy.cutoff &&
    policy.cutoff <= now && last.body.op === 'TRANSFER' && last.body.status === 'active' &&
    last.recordId === policy.transfer && ![roles.observer.identityKey, roles.exporter, roles.grantor].includes(last.body.controller),
  'wrong-evidence-transfer')
  return policy
}

async function exportCopy(ctx, view, request) {
  const { inventory, wallet, identity, store, approve, file, trust } = ctx
  const policy = transferPolicy(ctx, view)
  check(identity === policy.exporter, 'wrong-exporter')
  check(keys(request, 'inspection product promotion') && keys(request.inspection, 'claim source'), 'unlisted-file')
  check(policy.cutoff === view.now && equal(inventory.inspection, policy.inspection), 'wrong-cutoff')
  const { report, files: inspection } = await reviewClaim(ctx, view, request.inspection)
  check(report.outcome === 'verified' && report.claimDigest === inventory.claimDigest, 'invalid-inspection')
  const { product, promotion } = request
  check([product, promotion].every(p => p instanceof Uint8Array && p.length <= 262144) &&
    inventory.product === sha(product) && inventory.promotion === sha(promotion), 'wrong-photo')
  // Export only the ordinary funding parents actually used by this branch.
  const fundingTransactions = {}
  for (const tx of view.packets) {
    for (const { sourceTXID: id } of tx.inputs.slice(1)) {
      if (Object.hasOwn(trust.fundingTransactions ?? {}, id)) fundingTransactions[id] = trust.fundingTransactions[id]
    }
  }
  const history = { transactions: view.transactions, ...(Object.keys(fundingTransactions).length && { fundingTransactions }) }
  const files = bounded({ ...inspection, 'history.json': json(history),
    'proofs.json': json(view.packets.map(tx => tx.merklePath.toHex())),
    'profiles/general.json': file('general.json'), 'profiles/public.schema.json': file('public.schema.json'),
    ['images/product-v' + policy.photoVersion + '.webp']: product, 'images/promotion.webp': promotion }, policy.photoVersion)
  const args = { protocolID: [1, 'dpp evidence package v1'], keyID: trust.passportId, counterparty: 'anyone' }
  const { publicKey } = await wallet.getPublicKey({ ...args, forSelf: true })
  const unsigned = publicInventory(policy, files, publicKey)
  const data = json(unsigned)
  const slot = ['export', policy.transfer, policy.cutoff, policy.photoVersion].join(' ')
  const value = await store.decide(slot, sha(data), async () => {
    const decision = { role: 'exporter', unsigned, disposition: report.disposition, claimDigest: report.claimDigest }
    const fresh = await approve({ ...view, decision }, 'export-evidence', view.last.body)
    const second = await reviewClaim(ctx, fresh, request.inspection)
    check(equal(second.files, inspection) && equal(second.report, report) &&
      equal(fresh.transactions, view.transactions) &&
      equal(fresh.packets.map(p => p.merklePath.toHex()), view.packets.map(p => p.merklePath.toHex())), 'changed-evidence')
    const signed = hex((await wallet.createSignature({ ...args, data: [...data] })).signature)
    check(await verifyData(args.protocolID[1], args.keyID, identity, data, signed, publicKey), 'bad-export-signature')
    return signed
  })
  files['manifest.json'] = json({ ...unsigned, signature: { ...unsigned.signature, value } })
  return files
}

async function share(ctx, view, request) {
  const { inventory, wallet, store, identity, approve, trust, validateEvent, chain } = ctx
  const policy = transferPolicy(ctx, view)
  check(identity === policy.grantor && inventory.allowed === true, 'share-not-authorised')
  check(keys(request, 'files recipient transfer validUntil note photo'), 'wrong-grant-scope')
  const { files, recipient, transfer, validUntil, note } = request
  const { validFrom } = inventory
  check(transfer === policy.transfer && recipient === view.last.body.controller &&
    validUntil === inventory.validUntil && time(validFrom) && time(validUntil) &&
    policy.cutoff <= validFrom && validFrom <= view.now && view.now < validUntil, 'wrong-grant-scope')
  const pin = policy.inspection
  const report = await handover({ policy, files, passport: policy.passport, pin, verifiedAt: view.now,
    roots: chain.roots, rules: view.rules, validateEvent })
  const claimDigest = report.inspection?.claimDigest
  check(report.requiredFiles === 'verified' && report.profile === 'verified' && report.inclusion === 'verified' &&
    report.photo === 'verified' && report.inspection?.outcome === 'verified' && claimDigest === inventory.claimDigest &&
    report.snapshot?.recordId === transfer && report.transfer !== 'failed', 'unverified-copy')
  const live = await liveAnchor(ctx, pin)
  check(live && Object.entries(live).every(([path, raw]) => raw.equals(files[path])), 'no-live-anchor')
  check(typeof note === 'string' && note.trim() && note.length <= 2048 && note.isWellFormed() &&
    request.photo instanceof Uint8Array && request.photo.length <= 262144, 'bad-document')
  const image = Buffer.from(request.photo)
  check(photo(image) && inventory.note === sha(note) && inventory.closeUp === sha(image), 'wrong-document')
  const scope = { assetId: trust.assetId, claimDigest, transfer, recipient }
  const plaintext = json({ format: 'dpp-inspection-document@1', claimDigest, note,
    photo: image.toString('base64'), mediaType: 'image/webp' })
  const decision = { role: 'keeper', ...scope, validFrom, validUntil, manifestDigest: policy.manifestDigest,
    noteDigest: sha(note), photoDigest: sha(image), mediaType: 'image/webp', bytes: plaintext.length }
  // Persist only the signed permit and encrypted bytes. A lost reply must
  // not generate a new ciphertext or ask for a second signature.
  const slot = ['grant', transfer, claimDigest, validFrom].join(' ')
  const packet = await store.decide(slot, digest(decision), async () => {
    const fresh = await approve({ ...view, decision }, 'share-evidence', view.last.body)
    check(equal(fresh.transactions, view.transactions) && equal(await liveAnchor(ctx, pin), live), 'changed-evidence')
    const { ciphertext } = await wallet.encrypt({ protocolID, keyID: grantKey(scope),
      counterparty: recipient, plaintext: [...plaintext] })
    const permit = { format: 'dpp-inspection-grant@1', ...scope, validFrom, validUntil,
      ciphertextDigest: sha(Buffer.from(ciphertext)) }
    const signature = hex(await sign(wallet, 'dpp-1color@1', 'inspection-grant', 'grant ' + claimDigest, json(permit)))
    return JSON.stringify({ permit, signature, ciphertext: hex(ciphertext) })
  })
  return JSON.parse(packet)
}

export async function attestation(ctx, operation, request) {
  const view = await ctx.read()
  if (operation === 'inspection') return (await reviewClaim(ctx, view, request)).report
  check(ctx.roles && view.last.body.format === 'dpp-1color@8' && !view.last.body.custodian &&
    view.last.body.profile === 'general@2' && view.last.body.subject.startsWith('item:'), 'no-evidence-role')
  if (operation === 'inspect-item') return issueClaim(ctx, view, request)
  if (operation === 'export-copy') return exportCopy(ctx, view, request)
  if (operation === 'grant-copy') return share(ctx, view, request)
  throw new Error('unknown-operation')
}
