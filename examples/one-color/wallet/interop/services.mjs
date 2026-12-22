// Each operator has a process, a header set and two empty stores.
const { passportHost, colourHost } = await import('../../../../packages/dpp-overlay/experimental/oneColor/host.ts')
const { pullPassports, pullColours } = await import('../../../../packages/dpp-overlay/experimental/oneColor/sync.ts')
const { Provider } = await import('../../../../packages/dpp-overlay/experimental/oneColor/client.ts')
const { generalFor } = await import('../../../../packages/dpp-protocol/oneColor/general.ts')

const servers = []
let dpp, colour, known = {}
const headers = {
  currentHeight: async () => 900100,
  isValidRootForHeight: async (root, height) => known[height] === root,
}

async function policy(edition, trust) {
  if (edition === 'example-rice-lot@1') {
    const { exampleLot } = await import('../../../../packages/dpp-protocol/test/oneColor/lot.ts')
    return (await exampleLot()).reader.profile
  }
  if (edition === 'example-rice-lot@2') {
    const { openAllocationProfile } = await import('../../../../packages/dpp-protocol/oneColor/allocation.ts')
    const { authority, allocationFiles } = await import('../../../../packages/dpp-protocol/test/oneColor/rice.ts')
    return (await openAllocationProfile(authority, allocationFiles())).profile
  }
  return generalFor(trust.subject)
}

async function command({ op, trust, anchor, roots, remote, edition }) {
  if (op === 'open') {
    dpp = passportHost([{ profile: await policy(edition, trust), trust }], headers, [anchor])
    colour = colourHost([trust.assetId], headers)
    const start = async host => {
      const node = await host.listen()
      servers.push(node)
      return { ...node.writer, ...node.proofs, coverage: host.coverage }
    }
    return { passport: await start(dpp), colour: await start(colour) }
  }
  if (op === 'headers') {
    known = roots
    return true
  }
  if (op === 'passport') return pullPassports(dpp, new Provider({ url: remote }))
  if (op === 'colour') return pullColours(colour, new Provider({ url: remote }))
  if (op === 'close') {
    await Promise.all(servers.map(s => s.close()))
    return true
  }
  throw new Error('unknown-command')
}
process.on('message', async request => {
  try { process.send({ ok: true, value: await command(request) }) }
  catch (error) { process.send({ ok: false, reason: error.message }) }
})
