import { afterEach, expect, it, vi } from 'vitest'
import { LockingScript, OP, P2PKH, Transaction, Utils } from '@bsv/sdk'
import { colorTopic } from '@bsv/color-permission-module'
import { OneColor } from '@bsv/templates'
import { issuer, proposedSpend } from '../../../dpp-protocol/test/oneColor/bicycle.js'
import { colourHost } from '../../experimental/oneColor/host.js'
import { Provider } from '../../experimental/oneColor/client.js'
import { pullColours } from '../../experimental/oneColor/sync.js'
import { verifiedOutputs } from '../../experimental/oneColor/verify.js'
import { Headers } from './operators.js'

const holder = issuer.toPublicKey().toHash() as number[]
const coin = new P2PKH().lock(holder)
const binary = (id: string | null, amount: bigint) => new OneColor().lock(id, amount, holder)
const legacy = (data: object) => new LockingScript().writeOpCode(OP.OP_FALSE).writeOpCode(OP.OP_IF)
  .writeBin(Utils.toArray('ord', 'utf8')).writeOpCode(OP.OP_1).writeBin(Utils.toArray('application/bsv-20', 'utf8'))
  .writeOpCode(OP.OP_0).writeBin(Utils.toArray(JSON.stringify({ p: 'bsv-20', ...data }), 'utf8'))
  .writeOpCode(OP.OP_ENDIF).writeScript(coin)
const open: { close(): Promise<void> }[] = []
afterEach(async () => { for (const o of open.splice(0)) await o.close() })

async function spend(tx: Transaction, index: number, ...scripts: LockingScript[]) {
  const value = Math.floor((tx.outputs[index].satoshis! - 10) / scripts.length)
  const child = proposedSpend({ tx, index }, issuer, scripts.map(lockingScript => ({ lockingScript, satoshis: value })))
  await child.sign()
  return child
}

async function deploy(lock: LockingScript, position: number) {
  const headers = new Headers()
  const funds = new Transaction(1, [], [{ lockingScript: coin, satoshis: 10000 }])
  headers.include(funds, 900001)
  const first = await spend(funds, 0, ...(position ? [coin, lock] : [lock]))
  const id = first.id('hex') + '_' + position
  const host = colourHost([id], headers)
  const http = await host.listen()
  open.push(http)
  const replies: { admission: string | null, refusal: string | null }[] = []
  const topic = colorTopic(id)
  const client = new Provider(http.writer, async (url, init) => {
    const response = await fetch(url, init)
    if (String(url).endsWith('/submit')) {
      replies.push({ admission: response.headers.get('x-admission'), refusal: response.headers.get('x-admission-refusal') })
    }
    return response
  })
  const saved = new Provider(http.public)
  const submit = (tx: Transaction) => client.submit([topic], tx.toBEEF())
  const point = (tx: Transaction, index = 0) => tx.id('hex') + '.' + index
  const query = async (ids: string[], live = true) => verifiedOutputs(
    await (live ? saved.spendability(id, ids) : saved.admission(id, ids)), headers)
  return { id, topic, client, first, point, submit, query, headers, saved, replies }
}

it('distinguishes recorded consumption, exact redelivery and a competing spend on the wire', async () => {
  const { id, topic, first, client, submit, point, query, saved, headers, replies } = await deploy(binary(null, 1n), 0)
  await client.submit(['tm_color'], first.toBEEF())
  const retire = await spend(first, 0, coin)
  const competing = await spend(first, 0, binary(id, 1n))
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    expect((await submit(retire))[topic]).toEqual({ outputsToAdmit: [], coinsToRetain: [0], coinsRemoved: [] })
    expect(replies.at(-1)).toEqual({ admission: topic + '=admitted', refusal: null })
    const empty = { outputsToAdmit: [], coinsToRetain: [] }
    expect((await submit(retire))[topic]).toEqual(empty)
    expect(replies.at(-1)).toEqual({ admission: topic + '=duplicate', refusal: null })
    expect(warning).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    for (let i = 0; i < 2; i++) {
      expect((await submit(competing))[topic]).toEqual(empty)
      expect(replies.at(-1)?.admission).toBe(topic + '=none')
    }
    expect(warning).toHaveBeenCalledTimes(2)
    expect(warning).toHaveBeenCalledWith(expect.stringContaining(competing.id('hex')))
  } finally {
    warning.mockRestore()
    error.mockRestore()
  }
  expect([...(await saved.colourHistory(id, headers)).keys()]).toEqual([first.id('hex'), retire.id('hex')])
  const points = [point(first), point(retire), point(competing)]
  expect([...(await query(points, false)).keys()]).toEqual([first.id('hex') + ':0'])
  expect((await query(points)).size).toBe(0)
})

it('records simultaneous deliveries once and still checks the proof on a known transaction', async () => {
  const { id, topic, first, client, submit, saved, headers, replies } = await deploy(binary(null, 1n), 0)
  await client.submit(['tm_color'], first.toBEEF())
  const retire = await spend(first, 0, coin)
  await Promise.all([submit(retire), submit(retire)])
  expect(replies.slice(1).map(r => r.admission).sort()).toEqual([topic + '=admitted', topic + '=duplicate'])
  const untrusted = Transaction.fromHex(retire.toHex())
  new Headers().include(untrusted, 900002)
  await expect(submit(untrusted)).rejects.toThrow('provider-status-400')
  expect(replies.at(-1)?.admission).toBeNull()
  const history = await saved.colourHistory(id, headers)
  expect([...history.keys()]).toEqual([first.id('hex'), retire.id('hex')])
  expect(history.get(retire.id('hex'))?.merklePath).toBeUndefined()
})

it('can accept a previously refused spend after the parent arrives, scoped to the asset topic', async () => {
  const { id, topic, first, client, submit, saved, headers, replies } = await deploy(binary(null, 1n), 0)
  await client.submit(['tm_color'], first.toBEEF())
  const parent = await spend(first, 0, binary(id, 1n))
  const retire = await spend(parent, 0, coin)
  await submit(retire)
  expect(replies.at(-1)?.admission).toBe(topic + '=none')
  expect((await saved.colourHistory(id, headers)).size).toBe(1)
  await submit(parent)
  await client.submit([topic, 'tm_color'], retire.toBEEF())
  expect(replies.at(-1)?.admission).toBe(topic + '=admitted, tm_color=none')
  await client.submit(['tm_color', topic], retire.toBEEF())
  expect(replies.at(-1)?.admission).toBe('tm_color=none, ' + topic + '=duplicate')
  expect([...(await saved.colourHistory(id, headers)).keys()]).toEqual(
    [first.id('hex'), parent.id('hex'), retire.id('hex')])
})

it.each(['binary', 'legacy'])('seeds a %s deployment and preserves the full legacy id when moving to binary', async kind => {
  const index = kind === 'legacy' ? 1 : 0
  const { id, first, client, point, submit, query, topic, saved, headers } = await deploy(
    index ? legacy({ op: 'deploy+mint', amt: '100' }) : binary(null, 100n), index)
  const issued = point(first, index)
  await expect(query([issued])).rejects.toThrow('provider-status-404')
  const result = await client.submit(['tm_color'], first.toBEEF())
  expect(result.tm_color.outputsToAdmit).toEqual([index])
  expect((await query([issued])).size).toBe(1)
  const move = await spend(first, index, binary(id, 60n), legacy({ op: 'transfer', id, amt: '40' }))
  expect((await submit(move))[topic].outputsToAdmit).toEqual([0, 1])
  const points = [issued, point(move), point(move, 1)]
  expect((await query(points, false)).size).toBe(3)
  expect((await query([...points, issued])).size).toBe(2)
  expect(OneColor.decode(move.outputs[0].lockingScript).tokenId).toHaveLength(index ? 36 : 32)
  const retire = await spend(move, 1, coin)
  await submit(retire)
  await client.submit(['tm_color'], first.toBEEF())
  await submit(move)
  await submit(retire)
  expect((await saved.colourHistory(id, headers)).size).toBe(3)
  expect((await query(points)).size).toBe(1)
  const peer = colourHost([id], headers)
  expect((await pullColours(peer, saved)).admitted).toBe(3)
  await expect(query([first.id('hex') + '.01'])).rejects.toThrow('provider-status-400')
  await expect(saved.lookup({ type: 'color-admission', version: 1, assetId: id,
    topic: 'tm_color', outpoints: points }, 'ls_color_' + id)).rejects.toThrow('provider-status-400')
})

it('requires authority to mint or create a new authority and consumes value on an invalid successor', async () => {
  const { id, topic, first, client, submit, point, query, replies } = await deploy(legacy({ op: 'deploy+auth' }), 1)
  await client.submit(['tm_color'], first.toBEEF())
  const mint = await spend(first, 1, binary(id, 0n), binary(id, 300n))
  expect((await submit(mint))[topic].outputsToAdmit).toEqual([0, 1])
  const extra = await spend(mint, 1, binary(id, 0n), binary(id, 301n))
  expect((await submit(extra))[topic].outputsToAdmit).toEqual([])
  expect(replies.at(-1)?.admission).toBe(topic + '=admitted')
  const points = [point(mint), point(mint, 1), point(extra), point(extra, 1)]
  expect((await query(points)).size).toBe(1)
  expect((await query(points, false)).size).toBe(2)
  const more = await spend(mint, 0, legacy({ op: 'mint', id, amt: '20' }))
  expect((await submit(more))[topic].outputsToAdmit).toEqual([0])
})

it('does not treat a binary deploy away from zero as a legacy issue', async () => {
  const { first, client, replies } = await deploy(binary(null, 1n), 1)
  const steak = await client.submit(['tm_color'], first.toBEEF())
  expect(steak.tm_color.outputsToAdmit).toEqual([])
  expect(replies[0].admission).toBe('tm_color=none')
  expect((await client.capabilities('colour')).services).toEqual([])
})

it('counts explicit burns against transfers, excludes burnt units and rejects a reordered log', async () => {
  const { id, topic, first, client, submit, point, query, headers, saved } = await deploy(binary(null, 100n), 0)
  await client.submit(['tm_color'], first.toBEEF())
  const burn = (amt: string) => legacy({ op: 'burn', id, amt })
  const move = await spend(first, 0, burn('20'), legacy({ op: 'transfer', id, amt: '80' }))
  expect((await submit(move))[topic].outputsToAdmit).toEqual([1])
  expect((await query([point(move), point(move, 1)], false)).size).toBe(1)
  const excess = await spend(move, 1, binary(id, 60n), burn('21'))
  expect((await submit(excess))[topic].outputsToAdmit).toEqual([])
  expect((await query([point(move, 1), point(excess)])).size).toBe(0)
  const corrupted = new Provider({ url: saved.origin }, async (url, init) => {
    const reply = await (await fetch(url, init)).json()
    if (reply.transactions) reply.transactions.reverse()
    return Response.json(reply)
  })
  const copy = colourHost([id], headers)
  await expect(pullColours(copy, corrupted)).rejects.toThrow('invalid-asset-record')
  expect(copy.engine.history(id)).toEqual([])
  expect((await pullColours(copy, saved)).admitted).toBe(3)
})
