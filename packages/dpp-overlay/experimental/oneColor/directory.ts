/** A public index of independently enrolled assets. The index never
 * interprets one branch as proof of a complete transfer or allocation. */
import { createHash } from 'node:crypto'
import type { LookupService, Storage, TopicManager } from '@bsv/overlay'
import { Transaction } from '@bsv/sdk'
import { canonicalJson } from '../../../dpp-protocol/src/canonicalJson.js'
import { check } from '../../../dpp-protocol/oneColor/record.js'
import type { Expectations, Profile } from '../../../dpp-protocol/oneColor/reader.js'
import { DPP_SERVICE, MAX_LOOKUP_RESULTS } from '../../src/lsDpp.js'
import { normaliseGs1Key } from '../../src/gs1Key.js'
import { DPP_TOPIC } from '../../src/tmDpp.js'
import type { DppRecordStore } from '../../src/storage.js'
import { GeneralLookup, GeneralTopic } from './passport.js'
import { validPassportLookup } from './wire.js'

export type Enrolment = { trust: Expectations, profile: Profile }
export const selectors = ['passportId', 'assetId', 'genesis', 'recordId', 'subject', 'relatedPassportId', 'gs1Key', 'uid'] as const
export const fingerprint = (values: unknown) => createHash('sha256').update(canonicalJson(values)).digest('hex')

export function directory(entries: Enrolment[], storage: Storage, records: DppRecordStore) {
  check(entries.length && entries.length <= 64, 'coverage-limit')
  const assets = new Map<string, { trust: Expectations, manager: GeneralTopic, lookup: GeneralLookup }>()
  const names = new Set<string>()
  const points = new Map<string, { asset: string, peers: string[] }>()
  const preview = new Map<string, string>()
  const refusals = new Map<string, string>()
  for (const entry of entries) {
    const trust = structuredClone(entry.trust)
    const { assetId, passportId } = trust
    check(/^[a-f0-9]{64}_0$/.test(assetId) && passportId && !assets.has(assetId) && !names.has(passportId), 'bad-enrolment')
    names.add(passportId)
    const manager = new GeneralTopic(trust, storage, entry.profile, true)
    const lookup = new GeneralLookup(trust, records, (id, body) => {
      const peers = body.event?.references?.flatMap(r =>
        r.purpose === 'source' || r.purpose === 'successor' ? [r.passportId] : []) ?? []
      points.set(id, { asset: assetId, peers })
    })
    assets.set(assetId, { trust, manager, lookup })
  }

  // Route by the actual genesis or the input admitted by this topic.
  // Dry runs during graph validation have no durable lookups yet.
  function select(tx: Transaction, dry: boolean) {
    const asset = tx.id('hex') + '_0'
    if (assets.has(asset)) return asset
    const first = tx.inputs[0]
    const id = first?.sourceTXID + ':' + first?.sourceOutputIndex
    return points.get(id)?.asset ?? (dry ? preview.get(id) : undefined)
  }
  const manager: TopicManager & { refusalFor(txid: string): string | undefined } = {
    refusalFor: txid => refusals.get(txid),
    async identifyAdmissibleOutputs(beef, previous, values, mode, context) {
      const tx = Transaction.fromBEEF(beef), id = tx.id('hex')
      const dry = context?.dryRun === true
      const asset = select(tx, dry)
      const selected = asset && assets.get(asset)
      const result = selected ? await selected.manager.identifyAdmissibleOutputs(beef, previous, values, mode, context) :
        { outputsToAdmit: [], coinsToRetain: [] }
      if (result.outputsToAdmit.length === 0) {
        if (!dry) {
          refusals.set(id, selected ? selected.manager.refusalFor(id) ?? 'invalid-record' : 'outside-coverage')
          if (refusals.size > MAX_LOOKUP_RESULTS) refusals.delete(refusals.keys().next().value!)
        }
        check(!previous.length, 'invalid-successor')
      } else if (dry) {
        preview.set(id + ':' + result.outputsToAdmit[0], asset!)
        if (preview.size > MAX_LOOKUP_RESULTS) preview.delete(preview.keys().next().value!)
      } else refusals.delete(id)
      return result
    },
    async identifyNeededInputs(beef) {
      const tx = Transaction.fromBEEF(beef)
      if (assets.has(tx.id('hex') + '_0') || !tx.inputs.length) return []
      const input = tx.inputs[0]
      return [{ txid: input.sourceTXID!, outputIndex: input.sourceOutputIndex }]
    },
    async getDocumentation() { return 'Admit a public branch under its pinned origin and edition. Linked decisions remain separate.' },
    async getMetaData() { return { name: DPP_TOPIC, shortDescription: await this.getDocumentation() } },
  }
  const lookup: LookupService = {
    admissionMode: 'whole-tx', spendNotificationMode: 'none',
    async outputAdmittedByTopic(payload) {
      if (payload.topic !== DPP_TOPIC) return
      check(payload.mode === 'whole-tx', 'missing-transaction')
      const asset = select(Transaction.fromAtomicBEEF(payload.atomicBEEF), false)
      check(asset, 'outside-coverage')
      await assets.get(asset)!.lookup.outputAdmittedByTopic(payload)
    },
    async outputEvicted(txid, index) {
      if (points.delete(txid + ':' + index)) await records.delete(txid, index)
    },
    async lookup({ service, query }) {
      check(query && typeof query === 'object' && validPassportLookup({ service, query }), 'one-selector-required')
      const [[key, value]] = Object.entries(query)
      check(typeof value === 'string' && value.length && selectors.some(s => key === s), 'bad-selector')
      const matches = []
      if (key === 'uid') matches.push(...await records.findByUid(value))
      else if (key === 'gs1Key') {
        const tuple = normaliseGs1Key(value)
        check(tuple, 'bad-gs1-key')
        matches.push(...await records.findByGs1Key(tuple))
      } else if (key === 'recordId' || key === 'relatedPassportId') {
        for (const [point, info] of points) {
          if (key === 'recordId' ? point === value : info.peers.includes(value)) {
            const [txid, vout] = point.split(':')
            matches.push({ txid, outputIndex: Number(vout) })
          }
        }
      } else {
        for (const { trust } of assets.values()) {
          const selected = key === 'genesis' ? trust.assetId.replace('_', ':') :
            key === 'assetId' ? trust.assetId : key === 'subject' ? trust.subject : trust.passportId
          if (selected === value) matches.push(...await records.findByPassport(trust.passportId))
        }
      }
      check(matches.length <= MAX_LOOKUP_RESULTS, 'history-limit')
      return matches.map(({ txid, outputIndex }) => ({ txid, outputIndex }))
    },
    async getDocumentation() { return 'Public BEEF by one exact selector. Includes spent states and terminal receipts.' },
    async getMetaData() { return { name: DPP_SERVICE, shortDescription: await this.getDocumentation() } },
  }
  return { manager, lookup }
}
