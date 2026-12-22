// Trusted wallet host only. Each slot belongs to one General passport.
// The holder chooses the independent device before any service lookup.
// The device must preserve its latest value across loss of the wallet.
import { Utils, type WalletInterface } from '@bsv/sdk'
import { canonicalJson } from '../../../dpp-protocol/src/canonicalJson.js'
import { generalItem } from '../../../dpp-protocol/experimental/oneColor/general.js'
import type { Expectations } from '../../../dpp-protocol/experimental/oneColor/reader.js'
import { check, PROTOCOL, Refusal } from '../../../dpp-protocol/experimental/oneColor/record.js'
import { plainLock } from '../../../dpp-protocol/experimental/oneColor/transaction.js'
import { PublisherRecovery, type AuthorityPins, type AuthoritySources } from './authority.js'
import { DeviceJournal, type JournalCheckpoint, type JournalSettings } from './deviceJournal.js'
import { fingerprint } from './freshness.js'
import type { RecoverySource } from './recovery.js'

type Wallet = Pick<WalletInterface, 'getNetwork' | 'getPublicKey' | 'encrypt' | 'decrypt' | 'createHmac'>

export type RecoverySlot = {
  readonly id: string
  read(): Promise<Uint8Array | undefined>
  // Atomically compare the digest of the current ciphertext and replace it.
  // An undefined prior digest requires a previously empty slot.
  replace(previous: string | undefined, ciphertext: Uint8Array): Promise<void>
}

export type HolderSettings = {
  passport: Omit<Expectations, 'publisher' | 'delegationEvidence' | 'fundingTransactions'>
  authority: AuthorityPins
  pins: JournalSettings['pins']
  policy: RecoverySource['policy']
  maxAgeMs: number
}

export type EvidenceRoutes = {
  policyUrls: ReadonlyMap<string, string>
  observers: ReadonlyMap<string, Omit<AuthoritySources, 'policyUrl'>>
}

const limit = 32 * 1024
const valid = (v?: Uint8Array): v is Uint8Array => v instanceof Uint8Array && v.length > 0 && v.length <= limit
const key = (v: string) => typeof v === 'string' && /^(02|03)[a-f0-9]{64}$/.test(v)
const positive = (n: number) => Number.isSafeInteger(n) && n > 0
const label = (v: string) => typeof v === 'string' && v.length > 0 && v.length <= 1024

// Reconstruct only the permitted fields. In particular, a snapshot cannot
// install endpoints, wallet permissions, publisher observations or verdicts.
function checked(settings: HolderSettings, owner: string): HolderSettings {
  const { passport, authority, pins, policy, maxAgeMs } = settings
  const { assetId, passportId, subject, funding, issuer, destinations, initialHolder, feeLimitSatoshis } = passport
  const { outpoint, lockingScript, satoshis } = funding
  const { operator, identityKey, observer } = authority
  const { providers, holder, referee, archive, witness } = pins
  const error = 'invalid-holder-settings'
  check(holder === owner, 'wrong-recovery-identity')
  check(Array.isArray(providers) && providers.length === 2, error)
  const roles = [issuer, holder, identityKey, observer, ...providers, referee, archive, witness]
  check(roles.every(key) && new Set(roles).size === roles.length, 'recovery-role-conflict')
  if (initialHolder) check(key(initialHolder.controller) && initialHolder.controller !== issuer &&
    typeof initialHolder.destinationScript === 'string' && plainLock(initialHolder.destinationScript), error)
  const custodian = initialHolder?.custodian
  if (custodian !== undefined) check(key(custodian) && custodian !== issuer && custodian !== initialHolder?.controller, error)
  const { recoveryAuthority } = passport
  if (recoveryAuthority !== undefined) check(key(recoveryAuthority) &&
    ![issuer, holder, custodian, initialHolder?.controller].includes(recoveryAuthority), error)
  const { feeTerms } = passport
  if (feeTerms !== undefined) check(feeTerms && typeof feeTerms === 'object' && !Array.isArray(feeTerms) &&
    Object.entries(feeTerms).every(([id, terms]) => /^[a-z0-9-]{1,64}$/.test(id) && terms &&
      Object.keys(terms).length === 2 && typeof terms.changeScript === 'string' && plainLock(terms.changeScript) &&
      terms.miningFee && Object.keys(terms.miningFee).length === 2 &&
      positive(terms.miningFee.satoshis) && positive(terms.miningFee.bytes)), error)
  // Preserve a verifier's last pins, never grants or an approval to act.
  const { delegation } = passport
  if (delegation) {
    const { observer: witnessKey, maxAgeMs: age, statusDigests } = delegation
    const hash = (s: unknown) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
    check(key(witnessKey) && ![issuer, holder, initialHolder?.controller, custodian].includes(witnessKey) &&
      positive(age) && age <= 300_000 && statusDigests && typeof statusDigests === 'object' &&
      !Array.isArray(statusDigests) && Object.entries(statusDigests).every(([id, digest]) => hash(id) && hash(digest)), error)
  }
  check(label(passportId) && label(subject) && label(operator) && /^[0-9a-f]{64}_0$/.test(assetId) &&
    /^[0-9a-f]{64}:[0-9]+$/.test(outpoint) && positive(satoshis) && plainLock(lockingScript) &&
    positive(feeLimitSatoshis) && ((custodian ?? initialHolder?.controller) === holder || Object.hasOwn(destinations, holder)) &&
    (initialHolder || Object.hasOwn(destinations, issuer)) &&
    Object.entries(destinations).every(([id, lock]) => key(id) && typeof lock === 'string' && plainLock(lock)), error)
  check(positive(maxAgeMs) && maxAgeMs <= 60_000 && positive(authority.maxAgeMs) && authority.maxAgeMs <= 600_000 &&
    policy.required === 1 && positive(policy.maxAgeMs) && policy.maxAgeMs <= 60_000, error)
  const known: HolderSettings = {
    passport: {
      assetId, passportId, subject, funding: { outpoint, lockingScript, satoshis }, issuer, destinations, feeLimitSatoshis,
      ...(recoveryAuthority && { recoveryAuthority }),
      ...(feeTerms && { feeTerms }),
      ...(delegation && { delegation: {
        observer: delegation.observer, maxAgeMs: delegation.maxAgeMs, statusDigests: delegation.statusDigests,
      } }),
      ...(initialHolder && { initialHolder: {
        controller: initialHolder.controller, destinationScript: initialHolder.destinationScript,
        ...(custodian && { custodian }),
      } }),
    },
    authority: { operator, identityKey, observer, maxAgeMs: authority.maxAgeMs },
    pins: { providers, holder, referee, archive, witness },
    policy: { required: policy.required, maxAgeMs: policy.maxAgeMs }, maxAgeMs,
  }
  check(canonicalJson(known) === canonicalJson(settings), error)
  return known
}

function serialise(settings: HolderSettings, checkpoint: JournalCheckpoint) {
  const { sequence, digest } = checkpoint
  check(positive(sequence) && /^[0-9a-f]{64}$/.test(digest), 'invalid-holder-checkpoint')
  return canonicalJson({
    format: 'dpp-holder-recovery@1', network: 'test', profile: generalItem.edition,
    profileDigest: generalItem.manifestDigest, settings, checkpoint: { sequence, digest },
  })
}

const protection = (id: string) => ({
  protocolID: PROTOCOL, keyID: 'holder settings ' + id, counterparty: 'self' as const,
})

async function identity(wallet: Wallet, slot: RecoverySlot) {
  check(/^[a-f0-9]{32}$/.test(slot.id), 'invalid-recovery-slot')
  check((await wallet.getNetwork({})).network === 'testnet', 'wrong-network')
  return (await wallet.getPublicKey({ identityKey: true })).publicKey
}

export class HolderRecovery {
  private changed = false

  private constructor(
    private readonly wallet: Wallet,
    private readonly slot: RecoverySlot,
    private readonly id: string,
    private readonly trust: HolderSettings,
    private minimum?: JournalCheckpoint,
    private saved?: string,
  ) {}

  static async enrol(wallet: Wallet, slot: RecoverySlot, settings: HolderSettings) {
    const config = structuredClone(settings)
    const owner = await identity(wallet, slot)
    check(await slot.read() === undefined, 'recovery-slot-occupied')
    return new HolderRecovery(wallet, slot, slot.id, checked(config, owner))
  }

  static async recover(wallet: Wallet, slot: RecoverySlot) {
    const owner = await identity(wallet, slot)
    const id = slot.id
    const bytes = await slot.read()
    check(bytes !== undefined, 'missing-holder-record')
    check(valid(bytes), 'invalid-holder-record')
    const saved = fingerprint(bytes)
    try {
      const { plaintext } = await wallet.decrypt({ ...protection(id), ciphertext: Array.from(bytes) })
      const raw = Utils.toUTF8(plaintext)
      const { settings, checkpoint } = JSON.parse(raw)
      const trust = checked(settings, owner)
      check(serialise(trust, checkpoint) === raw, 'invalid-holder-record')
      const recovered = new HolderRecovery(wallet, slot, id, trust, checkpoint, saved)
      await recovered.checkCurrent()
      return recovered
    } catch (error) {
      if (error instanceof Refusal) throw error
      throw new Refusal('invalid-holder-record')
    }
  }

  settings() { return structuredClone(this.trust) }

  checkpoint() { return this.minimum && { ...this.minimum } }

  // Resolve locations through the wallet host's approved routes. An empty
  // publisher chain must still be rebuilt from signed public evidence.
  authority(routes: EvidenceRoutes, now: () => string) {
    const { passport, authority, pins } = this.settings()
    const policyUrl = routes.policyUrls.get(authority.identityKey)
    const observer = routes.observers.get(authority.observer)
    check(policyUrl && observer, 'missing-evidence-route')
    const { archiveUrl, checkpointUrl } = observer
    const verifier = new PublisherRecovery(passport, authority, { policyUrl, archiveUrl, checkpointUrl }, now)
    verifier.requireIndependent([pins.archive, pins.witness, pins.referee, ...pins.providers], pins.holder)
    return verifier
  }

  private async checkCurrent(expected = this.saved) {
    const bytes = await this.slot.read()
    if (this.slot.id !== this.id || (expected === undefined ? bytes !== undefined :
      !valid(bytes) || fingerprint(bytes) !== expected)) this.changed = true
    check(!this.changed, 'holder-record-changed')
  }

  private async retain(checkpoint: JournalCheckpoint) {
    const previous = this.saved
    check(!this.minimum || checkpoint.sequence > this.minimum.sequence, 'holder-checkpoint-rollback')
    check(await identity(this.wallet, this.slot) === this.trust.pins.holder, 'wrong-recovery-identity')
    const raw = serialise(this.trust, checkpoint)
    const { ciphertext } = await this.wallet.encrypt({
      ...protection(this.id), plaintext: Utils.toArray(raw, 'utf8'),
    })
    const bytes = Uint8Array.from(ciphertext)
    check(valid(bytes), 'invalid-holder-record')
    // Preserve the last readable record if the new one cannot be opened.
    const { plaintext } = await this.wallet.decrypt({ ...protection(this.id), ciphertext: Array.from(bytes) })
    check(Utils.toUTF8(plaintext) === raw, 'invalid-holder-record')
    const saved = fingerprint(bytes)
    await this.checkCurrent(previous)
    await this.slot.replace(previous, bytes)
    await this.checkCurrent(saved)
    this.saved = saved
    this.minimum = { ...checkpoint }
  }

  async journal(
    file: string, { archive, witness, now }: Pick<JournalSettings, 'archive' | 'witness' | 'now'>,
    finishInterruptedAppend = false,
  ) {
    const { passport, pins, maxAgeMs } = this.settings()
    const mode = !this.minimum ? 'enrol' : finishInterruptedAppend ? 'finish-interrupted-append' : 'recover'
    return DeviceJournal.open(file, this.wallet, passport, {
      archive, witness, now, maxAgeMs, pins, minimum: this.checkpoint(),
      retention: { checkCurrent: () => this.checkCurrent(), retain: head => this.retain(head) },
    }, mode)
  }
}
