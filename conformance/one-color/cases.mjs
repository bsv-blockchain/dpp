// The reader sees only supplied data. None of the file names here refer to
// expected results, package code or the reference implementation's decisions.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { LockingScript } from '@bsv/sdk'
import { OneColor, readOneColorAttributes } from '@bsv/templates'
import { Decision, equal, native, parseTransaction, requireThat as check, sha } from './wire.mjs'
import { general, rice } from './profiles.mjs'
import { handover } from './handover.mjs'
import { inspect, retained } from './inspection.mjs'
import { allocation } from './allocation.mjs'
import { components, replacement } from './relations.mjs'
import { readBranch } from './reader.mjs'

export function inputs(root) {
  const blob = path => readFileSync(join(root, path))
  const json = name => JSON.parse(blob(name + '.json'))
  const example = name => json('example/' + name)
  const bike = () => ({ transactions: example('transactions'), trust: example('trust'),
    acceptances: { 'bike-3': example('acceptance') } })
  const profiles = 'example/delivery/public/profiles/'
  const generalRules = general(blob(profiles + 'general.json'), blob(profiles + 'public.schema.json'))
  const edition = (prefix, version) => {
    const base = 'example/' + prefix + '/profiles/'
    const result = { 'profile-bundle.json': blob(base + 'profile-bundle.json') }
    for (const name of ['binding.json', 'product.schema.json', 'mass.schema.json', 'vectors.json']) {
      result[name] = blob(base + 'example-rice-lot@' + version + '/' + name)
    }
    return result
  }
  return { blob, json, example, bike, generalRules, edition }
}

function crossCheck(raw, assetId) {
  const tx = parseTransaction(raw)
  const candidates = []
  for (const [index, { lockingScript }] of tx.outputs.entries()) {
    const token = native(lockingScript.toHex())
    let upstream
    try { upstream = OneColor.decode(lockingScript) } catch { /* No BRC-162 token at this output. */ }
    if (token.role === 'absent' || token.role === 'receipt') {
      check(!upstream, 'token-disagreement')
      if (token.role === 'receipt') candidates.push({ role: token.role, index, units: 0 })
      continue
    }
    const { role, units, id, data } = token
    check(upstream?.role === role && upstream.amount === BigInt(units) && (id ?? tx.id('hex') + '_0') === assetId &&
      (!id || OneColor.tokenIdToString(upstream.tokenId) === id) &&
      equal(Buffer.from(upstream.payload ?? []), data ?? Buffer.alloc(0)), 'token-disagreement')
    const payload = data ? readOneColorAttributes([...data]).payload : 'none'
    candidates.push({ index, role, units, assetId, payload })
  }
  check(candidates.length <= 1, 'multiple-effects')
  return candidates[0] ?? { role: 'absent', units: 0, payload: 'none' }
}

// Script-level comparisons only. The modified scripts have no new signatures.
// Identifying a generic native prefix need not imply a valid trial destination.
export function prefixScope(data) {
  const original = parseTransaction(data.bike().transactions[0]).outputs[0].lockingScript.toHex()
  check(original.startsWith('00516d4d'), 'unexpected-test-prefix')
  const probes = { original,
    samePayloadPushdata4: '00516d4e' + original.slice(8, 12) + '0000' + original.slice(12),
    oneBytePushdata1: '00516d4c012375' + original.slice(-50),
    truncated: original.slice(0, 20), extendedDestination: original + '00' }
  return Object.fromEntries(Object.entries(probes).map(([name, script]) => {
    let codec, trial
    try { codec = OneColor.decode(LockingScript.fromHex(script))?.role ?? 'absent' }
    catch { codec = 'rejected' }
    try { trial = native(script).role }
    catch (e) { if (!(e instanceof Decision)) throw e; trial = e.message }
    return [name, { codec, trial, scriptSha256: sha(Buffer.from(script, 'hex')) }]
  }))
}

export async function cases(data, recipient) {
  const { example, json, generalRules, bike, edition } = data
  const output = {}
  const read = x => readBranch(x, generalRules)
  const base = bike(), { transactions, trust } = base
  output.bicycle = await read(base)
  output['bicycle-public'] = await read({ ...base, acceptances: {} })
  const outputs = transactions.map(raw => {
    const { payload, ...entry } = crossCheck(raw, trust.assetId)
    return entry
  })
  const alternatives = []
  for (const [branch, raw] of Object.entries({ ...example('branches'), ...json('fixtures/signed-alternatives') })) {
    const { role, units, payload } = crossCheck(raw, trust.assetId)
    alternatives.push({ branch, role, units, payload })
    const prefix = transactions.slice(0, branch === 'accidentalBurn' ? 4 : 1)
    output['branch-' + branch] = await read({ ...base, transactions: [...prefix, raw] })
  }
  output['brc-162'] = { reportVersion: 'codec-exercise@1', outputs, alternatives }
  output['trailing-byte'] = await read({ ...base, transactions: [transactions[0] + '00'] })
  output['wrong-origin'] = await read({ ...base, trust: { ...trust, assetId: '0'.repeat(64) + '_0' } })
  output['post-retirement'] = await read({ ...base, transactions: [...transactions, transactions.at(-1)] })
  for (const id of ['correction', 'direct', 'findings', 'delegated', 'managed', 'funded', 'model', 'exceptional-transfer']) {
    output[id] = await read(example(id))
  }
  const exit = example('managed'), recovery = example('exceptional-transfer')
  delete exit.trust.initialHolder
  delete recovery.trust.recoveryAuthority
  output['wrong-custody'] = await read(exit)
  output['untrusted-recovery'] = await read(recovery)
  output['missing-delegation'] = await read({ ...example('delegated'), delegationEvidence: undefined })
  output['missing-funding'] = await read({ ...example('funded'), fundingTransactions: undefined })
  for (const id of ['approved', 'missing', 'retired', 'changed']) {
    const pin = example('lot-approval'), files = edition('lot', 1)
    if (id === 'retired') pin.state = 'retired'
    if (id === 'missing') delete files['mass.schema.json']
    if (id === 'changed') files['mass.schema.json'] = Buffer.concat([files['mass.schema.json'], Buffer.from(' ')])
    output['lot-' + id] = await readBranch(example('lot'), rice(pin, files))
  }
  const trustPair = example('replacement-trust'), pair = example('replacement-evidence')
  output.replacement = await replacement(trustPair, pair, generalRules)
  const pending = pair.source.slice(0, -1)
  output['missing-closure'] = await replacement(trustPair, { ...pair, source: pending }, generalRules)
  output['missing-approval'] = await replacement(trustPair, { ...pair, approval: undefined }, generalRules)
  output['replacement-fork'] = await replacement(trustPair, pair, generalRules,
    [...pending, json('fixtures/replacement-spend')])
  output.components = await components(example('allocation/assembly'), generalRules)
  const rules = rice(example('allocation/approval'), edition('allocation', 2))
  for (const mode of ['sequence', 'combined', 'partial', 'interrupted', 'imbalance', 'conflict']) {
    const view = example('allocation/' + (['combined', 'partial'].includes(mode) ? mode : 'sequence'))
    const { branches, approvals, receipts } = view.evidence
    if (mode === 'interrupted') {
      branches.find(b => b.passportId.endsWith('/M')).transactions.pop()
      view.evidence.branches = branches.filter(b => !/\/(D|X2)$/.test(b.passportId))
      receipts.pop()
    }
    if (mode === 'imbalance') approvals[1].plan.lossGrams += 1000
    if (mode === 'conflict') {
      const other = structuredClone(branches.find(b => b.passportId.endsWith('/A')))
      other.transactions.pop()
      branches.push(other)
    }
    output['allocation-' + mode] = await allocation(view, rules)
  }
  const kit = retained(data)
  output['inspection-held'] = await inspect(kit)
  output['inspection-wrong-state'] = await inspect({ ...kit, pin: { ...kit.pin, recordId: output.funded.history[2].recordId } })
  output['inspection-no-headers'] = await inspect({ ...kit, roots: undefined })
  output['inspection-withdrawn'] = await inspect({ ...kit, roots: {} })
  output['inspection-untrusted'] = await inspect({ ...kit, pin: { ...kit.pin, observer: undefined } })
  output['inspection-missing'] = await inspect({ ...kit, files: { ...kit.files, 'inspection/claim.json': undefined } })
  output.public = await handover(kit)
  const photo = 'images/product-v1.webp', promo = 'images/promotion.webp'
  const omit = (...paths) => ({ ...kit, files: Object.fromEntries(
    Object.entries(kit.files).filter(([name]) => !paths.includes(name))) })
  output['missing-image'] = await handover(omit(photo))
  output['substituted-image'] = await handover({ ...kit, files: { ...kit.files, [photo]: kit.files[promo] } })
  if (recipient) {
    const { acceptances } = example('funded')
    output['recipient-allowed'] = await handover(kit, acceptances, recipient)
    output['recipient-denied'] = await handover(kit, acceptances, { ...recipient, allowed: false })
    output['recipient-optional-absent'] = await handover(omit(promo), acceptances, recipient)
    output['recipient-no-claim'] = await handover(omit(promo, 'inspection/claim.json'), acceptances, recipient)
  }
  return output
}
