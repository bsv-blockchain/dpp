import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrivateKey, type Transaction } from '@bsv/sdk'
import { it } from 'vitest'
import { collect, discover } from './shutdown/collection.js'
import { probeDomain } from './shutdown/domain.js'
import { requireArchive } from './shutdown/held-edition.js'
import { freshEditionAuthorities, passportId, trust, useFixtureHolder } from './shutdown/lifecycle.js'
import { editionDocuments } from './shutdown/edition-policy.js'

const beef = (tx: Transaction) => Buffer.from(tx.toBEEF()).toString('base64')

// The operator deletes all deliveries and checks the collector has exited before starting readers.
it.runIf(process.env.DPP_COLLECT)('captures the replies available during each outage', async () => {
  const stage = process.env.DPP_COLLECT!
  const declarations: Record<string, string> = JSON.parse(readFileSync('operator/payloads.json', 'utf8'))
  const loopback = globalThis.fetch
  let attempted = 0
  globalThis.fetch = async () => { attempted++; throw new Error('Unexpected fetch') }
  try {
    for (const [edition, payloadPublic] of Object.entries(declarations)) {
      assert.match(edition, /^[a-z-]+@[1-4]$/)
      const key = PrivateKey.fromRandom()
      const publisher = PrivateKey.fromRandom()
      freshEditionAuthorities(publisher)
      useFixtureHolder(key)
      const folder = join(stage, 'provider')
      mkdirSync(folder, { mode: 0o700 })
      // These are synthetic historical observations, including declarations a current writer must refuse.
      const saved = await collect(loopback, folder, requireArchive, { payloadPublic, documents: editionDocuments(payloadPublic) })
      const { probes, retained, roots, expectedIds, envelope, replica, conflict } = saved
      const replies: Record<string, unknown> = {}
      for (const { loss, identifier, discovery, wallet, custody } of probes) {
        const domain = await probeDomain(passportId, loss !== 'domain' && loss !== 'all', loss !== 'index' && loss !== 'all', envelope)
        const { response, ...transport } = domain
        assert.equal(discovery.originalUrl, transport.linkResolved)
        assert.equal(wallet.states.length, 0)
        replies[loss] = {
          transport, lookup: wallet.reason, backupReceipts: custody?.receipts.length ?? 0,
          identifier: {
            identifier: passportId, ...(identifier.states.length && { states: identifier.states.map(beef), anchor: beef(identifier.anchor!) }),
            body: identifier.body, notes: identifier.notes, response,
          },
        }
      }
      const { successor, checkpoints, ...manifest } = retained
      // Simulate a separate, trusted handoff at retention time. A delivery cannot choose its own mandate.
      const mandate = { checkpoints, publisher: trust.successor, identifier: passportId }
      const trusted = join(stage, edition + '.pins')
      writeFileSync(trusted, JSON.stringify({ roots, trust, mandate, publisher: publisher.toHex(), disposable: key.toHex() }),
        { flag: 'wx', mode: 0o600 })
      const classes = Object.fromEntries(Object.keys(manifest.inventory.required)
        .map(name => [name, readFileSync(join(successor, name)).toString('base64')]))
      const synced = await discover(replica, passportId)
      const copy = { states: synced.states.map(beef), anchor: beef(synced.anchor!), identifier: passportId }
      rmSync(folder, { recursive: true })
      writeFileSync(join(stage, edition + '.json'), JSON.stringify({
        expectedIds, replies, conflict, copy, envelope, archive: { manifest, classes, offeredReplica: checkpoints.at(-1)!.policy.replica },
      }), { flag: 'wx', mode: 0o600 })
    }
    assert.equal(attempted, 0)
  } finally {
    globalThis.fetch = loopback
  }
}, 360_000)
