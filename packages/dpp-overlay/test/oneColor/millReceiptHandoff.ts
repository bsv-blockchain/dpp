// The first full store, writer, holder file and original replica have gone.
// A replacement may receive only the manifest for the surviving full packet.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import type { MillSettings } from '../../../dpp-protocol/experimental/oneColor/millArchive.js'
import {
  authoriseMillReplacement, millReplacementStatus, replaceMillReplica, type MillPermit,
} from '../../../dpp-protocol/experimental/oneColor/millReplacement.js'
import { replicaHead, type MillReplica } from '../../../dpp-protocol/experimental/oneColor/millReplica.js'
import { MillRetention } from '../../../dpp-protocol/experimental/oneColor/millRetention.js'
import type { retainedBackup } from '../../../dpp-protocol/test/oneColor/millRetained.js'
import { replicaIdentity } from '../../../dpp-protocol/test/oneColor/millStore.js'
import { millWallet } from '../../../dpp-protocol/test/oneColor/millWallet.js'
import { separateStore, transfer } from './millProcess.js'
import type { receiptTrial } from './millReceiptTrial.js'

type Service = Awaited<ReturnType<typeof separateStore>>

export async function receiptHandoff(cwd: string, stage: string,
  { file, checkpoint, packets }: Awaited<ReturnType<typeof retainedBackup>>, settings: MillSettings,
  { manifest, survivor, through }: Awaited<ReturnType<typeof receiptTrial>>, successor: Service) {
  expect(existsSync(file)).toBe(false)
  expect(millReplacementStatus(checkpoint)).toBeUndefined()
  const from = '2026-12-21T10:00:00.000Z'
  const now = () => from
  const approve = (name: string) => authoriseMillReplacement(millWallet(), settings, checkpoint, {
    retiring: replicaIdentity(), successor: replicaIdentity(name), from, until: '2026-12-21T10:10:00.000Z',
  }, now)
  const challenges = new Set<string>()
  async function attempt({ replica }: Service, permit: MillPermit, stop?: 'put' | 'confirm') {
    const events: string[] = []
    const port: MillReplica = {
      signer: replica.signer,
      async get(name) {
        expect(name).toBe(manifest)
        expect(millReplacementStatus(checkpoint)).toEqual({ pending: true, permit })
        const bytes = await replica.get(name)
        events.push(bytes === undefined ? 'absent' : 'read')
        return bytes
      },
      async put(name, bytes) {
        expect(name).toBe(manifest)
        expect(bytes.length).toBeLessThanOrEqual(65536)
        events.push('write')
        await replica.put(name, bytes)
      },
      confirm(name, changes, challenge) {
        expect([name, changes]).toEqual([manifest, []])
        expect(challenges.has(challenge)).toBe(false)
        challenges.add(challenge)
        events.push('confirm')
        return replica.confirm(name, changes, challenge)
      },
    }
    const archive = { get(name: string) { events.push('archive'); return survivor.get(name) } }
    // On restart the new process receives neither the file nor the permit.
    const start = { settings, checkpoint, packets, signer: port.signer, permit: stop ? permit : undefined }
    const { writes, reads, result } = await transfer(cwd, start, port, stop, archive)
    expect([writes, reads]).toEqual([stop ? 1 : 0, 1])
    const sent = ['archive', 'absent', 'write']
    const confirmed = [...sent, 'read', 'confirm']
    expect(events).toEqual(stop === 'put' ? sent : stop ? confirmed : ['archive', 'read', 'confirm', 'archive'])
    expect(result).toEqual(stop ? undefined : { through, later: 0 })
    expect(millReplacementStatus(checkpoint)).toEqual({ pending: !!stop, permit })
    expect(existsSync(file)).toBe(false)
    return { sequence: permit.change.sequence, events, result }
  }

  const displaced = stage === 'send' ? await separateStore(cwd, 'displaced') : undefined
  let returning: Service | undefined
  const { getNetwork, getPublicKey, decrypt } = millWallet()
  const reader = { getNetwork, getPublicKey, decrypt }
  const refusals: string[] = []
  const target = join(cwd, 'returning.sqlite')
  let refusedStoreCalls = 0
  function observe(replica: MillReplica): MillReplica {
    return {
      signer: replica.signer,
      get(name) { refusedStoreCalls++; return replica.get(name) },
      put(name, bytes) { refusedStoreCalls++; return replica.put(name, bytes) },
      confirm(...args) { refusedStoreCalls++; return replica.confirm(...args) },
    }
  }
  async function refuse(action: Promise<unknown>, reason: string) {
    const error = await action.catch(error => error)
    if (!(error instanceof Error)) throw Error('expected-mill-refusal')
    expect(error.message).toBe(reason)
    refusals.push(error.message)
    expect(refusedStoreCalls).toBe(0)
    expect(existsSync(target)).toBe(false)
  }
  try {
    const older = displaced && await approve('displaced')
    const abandoned = displaced && older && await attempt(displaced, older, 'put')
    const permit = await approve('successor')
    const stop = stage === 'sign' ? 'put' : 'confirm'
    const first = await attempt(successor, permit, stop)
    returning = await separateStore(cwd)
    const old = observe(returning.replica)
    const returned = () => MillRetention.recreate(target, reader, settings, checkpoint, old, survivor)
    await refuse(returned(), 'mill-replacement-pending')
    if (displaced && older) {
      await refuse(replaceMillReplica(reader, settings, checkpoint, older, observe(displaced.replica), survivor,
        undefined, now), 'stale-mill-permit')
      expect(displaced.confirmations).toEqual([])
    }
    const retry = await attempt(successor, permit)
    expect(replicaHead(checkpoint, successor.replica.signer)).toBe(manifest)
    await refuse(returned(), 'wrong-mill-replica')
    expect(returning.confirmations).toEqual([])
    const confirmations = successor.confirmations.splice(0)
    expect(confirmations).toEqual(stop === 'put' ? [0] : [0, 0])
    return { stop, abandoned, first, retry, confirmations, refusals, refusedStoreCalls }
  } finally { await Promise.all([returning?.close(), displaced?.close()]) }
}
