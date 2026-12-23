// A fresh installation receives public trust settings from its operator,
// private decisions from its sealed holder copy and records from providers.
import { readFileSync } from 'node:fs'
import { LockingScript, PrivateKey, ProtoWallet, Transaction } from '@bsv/sdk'
import { parentPort, workerData } from 'node:worker_threads'
import { general, rice } from '../profiles.mjs'
import { readBranch } from '../reader.mjs'
import { contracts, readHistories } from '../remote.mjs'
import { lookup } from '../peers.mjs'
import { epcis } from '../inspection.mjs'
import { attestation, enrolEvidence } from './claims.mjs'
import { recoverCopy } from './portable.mjs'
import { bytes, digest, encode, equal, keys as fields, requireThat as check, signature, time } from '../wire.mjs'
import { portfolio, linkedBody } from './portfolio.mjs'
import { fundDraft, paymentLock, signPayments } from './payments.mjs'
import { accept, actor, assemble, correction, inspect, lock, proposal, protocolID, review, sign, supported, unsignedHex } from './proposal.mjs'
import { origin, vault } from './vault.mjs'

const file = name => readFileSync(new URL('../data/' + name, import.meta.url))
const baseRules = general(file('general.json'), file('public.schema.json'))
let rules = baseRules

// Enrolment supplies the files separately from the trusted edition decision.
// Re-read them on installation and refuse unavailable or substituted rules.
function selectRules(edition) {
  if (!edition) return baseRules
  const { pin, files } = edition
  check(pin?.state === 'active', 'profile-retired')
  const approved = ['lot-approval.json', 'allocation-approval.json'].map(name => JSON.parse(file(name)))
  check(approved.some(p => equal(p, pin)), 'untrusted-edition')
  const selected = rice(pin, Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, Buffer.from(bytes)])))
  check(selected.edition.status === 'verified', selected.edition.reason)
  return selected
}
const validate = contracts({ json: name => JSON.parse(file(name + '.json')) })
const validateEvent = epcis(file('epcis-json-schema-2.0.1.json'), file('epcis-context-2.0.1.jsonld'))
const validateAssociation = epcis(file('epcis-json-schema-2.0.1.json'), file('epcis-context-2.0.1.jsonld'), 'AssociationEvent')
const keys = new ProtoWallet(PrivateKey.fromHex(workerData.key))
const { publicKey: identity } = await keys.getPublicKey({ identityKey: true })
let book, jointData, first, deposit
let trust, declaration, confirmation, recipient, sites, now, custody, offer, inventory
let receipts = {}, prefix = [], conflict, retained, payments, delegationEvidence, delegateOnly, publicOnly
const provided = () => ({ trust, confirmation, delegationEvidence, relationship: book?.relationship, fundingTransactions: trust.fundingTransactions })
const spendingKey = body => body.custodian ?? body.controller
let roles, currentAuthority, statuses = {}
const chain = { height: 900100, roots: {} }

function query(type) {
  return (assetId, outpoints) => {
    check(sites?.length && trust.assetId === assetId, 'wrong-provider')
    return lookup(sites[0].colour, 'ls_color_' + assetId,
      { version: 1, topic: 'tm_color_' + assetId, assetId, type, outpoints })
  }
}
const store = vault(workerData.path, keys, identity, {
  admission: query('color-admission'), spendability: query('color-spendability'),
  submit: async () => { throw new Error('no-broadcast') },
})

// The last agreed history and any disagreement survive an application restart.
// Private acceptance evidence still comes from the holder's sealed copy.
function checkpoint() {
  store.save({ identity, assetId: trust.assetId, declaration: digest(declaration), prefix, conflict, now, statuses,
    ...(roles && { evidenceRoles: digest(roles) }) })
}

// A signed old status is still old. Remember the highest authenticated
// observation across restarts, even when no approval followed it.
async function observeMandates(data) {
  const pinned = data.statusDigests ?? {}
  const updates = { ...statuses }
  delegationEvidence = undefined
  for (const [id, entry] of Object.entries(data.delegationEvidence?.statuses ?? {})) {
    const s = entry.statement
    check(/^[a-f0-9]{64}$/.test(id) && fields(entry, 'statement signature') &&
      fields(s, 'grantDigest asOf revokedAt') && s.grantDigest === id && digest(s) === pinned[id] &&
      time(s.asOf) && s.asOf <= now && (s.revokedAt === null || time(s.revokedAt) && s.revokedAt <= s.asOf),
    'disputed-status')
    await signature(trust.issuer, 'status ' + id, 'dpp-1color@6/grant-status', [encode(s)],
      entry.signature, 'bad-grant-status')
    const previous = statuses[id]
    check(!previous || equal(s, previous) ||
      s.asOf > previous.asOf && (!previous.revokedAt || previous.revokedAt === s.revokedAt), 'status-rollback')
    updates[id] = s
  }
  statuses = updates
  trust.delegation.statusDigests = pinned
  delegationEvidence = data.delegationEvidence
}

async function read(evidence = receipts, backup) {
  const joint = book && await book.read(jointData, now, chain, validate, backup)
  if (joint && !trust) {
    check(!joint.local.tip, 'already-issued')
    return { joint, rules, identity, asset: 'ISSUE', now, history: [], packets: [], trust: book.local.pin }
  }
  if (joint) check(joint.local.results && equal(joint.local.pin, trust) &&
    equal(jointData.routes[book.mine].sites, sites) && equal(jointData.routes[book.mine].acceptances ?? {}, evidence),
  'wrong-inventory')
  check(sites?.length && trust && (!trust.initialHolder || confirmation), 'offline')
  const results = joint?.local.results ?? await Promise.all(sites.map(p => readHistories(p, [trust], rules, chain, validate,
    { ...provided(), acceptances: evidence }, publicOnly)))
  const { branches: [{ transactions }], readings: [{ history, continuity }], packets: [packets] } = results[0]
  const names = sites.map(p => p.passport.url + '|' + p.colour.url).sort()
  check(new Set(names).size === names.length, 'duplicate-provider')
  check(!conflict || equal(conflict, names), 'reconcile-providers')
  if (results.some(r => !equal(r.branches[0].transactions, transactions))) {
    conflict = names
    checkpoint()
    throw new Error('provider-disagreement')
  }
  check(results.every(r => r.recovered[0].heights.every(Number.isSafeInteger) &&
    r.recovered[0].spendable.length === history.at(-1).body.units), 'missing-proof')
  const ids = history.map(h => h.recordId)
  check(equal(ids.slice(0, prefix.length), prefix), 'stale-history')
  check(equal(history[0].body, declaration), 'wrong-deployment')
  for (const s of history) supported(s.body)
  prefix = ids
  conflict = undefined
  checkpoint()
  const last = history.at(-1)
  return { ...provided(), joint, continuity, rules, identity, now, currentAuthority, history, transactions, packets, last, issue: transactions[0],
    raw: transactions.at(-1), asset: trust.assetId }
}

// A trusted prompt covers one decision and the actual effect, including
// any restrictions, external fee inputs and change.
const effects = {
  'approve-plan': 'Approve these exact sources and intended outputs for this role.',
  associate: 'Confirm installation or removal. Both passports keep their current outputs.',
  'confirm-result': 'Confirm the measured result and all issued outputs for this role.',
  'authorise-linked': 'Sign the passport record for the indicated step. Funding requires separate approval.',
  'fund-issue': 'Spend the selected payment to deploy a new one-unit passport.',
  'authorise-correction': 'Sign a care note correction. The holder must separately authorise the spend.',
  'authorise-hold': 'Sign an instruction to restrict this passport.',
  'authorise-release': 'Sign a release for the selected hold only.',
  'authorise-exit': 'Ask the custodian to move the unit to this wallet.',
  'authorise-recovery': 'Transfer control subject to all existing holds and recovery approval.',
  'accept-exit': 'Accept this exact transfer into personal custody.',
  'accept-issue': 'Accept the original deployment into this wallet.',
  'accept-transfer': 'Accept custody with the listed restrictions.',
  'credit-exit': 'Record the received unit in this wallet.',
  'credit-update': 'Replace the spent unit with its verified successor.',
  'credit-issue': 'Record the original unit in this wallet.',
  'credit-transfer': 'Record the transferred unit in this wallet.',
  restore: 'Restore the existing unit from the verified history.',
  'sign-inspection': 'Sign an independent observation of this state. Leave all restrictions in place.',
  'export-evidence': 'Sign this public inventory. Keep receipts and restricted material separate.',
  'share-evidence': 'Encrypt the workshop report and close-up for the named recipient and sign the permit.',
  'present-document': 'Allow this application to read the checked workshop report and photograph.',
  'open-document': 'Decrypt the workshop report and photograph for this holder.',
  'authorise-transfer': 'Sign a proposal for the named recipient. Spending needs a separate decision.',
  spend: 'Sign the final transaction. Submission transfers control and spends the previous output.',
  update: 'Spend the current unit and retain the updated passport in this wallet.',
  retire: 'Permanently consume the unit. The archived record cannot be transferred or restored.',
}

async function approve(view, operation, body, layout, permission) {
  const credit = operation.startsWith('credit-') || operation === 'restore' || !!permission
  let role = 'controller'
  if (operation === 'authorise-correction') role = 'delegate'
  else if (operation === 'authorise-release' && identity !== body.controller) role = 'hold-originator'
  else if (body.custodian === identity || view.last?.body.custodian === identity) role = 'custodian'
  else if (operation.startsWith('accept-')) role = 'recipient'
  else if (operation === 'authorise-linked' && body.op !== 'UPDATE') role = 'issuer'
  else if (['spend', 'retire', 'update', 'fund-issue'].includes(operation)) role = 'spender'
  const terms = {
    operation, origin, effect: effects[operation], role: view.decision?.role ?? role,
    relationship: view.decision ?? (view.joint?.local.work ? {
      plan: view.joint.local.work.plan, result: view.joint.local.work.receipt?.result ?? null,
    } : null), format: body.format, action: body.op,
    reason: body.event?.changeReason ?? null, targets: body.event?.references ?? [],
    holds: view.last?.holds ?? [], findings: view.last?.findings ?? [], grounds: body.findingGrounds ?? null,
    issuer: body.issuer, publisher: body.publisher, subject: body.subject, profile: body.profile,
    profileDigest: body.profileDigest,
    grant: body.grantDigest ? { digest: body.grantDigest,
      scope: view.delegationEvidence.grants[body.grantDigest].statement,
      status: view.delegationEvidence.statuses[body.grantDigest].statement } : null,
    recoveryAuthority: body.recoveryAuthority ?? null,
    assetId: view.asset, passportId: body.passportId, recordId: view.last?.recordId ?? null,
    product: JSON.parse(body.publicJSON), signer: identity, actor: body.actor,
    previousProduct: view.last ? JSON.parse(view.last.body.publicJSON) : null,
    controller: body.controller, custodian: body.custodian ?? null, previousCustodian: view.last?.body.custodian ?? null,
    destination: body.destinationScript, status: body.status, carrierSatoshis: body.carrierSatoshis,
    feeLimitSatoshis: body.feeLimitSatoshis,
    feeSatoshis: credit || view.decision ? 0 : layout ? layout.inputs.reduce((sum, c) => sum + c.satoshis, 0) -
      layout.outputs.reduce((sum, c) => sum + c.satoshis, 0) : body.feeLimitSatoshis,
    funding: layout?.inputs.slice(body.op === 'ISSUE' ? 0 : 1) ?? [], change: layout?.outputs[1] ?? null,
    dataAccess: permission || operation === 'share-evidence' ? 'workshop-document' : 'public-only', network: body.network,
    expiresAt: permission?.validUntil ?? view.decision?.validUntil ?? view.decision?.plan?.expiresAt ?? (credit || view.decision ? null : body.expiresAt),
    permission: permission ?? null, previousController: view.last?.body.controller ?? null,
  }
  const prompt = {
    ...terms, digest: digest({ terms, body, layout: layout ?? null }), challenge: crypto.randomUUID(),
  }
  const decision = await new Promise(resolve => {
    parentPort.once('message', resolve)
    parentPort.postMessage({ prompt })
  })
  check(decision.challenge === prompt.challenge && decision.digest === prompt.digest, 'review-changed')
  check(decision.answer === 'approve', decision.answer === 'cancel' ? 'cancelled' : 'declined')
  if (view.offline || !view.last && !view.joint) return view
  const fresh = await read(view.evidence)
  check(fresh.raw === view.raw && fresh.now === view.now && fresh.joint?.stamp === view.joint?.stamp, 'changed-evidence')
  return fresh
}

async function own(c, sender, destination, asset = trust.assetId) {
  check(c && c.assetId === asset && c.senderIdentityKey === sender &&
    await lock(keys, c, sender, true) === destination, 'wrong-remittance')
}

// Direct issue has no asset identifier until the funding wallet signs.
// Bind the decision to the entire unsigned layout and original terms now.
async function acceptIssue(data) {
  check(!trust && !offer && !store.status().stored && data.trust.assetId === '', 'already-enrolled')
  const rules = selectRules(data.edition)
  check(rules.profile !== 'example-rice-lot@2', 'wrong-portfolio')
  const view = { rules, identity, asset: 'ISSUE', history: [], now: data.now, trust: data.trust }
  const { body, layout } = await review(view, data.unsigned)
  check(body.op === 'ISSUE' && spendingKey(body) === identity && body.issuer !== identity, 'wrong-recipient')
  await own(data.custody, body.issuer, body.destinationScript, 'ISSUE')
  await approve(view, 'accept-issue', body, layout)
  const decision = await accept(keys, body, layout, data.now)
  offer = { body, accepted: true, unsigned: data.unsigned }
  custody = data.custody
  receipts[body.requestId] = decision
  return decision
}

async function acceptTransfer(data) {
  const view = await read()
  const exit = !!view.last.body.custodian
  await own(data.custody, spendingKey(view.last.body), trust.destinations[identity])
  check(!offer?.accepted && (!exit || offer?.request?.operation === 'exit'), 'no-exit')
  const { body, layout } = await review(view, data.unsigned)
  check(body.op === 'TRANSFER' && body.controller === identity && !body.custodian, 'wrong-recipient')
  if (exit) check(equal(body, await proposal(view, offer.request)) &&
    body.event.changeReason === 'profile:managed-exit', 'changed-offer')
  await approve(view, exit ? 'accept-exit' : 'accept-transfer', body, layout)
  const decision = await accept(keys, body, layout, now)
  receipts[body.requestId] = decision
  offer = { body, accepted: true, unsigned: data.unsigned }
  custody = data.custody
  return decision
}

const protection = () => ({ protocolID, keyID: 'portable holder ' + trust.assetId, counterparty: 'self' })
async function unseal(data) {
  try {
    check(typeof data === 'string' && data.length <= 4194304 && bytes(data).toString('hex') === data, 'invalid-backup')
    const { plaintext } = await keys.decrypt({ ...protection(), ciphertext: [...bytes(data)] })
    return JSON.parse(Buffer.from(plaintext))
  } catch { throw new Error('invalid-backup') }
}

async function receive(data, restore) {
  const stored = store.status()
  const update = !restore && stored.spent && !!retained
  check(!stored.stored || update, 'duplicate-credit')
  let copy
  if (restore) {
    copy = await unseal(data)
  } else {
    if (!update && !offer && book && trust.issuer === identity) {
      const packet = store.retry(trust.funding.outpoint)
      check(data.packet === packet, 'wrong-packet')
      offer = { accepted: true, body: declaration, unsigned: unsignedHex(Transaction.fromAtomicBEEF([...bytes(packet)])) }
      custody = first
    }
    check(update || offer?.accepted && custody, 'no-acceptance')
    copy = { custody: update ? retained : custody, receipts, point: data.point, packet: data.packet }
  }
  if (restore) check(!!book === !!copy.portfolio, 'wrong-portfolio')
  const v = await read(copy.receipts, copy.portfolio)
  if (book) copy.portfolio = store.snapshot()
  const { last, packets } = v
  const b = last.body
  check(!v.joint?.local.work || b.op !== 'ISSUE', 'pending-closure')
  check(last.recordId === copy.point && b.units === 1 && spendingKey(b) === identity, 'wrong-owner')
  if (b.op === 'ISSUE') await own(copy.custody, b.issuer, b.destinationScript, 'ISSUE')
  else {
    await own(copy.custody, b.op === 'UPDATE' ? retained?.senderIdentityKey : spendingKey(v.history.at(-2).body), b.destinationScript)
  }
  // The original managed-exit backup holds the point and receipts. Rebuild
  // single-input spends from the verified history and its proved parent.
  const rebuild = restore && copy.packet === undefined
  const source = rebuild ? Transaction.fromHex(v.raw) : Transaction.fromAtomicBEEF([...bytes(copy.packet)])
  check(!rebuild || packets.length > 1 && source.inputs.length === 1, 'invalid-backup')
  check(source.toHex() === v.raw, 'wrong-packet')
  if (!restore) {
    if (update) check(b.op === 'UPDATE' && b.previous.replace(':', '.') === stored.point, 'wrong-update')
    else check(equal(b, offer.body) && unsignedHex(source) === offer.unsigned, 'changed-offer')
  }
  if (packets.length > 1) source.inputs[0].sourceTransaction = packets.at(-2)
  if (packets.length > 1 && source.inputs.length === 1) delete copy.packet
  const action = b.event?.changeReason === 'profile:managed-exit' ? 'credit-exit' : 'credit-' + b.op.toLowerCase()
  const sealed = await keys.encrypt({ ...protection(), plaintext: [...Buffer.from(JSON.stringify(copy))] })
  await store.receive({ ...v, authorise: () => approve({ ...v, evidence: copy.receipts },
    restore ? 'restore' : action, b) }, source, copy.custody)
  receipts = copy.receipts
  custody = copy.custody
  offer = undefined
  return { sealed: Buffer.from(sealed.ciphertext).toString('hex'), ...store.status() }
}

function control(v) {
  const row = store.status()
  check(spendingKey(v.last.body) === identity && v.last.body.units && row.point === v.last.recordId.replace(':', '.') &&
    !row.spent && !row.reserved, 'no-control')
}

async function build(view, record) {
  control(view)
  const b = record.body
  await inspect(view, record)
  const update = b.op === 'UPDATE'
  if (update) {
    await own(retained, retained?.senderIdentityKey, b.destinationScript)
  } else if (b.op === 'TRANSFER') {
    check(recipient && b.controller === trust.nextHolder, 'wrong-recipient')
  } else check(b.op === 'RETIRE' && !b.custodian, 'unsupported-action')
  let change
  if (b.op === 'RETIRE' && supported(b) !== 8) {
    const satoshis = view.last.body.carrierSatoshis - b.feeLimitSatoshis
    check(satoshis >= 0, 'fee-limit')
    if (satoshis) change = { satoshis, lockingScript: LockingScript.fromHex(view.last.body.destinationScript) }
  }
  const tx = assemble(record, change)
  const coins = supported(b) === 8 ? await fundDraft(tx, view, keys, payments?.[b.requestId], chain, b) : []
  const unsigned = tx.toHex()
  const draft = { body: b, actorSignature: record.actorSignature, unsigned, coins }
  await review(view, unsigned, draft)
  offer = { ...draft, spending: true }
  return { unsigned, custody: update ? retained : b.op === 'TRANSFER' ? recipient : undefined }
}

async function spend(unsigned, acceptance) {
  check(offer?.spending && offer.unsigned === unsigned, 'changed-offer')
  const v = await read()
  const { body, layout } = await review(v, unsigned, offer, acceptance)
  check(v.last.recordId.replace(':', '.') === store.status().point, 'wrong-source')
  const evidence = body.op === 'TRANSFER' ? { ...receipts, [body.requestId]: acceptance } : receipts
  const burn = body.op === 'RETIRE'
  const packet = await store.send({ ...v, unsigned, requestId: body.requestId, burn,
    retained: body.op === 'UPDATE' ? retained : undefined, coins: offer.coins,
    async authorise() {
      const effect = burn ? 'retire' : body.op === 'UPDATE' ? 'update' : 'spend'
      const fresh = await approve(v, effect, body, layout)
      const second = await review(fresh, unsigned, offer, acceptance)
      check(equal(layout, second.layout), 'changed-offer')
    },
    async verify(tx) {
      check(unsignedHex(tx) === unsigned, 'changed-offer')
      const checkBack = await readBranch({ ...provided(), transactions: [...v.transactions, tx.toHex()],
        acceptances: evidence }, rules)
      // A new delegated record cannot have a signed execution witness yet.
      // It must stop exactly there. Credit still needs the complete proof.
      if (body.grantDigest) {
        check(checkBack.history.length === v.history.length && checkBack.refusal === 'missing-delegation-evidence',
          'unexpected-witness')
      } else check(checkBack.continuity === 'verified' && checkBack.history.at(-1).recordId === tx.id('hex') + ':0',
        'invalid-wallet-result')
    },
  })
  receipts = evidence
  return packet
}

function evidenceContext() {
  check(trust && now && !book, 'wrong-installation')
  return { wallet: keys, origin, identity, roles, trust, inventory, read, approve, file, validateEvent,
    sites, chain, store, unseal, publicOnly, delegateOnly, prefix, receipts, rules, now }
}

// Each role explicitly approves a message rebuilt from the verified set.
// An accepted plan binds the outpoint. A second plan cannot reuse that role.
async function endorse(request) {
  const view = await read()
  const proof = view.joint.mandate(book.mine, identity, request)
  const { role, plan, result, key, domain, parts, slot } = proof
  const body = view.last?.body ?? {
    ...book.local, ...book.local.pin, format: 'dpp-1color@8', profile: rules.profile,
    profileDigest: rules.bindingDigest, network: 'test', op: 'ISSUE', actor: identity, controller: identity,
    status: 'active', destinationScript: book.first, carrierSatoshis: 1,
  }
  return store.decide(slot, digest(request), async () => {
    const fresh = await approve({ ...view, decision: { role, plan, result, position: request.position } },
      result ? 'confirm-result' : 'approve-plan', body)
    const second = fresh.joint.mandate(book.mine, identity, request)
    check(equal(second, proof), 'changed-evidence')
    return Buffer.from(await sign(keys, 'dpp-1color@1', domain, key, ...parts)).toString('hex')
  })
}

async function associate({ role, change }) {
  const view = await read()
  check(view.joint.associate, 'wrong-assembly')
  control(view)
  await view.joint.associate(change, role)
  const slot = 'association ' + change.event.eventID
  return store.decide(slot, digest({ role, change }), async () => {
    const fresh = await approve({ ...view, decision: { role, change } }, 'associate', view.last.body)
    await fresh.joint.associate(change, role)
    const signed = await sign(keys, 'dpp-1color@1', 'component-' + role, 'association ' + digest(change), encode(change))
    return Buffer.from(signed).toString('hex')
  })
}

async function authoriseLinked(request) {
  const view = await read()
  const body = linkedBody(view, request)
  check(body.actor === identity, 'unauthorised-actor')
  if (view.last) control(view)
  else await own(first, identity, body.destinationScript, 'ISSUE')
  const fresh = await approve(view, 'authorise-linked', body)
  check(equal(body, linkedBody(fresh, request)), 'changed-evidence')
  const slot = 'actor ' + (body.previous ?? view.trust.funding.outpoint)
  const hex = await store.decide(slot, digest(body), async () => Buffer.from(await actor(keys, body)).toString('hex'))
  return { body, actorSignature: Uint8Array.from(bytes(hex)) }
}

// The issue has a single ordinary payment input and no coloured predecessor.
// The wallet persists its complete packet before returning it to the caller.
async function issue(record) {
  check(!trust && book && record.body.op === 'ISSUE', 'already-enrolled')
  const view = await read()
  const body = record.body
  await inspect(view, record)
  await own(first, identity, body.destinationScript, 'ISSUE')
  const tx = assemble(record)
  const coins = await fundDraft(tx, view, keys, deposit, chain, body)
  const unsigned = tx.toHex()
  const { layout } = await review(view, unsigned)
  const packet = await store.issue(view.trust.funding.outpoint, async () => {
    const fresh = await approve(view, 'fund-issue', body, layout)
    check(equal((await review(fresh, unsigned)).layout, layout), 'review-changed')
    const signed = Transaction.fromHex(unsigned)
    await signPayments(signed, coins, keys, 0)
    const pin = { ...view.trust, assetId: signed.id('hex') + '_0' }
    const replay = await readBranch({ trust: pin, transactions: [signed.toHex()], relationship: book.relationship }, rules)
    check(replay.continuity === 'verified' && unsignedHex(signed) === unsigned, 'invalid-wallet-result')
    return Buffer.from(signed.toAtomicBEEF()).toString('hex')
  })
  offer = { body, unsigned, accepted: true }
  custody = first
  return packet
}

async function run({ op, data }) {
  if (op === 'identity') return identity

  if (op === 'portfolio') {
    check(!book && !trust, 'already-enrolled')
    const selected = selectRules(data.edition)
    book = portfolio(data, selected, identity, store, validateAssociation)
    first = data.first
    deposit = data.deposit
    rules = selected
    return true
  }
  if (op === 'acceptIssue') {
    check(!book, 'already-enrolled')
    return acceptIssue(data)
  }
  if (op === 'configure') {
    const version = supported(data.declaration)
    const selected = selectRules(data.edition)
    check(data.declaration.profile === selected.profile && data.declaration.profileDigest === selected.bindingDigest,
      'untrusted-edition')
    const { nextHolder, destinations, assetId, issuer, publisher, initialHolder } = data.trust
    check((selected.profile !== 'example-rice-lot@2' || book) && (!book || book.mine === data.trust.passportId &&
      selected.bindingDigest === rules.bindingDigest && !data.publicOnly && !data.delegateOnly), 'wrong-portfolio')
    check(!trust && (issuer !== identity || book) && publisher !== identity && nextHolder !== identity &&
      (data.publicOnly === true || initialHolder?.controller === identity || initialHolder?.custodian === identity || destinations[identity] ||
        data.delegateOnly && version >= 6 && data.trust.delegation),
    'wrong-account')
    check((version !== 5 || initialHolder?.custodian) && (!initialHolder || version >= 4 &&
      initialHolder.controller !== issuer && data.confirmation), 'unsupported-requirements')
    if (offer) check(equal(offer.body, data.declaration), 'wrong-deployment')
    if (!book && store.snapshot()) throw new Error('wrong-portfolio')
    if (nextHolder) {
      check(data.recipient && await lock(keys, data.recipient, nextHolder, false) === destinations[nextHolder] &&
        data.recipient.assetId === assetId && data.recipient.senderIdentityKey === identity, 'wrong-recipient')
    }
    if (data.retained) await own(data.retained, data.retained.senderIdentityKey, destinations[identity], assetId)
    const saved = store.saved()
    check(!data.roles || data.publicOnly === true && !data.delegateOnly && !book &&
      version === 8 && data.trust.subject.startsWith('item:'), 'invalid-evidence-roles')
    enrolEvidence(data.roles, identity, data.trust)
    check(!saved || saved.evidenceRoles === (data.roles ? digest(data.roles) : undefined), 'changed-evidence-roles')
    const pin = digest(data.declaration)
    check(!saved || saved.identity === identity && saved.assetId === assetId &&
      (!saved.declaration || saved.declaration === pin), 'wrong-installation')
    rules = selected
    roles = data.roles
    trust = data.trust
    declaration = data.declaration
    confirmation = data.confirmation
    recipient = data.recipient
    retained = data.retained
    payments = data.payments
    delegateOnly = data.delegateOnly === true
    publicOnly = data.publicOnly === true
    statuses = saved?.statuses ?? {}
    prefix = saved?.prefix ?? []
    conflict = saved?.conflict
    now = saved?.now
    return true
  }
  if (op === 'paymentLock') {
    check(!trust && data.sender === 'self', 'bad-selector')
    return (await paymentLock(keys, data)).toHex()
  }
  if (op === 'destination') {
    check(!trust && data.custody.senderIdentityKey === identity, 'bad-selector')
    return lock(keys, data.custody, data.to, false)
  }
  if (op === 'observe') {
    check((trust || book) && time(data.now) && (!now || data.now >= now) && data.sites.length <= 2, 'wrong-clock')
    now = data.now
    sites = data.sites
    chain.roots = data.roots
    inventory = data.inventory
    // Observe the current authority separately from the historical pin.
    // A policy change blocks a new recovery without rewriting past decisions.
    currentAuthority = data.recoveryAuthority
    jointData = data.joint
    if (trust?.delegation) await observeMandates(data)
    if (trust) checkpoint()
    return true
  }
  if (op === 'status') return store.status()
  if (book) {
    if (op === 'associate') return associate(data)
    if (op === 'endorse') return endorse(data)
    if (op === 'linked') return authoriseLinked(data)
    if (op === 'issue') return issue(data)
    if (op === 'joint') return (await read()).joint.report
  }
  if (op === 'view') {
    const { last, history, continuity, joint } = await read()
    return { history, continuity: joint?.local.work ? 'incomplete' : continuity, point: last.recordId,
      current: !publicOnly && !joint?.local.work && last.body.units === 1 &&
      spendingKey(last.body) === identity && !store.status().spent &&
      store.status().point === last.recordId.replace(':', '.') }
  }
  if (['inspect-item', 'inspection', 'export-copy', 'grant-copy'].includes(op)) {
    return attestation(evidenceContext(), op, data)
  }
  if (op === 'archive') return recoverCopy(evidenceContext(), data, true)
  if (op === 'present-copy') {
    check(data.decryption, 'wrong-decryption-request')
    return recoverCopy(evidenceContext(), data.copy, true, data.decryption)
  }
  check(!publicOnly, 'public-view-only')
  if (op === 'bootstrap') {
    check(!prefix.length && !store.status().stored, 'already-enrolled')
    const v = await read(data)
    check(v.history.length === 1 && v.last.body.custodian === trust.initialHolder?.custodian, 'wrong-origin')
    receipts = data
    return v.last.recordId
  }
  if (op === 'sync') {
    const view = await read(data)
    receipts = data
    return view.last.recordId
  }
  if (op === 'correct') {
    check(delegateOnly, 'not-delegate')
    const view = await read()
    const body = await correction(view, data)
    const fresh = await approve(view, 'authorise-correction', body)
    check(equal(body, await correction(fresh, data)), 'review-changed')
    return { body, actorSignature: await actor(keys, body) }
  }
  check(!delegateOnly, 'delegate-cannot-spend')
  if (op === 'instruct') {
    const v = await read()
    check(!v.joint?.local.work, 'pending-closure')
    if (!v.last.body.custodian && !(data.operation === 'release' && v.last.body.controller !== identity)) control(v)
    const body = await proposal(v, data)
    await approve(v, 'authorise-' + data.operation, body)
    const actorSignature = await actor(keys, body)
    offer = { request: data, actorSignature, body }
    return { body, actorSignature }
  }
  if (op === 'accept') return acceptTransfer(data)
  if (op === 'receive') return receive(data, false)
  if (op === 'restore') return receive(data, true)
  if (op === 'evidence') return recoverCopy(evidenceContext(), data, false)
  if (op === 'prepare') return build(await read(), data)
  if (op === 'build') {
    check(offer?.request, 'no-instruction')
    const signatures = offer.body.recoveryAuthority ? data : { publisherSignature: data }
    return build(await read(), { ...signatures, body: offer.body, actorSignature: offer.actorSignature })
  }
  if (op === 'send') return spend(data.unsigned, data.acceptance)
  if (op === 'retry') return store.retry(data)
  throw new Error('unknown-operation')
}

async function listen() {
  const task = await new Promise(resolve => parentPort.once('message', resolve))
  try { parentPort.postMessage({ result: await run(task) }) }
  catch (error) { parentPort.postMessage({ error: error.message, code: error.name }) }
  setImmediate(listen)
}
listen()
