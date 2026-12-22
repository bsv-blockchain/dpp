import { afterEach, expect, it } from 'vitest'
import { P2PKH, PrivateKey, PublicKey, Transaction, Utils } from '@bsv/sdk'
import { COLOR_KEY_ID, colorProtocolID, type Custody } from '@bsv/color-permission-module'
import { action, journey } from '../../../dpp-protocol/test/oneColor/walletJourney.js'
import { directDeployment } from '../../../dpp-protocol/test/oneColor/direct.js'
import { custodian, managedDeployment } from '../../../dpp-protocol/test/oneColor/managed.js'
import { exceptionalFlow, incoming } from '../../../dpp-protocol/test/oneColor/exceptionalTransfer.js'
import { local, web } from '../../../dpp-protocol/test/oneColor/walletHarness.js'
import {
  identity, issuer, makeDisclosure, publisher, receiver, recordScript, sign,
} from '../../../dpp-protocol/test/oneColor/bicycle.js'
import { at, witness } from '../../../dpp-protocol/test/oneColor/appointments.js'
import { selectPublisher, type PublisherMandate } from '../../../dpp-protocol/experimental/oneColor/publishers.js'
import {
  actorProof, digest, PROTOCOL, publisherProof, supportsFindings, verifies, type Body,
} from '../../../dpp-protocol/experimental/oneColor/record.js'
import { acceptOffer } from '../../../dpp-protocol/experimental/oneColor/walletReview.js'
import {
  sealCopy, receiveUnit, type RecoverySource,
} from '../../experimental/oneColor/recovery.js'
import { readRoute } from '../../experimental/oneColor/verify.js'
import type { PublisherRecovery } from '../../experimental/oneColor/authority.js'
import { Headers, operator, type Operator } from './operators.js'
import { units } from './units.js'
import { install, type Installation } from './toolbox.js'

export const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

export function service(key: PrivateKey) {
  return {
    identity: identity(key),
    async countersign(body: Body, actorSignature: Uint8Array) {
      expect(body.publisher).toBe(identity(key))
      expect(verifies(body.actor, actorProof(body), actorSignature)).toBe(true)
      return sign(key, publisherProof(body, actorSignature))
    },
  }
}

type Scenario = {
  asset: string
  source: RecoverySource
  b: Operator
  provider: ReturnType<typeof units>
  headers: Headers
  packet: Uint8Array
  disclosure: Awaited<ReturnType<typeof makeDisclosure>>
  trust: RecoverySource['trust']
  online: ReturnType<typeof service>[]
  retain?: Retain
}

type Retain = (trust: RecoverySource['trust'], recordId: string) => Promise<void>

// The generating wallets and the original application are out of scope by
// the time this returns. The replacement receives no live wallet objects.
export async function shutdown(
  kind: 'issue' | 'direct' | 'in-care' | 'exit' | 'transfer' | 'recovery' | 'no-export' = 'transfer',
  policy?: PublisherMandate, retain?: Retain,
): Promise<Scenario> {
  const headers = new Headers()
  const managed = kind === 'in-care' || kind === 'exit'
  const atIssue = kind === 'issue' || kind === 'direct' || kind === 'in-care'
  const serial = managed ? '009' : kind === 'direct' ? '008' : kind === 'recovery' ? '011' : '004'
  const disclosure = await makeDisclosure('https://passports.example/bikes/' + serial)
  const commitment = digest(Utils.toArray(disclosure.ciphertext, 'hex'))
  const care = managed ? await managedDeployment(web, commitment) : undefined
  const recovery = kind === 'recovery' ? await exceptionalFlow(web, 'review', commitment) : undefined
  const f = care ?? recovery ?? (kind === 'direct' ? await directDeployment(web, commitment) : await journey(web, undefined, commitment))
  const trust: RecoverySource['trust'] = structuredClone(f.pins)
  if (policy) trust.publisher = policy
  const asset = trust.assetId
  const primaryTrust = structuredClone(trust)
  const a = await operator(primaryTrust, headers)
  const b = await operator(trust, headers)
  cleanup.push(b.close)
  const primary = units(asset, headers)
  const provider = units(asset, headers)
  const funding = f.tx.inputs[0].sourceTransaction!
  headers.include(funding, 899_999)
  // Export through a serialisation boundary, with the guarded funding
  // transaction available separately to the first holder.
  const fundingCopy = atIssue ? funding.toAtomicBEEF() : undefined
  let target = f.tx
  let custody = f.first.custody
  if (recovery) {
    const offer = await recovery.prepareRecovery()
    await offer.accept()
    target = await offer.release()
    custody = recovery.destination.custody
  } else if (!atIssue && 'transferOffer' in f) {
    const offer = await (await f.transferOffer()).create()
    await offer.accept()
    target = await offer.release()
    custody = f.next.custody
  }
  if (!atIssue && care) {
    const offer = await care.exit()
    await offer.accept()
    await offer.commit()
    target = care.provider.current
    custody = care.personal.custody
  }
  const key = kind === 'issue' ? issuer : kind === 'in-care' ? custodian : recovery ? incoming : receiver
  const original = await install(key, f.pins, primary, headers, at(recovery ? 14 : 10), web)
  let packet: Uint8Array
  try {
    // Keep the wallet receipt with its input. Give the overlays only
    // ordinary proof-terminated public BEEF.
    const receipt = Transaction.fromAtomicBEEF(target.toAtomicBEEF())
    const chain = atIssue ? [f.tx] : recovery
      ? [f.tx, ...recovery.history.slice(1, -1).map(hex => Transaction.fromHex(hex)), target]
      : [f.tx, target]
    for (const [i, tx] of chain.entries()) {
      if (policy && typeof primaryTrust.publisher !== 'string') {
        const id = tx.id('hex') + ':0'
        witness(policy, id, at(9 + i, '07'))
        witness(primaryTrust.publisher, id, at(9 + i, '07'))
        await retain?.(primaryTrust, id)
      }
      headers.include(tx, 900_000 + i)
      expect(await a.submit(tx)).toBe('tm_dpp=admitted')
    }
    await primary.replay(await a.lookup())
    await b.pull(a)
    await provider.replay(await b.lookup())
    original.host.facts = {
      trust: f.pins, history: chain.slice(0, -1).map(tx => tx.toHex()), acceptances: f.receipts,
    }
    await original.rememberProof(target)
    await receiveUnit(original.client, asset, receipt, 0, custody)
    const [held] = (await original.inventory()).outputs
    expect(held.spendable).toBe(true)
    packet = kind === 'no-export' ? new Uint8Array() : await sealCopy(original.wallet, asset, {
      recordId: held.outpoint.replace('.', ':'), custody, acceptances: f.receipts,
    })
    expect(original.submissions()).toBe(0)
  } finally {
    f.host.available = f.recipientHost.available = false
    if (care) care.controllerHost.available = false
    if (recovery) recovery.incomingHost.available = false
    await original.close()
    await a.close()
  }
  await expect(a.lookup()).rejects.toThrow()
  const source: RecoverySource = {
    trust, headers, provider, lookup: () => b.lookup(), now: () => at(recovery ? 15 : 11), policy: { required: 1, maxAgeMs: 60_000 },
    funding: fundingCopy && (async () => [...fundingCopy]),
  }
  // With a mandate the original publisher is offline. Only explicitly
  // supplied services can be reached, even if the old key remains eligible.
  const online = policy ? [] : [service(publisher)]
  return { asset, source, b, provider, headers, packet, disclosure: structuredClone(disclosure), trust, online, retain }
}

export async function clean(f: Scenario, key = receiver): Promise<Installation> {
  const replacement = await install(key, f.trust, f.provider, f.headers, f.source.now())
  cleanup.push(replacement.close)
  expect((await replacement.inventory()).totalOutputs).toBe(0)
  return replacement
}

// Construct a new action from the recovered view, with an independently
// available test publisher. The controller signs through its restored wallet.
export async function propose(
  f: Scenario, owner: Installation, hour: number, custody: Custody, recipient?: Installation,
  recipientVerifier?: () => PublisherRecovery,
) {
  const { facts } = owner.host
  const answer = await f.b.lookup()
  const route = await readRoute(answer, facts.trust, f.headers, f.provider, facts.acceptances)
  expect(route.currentUnit).toBe(true)
  expect(route.report.continuity).toBe('verified')
  expect(route.history).toEqual(facts.history)
  const prior = route.report.history.at(-1)!
  const policy = await facts.publisherForApproval?.() ?? facts.trust.publisher
  const selected = selectPublisher(policy, f.online.map(s => s.identity), at(hour, '00'))
  const signer = f.online.find(s => s.identity === selected)!
  const { publicKey: actor } = await owner.wallet.getPublicKey({ identityKey: true })
  let controller = actor
  let destinationScript = facts.trust.destinations[controller]
  if (recipient) {
    controller = (await recipient.wallet.getPublicKey({ identityKey: true })).publicKey
    const { publicKey } = await owner.wallet.getPublicKey({
      protocolID: colorProtocolID(f.asset, custody.derivationPrefix, custody.derivationSuffix),
      keyID: COLOR_KEY_ID, counterparty: controller,
    })
    destinationScript = new P2PKH().lock(PublicKey.fromString(publicKey).toHash()).toHex()
    // The destination has been agreed with the recipient outside the copy.
    f.trust.destinations = { ...f.trust.destinations, [controller]: destinationScript }
    facts.trust.destinations = { ...facts.trust.destinations, [controller]: destinationScript }
  }
  const body: Body = {
    ...prior.body, actor, controller, publisher: selected, assetId: f.asset, destinationScript,
    previous: prior.recordId, previousDigest: prior.recordDigest,
    requestId: 'restored-' + hour, nonce: String(hour).repeat(32),
    timestamp: at(hour, '00'), expiresAt: at(hour, '10'),
    carrierSatoshis: prior.body.carrierSatoshis - 100, feeLimitSatoshis: 100, op: recipient ? 'TRANSFER' : 'UPDATE',
    status: recipient ? 'active' : 'inactive',
  }
  delete body.grantDigest
  delete body.recoveryAuthority
  if (recipient) delete body.event
  else body.event = {
    eventFormat: 'dpp-event@1', changeReason: 'hold', ...(!supportsFindings(body.format) && { scope: 'transfer-and-retirement' }),
  }
  const { signature } = await owner.wallet.createSignature({
    ...actorProof(body), protocolID: PROTOCOL, counterparty: 'anyone',
  })
  const actorSignature = Uint8Array.from(signature)
  const publisherSignature = await signer.countersign(body, actorSignature)
  const output = recordScript({ body, actorSignature, publisherSignature })
  const tip = answer.type === 'output-list' && answer.outputs.at(-1)
  if (!tip) throw new Error('Missing public history')
  const current = Transaction.fromBEEF(tip.beef, tip.txid)
  expect(current.toHex()).toBe(route.history.at(-1))
  const { args } = action(body, [{
    satoshis: body.carrierSatoshis, lockingScript: output.toHex(), outputDescription: 'Passport record',
  }], current, recipient ? undefined : custody)
  owner.host.time = at(hour)
  const { signableTransaction } = await owner.client.createAction(args)
  if (!signableTransaction) throw new Error('Missing action')
  const receiving = recipientVerifier?.()
  if (recipient) {
    recipient.host.time = at(hour, '03')
    recipient.host.facts = {
      trust: receiving ? await receiving.recover(await f.b.lookup(), f.headers) : f.trust,
      history: route.history, acceptances: new Map(facts.acceptances),
      ...(receiving && { publisherForApproval: () => receiving.forApproval() }),
    }
    const acceptance = await acceptOffer(recipient.host, recipient.wallet, {
      requestId: body.requestId, assetId: f.asset, originator: local,
    }, Transaction.fromAtomicBEEF(signableTransaction.tx).toHex(), custody)
    facts.acceptances = new Map(facts.acceptances).set(body.requestId, acceptance)
    recipient.host.facts.acceptances = new Map(facts.acceptances)
  }
  const result = await owner.client.signAction({
    reference: signableTransaction.reference, spends: {}, options: { noSend: true },
  })
  const tx = Transaction.fromAtomicBEEF(result.tx!)
  const receipt = Transaction.fromAtomicBEEF(result.tx!)
  if (typeof f.trust.publisher !== 'string') witness(f.trust.publisher, tx.id('hex') + ':0', at(hour))
  await f.retain?.(f.trust, tx.id('hex') + ':0')
  f.headers.include(tx, 900_000 + hour)
  expect(await f.b.submit(tx)).toBe('tm_dpp=admitted')
  await f.provider.replay(await f.b.lookup())
  const controllerWallet = recipient ?? owner
  if (recipient) {
    recipient.host.time = at(hour)
    if (receiving) recipient.host.facts.trust = await receiving.recover(await f.b.lookup(), f.headers)
    await recipient.rememberProof(tx)
    await receiveUnit(recipient.client, f.asset, receipt, 0, custody)
  }
  controllerWallet.host.facts.history = [...route.history, tx.toHex()]
  return { tx, recordId: tx.id('hex') + ':0' }
}
