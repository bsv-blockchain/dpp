// An offline recovery verifies a signed snapshot. It never calls a
// provider, credits a basket or changes the wallet's live checkpoint.
import { StorageUtils } from '@bsv/sdk'
import { bounded, handover } from '../handover.mjs'
import { jsonBytes } from '../inspection.mjs'
import { readBranch } from '../reader.mjs'
import { equal, requireThat as check, sha } from '../wire.mjs'
import { liveAnchor } from './claims.mjs'

export async function recoverCopy(ctx, request, offline, decryption) {
  const { trust, now, rules, chain, identity, store, inventory, validateEvent, approve, wallet } = ctx
  const { grant, sealed, alternatives } = request
  let view, decisions
  if (!offline) {
    view = await ctx.read()
    check(view.last.body.controller === identity && !view.last.body.custodian &&
      !store.status().spent && store.status().point === view.last.recordId.replace(':', '.'), 'wrong-owner')
    decisions = ctx.receipts
  }
  check(inventory?.policy && Object.keys(request).every(k => ['files', 'grant', 'sealed', 'alternatives'].includes(k)),
    'no-pinned-inventory')
  const { policy, allowed } = inventory
  const { nextHolder, fundingTransactions, ...passport } = trust
  check(equal(policy.passport, passport) && (offline || policy.transfer === view.last.recordId), 'wrong-inventory')
  const pin = policy.inspection
  const files = bounded(request.files, policy.photoVersion)
  const image = 'images/product-v' + policy.photoVersion + '.webp'
  const anchor = offline ? null : await liveAnchor(ctx, pin)
  if (!offline) check(anchor && anchor['inspection/anchor.hex'].equals(files['inspection/anchor.hex']), 'no-live-anchor')
  if (offline && sealed !== undefined) {
    check(!ctx.publicOnly && !ctx.delegateOnly, 'public-view-only')
    const copy = await ctx.unseal(sealed)
    check(!copy.portfolio && copy.point === policy.transfer && copy.receipts, 'wrong-backup')
    decisions = copy.receipts
  }
  const kit = { policy, passport, pin, verifiedAt: now, files, roots: chain.roots, rules, validateEvent }
  let report = await handover(kit, decisions)
  // Copies are data, never source URLs or credentials. Only bytes matching
  // the signed version and digest may replace a lost public photograph.
  if (alternatives !== undefined) {
    check(offline && Array.isArray(alternatives) && alternatives.length <= 4 &&
      alternatives.every(b => b instanceof Uint8Array && b.length <= 262144), 'bad-photo-copies')
    if (report.photo !== 'verified') {
      const item = jsonBytes(files['manifest.json']).inventory.find(i => i.path === image)
      const found = alternatives.find(b => item.byteLength === b.length && sha(b) === item.sha256)
      if (found) {
        files[image] = Buffer.from(found)
        report = await handover(kit, decisions)
      }
    }
  }
  if (report.photo === 'verified') report.photoId = StorageUtils.getURLForFile(files[image])
  let disclosed
  if (decryption) check(offline && inventory.application === ctx.origin && sealed, 'wrong-reader')
  if (grant && decisions && report.transfer === 'verified' && report.inspection?.outcome === 'verified' &&
    report.photo === 'verified' && report.requiredFiles === 'verified' && typeof allowed === 'boolean') {
    if (offline) {
      const branch = jsonBytes(files['history.json'])
      const checked = await readBranch({ ...branch, trust, acceptances: decisions }, rules)
      const last = checked.history.at(-1)
      check(checked.continuity === 'verified' && last.recordId === policy.transfer &&
        last.body.controller === identity && !last.body.custodian, 'wrong-owner')
      check(!ctx.prefix.length || ctx.prefix.length <= checked.history.length &&
        equal(ctx.prefix, checked.history.slice(0, ctx.prefix.length).map(s => s.recordId)), 'stale-copy')
      view = { offline, last, now, asset: trust.assetId }
    }
    const authorise = async (permit, actual) => {
      if (decryption) check(equal(decryption, actual), 'wrong-decryption-request')
      await approve(view, decryption ? 'present-document' : 'open-document', view.last.body, undefined, {
        ...permit, grantor: policy.grantor, manifestDigest: policy.manifestDigest, offline,
      })
      if (!offline) check(equal(await liveAnchor(ctx, pin), anchor), 'changed-evidence')
    }
    const opened = await handover(kit, decisions, { wallet, grant, allowed, authorise, document: inventory.document,
      present: decryption ? bytes => { disclosed = bytes } : undefined })
    if (!offline) check((await ctx.read()).raw === view.raw, 'changed-evidence')
    report.access = opened.access
    report.delivery = opened.delivery
  }
  if (decryption) {
    check(report.delivery === 'complete' && disclosed, 'document-unavailable')
    return { plaintext: disclosed }
  }
  if (offline) return report
  return { delivery: report.delivery, photo: report.photo, claim: report.inspection?.outcome ?? 'unknown',
    access: report.access, ...(report.access === 'granted' && { photoDigest: sha(files[image]) }) }
}
