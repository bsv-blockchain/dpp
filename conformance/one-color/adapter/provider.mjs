// Reference system under test. Only this process has the provider packages.
// The controller passes pins and roots, never histories, receipts or reports.
import { readFileSync } from 'node:fs'
import { passportHost, colourHost, pullPassports, pullColours, Provider } from 'dpp-1color-replay'
import { openAllocationProfile } from '@bsv/dpp-protocol/one-color/succession'

const folder = 'example/allocation/profiles/'
const names = ['profile-bundle.json', ...['binding.json', 'product.schema.json', 'mass.schema.json', 'vectors.json']
  .map(n => 'example-rice-lot@2/' + n)]
const files = new Map(names.map(n => ['profiles/' + n, readFileSync(folder + n)]))
const servers = []
let passport, colour
async function command({ op, pins, chain, approval, inspection, remote }) {
  if (op === 'open') {
    const headers = { currentHeight: async () => chain.height,
      isValidRootForHeight: async (root, height) => chain.roots[height] === root }
    const { profile } = await openAllocationProfile(approval, files)
    const entries = pins.map(trust => ({ trust, profile }))
    if (inspection) {
      // Enrol the anchor's subject only. No General token can be admitted
      // under the rice profile or through this anchor-only registration.
      entries.push({ trust: inspection.passport, profile: { edition: 'general@2',
        manifestDigest: inspection.manifestDigest, subjectOf: () => undefined } })
    }
    passport = passportHost(entries, headers, inspection ? [inspection.service] : [])
    colour = colourHost(pins.map(p => p.assetId), headers)
    servers.push(await passport.listen(), await colour.listen())
    const address = (host, server) => ({ ...server.writer, ...server.proofs, coverage: host.coverage })
    return { passport: address(passport, servers[0]), colour: address(colour, servers[1]) }
  }
  if (op === 'close') {
    await Promise.all(servers.map(s => s.close()))
    return true
  }
  if (op === 'passport') return pullPassports(passport, new Provider({ url: remote }))
  if (op === 'colour') return pullColours(colour, new Provider({ url: remote }))
  throw new Error('Unknown adapter command')
}

process.on('message', async task => {
  try { process.send({ ok: true, value: await command(task) }) }
  catch (e) { process.send({ ok: false, reason: e.message }) }
})
