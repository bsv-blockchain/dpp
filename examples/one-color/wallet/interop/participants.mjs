// The issuer devices receive BRC-29 payments from a separate fixture wallet.
// Each passport uses its own device and its own ordered chain of change.
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { P2PKH, PublicKey, Utils } from '@bsv/sdk'
import { canonicalJson } from '../../../../packages/dpp-protocol/src/canonicalJson.ts'
import { bicycle, identity, publisher, issuer, proposedSpend, senderSpend, sourceOf } from '../../../../packages/dpp-protocol/test/oneColor/bicycle.ts'
import { issueTerms } from '../../../../packages/dpp-protocol/test/oneColor/walletJourney.ts'
import { id, quantities, allocationFiles, authority } from '../../../../packages/dpp-protocol/test/oneColor/rice.ts'
import { openAllocationProfile } from '../../../../packages/dpp-protocol/oneColor/allocation.ts'
import { generalItem } from '../../../../packages/dpp-protocol/oneColor/general.ts'
import { openDevice } from './client.mjs'
import { deploy, miningFee, wallet } from './editionFixtures.mjs'
import { operators } from './operators.mjs'

export const hash = text => createHash('sha256').update(text).digest('hex')
const selector = text => Utils.toBase64([...Buffer.from(hash(text).slice(0, 32), 'hex')])
export const at = minute => new Date(Date.UTC(2026, 11, 19, 9, minute)).toISOString()

async function payment(target, name, headers, height) {
  const prefix = selector('prefix ' + name), suffix = selector('suffix ' + name)
  const { publicKey } = await wallet.getPublicKey({ protocolID: [2, '3241645161d8'],
    keyID: prefix + ' ' + suffix, counterparty: target })
  const lockingScript = new P2PKH().lock(PublicKey.fromString(publicKey).toHash())
  const { funding } = await issueTerms({ fundingSatoshis: 1500 + height - 899800 })
  const tx = proposedSpend(funding, senderSpend, [{ satoshis: 1000, lockingScript }])
  await tx.sign()
  headers.include(tx, height)
  return { coin: { prefix, suffix, sender: identity(issuer), txid: tx.id('hex'), index: 0, beef: tx.toBEEF() },
    raw: tx.toHex(), funding: sourceOf({ tx, index: 0 }) }
}

export async function participants(ctx, codes) {
  const { name, workspace, reviews, headers, devices, refuse, timeline } = ctx
  const assembly = name === 'components'
  const rice = !assembly && name !== 'replacement'
  const eventIds = assembly ? [1, 2, 3].map(i => 'https://events.example/assembly/' + i) : []
  const reader = rice && await openAllocationProfile(authority, allocationFiles())
  const profile = rice ? reader.profile : generalItem
  const edition = rice ? { pin: authority, files: Object.fromEntries(
    [...allocationFiles()].map(([k, v]) => [k.split('/').at(-1), v])) } : undefined
  const group = {}
  for (const [i, code] of codes.entries()) {
    const direct = code === 'original'
    const root = assembly || direct || code === 'A' || code === 'B'
    const subject = assembly ? 'item:CITY-01/' + code : rice ? 'lot:01:09529876000101|10:' + code : 'item:CITY-01/BIKE-12'
    const passportId = assembly ? 'https://passports.example/assembly/' + code :
      rice ? id(code) : 'https://passports.example/bikes/' + (direct ? '012' : '013')
    const dir = join(workspace, name + '-' + code)
    mkdirSync(dir, { mode: 0o700 })
    const handle = openDevice(workspace, reviews, { subject, grams: quantities[code],
      profile: profile.edition, profileDigest: profile.manifestDigest }, dir)
    devices.push(handle)
    const call = handle.call
    const owner = await call('identity')
    const first = { assetId: 'ISSUE', senderIdentityKey: owner, derivationPrefix: name, derivationSuffix: code }
    const destination = await call('destination', { custody: first, to: owner })
    const paid = await payment(owner, name + '-' + code, headers, 899800 + i)
    const acceptances = new Map()
    const original = direct && await deploy(8, call, owner, acceptances, refuse)
    const pin = direct ? original.trust : {
      passportId, subject, issuer: owner, publisher: identity(publisher), feeLimitSatoshis: 100, assetId: '',
      funding: paid.funding, ...(rice && { issueDestination: destination }),
      destinations: { [owner]: destination }, feeTerms: {},
    }
    if (direct) pin.fundingTransactions = { [paid.coin.txid]: paid.raw }
    const payments = {}
    const requestId = i => code.toLowerCase() + '-' + i
    for (let j = direct ? 1 : 0; j < 6; j++) {
      const key = requestId(j)
      const change = { sender: 'self', prefix: selector(name + ' change'), suffix: selector(key) }
      pin.feeTerms[key] = { miningFee, changeScript: await call('paymentLock', change) }
      const previous = payments[requestId(j - 1)]
      const coin = previous ? { ...previous.change, index: 1, changeFrom: requestId(j - 1) } : paid.coin
      payments[key] = { coins: [coin], change }
    }
    const product = assembly ? {
      publicJSON: canonicalJson({ ...bicycle, serialNumber: code, name: code, category: i ? 'wheel' : 'bicycle' }),
      protectedDigest: hash('example component ' + code),
    } : rice ? {
      publicJSON: canonicalJson({ id: 'https://id.example/01/09529876000101/10/' + code, gtin: '09529876000101',
        lotNumber: code, commodity: 'rice', netMassGrams: quantities[code] }),
      protectedDigest: hash('fictional rice ' + code),
    } : direct ? { publicJSON: original.body.publicJSON, protectedDigest: original.body.protectedDigest } :
      group.original.product
    const sites = operators(pin, acceptances, timeline, profile, headers, true)
    group[code] = { code, call, pin, owner, root, requestId, product, sites, first, payments, original, acceptances,
      history: [], packets: [] }
    devices.push({ close: () => sites.close() })
  }
  const all = Object.values(group)
  const entries = all.map(p => ({ pin: structuredClone({ ...p.pin, assetId: '' }), root: p.root, ...p.product }))
  for (const p of all) {
    p.setup = { eventIds, mine: p.pin.passportId, entries, edition, first: p.first, deposit: p.payments[p.requestId(0)] }
    await p.call('portfolio', p.setup)
  }
  return { all, group, profile, edition, reader, eventIds }
}
