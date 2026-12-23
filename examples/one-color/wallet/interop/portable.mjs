// Compare the isolated wallet's export with the reference reader. The
// connected application gets a document only on explicit recipient consent.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { StorageUtils } from '@bsv/sdk'
import { inventory as publicPaths, recoverHandover } from '../../../../packages/dpp-protocol/oneColor/handover.ts'
import { permitProof } from '../../../../packages/dpp-protocol/oneColor/evidenceGrant.ts'
import { verifies } from '../../../../packages/dpp-protocol/oneColor/record.ts'
import { time } from '../../../../packages/dpp-protocol/test/oneColor/walletJourney.ts'
import { photo } from '../../../../packages/dpp-protocol/test/oneColor/photos.ts'
import { workshop } from './workshop.mjs'
import { approve, decline } from './editionFixtures.mjs'

const image = 'images/product-v1.webp'
const extra = 'images/promotion.webp'
const entries = files => new Map(Object.entries(files))
const without = (files, key) => Object.fromEntries(Object.entries(files).filter(([path]) => path !== key))
const fields = ['history', 'transfer', 'inclusion', 'manifest', 'requiredFiles', 'profile', 'photo', 'optionalPhoto']

// Exercise actual file recovery without publishing the copy. The known
// paths come from the local policy, never from a received manifest.
function retain(workspace, files, sealed, grant) {
  const root = mkdtempSync(join(workspace, 'retained-'))
  const list = ['manifest.json', ...Object.keys(publicPaths(1))]
  assert.deepEqual(Object.keys(files).sort(), list.slice().sort())
  const save = (path, bytes) => {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 })
  }
  for (const name of list) save(join(root, 'public', name), files[name])
  save(join(root, 'recipient', 'receipt.hex'), sealed)
  save(join(root, 'recipient', 'permit.json'), JSON.stringify(grant))
  return () => ({
    files: Object.fromEntries(list.map(name => [name, readFileSync(join(root, 'public', name))])),
    sealed: readFileSync(join(root, 'recipient', 'receipt.hex'), 'utf8'),
    grant: JSON.parse(readFileSync(join(root, 'recipient', 'permit.json'))),
  })
}

export async function portableExchange(ctx) {
  const { sites, observe, passport, roles, pin, signed, transfer, hash, exporter, keeper, restart, refuse,
    holder, recipient, to, receipts, declaration, confirmation, reviews } = ctx
  let { sealed } = ctx
  const target = transfer.recordId
  assert.equal(transfer.body.controller, to)
  const product = photo('bicycle'), promotion = photo('randonneur')
  const { note, closeUp } = await workshop()
  const claimDigest = hash(signed.claim)
  const expected = { passport, exporter: roles.exporter, grantor: roles.grantor, transfer: target,
    inspection: pin, photoVersion: 1, cutoff: time(3, '20') }
  const pinned = { inspection: pin, policy: expected, claimDigest, product: hash(product), promotion: hash(promotion) }
  const material = { inspection: signed, product, promotion }
  const show = (call, inventory, minute = '20') => observe(3, minute, call, { inventory })
  const issue = (data, decide) => exporter('export-copy', data, decide)
  await show(exporter, { ...pinned, policy: { ...expected, transfer: pin.recordId } })
  await refuse('export earlier state', issue(material), /wrong-evidence-transfer/)
  await show(exporter, pinned)
  await refuse('receipt in public files', issue({ ...material, acceptances: Object.fromEntries(receipts) }), /unlisted-file/)
  await refuse('restricted photo as product', issue({ ...material, product: closeUp }), /wrong-photo/)
  await refuse('substituted original', issue({ ...material, inspection: { ...signed, source: signed.claim } }),
    /invalid-inspection/)
  await refuse('declined public export', issue(material, decline), /declined/)
  let files = await issue(material, p => {
    assert.equal(p.role, 'exporter')
    assert.equal(p.recordId, target)
    assert.equal(p.relationship.disposition, ctx.disposition)
    assert.equal(p.relationship.unsigned.inventory.length, 10)
    assert(!p.relationship.unsigned.disclosure.recoveryBackup)
    assert.equal(p.feeSatoshis, 0)
    return approve()
  })
  await restart(exporter)
  await show(exporter, pinned)
  assert.deepEqual(await issue(material), files)
  const policy = { ...expected, manifestDigest: hash(files['manifest.json']) }
  const manifest = JSON.parse(Buffer.from(files['manifest.json']))
  const paths = manifest.inventory.map(item => item.path)
  assert.deepEqual(Object.keys(files).sort(), [...paths, 'manifest.json'].sort())
  assert.equal(new Set(paths).size, 10)
  assert.equal(manifest.policyId, 'general-inspected-transfer@1')
  const branch = JSON.parse(Buffer.from(files['history.json']))
  assert.deepEqual(Object.keys(branch).sort(), ['fundingTransactions', 'transactions'])
  assert.deepEqual(branch.transactions, sites.expected)
  assert.deepEqual(branch.fundingTransactions, ctx.trust.fundingTransactions)
  assert.deepEqual(JSON.parse(Buffer.from(files['proofs.json'])), sites.proofs)
  assert.equal(Object.values(files).some(data => Buffer.from(data).includes(note) || hash(data) === hash(closeUp)), false)

  const acceptances = Object.fromEntries(receipts)
  const verify = (copy, options = {}) => recoverHandover(entries(copy), policy,
    { headers: sites.headers, verifiedAt: time(3, '30'), ...options })
  const publicRead = await verify(files)
  const confirmed = await verify(files, { acceptances })
  assert.equal(publicRead.report.acceptedRecords, 4)
  assert.equal(publicRead.report.transfer, 'unknown')
  assert.equal(publicRead.report.access, 'unavailable')
  for (const key of fields) assert.equal(confirmed.report[key], 'verified', key)
  assert.equal(confirmed.report.inspection.disposition, ctx.disposition)
  assert.equal(confirmed.report.delivery, 'incomplete')
  assert.deepEqual(Buffer.from(confirmed.photo.bytes), product)
  const receiptOnly = { [transfer.body.requestId]: acceptances[transfer.body.requestId] }
  assert.equal((await verify(files, { acceptances: receiptOnly })).report.transfer, 'unknown')
  assert.equal(confirmed.photo.uhrp, StorageUtils.getURLForFile(product))

  // The original provider can now return as an empty replica. The
  // independent keeper must recover the same transfer and claim from A.
  await sites.start('A')
  await sites.sync('A', 'B')
  await sites.stop('B')
  const validFrom = time(3, '22'), validUntil = time(4)
  const document = { note: hash(note), closeUp: hash(closeUp) }
  const decision = { policy, claimDigest, validFrom, validUntil, ...document, allowed: true }
  const request = { transfer: target, recipient: to, note, photo: closeUp, files, validUntil }
  const share = (change, decide) => keeper('grant-copy', { ...request, ...change }, decide)
  await show(keeper, { ...decision, allowed: false }, '22')
  await refuse('sharing withheld', share({}), /share-not-authorised/)
  await show(keeper, decision, '22')
  await refuse('earlier transfer', share({ transfer: pin.recordId }), /wrong-grant-scope/)
  await refuse('former holder as recipient', share({ recipient: await holder('identity') }), /wrong-grant-scope/)
  await refuse('extended access window', share({ validUntil: time(5) }), /wrong-grant-scope/)
  await refuse('changed workshop document', share({ note: note + ' extra' }), /wrong-document/)
  await refuse('changed close-up', share({ photo: product }), /wrong-document/)
  await refuse('missing required picture', share({ files: without(files, image) }), /unverified-copy/)
  await refuse('declined sharing', share({}, decline), /declined/)
  let grant = await share({}, p => {
    assert.equal(p.role, 'keeper')
    assert.equal(p.relationship.recipient, to)
    assert.equal(p.relationship.claimDigest, claimDigest)
    assert.equal(p.relationship.manifestDigest, policy.manifestDigest)
    assert.equal(p.relationship.validUntil, validUntil)
    assert.equal(p.feeSatoshis, 0)
    return approve()
  })
  assert(verifies(roles.grantor, permitProof(grant.permit), Buffer.from(grant.signature, 'hex')))
  assert.equal(hash(Buffer.from(grant.ciphertext, 'hex')), grant.permit.ciphertextDigest)
  await restart(keeper)
  await show(keeper, decision, '23')
  assert.deepEqual(await share({}), grant)
  const inventory = { policy, document, allowed: true, application: 'holder.example' }
  const shareable = { grant, files }
  await show(holder, inventory, '24')
  await refuse('former holder opens report', holder('evidence', shareable), /wrong-owner/)
  await show(recipient, inventory, '24')
  const live = await recipient('evidence', shareable, approve)
  assert.equal(live.delivery, 'complete')
  assert.equal(live.photoDigest, hash(product))
  console.log('Reference reader verified the public copy. The credited recipient opened the grant through A.')
  const reopen = retain(ctx.workspace, files, sealed, grant)
  await sites.stop('A')
  assert.equal(sites.settings().sites.length, 0)

  // Start from the key and the separately sealed receipt on an empty
  // installation. Deliberately leave the wallet's list of providers empty.
  assert.equal(await recipient('reinstall'), to)
  // No payment selectors, funding parents, previous output cache or
  // provider endpoints are installed on this device.
  const recovery = { trust: passport, declaration, confirmation }
  await recipient('configure', recovery)
  const observeCopy = (changes = {}, settings = {}) => observe(3, '30', recipient,
    { inventory: { ...inventory, ...changes }, ...settings })
  await observeCopy()
  const copy = reopen()
  files = copy.files
  sealed = copy.sealed
  grant = copy.grant
  assert.equal(hash(files['manifest.json']), policy.manifestDigest)
  assert.equal(hash(Buffer.from(grant.ciphertext, 'hex')), grant.permit.ciphertextDigest)
  const read = (change = {}, decide) => recipient('archive', { ...copy, ...change }, decide)
  const empty = await recipient('status')
  assert(!empty.stored && !empty.spent)
  await refuse('credit without providers', recipient('restore', sealed), /offline/)
  await refuse('live evidence without providers', recipient('evidence', shareable), /offline/)
  await refuse('old key and new receipt', holder('archive', copy), /invalid-backup/)
  await refuse('altered receipt', read({ sealed: sealed.slice(0, -2) + (sealed.endsWith('ff') ? '00' : 'ff') }),
    /invalid-backup/)
  await refuse('grant in public package', read({ files: { ...files, 'grant.json': Buffer.from(JSON.stringify(grant)) } }),
    /unlisted-file/)
  await refuse('oversized image', read({ files: { ...files, [image]: Buffer.alloc(524289) } }), /package-limit/)
  const replacement = { ...files, 'manifest.json': files['history.json'] }
  await refuse('changed public inventory', read({ files: replacement }), /wrong-manifest/)
  await observeCopy({ policy: { ...policy, exporter: roles.grantor } })
  await refuse('wrong exporter', read(), /invalid-manifest/)
  await observeCopy({ policy: { ...policy, photoVersion: 2 } })
  await refuse('unapproved photo version', read(), /unlisted-file/)
  await observeCopy()
  const publicResult = await recipient('archive', { files })
  const current = await read({ grant: undefined })
  const matchReference = (result, comparison) => {
    const { photoId, ...report } = result
    assert.deepEqual(report, comparison.report)
    assert.equal(photoId, comparison.photo?.uhrp)
  }
  matchReference(publicResult, publicRead)
  matchReference(current, confirmed)
  assert.equal((await read({ sealed: undefined })).access, 'unavailable')
  assert.equal(current.current, 'unknown')
  assert.equal(current.spendability, 'unknown')
  const incomplete = {}
  async function limited(name, change, field, status) {
    const report = await read(change)
    assert.equal(report.delivery, 'incomplete', name)
    assert.equal(report.access, 'unavailable', name)
    assert.equal(report[field], status, name)
    incomplete[name] = { field, status, delivery: report.delivery, access: report.access }
  }
  const noImage = without(files, image)
  await limited('lost product photograph', { files: noImage }, 'photo', 'unknown')
  await limited('substituted photograph', { files: { ...files, [image]: promotion } }, 'photo', 'failed')
  await limited('no matching replica', { files: noImage, alternatives: [promotion] }, 'photo', 'unknown')
  await limited('lost history', { files: without(files, 'history.json') }, 'history', 'unknown')
  await limited('lost proof', { files: without(files, 'proofs.json') }, 'inclusion', 'unknown')
  await limited('wrong proof list', { files: { ...files, 'proofs.json': Buffer.from('[]') } }, 'inclusion', 'failed')
  await limited('missing General rules', { files: without(files, 'profiles/public.schema.json') }, 'profile', 'unknown')
  await limited('substituted rules', { files: { ...files, 'profiles/general.json': files['profiles/public.schema.json'] } },
    'profile', 'failed')
  for (const part of ['source.json', 'claim.json', 'anchor.hex', 'anchor.proof']) {
    await limited('lost ' + part, { files: without(files, 'inspection/' + part) }, 'requiredFiles', 'unknown')
  }
  await observeCopy({}, { roots: undefined })
  await limited('unavailable headers', {}, 'inclusion', 'unknown')
  await observeCopy({}, { roots: {} })
  await limited('refuted roots', {}, 'inclusion', 'failed')
  await observeCopy({ allowed: undefined })
  assert.equal((await read()).access, 'unavailable')
  await observeCopy({ allowed: false })
  const denied = await read()
  assert.equal(denied.access, 'denied')
  assert.equal(denied.transfer, 'verified')
  await observeCopy()
  const amend = permit => ({ grant: { ...grant, permit: { ...grant.permit, ...permit } } })
  await refuse('substituted receiver', read(amend({ recipient: await holder('identity') })), /wrong-permit/)
  await refuse('substituted transfer', read(amend({ transfer: pin.recordId })), /wrong-permit/)
  await refuse('substituted claim', read(amend({ claimDigest: policy.manifestDigest })), /wrong-permit/)
  await refuse('altered duration', read(amend({ validUntil: time(5) })), /bad-permit-signature/)
  await refuse('altered ciphertext', read({ grant: { ...grant, ciphertext: grant.ciphertext.slice(2) } }), /wrong-ciphertext/)
  await observeCopy({ policy: { ...policy, grantor: roles.exporter } })
  await refuse('different keeper', read(), /bad-permit-signature/)
  await observeCopy()
  await refuse('declined private reading', read({}, decline), /declined/)
  const recovered = await read({ files: without(noImage, extra), alternatives: [promotion, product] }, p => {
    assert.equal(p.permission.offline, true)
    assert.equal(p.permission.manifestDigest, policy.manifestDigest)
    return approve()
  })
  assert.equal(recovered.delivery, 'complete')
  assert.equal(recovered.optionalPhoto, 'unknown')
  assert.equal(recovered.photoId, confirmed.photo.uhrp)
  const optional = await read({ files: { ...files, [extra]: product } }, approve)
  assert.equal(optional.delivery, 'complete')
  assert.equal(optional.optionalPhoto, 'failed')

  // The reference reader controls its entitlement check. Its wallet adapter
  // can request only the exact approved document. The archive report by
  // itself never returns the document to the connected application.
  let requests = 0, presentations = 0
  const referenceWallet = {
    async getPublicKey(args) {
      assert.deepEqual(args, { identityKey: true })
      return { publicKey: await recipient('identity') }
    },
    async decrypt(decryption) {
      requests++
      const present = (data, decide) => recipient('present-copy', { copy, decryption: data }, decide)
      await observeCopy({ application: 'unrelated.example' })
      await refuse('other connected application', present(decryption), /wrong-reader/)
      await observeCopy()
      await refuse('different decryption request', present({ ...decryption, keyID: 'other' }), /wrong-decryption-request/)
      await refuse('declined application disclosure', present(decryption, decline), /declined/)
      const response = await present(decryption, p => {
        assert.equal(p.operation, 'present-document')
        assert.equal(p.origin, inventory.application)
        assert.equal(p.permission.transfer, target)
        assert.equal(p.permission.grantor, roles.grantor)
        assert.equal(p.permission.claimDigest, claimDigest)
        return approve()
      })
      presentations++
      return response
    },
  }
  const consumer = answer => verify(files, { acceptances,
    recipient: { wallet: referenceWallet, grant, entitled: async permit => {
      assert.deepEqual(permit, grant.permit)
      return answer
    } } })
  assert.equal((await consumer('unknown')).report.access, 'unavailable')
  assert.equal((await consumer('deny')).report.access, 'denied')
  assert.equal(requests, 0)
  const delivered = await consumer('allow')
  assert.equal(delivered.report.delivery, 'complete')
  assert.equal(requests, 1)
  assert.equal(presentations, 1)
  assert(delivered.document.note === note && Buffer.from(delivered.document.photo).equals(closeUp))
  const result = await read({}, approve)
  matchReference(result, delivered)
  assert.equal(result.delivery, 'complete')
  assert.equal(result.current, 'unknown')
  assert.equal(result.spendability, 'unknown')
  assert(!('document' in result))
  const checks = reviews.length
  await observeCopy({ allowed: false })
  assert.equal((await read()).access, 'denied')
  await observe(4, '00', recipient, { inventory })
  const expired = await read()
  assert.equal(expired.access, 'denied')
  assert.equal(reviews.length, checks)
  await refuse('clock rollback after expiry', observeCopy(), /wrong-clock/)
  await recipient('restart')
  await recipient('configure', recovery)
  await refuse('clock rollback after restart', observeCopy(), /wrong-clock/)
  await observe(4, '01', recipient, { inventory })
  assert.equal((await read()).access, 'denied')
  assert.deepEqual(await recipient('status'), empty)
  await refuse('offline spend from snapshot', recipient('instruct', {}), /offline/)
  for (const op of ['export-evidence', 'share-evidence', 'present-document']) {
    assert.equal(reviews.filter(r => r.operation === op && r.matchingReview && r.answer === 'approve').length, 1)
  }
  console.log('Both readers agreed on offline delivery. No credit or spending authority was restored.')
  return {
    live, publicResult, confirmed: current, incomplete, recovered, result,
    denied: denied.access, expired: expired.access, optionalDamage: optional.optionalPhoto,
    retainedFiles: { public: Object.keys(files).length, recipient: 2 }, presentations,
    offlineCredits: empty.receipts, offlineSignatures: empty.signatures,
    manifestDigest: policy.manifestDigest, files: paths.length + 1,
    publicBytes: Object.values(files).reduce((n, item) => n + item.length, 0),
    productBytes: product.length, restrictedBytes: grant.ciphertext.length / 2,
    observationRetried: true, exportRetried: true, grantRetried: true,
  }
}
