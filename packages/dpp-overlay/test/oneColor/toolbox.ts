// Local Wallet Toolbox host. Every installation has its own empty IndexedDB
// and colour module store. The only external service here is a test chain.
import 'fake-indexeddb/auto'
import { indexedDB } from 'fake-indexeddb'
import { Hash, KeyDeriver, Transaction, Utils, WalletClient, type PrivateKey } from '@bsv/sdk'
import {
  StorageIdb, Wallet, WalletPermissionsManager, WalletStorageManager, toBinaryBaseBlockHeader,
  type WalletArgs,
} from '@bsv/wallet-toolbox-client'
import { assetBasket, type ColorOverlayProvider } from '@bsv/color-permission-module'
import { passportModule } from '../../../dpp-protocol/experimental/oneColor/walletModule.js'
import { check } from '../../../dpp-protocol/experimental/oneColor/record.js'
import { TestHost, local } from '../../../dpp-protocol/test/oneColor/walletHarness.js'
import type { Expectations } from '../../../dpp-protocol/experimental/oneColor/reader.js'
import {
  cacheProof, recoveryHost, type RecoverySource,
} from '../../experimental/oneColor/recovery.js'
import type { Headers } from './operators.js'

// Never configure a live chain, monitor or broadcaster. Header roots must
// have been added independently of the packet being recovered.
type Services = NonNullable<WalletArgs['services']>
function localServices(headers: Headers) {
  const proofs = new Map<string, Transaction>()
  let submissions = 0
  const services: Pick<Services, 'getChainTracker' | 'getMerklePath' | 'getHeaderForHeight' | 'postBeef'> = {
    getChainTracker: async () => headers,
    async getHeaderForHeight(height) {
      for (const [txid, tx] of proofs) {
        if (tx.merklePath?.blockHeight !== height) continue
        const { header } = await services.getMerklePath(txid)
        if (header) return toBinaryBaseBlockHeader(header)
      }
      throw new Error('missing-test-header')
    },
    async getMerklePath(txid) {
      const merklePath = proofs.get(txid)?.merklePath
      if (!merklePath) return {}
      const base = {
        version: 1, previousHash: '00'.repeat(32), merkleRoot: merklePath.computeRoot(txid),
        time: 1797667200, bits: 0x1d00ffff, nonce: 0,
      }
      const hash = Utils.toHex(Hash.hash256(toBinaryBaseBlockHeader(base)).reverse())
      return { merklePath, header: { ...base, hash, height: merklePath.blockHeight } }
    },
    async postBeef() {
      submissions++
      throw new Error('outbound-submission-blocked')
    },
  }
  return { services: services as Services, proofs, submissions: () => submissions }
}

export async function install(
  key: PrivateKey, settings: Expectations | ((wallet: Wallet) => Promise<Expectations>),
  provider: ColorOverlayProvider, headers: Headers,
  time: string, originator = local, satoshisPerKb?: number,
) {
  const { services, proofs, submissions } = localServices(headers)
  const db = new StorageIdb({
    chain: 'test', commissionSatoshis: 0, feeModel: { model: 'sat/kb', value: satoshisPerKb ?? 45 },
    ...(satoshisPerKb !== undefined && { managedChangePolicy: { maxOutputsPerAction: 1 } }),
  })
  db.dbName += '-' + crypto.randomUUID()
  const keyDeriver = new KeyDeriver(key)
  await db.migrate('offline test', keyDeriver.identityKey)
  const storage = new WalletStorageManager(keyDeriver.identityKey, db)
  const wallet = new Wallet({ chain: 'test', keyDeriver, storage, services })
  await storage.makeAvailable()
  const records = new Map<string, string>()
  let trust: Expectations
  try {
    check((await wallet.getNetwork({})).network === 'testnet', 'wrong-network')
    trust = typeof settings === 'function' ? await settings(wallet) : settings
  } catch (error) {
    await destroy()
    throw error
  }
  const host = new TestHost({ trust, history: [], acceptances: new Map() }, time, originator)
  const recovery = recoveryHost(host, wallet, rememberProof)
  const color = passportModule(wallet, provider, {
    get: async key => records.get(key),
    set: async (key, value) => { records.set(key, value) },
    delete: async key => { records.delete(key) },
    keys: async prefix => [...records.keys()].filter(key => key.startsWith(prefix)),
  }, recovery.reviewer)
  const manager = new WalletPermissionsManager(wallet, 'admin.example', {
    permissionModules: { color }, seekSpendingPermissions: false, encryptWalletMetadata: true,
  })
  const client = new WalletClient(manager, originator)
  const inventory = () => wallet.listOutputs({ basket: assetBasket(trust.assetId, 'value'), include: 'locking scripts' })

  async function rememberProof(transaction: Transaction) {
    proofs.set(transaction.id('hex'), transaction)
    await cacheProof(transaction, db, services)
  }

  async function restore(bytes: Uint8Array, source: RecoverySource) {
    const { evidence, ...restored } = await recovery.restore(client, bytes, source)
    host.facts = evidence
    return restored
  }

  async function close() {
    host.available = false
    await destroy()
  }

  async function destroy() {
    await wallet.destroy()
    records.clear()
    proofs.clear()
    await new Promise<void>((resolve, reject) => {
      const deletion = indexedDB.deleteDatabase(db.dbName)
      deletion.onsuccess = () => resolve()
      deletion.onerror = () => reject(deletion.error)
      deletion.onblocked = () => reject(new Error('Wallet database still open'))
    })
  }
  return { wallet, client, host, inventory, rememberProof, restore, close, submissions, dbName: db.dbName }
}

export type Installation = Awaited<ReturnType<typeof install>>
