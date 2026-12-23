import assert from 'node:assert/strict'
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrivateKey, ProtoWallet } from '@bsv/sdk'
import { receiver } from '../packages/dpp-protocol/test/oneColor/bicycle.js'
import { time } from '../packages/dpp-protocol/test/oneColor/walletJourney.js'
import { launch } from '../conformance/one-color/peers.mjs'
import { managedAccess, publicRead, walletCopy } from './readback.mjs'
import { recover } from './retention.mjs'

// Hold one real provider back at the inspected state. It can supply a
// perfectly valid prefix. Hiding that peer must not resolve a conflict.
export async function laggingSite(trust, anchor, settings) {
  const node = await launch(join(import.meta.dirname, '../examples/one-color/wallet/interop'), { trust, anchor })
  async function pull({ roots, sites }) {
    await node.headers(roots)
    for (const role of ['passport', 'colour']) await node.pull(role, sites.at(-1))
  }
  try { await pull(settings) } catch (error) { await node.close(); throw error }
  const endpoint = ({ url, coverage }) => ({ url, coverage })
  const stale = { passport: endpoint(node.passport), colour: endpoint(node.colour) }
  return { close: node.close, async reconcile(call, latest, receipts, tip) {
    const both = { roots: latest.roots, sites: [...latest.sites, stale], now: time(3, '33') }
    await call('observe', both)
    const sync = () => call('sync', Object.fromEntries(receipts))
    await assert.rejects(sync(), /provider-disagreement/)
    await call('observe', { ...latest, now: both.now })
    await assert.rejects(sync(), /reconcile-providers/)
    assert.equal((await call('status')).stored, false)
    await pull(latest)
    await call('observe', both)
    assert.equal(await sync(), tip)
  } }
}

export async function faults({ copyPath, directory, record, loss, installation, pins, snapshot, call, exited }) {
  const { trust } = pins
  const result = {}
  const path = join(directory, 'controls')
  cpSync(copyPath, path, { recursive: true })
  const verify = async copy => {
    const view = await publicRead(installation, copy, pins)
    assert.equal(view.inspection, 'verified')
    assert.equal(view.product, 'verified')
    assert.equal(view.observed, null)
    return view
  }
  const ignored = () => assert.fail('Invalid data reached the beneficiary')
  const check = (input, timing = loss) => recover(path, input, 'holder', timing, ignored)
  for (const name of Object.keys(record.holder.inventory.required)) {
    const file = join(path, ['protected', 'receipts'].includes(name) ? 'holder' : 'public', name)
    const bytes = readFileSync(file)
    rmSync(file)
    const missing = await check(record)
    assert.deepEqual(missing.findings, [name + ':missing'])
    assert(!missing.recovered && missing.zeroLoss === 'unproved')
    writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 })
  }
  result.missingClasses = Object.keys(record.holder.inventory.required).sort()
  const altered = join(path, 'public', 'attachments')
  const image = readFileSync(altered)
  writeFileSync(altered, Buffer.alloc(image.length))
  assert.deepEqual((await check(record)).findings, ['attachments:invalid'])
  writeFileSync(altered, image)
  result.changedImage = 'rejected'
  rmSync(join(path, 'public', 'optional'))
  let optional
  const partial = await recover(path, record, 'reader', loss, async copy => { optional = (await verify(copy)).optional })
  assert(partial.recovered && optional === 'unavailable')
  result.optionalImage = 'unavailable'
  const absent = { files: { ...snapshot.files } }
  delete absent.files['inspection/claim.json']
  const incomplete = await publicRead(installation, absent, pins)
  assert(incomplete.publicHistory === 'verified' && incomplete.inspection === 'unknown')
  result.claimWithoutBody = 'unknown'
  const wrong = { files: { ...snapshot.files, 'inspection/source.json': Buffer.from('{}') } }
  assert.equal((await publicRead(installation, wrong, pins)).inspection, 'failed')
  result.changedClaimSource = 'failed'
  await assert.rejects(publicRead(installation, snapshot, { ...pins, roots: {} }), /verified|failed/)
  result.missingHeader = 'refused'
  const alteredReceipt = structuredClone(record)
  alteredReceipt.holder.receipts[0].maximumRestoreMs++
  const findings = (await check(alteredReceipt)).findings
  assert(findings.includes('inspection-1:digest') && findings.includes('inspection-1:signature'))
  result.alteredReceipt = 'refused'
  const lateReceipt = { ...loss, declaredAt: record.holder.receipts[0].acknowledgedAt - 1 }
  assert((await check(record, lateReceipt)).findings.includes('inspection-1:access'))
  result.afterLossReceipt = 'refused'
  const expired = { ...loss, declaredAt: record.holder.receipts[0].renewBy }
  assert.deepEqual((await check(record, expired)).findings, ['expired'])
  result.renewalDeadline = 'refused'
  const invalid = { ...loss, accessUntil: loss.declaredAt }
  assert.deepEqual((await check(record, invalid)).findings, ['expired'])
  result.accessDeadline = 'refused'
  const deadline = record.reader.receipts[0].maximumRestoreMs
  const late = await recover(path, record, 'reader', { ...loss, start: loss.start - deadline }, verify)
  assert(!late.recovered && late.recoveryTime === 'missed' && late.zeroLoss === 'observed')
  result.lateComplete = 'missed'
  if (!exited) {
    const eligible = new ProtoWallet(receiver)
    assert.equal(await managedAccess(snapshot, trust, () => {}, eligible, false), 'denied')
    const other = new ProtoWallet(PrivateKey.fromRandom())
    assert.equal(await managedAccess(snapshot, trust, () => {}, other, true), 'denied')
    const broken = { ...snapshot, parts: { ...snapshot.parts, protected: Buffer.from('{"ciphertext":"00"}') } }
    await assert.rejects(managedAccess(broken, trust, () => {}, eligible, true), /wrong-evidence/)
    result.wrongRecipient = 'denied'
    result.wrongDisclosure = 'refused'
  } else {
    await call('observe', { roots: pins.roots, sites: [], now: time(3, '29'), inventory: { policy: pins.policy, allowed: false } })
    const original = walletCopy(snapshot)
    assert.equal((await call('archive', original)).access, 'denied')
    await call('observe', { roots: pins.roots, sites: [], now: time(3, '30'), inventory: { policy: pins.policy, allowed: true } })
    const forged = structuredClone(original)
    forged.grant.permit.validUntil = '2027-01-01T00:00:00.000Z'
    await assert.rejects(call('archive', forged), /bad-permit-signature/)
    assert.equal((await call('status')).stored, false)
    result.alteredGrant = 'refused'
    await call('observe', { roots: pins.roots, sites: [], now: original.grant.permit.validUntil,
      inventory: { policy: pins.policy, allowed: true } })
    assert.equal((await call('archive', original)).access, 'denied')
    result.expiredGrant = 'denied'
  }
  result.revokedAccess = 'denied'
  return result
}
