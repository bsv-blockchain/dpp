// The holder rebuilds controller instructions from its own verified history.
// Issuer decisions and appointments arrive as signed records, never labels.
import { LockingScript, OP, P2PKH, PublicKey, Transaction, UnlockingScript, Utils } from '@bsv/sdk'
import { OneColor } from '@bsv/templates'
import { COLOR_KEY_ID, colorProtocolID } from '@bsv/color-permission-module'
import { bytes, digest, encode, envelope, equal, keys, native, outpoint, parseTransaction,
  p2pkh, requireThat as check, time, uri } from '../wire.mjs'
import { authorise, identify } from '../reader.mjs'
import { transition } from '../events.mjs'
import { canonical } from '../profiles.mjs'
import { consent, pricing } from '../funding.mjs'
import { checkLinked } from './portfolio.mjs'
import { offeredCoins } from './payments.mjs'

export const versions = [1, 2, 3, 4, 5, 6, 7, 8]
export const protocolID = [1, 'dpp 1color trial 1']

export function supported(body) {
  const version = body?.req?.[uri]?.version
  check(versions.includes(version) && body.network === 'test' && body.format === 'dpp-1color@' + version &&
    (body.profile === 'general@2' || version === 8 && ['example-rice-lot@1', 'example-rice-lot@2'].includes(body.profile)) &&
    body.profileUri === uri &&
    equal(body.req, { [uri]: { version, params: null } }), 'unsupported-requirements')
  return version
}

export async function lock(wallet, custody, counterparty, forSelf) {
  check(keys(custody, 'assetId senderIdentityKey derivationPrefix derivationSuffix'), 'wrong-remittance')
  const { assetId, derivationPrefix, derivationSuffix } = custody
  const { publicKey } = await wallet.getPublicKey({
    protocolID: colorProtocolID(assetId, derivationPrefix, derivationSuffix),
    keyID: COLOR_KEY_ID, counterparty, forSelf,
  })
  return new P2PKH().lock(PublicKey.fromString(publicKey).toHash()).toHex()
}

export async function sign(wallet, format, role, keyID, ...parts) {
  const writer = new Utils.Writer()
  for (const data of [Buffer.from(format + '/' + role), ...parts]) {
    writer.writeVarIntNum(data.length)
    writer.write([...data])
  }
  const { signature } = await wallet.createSignature({ protocolID, keyID, counterparty: 'anyone', data: writer.toArray() })
  return Uint8Array.from(signature)
}

export async function actor(wallet, body) {
  return sign(wallet, body.format, 'actor', 'actor ' + body.requestId, encode(body))
}

export async function accept(wallet, body, layout, decisionAt) {
  const { publicJSON, protectedDigest } = body
  const decision = { slot: 'recipient', decision: 'accept', decisionAt,
    evidenceDigest: digest({ publicJSON, protectedDigest }) }
  const signature = await sign(wallet, body.format, 'recipient', 'accept ' + body.requestId,
    bytes(digest(layout)), encode(decision))
  return { decision, signature: Utils.toHex([...signature]) }
}

function validAt(body, now) {
  check(time(now) && time(body.timestamp) && time(body.expiresAt) &&
    body.timestamp <= now && now < body.expiresAt, 'outside-window')
}

export function script(record) {
  const b = record.body
  if (b.op === 'RETIRE') {
    return new LockingScript().writeOpCode(OP.OP_FALSE).writeOpCode(OP.OP_RETURN)
      .writeBin([...Buffer.from(b.format + '/retirement')]).writeBin([...encode(record)])
  }
  const ext = { [uri]: record }
  const payload = encode(b.op === 'ISSUE' ? { dec: 0, req: b.req, ext } : { ext })
  return OneColor.lockRemainder(b.assetId ?? null, 1n, LockingScript.fromHex(b.destinationScript), [...payload])
}

export function assemble(record, change) {
  const b = record.body
  const tx = new Transaction()
  if (b.op !== 'ISSUE') tx.addInput({ sourceTXID: b.previous.split(':')[0], sourceOutputIndex: 0, unlockingScript: new UnlockingScript() })
  tx.addOutput({ satoshis: b.carrierSatoshis, lockingScript: script(record) })
  if (change) tx.addOutput(change)
  return tx
}

// Earlier editions pay from the carrier. Allow for the largest signatures.
// Edition 8 binds a limit here and the exact additional inputs at spending.
function price(b, prior, limit) {
  if (supported(b) === 8) {
    b.feeLimitSatoshis = limit
    b.carrierSatoshis = 1
    return
  }
  let fee = 1
  for (let attempt = 0; attempt < 4; attempt++) {
    b.feeLimitSatoshis = fee
    b.carrierSatoshis = prior.carrierSatoshis - fee
    check(b.carrierSatoshis > 0 && fee <= limit, 'fee-limit')
    const placeholder = new Uint8Array(72)
    const layout = assemble({ body: b, actorSignature: placeholder, publisherSignature: placeholder,
      ...(b.recoveryAuthority && { recoverySignature: placeholder }) })
    const measured = Math.ceil((layout.toBinary().length + 108) / 1000)
    if (measured === fee) return
    fee = measured
  }
  throw new Error('unstable-fee')
}

export async function proposal({ history, trust, identity, now, currentAuthority, rules }, request) {
  const last = history.at(-1)
  const prior = last.body
  const version = supported(prior)
  const { previous, requestId, nonce, timestamp, expiresAt, operation, target } = request
  const recovery = operation === 'recovery'
  const release = operation === 'release'
  const transfer = operation === 'transfer' || recovery
  const exit = operation === 'exit'
  const extra = release ? ' target' : recovery ? ' to holds' : transfer ? ' to' : ''
  check(keys(request, 'previous operation timestamp expiresAt requestId nonce' + extra), 'unexpected-fields')
  check(last.recordId === previous && prior.units === 1, 'not-current-controller')
  check(typeof requestId === 'string' && typeof nonce === 'string' &&
    /^[a-z0-9-]{1,64}$/.test(requestId) && /^[0-9a-f]{64}$/.test(nonce) &&
    !history.some(s => s.body.requestId === requestId || s.body.nonce === nonce), 'replayed-request')
  check(timestamp > prior.timestamp, 'bad-time')
  check(!last.findings?.length, 'open-restriction')
  if (release) {
    check(last.holds.includes(target) && history.find(s => s.recordId === target)?.body.actor === identity,
      'wrong-hold-originator')
  } else {
    check(prior.controller === identity, 'not-current-controller')
    check(transfer ? !prior.custodian && request.to && request.to === trust.nextHolder :
      operation === 'hold' || exit && prior.custodian, 'unsupported-action')
    if (recovery) {
      check(version >= 7 && last.holds.length && equal(request.holds, last.holds), 'wrong-holds')
      check(currentAuthority === trust.recoveryAuthority, 'changed-recovery-authority')
      check(trust.recoveryAuthority && ![identity, trust.nextHolder, trust.issuer, trust.publisher,
        trust.initialHolder?.custodian].includes(trust.recoveryAuthority), 'bad-recovery')
    } else if (transfer || exit) check(!last.holds.length, 'open-restriction')
  }
  const destination = transfer ? trust.nextHolder : exit ? identity : prior.custodian ?? prior.controller
  const b = { ...prior, requestId, nonce, timestamp, expiresAt, previous, previousDigest: last.recordDigest,
    assetId: trust.assetId, op: exit || transfer ? 'TRANSFER' : 'UPDATE', actor: identity,
    controller: transfer ? destination : prior.controller, destinationScript: trust.destinations[destination],
    status: operation === 'hold' || recovery || (release && last.holds.length > 1) ? 'inactive' : 'active' }
  for (const name of ['grantDigest', 'findingGrounds', 'recoveryAuthority', 'event']) delete b[name]
  if (exit) delete b.custodian
  if (recovery) b.recoveryAuthority = trust.recoveryAuthority
  if (!transfer || recovery) {
    const targets = release ? [target] : recovery ? last.holds : []
    b.event = { eventFormat: 'dpp-event@1', changeReason: exit ? 'profile:managed-exit' : operation,
      ...(operation === 'hold' && version < 3 && { scope: 'transfer-and-retirement' }),
      ...(targets.length && { references: targets.map(recordId => ({ purpose: 'target', recordId })) }) }
  }
  validAt(b, now)
  check(p2pkh(b.destinationScript), 'wrong-destination')
  price(b, prior, trust.feeLimitSatoshis)
  rules.checkRecord?.(b)
  await transition({ body: b, recordId: 'pending' }, history, version, { trust }, {})
  return b
}

// An appointment is for one field only. The delegate never gets an
// input, a wallet reservation or a means to select another destination.
export async function correction(view, request) {
  const { history, trust, identity, now, last, rules, delegationEvidence } = view
  const { previous, timestamp, expiresAt, requestId, nonce, careNote, grantDigest } = request
  const prior = last.body
  const version = supported(prior)
  check(version >= 6 && prior.units === 1 && previous === last.recordId && typeof grantDigest === 'string' &&
    /^[a-f0-9]{64}$/.test(grantDigest) && typeof careNote === 'string' &&
    keys(request, 'previous timestamp expiresAt requestId nonce careNote grantDigest'), 'wrong-scope')
  const b = { ...prior, previous, previousDigest: last.recordDigest, timestamp, expiresAt, requestId, nonce,
    assetId: trust.assetId, op: 'UPDATE', actor: identity, grantDigest,
    event: { eventFormat: 'dpp-event@1', changeReason: 'correction' },
    publicJSON: canonical({ ...JSON.parse(prior.publicJSON), careNote }),
    destinationScript: trust.destinations[prior.custodian ?? prior.controller] }
  delete b.recoveryAuthority
  delete b.findingGrounds
  validAt(b, now)
  price(b, prior, trust.feeLimitSatoshis)
  const state = { body: b, recordId: 'pending' }
  await transition(state, history, version, { trust, delegationEvidence, reviewAt: now }, {})
  identify(b, state, version, trust, rules, last, history)
  return b
}

// Check a signed record before assembling or accepting it. The pending
// delegation path validates a live grant. Only a later witness can prove
// execution of the final signed transaction.
export async function inspect(view, record) {
  const { last, history, trust, now, rules, delegationEvidence } = view
  const b = record.body
  const version = supported(b)
  validAt(b, now)
  check(!last || last.body.units && last.body.format === b.format, 'wrong-edition')
  if (view.joint) checkLinked(view, b)
  check(last || view.joint && b.op === 'ISSUE' && b.issuer === view.identity || (version >= 4 && trust.initialHolder && b.controller !== b.issuer &&
    (version !== 5 || b.custodian)), 'unsupported-issue')
  check(b.outputIndex === 0 && b.units === (b.op === 'RETIRE' ? 0 : 1) && Number.isSafeInteger(b.carrierSatoshis) &&
    (b.units ? b.carrierSatoshis > 0 && p2pkh(b.destinationScript) : b.carrierSatoshis === 0) &&
    b.feeLimitSatoshis <= trust.feeLimitSatoshis, 'wrong-output')
  if (last && b.units) {
    check(b.destinationScript !== trust.initialHolder?.destinationScript &&
      b.controller !== trust.initialHolder?.custodian, 'wrong-custody')
  }
  if (b.recoveryAuthority) {
    check(b.recoveryAuthority === view.currentAuthority, 'changed-recovery-authority')
    check(b.recoveryAuthority !== trust.initialHolder?.custodian, 'bad-recovery')
  }
  if (b.event) {
    const names = 'eventFormat changeReason' + (b.event.references?.length ? ' references' : '') +
      (version < 3 && b.event.changeReason === 'hold' ? ' scope' : '')
    check(keys(b.event, names), 'bad-event')
  }
  const state = { body: b, recordId: 'pending' }
  await authorise(record, trust)
  await transition(state, history, version, { trust, delegationEvidence, reviewAt: now,
    relationship: view.joint?.relationship }, {})
  identify(b, state, version, trust, rules, last, history)
  return state
}

export function unsignedHex(signed) {
  const inputs = signed.inputs.map(({ sourceTXID, sourceOutputIndex, sequence }) =>
    ({ sourceTXID, sourceOutputIndex, sequence, unlockingScript: new UnlockingScript() }))
  return new Transaction(signed.version, inputs, signed.outputs, signed.lockTime).toHex()
}

// The source of every amount and script is verified history or an enrolled
// wallet payment. No application description is used for the review.
export async function review(view, unsigned, offer, acceptance) {
  const tx = parseTransaction(unsigned)
  const { last, trust } = view
  const coins = offer?.coins ?? (last && supported(last.body) === 8 ? offeredCoins(view, tx) : [])
  check(tx.version === 1 && tx.lockTime === 0 && tx.inputs.length === coins.length + 1 &&
    tx.inputs.every(input => !input.unlockingScript.toHex() && input.sequence === 0xffffffff) &&
    tx.outputs.length <= 2, 'changed-offer')
  const output = tx.outputs[0]
  const record = envelope(native(output.lockingScript.toHex()))
  const body = record.body
  if (offer) {
    check(offer.unsigned === unsigned && equal(body, offer.body) &&
      equal([...record.actorSignature], [...offer.actorSignature]), 'changed-offer')
  }
  if (!offer && last && supported(body) === 8) check(body.op === 'TRANSFER' && coins.length, 'missing-fee-input')
  const pending = await inspect(view, record)
  check(output.satoshis === body.carrierSatoshis && script(record).toHex() === output.lockingScript.toHex(), 'wrong-output')
  const first = last ? { outpoint: last.recordId, satoshis: last.body.carrierSatoshis,
    lockingScript: last.body.destinationScript } : trust.funding
  const sources = [first, ...coins]
  const layout = {
    version: tx.version, lockTime: tx.lockTime,
    inputs: tx.inputs.map((input, i) => {
      const { outpoint: id, satoshis } = sources[i]
      check(outpoint(input) === id, 'wrong-source')
      return { outpoint: id, satoshis, sequence: input.sequence }
    }),
    outputs: tx.outputs.map(o => ({ satoshis: o.satoshis, lockingScript: o.lockingScript.toHex() })),
  }
  const inputSatoshis = sources.reduce((sum, c) => sum + c.satoshis, 0)
  const feeSatoshis = inputSatoshis - layout.outputs.reduce((sum, c) => sum + c.satoshis, 0)
  const draftBytes = unsigned.length / 2 + 108 * sources.length
  check(Number.isSafeInteger(feeSatoshis) && feeSatoshis >= 0, 'fee-limit')
  pricing(body, trust, { layout, draftBytes, signedBytes: draftBytes, feeSatoshis, inputSatoshis,
    returnScript: first.lockingScript }, last?.body.custodian)
  if (body.op === 'TRANSFER' && offer?.spending) {
    const step = {}
    await consent(body, { [body.requestId]: acceptance }, layout, step)
    check(step.acceptance === 'verified' && acceptance.decision.decisionAt <= view.now, 'missing-acceptance')
  }
  return { layout, body, pending }
}
