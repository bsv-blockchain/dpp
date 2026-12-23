import { PrivateKey } from '@bsv/sdk'
import {
  appendPublisherVersion, policyDigest, policyInForceAt, policySigningPreimage, PUBLISHER_POLICY_FORMAT,
  type PublisherChange, type PublisherPolicy,
} from '../../src/publisherPolicy.js'
import type { PublisherMandate } from '../../experimental/oneColor/publishers.js'
import { identity, publisher } from './bicycle.js'

export const at = (hour: number, minute = '06') =>
  '2026-12-19T' + String(hour).padStart(2, '0') + ':' + minute + ':00.000Z'

// The policy authority is separate from both publishers and the holder.
// Only public material from this setup goes to readers and wallets.
export function appointments(standby?: string) {
  const authority = PrivateKey.fromRandom()
  const operator = 'example'
  const identityKey = identity(authority)
  const issuedAt = at(8, '00')
  const first: PublisherPolicy = {
    policyFormat: PUBLISHER_POLICY_FORMAT, policyVersion: 1, issuedAt,
    scope: { operatorProfile: 'single-operator@1', operators: [operator], topics: ['tm_dpp'] },
    publishers: [identity(publisher), ...(standby ? [standby] : [])].map(key => ({
      key, role: 'state-publisher', activeFrom: issuedAt,
    })),
    authorisation: { kind: 'genesis', signer: identityKey, suite: 'bsv-ecdsa-der', value: '' },
  }
  first.authorisation.value = authority.sign(policySigningPreimage(first)).toDER('hex') as string
  const mandate: PublisherMandate = {
    operator, identityKey, chain: [first], observed: {}, maxAgeMs: 600_000,
  }
  function rotate(change: PublisherChange, time: string) {
    mandate.chain.push(appendPublisherVersion(mandate.chain, { [operator]: identityKey }, change, authority, new Date(time)))
  }
  return { mandate, rotate }
}

// Simulate a separate trusted observer. The test clock supplies the time of
// execution, irrespective of the timestamps in the passport or block.
export function witness(mandate: PublisherMandate, recordId: string, at: string) {
  mandate.observed[recordId] = { at, digest: policyDigest(policyInForceAt(mandate.chain, at)!) }
}

export function refresh(mandate: PublisherMandate, at: string) {
  mandate.current = { at, digest: policyDigest(mandate.chain.at(-1)!) }
}
