// Wallet-side trial for one General unit. The export cannot nominate the
// trusted origin, profile, services, signing identity or approval policy.
import { Transaction, Utils, type ChainTracker, type LookupAnswer, type WalletInterface } from '@bsv/sdk'
import { assetBasket, colorProtocolID, ISSUE, type ColorOverlayProvider, type Custody } from '@bsv/color-permission-module'
import { EntityProvenTx, type StorageIdb, type WalletArgs } from '@bsv/wallet-toolbox-client'
import { canonicalJson } from '../../../dpp-protocol/src/canonicalJson.js'
import { check, PROTOCOL, spendingIdentity, type Acceptance } from '../../../dpp-protocol/experimental/oneColor/record.js'
import { current, observe, type Observation, type Policy } from '../../../dpp-protocol/experimental/oneColor/publication.js'
import type { Expectations } from '../../../dpp-protocol/experimental/oneColor/reader.js'
import type { WalletEvidence, WalletHost } from '../../../dpp-protocol/experimental/oneColor/walletReview.js'
import { MAX_LOOKUP_RESULTS } from '../../src/lsDpp.js'
import { readRoute } from './verify.js'
import type { PublisherCheckpoint, PublisherRecovery } from './authority.js'
import type { BackupRecovery, Selection } from './freshness.js'

export type HolderCopy = {
  recordId: string
  custody: Custody
  acceptances: ReadonlyMap<string, Acceptance>
  checkpoint?: PublisherCheckpoint
}

// Keep the original remittance and the signed decisions. Include no wallet
// database, signing key, permission grant, document or provider response.
function serialise({ recordId, custody, acceptances, checkpoint }: HolderCopy) {
  const { assetId, derivationPrefix, derivationSuffix, senderIdentityKey } = custody
  check(typeof recordId === 'string' && /^[0-9a-f]{64}:(0|1)$/.test(recordId) &&
    typeof senderIdentityKey === 'string' && /^(02|03)[0-9a-f]{64}$/.test(senderIdentityKey), 'invalid-copy')
  colorProtocolID(assetId, derivationPrefix, derivationSuffix)
  check(acceptances.size <= MAX_LOOKUP_RESULTS, 'too-many-receipts')
  const receipts = [...acceptances].map(([id, { decision, signature }]) => {
    check(typeof id === 'string' && /^[a-z0-9-]{1,64}$/.test(id), 'invalid-copy')
    const { slot, decision: choice, decisionAt, evidenceDigest } = decision
    return [id, { decision: { slot, decision: choice, decisionAt, evidenceDigest }, signature }]
  })
  const common = { recordId, custody: { assetId, derivationPrefix, derivationSuffix, senderIdentityKey }, receipts }
  if (checkpoint === undefined) return canonicalJson({ version: 1, ...common })
  return canonicalJson({ version: 2, ...common, checkpoint: checkedCheckpoint(checkpoint) })
}

export function checkedCheckpoint(checkpoint: PublisherCheckpoint) {
  check(checkpoint && typeof checkpoint === 'object', 'invalid-checkpoint')
  const { versions, head, records, observations, disputed } = checkpoint
  check(Number.isSafeInteger(versions) && versions > 0 &&
    Number.isSafeInteger(records) && records > 0 && records <= MAX_LOOKUP_RESULTS &&
    typeof head === 'string' && /^[a-f0-9]{64}$/.test(head) &&
    typeof observations === 'string' && /^[a-f0-9]{64}$/.test(observations) &&
    typeof disputed === 'boolean', 'invalid-checkpoint')
  return { versions, head, records, observations, disputed }
}

const protection = (asset: string) => ({
  protocolID: PROTOCOL, keyID: 'holder recovery ' + asset, counterparty: 'self' as const,
})

export async function sealCopy(wallet: Pick<WalletInterface, 'encrypt'>, asset: string, copy: HolderCopy) {
  const plaintext = Utils.toArray(serialise(copy), 'utf8')
  const { ciphertext } = await wallet.encrypt({ ...protection(asset), plaintext })
  check(ciphertext.length <= 512 * 1024, 'oversized-copy')
  return new Uint8Array(ciphertext)
}

export async function openCopy(
  wallet: Pick<WalletInterface, 'decrypt'>, asset: string, bytes: Uint8Array,
): Promise<HolderCopy> {
  check(bytes.length > 0 && bytes.length <= 512 * 1024, 'invalid-copy')
  const { plaintext } = await wallet.decrypt({ ...protection(asset), ciphertext: Array.from(bytes) })
  const json = Utils.toUTF8(plaintext)
  const { recordId, custody, receipts, checkpoint } = JSON.parse(json)
  check(Array.isArray(receipts) && receipts.length <= MAX_LOOKUP_RESULTS, 'invalid-copy')
  const copy: HolderCopy = { recordId, custody, acceptances: new Map(receipts),
    ...(checkpoint !== undefined && { checkpoint }) }
  // Includes the version check. No duplicate IDs, extra fields or coercion.
  check(serialise(copy) === json, 'invalid-copy')
  return copy
}

export type RecoverySource = {
  trust: Expectations
  authority?: PublisherRecovery
  backups?: BackupRecovery
  requirePublisherCheckpoint?: boolean
  headers: ChainTracker
  provider: Pick<ColorOverlayProvider, 'admission' | 'spendability'>
  lookup(): Promise<LookupAnswer>
  // Deployment and external fee coins can be outside the DPP topic.
  // Resolve the exact parent with its proof for wallet import.
  funding?: (txid: string) => Promise<number[]>
  policy: Policy
  previous?: Observation
  now(): string
}

/** A is offline. Query B anew before and after the wallet prompt. The last
 * known disagreement belongs to the host and must survive any retry. */
export async function inspectRecovery(copy: HolderCopy, source: RecoverySource, selected?: Selection) {
  const { headers, provider, policy } = source
  check(!source.backups || (selected?.copy === copy && selected.backups === source.backups), 'unchecked-backup')
  check(!source.requirePublisherCheckpoint || copy.checkpoint, 'missing-publisher-checkpoint')
  check(!copy.checkpoint || source.authority, 'missing-publisher-verifier')
  const at = source.now()
  const answer = await source.lookup()
  check(answer.type === 'output-list', 'missing-history')
  const trust = source.authority
    ? { ...source.trust, publisher: (await source.authority.recover(answer, headers, selected ?? copy.checkpoint)).publisher }
    : source.trust
  const route = await readRoute(answer, trust, headers, provider, copy.acceptances)
  const { history, report, passport, spendable, included } = route
  const last = report.history.at(-1)!
  check(last.body.op !== 'RETIRE', 'retired')
  check(copy.recordId === passport, 'superseded-copy')
  check(report.continuity === 'verified', 'incomplete-acceptance')
  check(report.checks.filter(s => s.acceptance === 'verified').length === copy.acceptances.size, 'extra-acceptance')
  check(copy.custody.assetId === (last.body.op === 'ISSUE' ? ISSUE : trust.assetId), 'wrong-selector')
  check(route.currentUnit, 'unit-unavailable')
  const observation = observe(source.previous, { a: 'offline', b: { at, passport, spendable } },
    passport, source.now(), policy)
  check(current(observation, source.now(), policy), 'reconciliation-required')
  // Restoring a historical output without making a new network submission
  // needs its own proof in this toolbox trial. This is not a transfer rule.
  check(included.includes(passport), 'missing-inclusion')
  const evidence: WalletEvidence = {
    trust, history: history.slice(0, -1), acceptances: copy.acceptances, restoreRecordId: passport,
  }
  return { evidence, history, last, answer }
}

/** Rebuild the signing input from verified bytes. A normally encoded proof
 * of the latest record stops before the parent that the wallet must inspect. */
export async function prepareReceipt(view: Awaited<ReturnType<typeof inspectRecovery>>, source: RecoverySource) {
  const { history, answer, last } = view
  const tx = Transaction.fromHex(history.at(-1)!)
  const predecessors = new Map(history.slice(0, -1).map((raw, index) => [Transaction.fromHex(raw).id('hex'), index]))
  for (const [index, input] of tx.inputs.entries()) {
    const id = input.sourceTXID!
    const position = predecessors.get(id)
    const record = position === undefined ? undefined : answer.outputs[position]
    const parent = record
      ? Transaction.fromBEEF(record.beef, id)
      : source.funding && Transaction.fromAtomicBEEF(await source.funding(id))
    check(parent && parent.id('hex') === id && parent.outputs[input.sourceOutputIndex] &&
      (position === undefined || parent.toHex() === history[position]), 'missing-source')
    if (index === 0 && history.length > 1) {
      check(position === history.length - 2 && record?.outputIndex === input.sourceOutputIndex, 'missing-source')
    }
    input.sourceTransaction = parent
  }
  check(last.recordId === tx.id('hex') + ':' + last.body.outputIndex && await tx.verify(source.headers),
    'unverified-receipt')
  return tx
}

/** Submit only the ordinary BRC-207 receipt. The wallet checks its own
 * derived key, exact outpoint and holder approval through the DPP handler. */
export function receiveUnit(
  client: Pick<WalletInterface, 'internalizeAction'>, assetId: string, tx: Transaction,
  outputIndex: number, custody: Custody,
) {
  return client.internalizeAction({
    tx: tx.toAtomicBEEF(), description: 'Receive a passport',
    outputs: [{
      outputIndex, protocol: 'basket insertion', insertionRemittance: {
        basket: assetBasket(assetId, 'value'), customInstructions: JSON.stringify({ version: 1, ...custody }),
      },
    }],
  })
}
/** Trusted Wallet Toolbox integration only. Register inclusion with the
 * wallet's own services before giving it a receipt containing the source.
 * No ownership, balance or permission is inserted by this step. */
export async function cacheProof(
  tx: Transaction, db: Pick<StorageIdb, 'findOrInsertProvenTx'>, services: NonNullable<WalletArgs['services']>,
) {
  const txid = tx.id('hex')
  const { proven } = await EntityProvenTx.fromTxid(txid, services, tx.toBinary())
  check(proven && tx.merklePath && proven.height === tx.merklePath.blockHeight &&
    proven.merkleRoot === tx.merklePath.computeRoot(txid), 'invalid-wallet-proof')
  const saved = await db.findOrInsertProvenTx(proven.toApi())
  check(saved.proven.txid === txid && saved.proven.blockHash === proven.blockHash, 'proof-conflict')
}

type LocalWallet = Pick<WalletInterface, 'getPublicKey' | 'getNetwork' | 'decrypt' | 'createHmac' | 'listOutputs'>

/** Only the trusted wallet host may start an import. The app-facing
 * internalizeAction call carries the standard remittance and no restore flag.
 * An installed host must forbid outbound submissions on this path. */
export function recoveryHost(
  host: WalletHost, wallet: LocalWallet, rememberProof: (tx: Transaction) => Promise<void>,
) {
  let busy = false
  const policies = new Map<string, { backups: BackupRecovery, authority: PublisherRecovery }>()
  let reviewing: (() => Promise<WalletEvidence>) | undefined
  const reviewer: WalletHost = {
    profile: host.profile,
    getNetwork: args => wallet.getNetwork(args),
    now: () => host.now(),
    confirm: review => host.confirm(review),
    discloseBalance: async (app, asset) => await host.discloseBalance?.(app, asset) === true,
    async evidence(request) {
      const normal = await host.evidence(request)
      return normal && reviewing ? reviewing() : normal
    },
  }

  async function restore(
    client: Pick<WalletInterface, 'internalizeAction'>, bytes: Uint8Array, source: RecoverySource,
  ) {
    check(!busy, 'restore-in-progress')
    busy = true
    try {
      const { assetId } = source.trust
      const inventory = () => wallet.listOutputs({ basket: assetBasket(assetId, 'value') })
      check((await wallet.getNetwork({})).network === 'testnet', 'wrong-network')
      check((await inventory()).totalOutputs === 0, 'wallet-not-empty')
      const { publicKey } = await wallet.getPublicKey({ identityKey: true })
      const { authority, backups } = source
      // A retry cannot drop the requirement or discard a verifier that
      // has already observed a disagreement for this deployment.
      const known = policies.get(assetId)
      check(!known || (known.backups.samePolicy(backups) && known.authority === authority), 'backup-policy-changed')
      if (backups) {
        check(authority, 'missing-publisher-verifier')
        authority.requireIndependent(backups.signers, publicKey)
        policies.set(assetId, { backups, authority })
      }
      const selected = await backups?.select(wallet, source.trust, bytes)
      const copy = selected?.copy ?? await openCopy(wallet, assetId, bytes)
      const view = await inspectRecovery(copy, source, selected)
      check(spendingIdentity(view.last.body) === publicKey, 'wrong-wallet')
      const tx = await prepareReceipt(view, source)
      const output = view.answer.outputs.at(-1)!
      await rememberProof(Transaction.fromBEEF(output.beef, output.txid))
      reviewing = async () => (await inspectRecovery(copy, source, selected)).evidence
      const result = await receiveUnit(client, assetId, tx, output.outputIndex, copy.custody)
      check(result.accepted, 'receipt-rejected')
      const { outputs } = await inventory()
      check(outputs.length === 1 && outputs[0].spendable && outputs[0].outpoint === copy.recordId.replace(':', '.'),
        'missing-wallet-output')
      const evidence: WalletEvidence = {
        trust: view.evidence.trust, history: view.history, acceptances: copy.acceptances,
        ...(authority && { publisherForApproval: async () => {
          await selected?.confirm()
          return authority.forApproval()
        } }),
      }
      return { history: view.history, last: view.last, copy, tx, evidence, backup: selected?.report }
    } finally {
      reviewing = undefined
      busy = false
    }
  }
  return { reviewer, restore }
}
