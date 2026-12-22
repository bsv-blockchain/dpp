// Fictional backup wallet. Each call starts with a new SDK instance.
// The holder's real wallet and its recovery procedure stay outside DPP.
import { ProtoWallet } from '@bsv/sdk'
import type { MillSettings } from '../../experimental/oneColor/millArchive.js'
import { identity, issuer, publisher } from './bicycle.js'
import { authority, type riceTrial } from './rice.js'

const backup = issuer.deriveChild(publisher.toPublicKey(), 'rice backup')

export function millWallet() {
  const wallet = new ProtoWallet(backup)
  return {
    getNetwork: async () => ({ network: 'testnet' as const }),
    getPublicKey: wallet.getPublicKey.bind(wallet),
    createSignature: wallet.createSignature.bind(wallet),
    encrypt: wallet.encrypt.bind(wallet),
    decrypt: wallet.decrypt.bind(wallet),
  }
}

export function millConfiguration(slot: string): Omit<MillSettings, 'pins'> {
  return {
    slot, owner: 'mill', identityKey: identity(backup), policy: { required: 2, maxAgeMs: 60000 },
    approval: structuredClone(authority),
  }
}

export function millSettings(mill: Awaited<ReturnType<typeof riceTrial>>, slot: string): MillSettings {
  return { ...millConfiguration(slot), pins: mill.view().pins }
}
