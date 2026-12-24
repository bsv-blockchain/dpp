// The platform wallet: a BRC-100 wallet the API owns, which countersigns
// every state as publisher, funds and submits the transactions, and
// obtains their merkle proofs. Live it is
// @bsv/wallet-toolbox on a SQLite file with a root key from the environment;
// in tests it is a ProtoWallet with a fixed key and made-up funding, which
// is what makes the first run need no money.
//
// Funding needs nothing from the person paying: the wallet derives a BRC-29
// receive key for a random prefix and suffix with the "anyone" sender, hands
// out its address, and takes the payment in with internalizeAction.
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, resolve } from 'node:path'
import {
  Beef,
  LockingScript,
  MerklePath,
  P2PKH,
  PrivateKey,
  ProtoWallet,
  PublicKey,
  PushDrop,
  Random,
  Transaction,
  UnlockingScript,
  Utils,
  type ChainTracker,
  type WalletInterface,
  type WalletProtocol,
} from '@bsv/sdk'
import { OWNER_PROTOCOL_ID, type DataSigner } from '@bsv/dpp-protocol'
import { matchesRequestedOutput } from './checked-tip.js'
import type { Network } from './config.js'

export interface Tip {
  tx: Transaction
  txid: string
  outputIndex: number
  beef: number[]
}

export interface Built {
  tx: Transaction
  txid: string
  beef: number[]
  /** The wallet's reference for an unsent action, needed to abort it; an issue that needed no signature has none. */
  reference?: string
}

/**
 * The wallet side of a write: build a state's transaction unsent, send it
 * and report only the network's answer, abort an unsent one, and read a
 * mined transaction's merkle path. Its shape is the same live and in tests,
 * so everything after the build is one code path.
 */
export class ActionAlreadySeen extends Error {}

type TransactionStatuses = Awaited<ReturnType<import('@bsv/wallet-toolbox').Services['getStatusForTxids']>>

/** A status response can establish observation of this one transaction. Proof is a separate duty. */
export function observedTransaction(txid: string, answer: TransactionStatuses): boolean {
  const [result] = answer.results
  return answer.status === 'success' && answer.error == null && answer.results.length === 1 &&
    result?.txid === txid && !result.terminal && !result.inputConflict && !result.competingTxs?.length &&
    ((result.status === 'known' && result.depth === 0) ||
      (result.status === 'mined' && Number.isSafeInteger(result.depth) && (result.depth ?? 0) > 0))
}

export interface WriterAdapter {
  build(args: { lockingScript: LockingScript; tip?: Tip & { signer: PublisherWallet }; passportId: string }): Promise<Built>
  send(built: Built): Promise<'accepted' | 'refused' | 'unanswered'>
  /** Query an already signed transaction. Never submit it from this method. */
  observed(txid: string): Promise<boolean>
  discard(built: Built): Promise<void>
  merklePathFor(txid: string): Promise<MerklePath | undefined>
}

/** The slice of the platform wallet the packages call: publisher signature and public key derivation. */
export type PublisherWallet = DataSigner & {
  getPublicKey: ProtoWallet['getPublicKey']
}

export interface FundingAddress {
  address: string
  derivationPrefix: string
  derivationSuffix: string
  senderIdentityKey: string
}

export interface PlatformWallet {
  kind: 'toolbox' | 'test'
  /** The test wallet's synthetic blocks, for its in-process index only. */
  testChain?: ChainTracker
  network: Network
  identityKey: string
  publisher: PublisherWallet
  /** Signs acceptance records with createSignature under the managed record protocol: the same wallet that publishes, one derivation from its root. */
  custodian: DataSigner
  adapter: WriterAdapter
  fundingAddress(): Promise<FundingAddress>
  /** Take in a payment made to a funding address, by its transaction id, once it is on the network. */
  internalize(funding: FundingAddress, txid: string): Promise<{ satoshis: number }>
  balance(): Promise<number>
  close(): Promise<void>
}

const BRC29_PROTOCOL: WalletProtocol = [2, '3241645161d8']
/** The "anyone" key: the sender of a payment that needs no key from the payer. */
export const ANYONE_IDENTITY_KEY = new PrivateKey(1).toPublicKey().toString()

function pathContains(path: MerklePath, txid: string): boolean {
  try {
    path.computeRoot(txid)
    return true
  } catch {
    return false
  }
}

// ------------------------------------------------------------- the toolbox wallet

export interface ToolboxWalletOptions {
  network: Network
  rootKeyHex: string
  filePath: string
  wocApiKey?: string
  arcUrl?: string
}

/** The CLI starts in the project root and npm starts the development API in apps/api. Keep both on the same SQLite file. */
export function resolveWalletFile(file: string, projectRoot = resolve(import.meta.dirname, '../../..'), cwd = process.cwd()): string {
  if (isAbsolute(file) || file === ':memory:') return file
  const projectFile = resolve(projectRoot, file)
  const apiFile = resolve(projectRoot, 'apps/api', file)
  const candidates = [...new Set([projectFile, apiFile, resolve(cwd, file)])]
  const existing = candidates.filter((candidate) => lstatSync(candidate, { throwIfNoEntry: false }) != null)
  const [first] = existing
  if (first == null) return projectFile
  const wallet = realpathSync(first)
  // Symlinks resolve to one database. Hard links can have separate SQLite journal files.
  if ((first !== projectFile && first !== apiFile) || existing.some((candidate) => realpathSync(candidate) !== wallet)) {
    throw new Error(`Set an absolute WALLET_FILE to select the intended wallet database. Existing paths: ${existing.join(', ')}`)
  }
  return wallet
}

export async function openToolboxWallet(options: ToolboxWalletOptions): Promise<PlatformWallet> {
  // CommonJS, loaded once here: the toolbox carries its own copy of the SDK,
  // so its objects cross into this module as bytes and hex, never as instances.
  const toolbox = await import('@bsv/wallet-toolbox')
  const { Monitor, Services, Setup, StorageKnex, Task, Wallet, WalletStorageManager } = toolbox
  // The toolbox loads the SDK's CommonJS build; its key deriver must come from that same copy.
  const sdkCjs = createRequire(import.meta.url)('@bsv/sdk') as typeof import('@bsv/sdk')
  const chain = options.network
  const rootKey = PrivateKey.fromHex(options.rootKeyHex)
  const identityKey = rootKey.toPublicKey().toString()

  const file = resolveWalletFile(options.filePath)
  mkdirSync(dirname(file), { recursive: true })
  const knex = Setup.createSQLiteKnex(file)
  const storage = new StorageKnex({
    chain,
    knex,
    commissionSatoshis: 0,
    commissionPubKeyHex: undefined,
    feeModel: { model: 'sat/kb', value: 100 },
  })
  await storage.migrate('platform_wallet', Utils.toHex(Random(33)))
  await storage.makeAvailable()
  const manager = new WalletStorageManager(identityKey, storage)
  await manager.makeAvailable()

  const serviceOptions = Services.createDefaultOptions(chain)
  if (options.wocApiKey != null) serviceOptions.whatsOnChainApiKey = options.wocApiKey
  if (options.arcUrl != null) serviceOptions.arcUrl = options.arcUrl
  const services = new Services(serviceOptions)
  const monitor = new Monitor(Monitor.createDefaultWalletMonitorOptions(chain, manager, services))
  // Wallet sends stay under the writer's publishing gate. The monitor only follows headers and proofs.
  monitor.addTask(new Task.TaskNewHeader(monitor))
  monitor.addTask(new Task.TaskCheckForProofs(monitor))
  const keyDeriver = new sdkCjs.CachedKeyDeriver(sdkCjs.PrivateKey.fromHex(options.rootKeyHex))
  const wallet = new Wallet({ chain, keyDeriver: keyDeriver as unknown as ConstructorParameters<typeof Wallet>[0]['keyDeriver'], storage: manager, services, monitor })
  const { user } = await storage.findOrInsertUser(identityKey)
  // The monitor asks a header source for proofs once a block is a minute old and attaches them to the wallet's transactions.
  const monitoring = monitor.startTasks()

  const brc100 = wallet as unknown as WalletInterface

  const adapter: WriterAdapter = {
    async build({ lockingScript, tip, passportId }) {
      const output = {
        lockingScript: lockingScript.toHex(),
        satoshis: 1,
        outputDescription: 'dpp passport state',
        basket: 'dpp',
        customInstructions: JSON.stringify({ passportId }),
      }
      const actionOptions = { noSend: true, randomizeOutputs: false, acceptDelayedBroadcast: false }
      if (tip == null) {
        // The genesis needs no signature from this application: the wallet returns it signed, with no reference.
        const created = await brc100.createAction({ description: 'dpp issue', outputs: [output], options: actionOptions })
        if (created.tx == null || created.txid == null) {
          if (created.signableTransaction?.reference != null) await brc100.abortAction({ reference: created.signableTransaction.reference }).catch(() => undefined)
          throw new Error('the wallet did not return a signed transaction')
        }
        return { tx: Transaction.fromAtomicBEEF(created.tx), txid: created.txid, beef: Array.from(created.tx) }
      }
      // The funding wallet builds the action and adds the controller's signature to the passport input.
      const created = await brc100.createAction({
        description: 'dpp state',
        inputBEEF: tip.beef,
        inputs: [{ outpoint: `${tip.txid}.${tip.outputIndex}`, unlockingScriptLength: 73, inputDescription: 'dpp passport tip' }],
        outputs: [output],
        options: actionOptions,
      })
      const signable = created.signableTransaction
      if (signable == null) throw new Error('the wallet did not return a transaction to sign')
      try {
        const unsigned = Transaction.fromAtomicBEEF(signable.tx)
        if (!matchesRequestedOutput(unsigned, lockingScript.toHex())) throw new Error('the wallet changed the requested passport output')
        const at = unsigned.inputs.findIndex((input) => (input.sourceTXID ?? input.sourceTransaction?.id('hex')) === tip.txid && input.sourceOutputIndex === tip.outputIndex)
        if (at === -1) throw new Error('the wallet built a transaction that does not spend the tip')
        const unlockingScript = await new PushDrop(tip.signer as WalletInterface).unlock(OWNER_PROTOCOL_ID, passportId, 'self').sign(unsigned, at)
        const signed = await brc100.signAction({ reference: signable.reference, spends: { [at]: { unlockingScript: unlockingScript.toHex() } }, options: { noSend: true } })
        if (signed.tx == null || signed.txid == null) throw new Error('the wallet did not return a signed transaction')
        return { tx: Transaction.fromAtomicBEEF(signed.tx), txid: signed.txid, beef: Array.from(signed.tx), reference: signable.reference }
      } catch (cause) {
        // The action already holds the wallet's inputs: give them back before stopping.
        await brc100.abortAction({ reference: signable.reference }).catch(() => undefined)
        throw cause
      }
    },
    async send(built) {
      // Sections 4 and 5: a send-only action, reporting nothing but the network's answer.
      let result
      try {
        result = await brc100.createAction({ description: 'dpp send', options: { sendWith: [built.txid], acceptDelayedBroadcast: false } })
      } catch (cause) {
        const reviews = ((cause as { reviewActionResults?: Array<{ txid: string; status: string }> })?.reviewActionResults ?? [])
        return reviews.some((r) => r.txid === built.txid && r.status === 'invalidTx') ? 'refused' : 'unanswered'
      }
      const status = result.sendWithResults?.find((r) => r.txid === built.txid)?.status
      if (status === 'unproven') return 'accepted'
      if (status === 'failed') return 'refused'
      return 'unanswered'
    },
    async observed(txid) {
      return observedTransaction(txid, await services.getStatusForTxids([txid]))
    },
    async discard(built) {
      // An unsent action holds the wallet's inputs until it is sent or aborted; an issue without a reference is found by its txid.
      // A retry after a local abort or network rejection finds a terminal wallet row.
      const [held] = await storage.findTransactions({ partial: { userId: user.userId, txid: built.txid }, noRawTx: true })
      if (held?.status === 'failed' || held?.noSendExpiryState === 'cancelled') return
      const result = await brc100.abortAction({ reference: built.reference ?? built.txid })
      if (!result.aborted) throw new ActionAlreadySeen(`the wallet already sees ${built.txid} on the network`)
    },
    async merklePathFor(txid) {
      // The wallet attaches the proof as part of being a wallet, but can list a transaction only while its output is unspent.
      const outputs = await brc100.listOutputs({ basket: 'dpp', include: 'entire transactions', limit: 10000 })
      if (outputs.BEEF != null) {
        const beef = Beef.fromBinary(outputs.BEEF)
        const held = beef.findTxid(txid)
        const path = held?.bumpIndex == null ? held?.tx?.merklePath : beef.bumps[held.bumpIndex]
        if (path != null && pathContains(path, txid)) return path
      }
      // Once spent, ask the services directly.
      try {
        const found = await services.getMerklePath(txid)
        if (found.merklePath != null) {
          const path = MerklePath.fromHex(found.merklePath.toHex())
          if (pathContains(path, txid)) return path
        }
      } catch {
        // No proof yet, or no header source: the worker asks again later.
      }
      return undefined
    },
  }

  return {
    kind: 'toolbox',
    network: chain,
    identityKey,
    publisher: brc100 as unknown as PublisherWallet,
    custodian: brc100 as unknown as DataSigner,
    adapter,
    async fundingAddress() {
      const derivationPrefix = Utils.toBase64(Random(8))
      const derivationSuffix = Utils.toBase64(Random(8))
      const { publicKey } = await brc100.getPublicKey({ protocolID: BRC29_PROTOCOL, keyID: `${derivationPrefix} ${derivationSuffix}`, counterparty: ANYONE_IDENTITY_KEY, forSelf: true })
      return { address: PublicKey.fromString(publicKey).toAddress(chain === 'test' ? 'testnet' : 'mainnet'), derivationPrefix, derivationSuffix, senderIdentityKey: ANYONE_IDENTITY_KEY }
    },
    async internalize(funding, txid) {
      const beef = await services.getBeefForTxid(txid)
      const tx = Transaction.fromHex(Utils.toHex(beef.findTxid(txid)?.tx?.toBinary() ?? []))
      const wanted = new P2PKH().lock(funding.address).toHex()
      const outputs = tx.outputs.map((o, outputIndex) => ({ o, outputIndex })).filter(({ o }) => o.lockingScript.toHex() === wanted)
      if (outputs.length === 0) throw new Error(`${txid} pays nothing to ${funding.address}`)
      await brc100.internalizeAction({
        tx: beef.toBinaryAtomic(txid),
        outputs: outputs.map(({ outputIndex }) => ({
          outputIndex,
          protocol: 'wallet payment',
          paymentRemittance: { derivationPrefix: funding.derivationPrefix, derivationSuffix: funding.derivationSuffix, senderIdentityKey: funding.senderIdentityKey },
        })),
        description: 'Funding the platform wallet',
      })
      return { satoshis: outputs.reduce((sum, { o }) => sum + (o.satoshis ?? 0), 0) }
    },
    async balance() {
      const { outputs } = await brc100.listOutputs({ basket: 'default', limit: 10000 })
      return outputs.filter((o) => o.spendable).reduce((sum, o) => sum + o.satoshis, 0)
    },
    async close() {
      monitor.stopTasks()
      try {
        await monitoring
      } finally {
        await wallet.destroy()
      }
    },
  }
}

// ---------------------------------------------------------------- the test wallet

const ANYONE_CAN_SPEND = new LockingScript([{ op: 0x51 }])

/** A funding output with a made-up proof, standing in for coins a wallet would hold. Anyone can spend it, which is why it is never used live. */
function syntheticFunding(): Transaction {
  const tx = new Transaction()
  tx.addOutput({ satoshis: 10_000, lockingScript: ANYONE_CAN_SPEND })
  tx.merklePath = MerklePath.fromCoinbaseTxidAndHeight(tx.id('hex'), 800_000)
  return tx
}

/**
 * A wallet for tests and dry runs: fixed keys, synthetic funding, transactions
 * built here the way a wallet would fund them, and proofs checked against
 * the synthetic roots this wallet records. Nothing is sent anywhere.
 */
export function openTestWallet(rootKeyHex = '11'.repeat(32), network: Network = 'main'): PlatformWallet {
  const rootKey = PrivateKey.fromHex(rootKeyHex)
  const wallet = new ProtoWallet(rootKey)
  const identityKey = rootKey.toPublicKey().toString()
  let proofHeight = 800_001
  const proofs = new Map<string, MerklePath>()
  let funded = 10_000

  const adapter: WriterAdapter = {
    async build({ lockingScript, tip, passportId }) {
      const tx = new Transaction()
      if (tip == null) {
        tx.addInput({ sourceTransaction: syntheticFunding(), sourceOutputIndex: 0, unlockingScript: new UnlockingScript([]) })
        tx.addOutput({ satoshis: 1, lockingScript })
        tx.addOutput({ satoshis: 9_000, lockingScript: ANYONE_CAN_SPEND })
      } else {
        // The tip, then its change, the way a wallet funds the next state; the passport output stays first.
        tx.addInput({ sourceTransaction: tip.tx, sourceOutputIndex: tip.outputIndex, unlockingScript: new UnlockingScript([]) })
        tx.addInput({ sourceTransaction: tip.tx, sourceOutputIndex: 1, unlockingScript: new UnlockingScript([]) })
        tx.addOutput({ satoshis: 1, lockingScript })
        tx.addOutput({ satoshis: Math.max(1_000, (tip.tx.outputs[1]?.satoshis ?? 9_000) - 1_000), lockingScript: ANYONE_CAN_SPEND })
        tx.inputs[0].unlockingScript = await new PushDrop(tip.signer as WalletInterface).unlock(OWNER_PROTOCOL_ID, passportId, 'self').sign(tx, 0)
      }
      return { tx, txid: tx.id('hex'), beef: tx.toAtomicBEEF(), reference: tip == null ? undefined : 'test-reference' }
    },
    async send(built) {
      funded -= 200
      proofs.set(built.txid, MerklePath.fromCoinbaseTxidAndHeight(built.txid, proofHeight++))
      return 'accepted'
    },
    async observed(txid) {
      return proofs.has(txid)
    },
    async discard() {},
    async merklePathFor(txid) {
      return proofs.get(txid)
    },
  }

  return {
    kind: 'test',
    testChain: {
      currentHeight: async () => proofHeight + 100,
      isValidRootForHeight: async (root, height) =>
        (height === 800_000 && root === syntheticFunding().id('hex')) || proofs.get(root)?.blockHeight === height,
    },
    network,
    identityKey,
    publisher: wallet,
    custodian: wallet,
    adapter,
    async fundingAddress() {
      return { address: rootKey.toPublicKey().toAddress(network === 'test' ? 'testnet' : 'mainnet'), derivationPrefix: 'test', derivationSuffix: 'test', senderIdentityKey: ANYONE_IDENTITY_KEY }
    },
    async internalize() {
      funded += 10_000
      return { satoshis: 10_000 }
    },
    async balance() {
      return funded
    },
    async close() {},
  }
}
