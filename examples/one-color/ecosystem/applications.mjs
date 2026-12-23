// Exercise the real starter Express handler and the reference Next.js route
// entry point. Both installations retain their own original DPP dependencies.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [starter, reference, folder] = process.argv.slice(2).map(arg => resolve(arg))
const base = '/api/one-color'
const load = (root, file) => import(pathToFileURL(join(root, file)).href)
const api = file => load(starter, 'apps/api/dist/' + file + '.js')
const { createServer } = await api('server')
const { openPlatform } = await api('platform')
const { loadConfig } = await api('config')
const { GET, HEAD } = await load(reference, 'apps/web/src/app/api/one-color/[[...path]]/route.ts')
const { preview } = await api('one-color/route')
const { checkHistory } = await api('one-color/snapshot')
const read = name => readFileSync(join(folder, name + '.json'))
const temp = mkdtempSync(join(tmpdir(), 'dpp-app-check-'))
const config = loadConfig({ NETWORK: 'test', LIVE_PUBLISHING: 'false', GS1_PREFIX: '952' })
assert.equal(config.livePublishing, false)
Object.assign(process.env, { NETWORK: 'test', NEXT_PUBLIC_NETWORK: 'test', BSV_NETWORK: 'testnet', NODE_ENV: 'test' })
delete process.env.DPP_1COLOR_PREVIEW
delete process.env.DPP_1COLOR_SNAPSHOT
const platform = await openPlatform({ config, mode: 'test', log: () => {} })
let server
try {
  server = createServer({ platform }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const trial = (path, method = 'GET') => fetch(origin + base + path, { method, redirect: 'error' })
  let matched = 0
  async function compare(path, status = 200, method = 'GET') {
    const a = await trial(path, method)
    const b = await (method === 'HEAD' ? HEAD : GET)(new Request(origin + base + path, { method }))
    assert.equal(a.status, status, path)
    assert.equal(b.status, status, path)
    assert.match(a.headers.get('cache-control'), /no-store/)
    assert.equal(a.headers.get('content-type'), b.headers.get('content-type'))
    const bytes = Buffer.from(await a.arrayBuffer())
    assert(bytes.equals(Buffer.from(await b.arrayBuffer())), path)
    matched++
    return bytes
  }
  const health = async () => {
    const response = await fetch(origin + '/api/health')
    const info = await response.json()
    assert.equal(info.ok, true)
    assert.equal(info.network, 'test')
    assert.equal(info.livePublishing, false)
    return info.publisherKey
  }
  const initial = await health()
  await compare('', 404)
  process.env.DPP_1COLOR_PREVIEW = '1'
  const previous = new Map()
  for (const cut of ['transfer', 'retired']) {
    process.env.DPP_1COLOR_SNAPSHOT = join(folder, cut + '.json')
    const source = JSON.parse(read(cut))
    assert.match((await compare('')).toString(), /Sample passports/)
    assert.equal((await compare('', 200, 'HEAD')).length, 0)
    const listing = JSON.parse(await compare('/catalogue'))
    assert.equal(listing.checkpoint, cut)
    assert.equal(listing.passports.length, 4)
    for (const p of source.passports) {
      const record = JSON.parse(await compare('/record/' + p.id))
      assert.equal(record.states.length, p.states.length)
      assert.equal(record.current, 'unknown')
      assert.equal(record.settlement, 'unknown')
      assert.equal(record.continuity, 'incomplete')
      assert(!record.evidence)
      assert.match((await compare('/product/' + p.id)).toString(), /Record history/)
      const proof = JSON.parse(await compare('/proof/' + p.id))
      assert.equal(proof.states.length, p.states.length)
      for (const scan of [p.scan, p.passportId, p.assetId, p.states[0].recordId, p.subject]) {
        const result = JSON.parse(await compare('/verify?scan=' + encodeURIComponent(scan)))
        assert.deepEqual(result, record)
      }
      const bundle = JSON.parse(await compare('/export/' + p.id))
      assert.deepEqual(bundle.passport, p)
      assert(checkHistory(bundle.passport, bundle.roots))
      assert(!checkHistory(bundle.passport, {}))
      if (cut === 'transfer') previous.set(p.id, p)
      else {
        const prefix = previous.get(p.id).evidence.transactions
        assert.deepEqual(p.evidence.transactions.slice(0, prefix.length), prefix)
        if (p.id === 'managed') assert.equal(p.states.at(-1).holds, 1)
        else {
          assert.equal(p.states.at(-1).op, 'RETIRE')
          assert.equal(p.localUnit, null)
        }
      }
    }
    assert.match((await compare('/01/09529876000101/10/LOT-26A')).toString(), /250000 g/)
    const claim = JSON.parse(await compare('/handover/bicycle'))
    assert.equal(claim.report.access, 'unavailable')
    assert.equal(claim.report.inspection.outcome, 'verified')
    assert((await compare('/photo/bicycle')).equals(Buffer.from(claim.files['images/product-v1.webp'], 'base64')))
    for (const invalid of ['/01/09529876000101/10/LOT-26B', '/record/unknown', '/verify?scan=rice&scan=bicycle',
      '/handover/managed', '/verify?scan=https%3A%2F%2Fexample.org%2F', '/export/bicycle?grant=1']) {
      await compare(invalid, 404)
    }
    assert.equal((await trial('/record/rice', 'POST')).status, 405)
    assert.equal((await preview('GET', base, false)).status, 404)
    assert.equal((await preview('GET', base, true, { ...process.env, NODE_ENV: 'production' })).status, 404)
    assert.equal((await preview('GET', base, true, { ...process.env, BSV_NETWORK: 'mainnet' })).status, 404)
    assert.equal(await health(), initial)
  }
  const changed = join(temp, 'changed.json')
  writeFileSync(changed, Buffer.concat([read('retired'), Buffer.from(' ')]))
  process.env.DPP_1COLOR_SNAPSHOT = changed
  await compare('/record/bicycle', 503)
  // Disabling the preview leaves the retained retired data independently usable.
  delete process.env.DPP_1COLOR_PREVIEW
  await compare('/record/bicycle', 404)
  assert.equal(await health(), initial)
  const archive = JSON.parse(read('retired'))
  for (const p of archive.passports) assert(checkHistory(p, archive.roots))
  console.log(JSON.stringify({ matched, checkpoints: 2, histories: 4, rollback: 'passed', livePublishing: false }))
} finally {
  if (server) await new Promise(resolve => server.close(resolve))
  await platform.close()
  rmSync(temp, { recursive: true, force: true })
}
